"""Safe automatic category selection and category-only review of wallet entries."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, cast
from uuid import UUID, uuid4

import redis.asyncio as aioredis
from sqlalchemy import and_, case, delete, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from app.core.exceptions import AppException
from app.modules.auth.models import User
from app.modules.categories import service as category_service
from app.modules.categories.models import Category
from app.modules.categories.schemas import CategoryCreateRequest
from app.modules.transactions.models import Transaction
from app.modules.transactions.smart_category_classifier import (
    DEFAULTS,
    CategorySpec,
    identify,
    signature,
)
from app.modules.transactions.smart_category_models import SmartCategoryNotice, SmartCategoryRule
from app.modules.transactions.sms_parser import ParsedSMS


@dataclass(frozen=True)
class Decision:
    category: Category
    status: str
    source: str
    reason: str
    signature: str | None
    created_category: bool = False


def accessible(user_id: UUID) -> ColumnElement[bool]:
    return or_(
        Category.user_id == user_id,
        and_(Category.is_system.is_(True), Category.user_id.is_(None)),
    )


async def category_by_name(
    user_id: UUID, kind: str, spec: CategorySpec, db: AsyncSession
) -> Category | None:
    names = tuple(dict.fromkeys([spec.name.lower(), *(name.lower() for name in spec.aliases)]))
    return cast(
        Category | None,
        await db.scalar(
            select(Category)
            .where(
                accessible(user_id),
                Category.category_type == kind,
                func.lower(func.trim(Category.name)).in_(names),
            )
            .order_by(
                case((func.lower(func.trim(Category.name)) == spec.name.lower(), 0), else_=1),
                Category.is_system.asc(),
                Category.id.asc(),
            )
            .limit(1)
        ),
    )


async def ensure_category(
    user_id: UUID, kind: str, spec: CategorySpec, db: AsyncSession
) -> tuple[Category | None, bool]:
    existing = await category_by_name(user_id, kind, spec, db)
    if existing:
        return existing, False
    conflicting = await db.scalar(
        select(Category.id)
        .where(accessible(user_id), func.lower(func.trim(Category.name)) == spec.name.lower())
        .limit(1)
    )
    if conflicting is not None:
        return None, False
    # Auto-sync already enforces premium eligibility. Creation uses canonical
    # names only; atomic insert handles simultaneous provider deliveries.
    row_id = await db.scalar(
        insert(Category)
        .values(
            id=uuid4(),
            user_id=user_id,
            name=spec.name,
            category_type=kind,
            icon=spec.icon,
            color=spec.color,
            is_system=False,
            sort_order=0,
        )
        .on_conflict_do_nothing(index_elements=[Category.user_id, Category.name])
        .returning(Category.id)
    )
    found = await category_by_name(user_id, kind, spec, db)
    return found, row_id is not None and found is not None and found.id == row_id


async def fallback(user_id: UUID, kind: str, db: AsyncSession) -> Category:
    category, _ = await ensure_category(user_id, kind, DEFAULTS[kind], db)
    if category is None:
        # Existing system defaults are seeded. A misconfigured category must
        # never be replaced by a category with the wrong direction.
        raise AppException(
            409, "CATEGORY_UNAVAILABLE", "Wallet category is temporarily unavailable."
        )
    return category


async def categorize(user_id: UUID, parsed: ParsedSMS, db: AsyncSession) -> Decision:
    kind = parsed["transaction_type"]
    fingerprint = signature(parsed["description"], kind, parsed.get("party_number"))
    if fingerprint:
        remembered = await db.scalar(
            select(Category)
            .join(SmartCategoryRule, SmartCategoryRule.category_id == Category.id)
            .where(
                SmartCategoryRule.user_id == user_id,
                SmartCategoryRule.signature == fingerprint,
                accessible(user_id),
                Category.category_type == kind,
            )
        )
        if remembered is not None:
            return Decision(
                remembered,
                "categorized",
                "learned",
                "Applied your remembered category for similar wallet payments.",
                fingerprint,
            )

    match = identify(kind, parsed["description"], parsed.get("classification_purpose", ""))
    if match:
        chosen, created = await ensure_category(user_id, kind, match.category, db)
        if chosen is not None:
            return Decision(chosen, "categorized", "rule", match.reason, fingerprint, created)

    return Decision(
        await fallback(user_id, kind, db),
        "needs_review",
        "review",
        "The confirmation does not clearly establish the purpose. Choose a category to confirm.",
        fingerprint,
    )


def add_notice(db: AsyncSession, tx: Transaction, decision: Decision) -> None:
    db.add(
        SmartCategoryNotice(
            transaction_id=tx.id,
            user_id=tx.user_id,
            assigned_category_id=decision.category.id,
            signature=decision.signature,
            status=decision.status,
            source=decision.source,
            reason=decision.reason,
            initial_category_name=decision.category.name,
            initial_reason=decision.reason,
            created_category=decision.created_category,
        )
    )


def legacy_predicate() -> ColumnElement[bool]:
    # Only previously synced, still-generic primary wallet confirmations; fees
    # and manually logged transactions are deliberately excluded.
    return and_(
        SmartCategoryNotice.transaction_id.is_(None),
        Transaction.notes.startswith("Mobile money SMS | Ref: "),
        or_(
            and_(
                Transaction.transaction_type == "expense",
                func.lower(Category.name) == "other expense",
            ),
            and_(
                Transaction.transaction_type == "income",
                func.lower(Category.name) == "mobile money received",
            ),
        ),
    )


def effective_status(tx: Transaction, notice: SmartCategoryNotice | None) -> str:
    if notice is None:
        return "needs_review"
    if notice.assigned_category_id != tx.category_id:
        return "edited"
    return notice.status


def serialize(
    tx: Transaction, category: Category, notice: SmartCategoryNotice | None
) -> dict[str, Any]:
    status = effective_status(tx, notice)
    fingerprint = notice.signature if notice else signature(tx.description, tx.transaction_type)
    edited_elsewhere = notice is not None and notice.assigned_category_id != tx.category_id
    return {
        "id": str(tx.id),
        "amount": str(tx.amount),
        "transaction_type": tx.transaction_type,
        "transaction_date": tx.transaction_date.isoformat(),
        "description": tx.description,
        "category_id": str(category.id),
        "category_name": category.name,
        "status": status,
        "reason": (
            "Category changed in your transaction history."
            if edited_elsewhere
            else (
                notice.reason
                if notice
                else "This earlier synced payment still has a broad category."
            )
        ),
        "created_category": bool(notice and notice.created_category),
        "initial_category_name": notice.initial_category_name if notice else category.name,
        "initial_reason": notice.initial_reason if notice else "Earlier synced payment.",
        "can_remember": fingerprint is not None,
        "can_undo": bool(notice and status == "categorized"),
        "is_legacy": notice is None,
    }


async def activity(user_id: UUID, db: AsyncSession, offset: int, limit: int) -> dict[str, Any]:
    stmt = (
        select(Transaction, Category, SmartCategoryNotice)
        .join(Category, Category.id == Transaction.category_id)
        .outerjoin(
            SmartCategoryNotice,
            and_(
                SmartCategoryNotice.transaction_id == Transaction.id,
                SmartCategoryNotice.user_id == user_id,
            ),
        )
        .where(
            Transaction.user_id == user_id,
            Transaction.is_deleted.is_(False),
            accessible(user_id),
            Transaction.transaction_type.in_(["income", "expense"]),
            or_(SmartCategoryNotice.transaction_id.is_not(None), legacy_predicate()),
        )
        .order_by(Transaction.created_at.desc(), Transaction.id.desc())
        .offset(offset)
        .limit(limit + 1)
    )
    rows = (await db.execute(stmt)).all()
    return {
        "items": [serialize(tx, cat, notice) for tx, cat, notice in rows[:limit]],
        "has_more": len(rows) > limit,
    }


async def review(
    user_id: UUID,
    transaction_id: UUID,
    expected_category_id: UUID,
    db: AsyncSession,
    redis: aioredis.Redis,
    *,
    category_id: UUID | None = None,
    new_category_name: str | None = None,
    remember: bool = False,
    undo: bool = False,
) -> dict[str, Any]:
    tx = await db.scalar(
        select(Transaction)
        .where(
            Transaction.id == transaction_id,
            Transaction.user_id == user_id,
            Transaction.is_deleted.is_(False),
            Transaction.transaction_type.in_(["income", "expense"]),
        )
        .with_for_update()
    )
    if tx is None:
        raise AppException(404, "TRANSACTION_NOT_FOUND", "Transaction not found.")
    if tx.category_id != expected_category_id:
        raise AppException(409, "CATEGORY_CHANGED", "Category changed. Refresh before editing.")
    current = await db.scalar(
        select(Category).where(Category.id == tx.category_id, accessible(user_id))
    )
    notice = await db.get(SmartCategoryNotice, tx.id)
    if current is None or (notice is not None and notice.user_id != user_id):
        raise AppException(404, "TRANSACTION_NOT_FOUND", "Transaction not found.")
    if notice is None:
        # Legacy review is restricted to still-broad synced primary entries.
        if (
            not (tx.notes or "").startswith("Mobile money SMS | Ref: ")
            or current.name.casefold() != DEFAULTS[tx.transaction_type].name.casefold()
        ):
            raise AppException(404, "SMART_NOTICE_NOT_FOUND", "No wallet category notice found.")
        notice = SmartCategoryNotice(
            transaction_id=tx.id,
            user_id=user_id,
            assigned_category_id=current.id,
            signature=signature(tx.description, tx.transaction_type),
            status="needs_review",
            source="review",
            reason="Earlier synced payment.",
            initial_category_name=current.name,
            initial_reason="Earlier synced payment.",
            created_category=False,
        )
        db.add(notice)
    chosen: Category | None
    if undo:
        if effective_status(tx, notice) != "categorized":
            raise AppException(
                409, "NOT_AUTO_CATEGORIZED", "This category is already changed or needs review."
            )
        chosen = await fallback(user_id, tx.transaction_type, db)
        # Forget only the rule responsible for this automatic categorization;
        # an explicit newer preference for another category is not overwritten.
        if notice.source == "learned" and notice.signature:
            await db.execute(
                delete(SmartCategoryRule).where(
                    SmartCategoryRule.user_id == user_id,
                    SmartCategoryRule.signature == notice.signature,
                    SmartCategoryRule.category_id == current.id,
                )
            )
        notice.status = "needs_review"
        notice.source = "undo"
        notice.reason = "You undid the automatic category. Choose the correct category when ready."
    else:
        if category_id is not None:
            chosen = await db.scalar(
                select(Category).where(
                    Category.id == category_id,
                    accessible(user_id),
                    Category.category_type == tx.transaction_type,
                )
            )
            if chosen is None:
                raise AppException(
                    404, "CATEGORY_NOT_FOUND", "Choose a category for this transaction type."
                )
        elif new_category_name is not None:
            spec = CategorySpec(new_category_name, "pricetag-outline", "#64748B")
            chosen = await category_by_name(user_id, tx.transaction_type, spec, db)
            if chosen is None:
                user = await db.scalar(
                    select(User).where(User.id == user_id, User.is_active.is_(True))
                )
                if user is None:
                    raise AppException(401, "USER_NOT_FOUND", "Profile is unavailable.")
                # Existing category creation respects system conflicts and tier limits.
                try:
                    async with db.begin_nested():
                        chosen = await category_service.create_category(
                            user_id,
                            CategoryCreateRequest(
                                name=new_category_name,
                                category_type=tx.transaction_type,
                                icon=spec.icon,
                                color=spec.color,
                            ),
                            user.has_premium_access,
                            db,
                        )
                except AppException as exc:
                    if exc.status_code != 409:
                        raise
                    chosen = await category_by_name(user_id, tx.transaction_type, spec, db)
                    if chosen is None:
                        raise
        else:
            raise AppException(422, "CATEGORY_REQUIRED", "Select or create a category.")
        if chosen is None:
            raise AppException(404, "CATEGORY_NOT_FOUND", "Choose a category.")
        if remember:
            if notice.signature is None:
                raise AppException(
                    422,
                    "NO_STABLE_DESCRIPTION",
                    "This payment has no stable description to remember.",
                )
            if chosen.name.casefold() == DEFAULTS[tx.transaction_type].name.casefold():
                raise AppException(
                    422, "CATEGORY_REQUIRED", "Choose a specific category before remembering it."
                )
            await db.execute(
                insert(SmartCategoryRule)
                .values(
                    user_id=user_id,
                    signature=notice.signature,
                    category_id=chosen.id,
                    transaction_id=tx.id,
                )
                .on_conflict_do_update(
                    index_elements=[SmartCategoryRule.user_id, SmartCategoryRule.signature],
                    set_={
                        "category_id": chosen.id,
                        "transaction_id": tx.id,
                        "updated_at": datetime.now(UTC),
                    },
                )
            )
        notice.status = "edited"
        notice.source = "manual"
        notice.reason = (
            "You corrected and remembered this category."
            if remember
            else "You confirmed or edited this category."
        )

    # Category-only path: never rewrite amount, wallet, type, dates or balance.
    assert chosen is not None
    tx.category_id = chosen.id
    notice.assigned_category_id = chosen.id
    await db.flush()
    from app.modules.transactions.service import _invalidate_caches

    await _invalidate_caches(user_id, tx.transaction_date, redis)
    return serialize(tx, chosen, notice)

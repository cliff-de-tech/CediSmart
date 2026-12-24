"""Account-scoped text history and authenticated, resumable change notifications."""

import asyncio
import contextlib
import re
from collections import defaultdict
from datetime import UTC, datetime
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Path, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import event, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core.dependencies import CurrentUser, DBSession
from app.modules.accounts.models import FinancialAccount
from app.modules.auth.models import User
from app.modules.budgets.models import Budget
from app.modules.support.models import Conversation, SyncClock
from app.modules.transactions.models import Transaction

router = APIRouter()
_waiters: dict[UUID, set[asyncio.Event]] = defaultdict(set)


@event.listens_for(Session, "after_flush")
def track(session: Session, context: Any) -> None:
    # Cursor writes share the transaction, including deletes, imports and AI actions.
    changes: dict[UUID, set[str]] = defaultdict(set)
    for row in session.new | session.dirty | session.deleted:
        if isinstance(row, FinancialAccount | Budget | Transaction | Conversation):
            if row in session.dirty and not session.is_modified(row):
                continue
            changes[row.user_id].add("chats" if isinstance(row, Conversation) else "ledger")
    for owner, kinds in changes.items():
        values = {key: uuid4().hex for key in kinds}
        stmt = insert(SyncClock).values(user_id=owner, **values)
        session.execute(stmt.on_conflict_do_update(index_elements=["user_id"], set_=values))
        session.info.setdefault("notify_owners", set()).add(owner)


@event.listens_for(Session, "after_commit")
def publish(session: Session) -> None:
    if session.in_nested_transaction():
        return
    for owner in session.info.pop("notify_owners", set()):
        for signal in _waiters.get(owner, ()):
            signal.set()


@event.listens_for(Session, "after_soft_rollback")
def discard(session: Session, previous: Any) -> None:
    if not session.in_transaction():
        session.info.pop("notify_owners", None)


@router.get("/changes")
async def changes(
    user_id: CurrentUser, db: DBSession, response: Response, since: str = ""
) -> dict[str, str]:
    """Wake immediately on local commits. Reconcile across workers on timeout."""
    response.headers["Cache-Control"] = "private, no-store"

    async def read() -> dict[str, str]:
        row = (
            await db.execute(
                select(SyncClock.ledger, SyncClock.chats).where(SyncClock.user_id == user_id)
            )
        ).first()
        ledger, chats = row if row else ("", "")
        return {
            "owner": str(user_id),
            "ledger": ledger,
            "chats": chats,
            "cursor": f"{ledger}.{chats}",
        }

    signal = asyncio.Event()
    _waiters[user_id].add(signal)
    try:
        result = await read()
        if since == result["cursor"]:
            await db.commit()  # Release the connection while waiting.
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(signal.wait(), timeout=12)
            result = await read()
        return result
    finally:
        _waiters[user_id].discard(signal)
        if not _waiters[user_id]:
            del _waiters[user_id]


class Line(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: str = Field(pattern=r"^[a-zA-Z0-9_:-]{1,120}$")
    role: Literal["model", "user"]
    content: str = Field(min_length=1, max_length=16000)


class Patch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    owner: UUID
    messages: list[Line] = Field(default_factory=list, max_length=200)
    pinned: bool | None = None
    deleted: bool = False


def public(row: Conversation) -> dict[str, Any]:
    def ms(date: datetime) -> int:
        return int((date if date.tzinfo else date.replace(tzinfo=UTC)).timestamp() * 1000)

    return {
        "id": row.thread,
        "pinned": row.pinned,
        "deleted": row.deleted,
        "messages": row.messages,
        "createdAt": ms(row.created_at),
        "updatedAt": ms(row.updated_at),
    }


@router.get("/chats")
async def history(user_id: CurrentUser, db: DBSession, response: Response) -> dict[str, Any]:
    response.headers["Cache-Control"] = "private, no-store"
    rows = await db.scalars(
        select(Conversation)
        .where(Conversation.user_id == user_id)
        .order_by(Conversation.updated_at.desc())
    )
    return {"owner": str(user_id), "threads": [public(row) for row in rows]}


@router.put("/chats/{thread}")
async def save(
    thread: Annotated[str, Path(pattern=r"^[a-zA-Z0-9_:-]{1,90}$")],
    body: Patch,
    user_id: CurrentUser,
    db: DBSession,
) -> dict[str, Any]:
    if user_id != body.owner:
        raise HTTPException(403, "Account changed")
    # Serialise first creation and concurrent appends on the same account.
    if not await db.scalar(
        select(User.id).where(User.id == user_id, User.is_active).with_for_update()
    ):
        raise HTTPException(403, "Account unavailable")
    row = await db.get(Conversation, (user_id, thread))
    if row is None:
        row = Conversation(user_id=user_id, thread=thread, messages=[], pinned=False, deleted=False)
        db.add(row)
    if body.deleted:
        row.deleted, row.pinned, row.messages = True, False, []
    elif not row.deleted:
        combined = {m["id"]: m for m in row.messages}
        for line in body.messages:
            # No executable cards, local paths or control tags on another device.
            content = re.sub(
                r"\[(?:PROPOSED_\w+|AUTONOMOUS_\w+|ACTION|VOICE_ACTION):[^\]]*\]|\[ESCALATE_REQUIRED\]",
                "",
                line.content,
            ).strip()
            if content and not content.lower().startswith(("data:", "file://", "content://")):
                combined.setdefault(line.id, {"id": line.id, "role": line.role, "content": content})
        if not combined:
            raise HTTPException(422, "Empty transcript")
        merged = list(combined.values())[-200:]
        if sum(len(m["content"]) for m in merged) > 500000:
            raise HTTPException(413, "Start a new conversation")
        if merged != row.messages:
            row.messages = merged
        if body.pinned is not None:
            row.pinned = body.pinned
    await db.flush()
    await db.refresh(row)
    return public(row)

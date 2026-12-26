"""Grant lifecycle, independent of ordinary app access tokens."""

import hashlib
import hmac
import re
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.core.exceptions import AppException
from app.core.security import verify_pin
from app.modules.auth.models import User
from app.modules.insights.models import InsightGrant

GRANT_LIFETIME = timedelta(days=30)
PIN_LOCKOUT = timedelta(minutes=15)
KEY_FORMAT = re.compile(r"csi_[A-Za-z0-9_-]{43}\Z")
SCOPES = ("monthly_summary", "spending_categories", "budget_progress", "monthly_trends")


def utc(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def available(user_id: UUID) -> bool:
    return user_id == settings.INSIGHTS_PILOT_USER_ID


def active(grant: InsightGrant | None, now: datetime) -> bool:
    return bool(grant and grant.key_digest and grant.expires_at and utc(grant.expires_at) > now)


def digest(key: str) -> str:
    return hashlib.sha256(key.encode("ascii")).hexdigest()


async def get_status(user_id: UUID, db: AsyncSession) -> tuple[bool, datetime | None]:
    if not available(user_id):
        return False, None
    user = (
        await db.execute(select(User.is_active, User.pin_hash).where(User.id == user_id))
    ).one_or_none()
    if user is None or not user.is_active:
        return False, None
    grant = await db.get(InsightGrant, user_id)
    valid = (
        grant
        and active(grant, datetime.now(UTC))
        and grant.pin_version is not None
        and hmac.compare_digest(grant.pin_version, digest(user.pin_hash))
    )
    return True, grant.expires_at if valid and grant else None


async def _lock_active_user(user_id: UUID, db: AsyncSession) -> str:
    if not available(user_id):
        raise AppException(
            404, "INSIGHTS_NOT_AVAILABLE", "Financial insights pilot is not available."
        )
    row = (
        await db.execute(
            select(User.pin_hash)
            .where(User.id == user_id, User.is_active.is_(True))
            .with_for_update()
        )
    ).scalar_one_or_none()
    if row is None:
        raise AppException(
            404, "INSIGHTS_NOT_AVAILABLE", "Financial insights pilot is not available."
        )
    return row


async def issue(user_id: UUID, pin: str, db: AsyncSession) -> tuple[str, datetime]:
    # Lock the User row even before the first grant exists; serializes rotation,
    # revocation and the PIN counter across all API workers.
    pin_hash = await _lock_active_user(user_id, db)
    grant = await db.get(InsightGrant, user_id)
    if grant is None:
        grant = InsightGrant(user_id=user_id, failed_attempts=0)
        db.add(grant)
    now = datetime.now(UTC)
    if grant.blocked_until and utc(grant.blocked_until) > now:
        raise AppException(
            429, "INSIGHTS_PIN_LOCKED", "Too many attempts. Try again in 15 minutes."
        )
    if grant.blocked_until:
        grant.blocked_until = None
        grant.failed_attempts = 0
    if not await run_in_threadpool(verify_pin, pin, pin_hash):
        grant.failed_attempts += 1
        if grant.failed_attempts >= 5:
            grant.blocked_until = now + PIN_LOCKOUT
        # Persist failed attempts even though the route returns a denial.
        await db.commit()
        raise AppException(403, "INSIGHTS_PIN_INVALID", "Incorrect security PIN.")
    key = "csi_" + secrets.token_urlsafe(32)
    expiry = now + GRANT_LIFETIME
    grant.key_digest = digest(key)
    grant.pin_version = digest(pin_hash)
    grant.issued_at = now
    grant.expires_at = expiry
    grant.failed_attempts = 0
    grant.blocked_until = None
    await db.commit()
    return key, expiry


async def revoke(user_id: UUID, db: AsyncSession) -> None:
    # Even with the allowlist disabled, an owner can invalidate their own grant.
    current = (
        await db.execute(select(User.id).where(User.id == user_id).with_for_update())
    ).scalar_one_or_none()
    if current is None:
        return
    grant = await db.get(InsightGrant, user_id)
    if grant is not None:
        grant.key_digest = None
        grant.pin_version = None
        grant.issued_at = None
        grant.expires_at = None
        await db.commit()


async def authenticate(key: str, db: AsyncSession) -> UUID | None:
    owner = settings.INSIGHTS_PILOT_USER_ID
    if owner is None or not KEY_FORMAT.fullmatch(key):
        return None
    row = (
        await db.execute(
            select(InsightGrant, User.pin_hash)
            .join(User, User.id == InsightGrant.user_id)
            .where(InsightGrant.user_id == owner, User.is_active.is_(True))
        )
    ).one_or_none()
    if row is None:
        return None
    grant, pin_hash = row
    if (
        not active(grant, datetime.now(UTC))
        or grant.key_digest is None
        or grant.pin_version is None
    ):
        return None
    if not hmac.compare_digest(grant.pin_version, digest(pin_hash)):
        return None
    return owner if hmac.compare_digest(grant.key_digest, digest(key)) else None

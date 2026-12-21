"""Users module — business logic.

Business rules enforced here:
- All operations are scoped to the authenticated user_id from JWT.
- email must be unique across all users — 409 on conflict.
- Account deletion is soft: personal data is anonymised (GDPR-style scrub),
  financial records are preserved. The user cannot log in after deletion.
- PIN and phone are never returned in any response.
"""

import contextlib
import time
import uuid
from typing import Any

import httpx
import redis.asyncio as aioredis
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppException
from app.modules.auth.models import User, UserDeviceToken
from app.modules.users.photos import normalize_photo
from app.modules.users.schemas import (
    BugReportRequest,
    DeviceTokenRegisterRequest,
    DeviceTokenRemoveRequest,
    KYCVerifyRequest,
    UserUpdateRequest,
)

# Matches the prefix defined in auth/service.py
_REFRESH_TOKEN_REDIS_PREFIX = "refresh:"


async def get_current_user(
    user_id: uuid.UUID,
    db: AsyncSession,
) -> User:
    """Return the authenticated user's profile."""
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if user is None:
        raise AppException(
            status_code=404,
            error_code="USER_NOT_FOUND",
            message="User not found",
        )
    return user


async def recover_photo(user: User, photo: str, db: AsyncSession) -> None:
    # A concurrent replacement or removal must win over a stale device or Redis.
    await db.execute(
        update(User)
        .where(User.id == user.id, User.avatar_url.is_(None))
        .values(avatar_url=photo)
        .execution_options(synchronize_session=False)
    )
    await db.refresh(user, ["avatar_url"])


async def recover_redis_photo(user: User, redis: aioredis.Redis, db: AsyncSession) -> None:
    if user.avatar_url is not None:
        return
    key = f"user_avatar:{user.id}"
    try:
        raw = await redis.get(key)
        if not raw:
            return
        photo = await normalize_photo(raw.decode() if isinstance(raw, bytes) else raw)
    except (aioredis.RedisError, OSError, UnicodeError, AppException):
        # Old builds also stored device paths and placeholder URLs.
        return
    await recover_photo(user, photo, db)
    # Keep the legacy copy until the durable write succeeds.
    await db.commit()
    with contextlib.suppress(aioredis.RedisError, OSError):
        await redis.delete(key)


async def update_current_user(
    user_id: uuid.UUID,
    payload: UserUpdateRequest,
    db: AsyncSession,
) -> User:
    """Update mutable profile fields (full_name, email, currency).

    phone and pin_hash are immutable via this endpoint.
    email uniqueness is enforced by a DB constraint — surfaces as 409.
    """
    user = await get_current_user(user_id, db)

    if "avatar_url" in payload.model_fields_set:
        if payload.avatar_owner_id is not None and payload.avatar_owner_id != user_id:
            raise AppException(
                status_code=409,
                error_code="ACCOUNT_CHANGED",
                message="Sign in to the same account.",
            )
        if payload.avatar_if_missing:
            if user.avatar_url is None and payload.avatar_url:
                await recover_photo(user, await normalize_photo(payload.avatar_url), db)
        else:
            user.avatar_url = await normalize_photo(payload.avatar_url or "")

    if payload.full_name is not None:
        user.full_name = payload.full_name
    if payload.currency is not None:
        user.currency = payload.currency
    if payload.email is not None:
        user.email = payload.email
    if payload.is_premium is not None:
        user.is_premium = payload.is_premium

    try:
        await db.flush()
    except IntegrityError as e:
        raise AppException(
            status_code=409,
            error_code="EMAIL_ALREADY_IN_USE",
            message="This email address is already associated with another account.",
            field="email",
        ) from e

    return user


async def delete_current_user(
    user_id: uuid.UUID,
    db: AsyncSession,
    redis: aioredis.Redis,
) -> None:
    """Permanently delete the user account and all associated data.

    This performs a database hard-delete. All associated records in child
    tables (financial accounts, transactions, categories, budgets) will
    be automatically deleted via cascade.

    All refresh tokens are invalidated in Redis immediately.
    This is irreversible.
    """
    user = await get_current_user(user_id, db)
    await redis.delete(f"user_avatar:{user_id}")
    await db.delete(user)
    await db.flush()

    # Revoke all active refresh tokens so no new access tokens can be issued
    pattern = f"{_REFRESH_TOKEN_REDIS_PREFIX}{user_id}:*"
    async for key in redis.scan_iter(match=pattern, count=100):
        await redis.delete(key)


async def verify_user_kyc(
    user_id: uuid.UUID,
    payload: KYCVerifyRequest,
    db: AsyncSession,
) -> User:
    """Verify user identity with Ghana Card using Smile ID enhanced KYC.

    If the name and DOB match official registry data, user is upgraded to verified.
    """
    from app.core.config import settings
    from app.core.smile_id import generate_smile_id_signature

    user = await get_current_user(user_id, db)

    if user.kyc_verified:
        return user

    # Prevent duplicate Ghana Card linking
    stmt = select(User).where(User.ghana_card == payload.ghana_card_number, User.id != user_id)
    result = await db.execute(stmt)
    existing_user_with_card = result.scalars().first()
    if existing_user_with_card:
        raise AppException(
            status_code=400,
            error_code="GHANA_CARD_ALREADY_LINKED",
            message="This Ghana Card is already verified on another account.",
        )

    partner_id = settings.SMILE_ID_PARTNER_ID
    api_key = settings.SMILE_ID_API_KEY
    env = settings.SMILE_ID_ENV

    if not partner_id or not api_key:
        raise AppException(
            status_code=400,
            error_code="KYC_CONFIG_ERROR",
            message="Smile ID integration is not configured. Please contact support.",
        )

    base_url = (
        "https://api.smileidentity.com/v1"
        if env != "sandbox"
        else "https://sandbox.smileidentity.com/v1"
    )
    timestamp = str(int(time.time() * 1000))
    signature = generate_smile_id_signature(api_key, partner_id, timestamp)

    smile_payload = {
        "partner_id": partner_id,
        "timestamp": timestamp,
        "signature": signature,
        "country": "GH",
        "id_type": "GHANA_CARD",
        "id_number": payload.ghana_card_number,
        "first_name": payload.full_name.split(" ")[0],
        "last_name": (
            payload.full_name.split(" ")[-1] if len(payload.full_name.split(" ")) > 1 else ""
        ),
        "dob": payload.dob,
        "partner_params": {
            "user_id": str(user_id),
            "job_id": f"kyc_{int(time.time())}",
            "job_type": 5,
        },
    }

    async with httpx.AsyncClient() as client:
        try:
            response = await client.post(
                f"{base_url}/id_verification", json=smile_payload, timeout=15.0
            )
            res_json: dict[str, Any] = response.json()
        except Exception as e:
            raise AppException(
                status_code=504,
                error_code="KYC_GATEWAY_TIMEOUT",
                message="NIA verification gateway timed out. Please try again later.",
            ) from e

    # Smile ID returns 1012 for "Enhanced KYC successfully validated"
    # (Some sandbox integrations return 1011 depending on test flow)
    result_code = res_json.get("ResultCode")
    if response.status_code != 200 or str(result_code) not in ["1012", "1011"]:
        raise AppException(
            status_code=400,
            error_code="KYC_VERIFICATION_FAILED",
            message=res_json.get(
                "ResultText", "Identity verification failed. Please check your card number."
            ),
        )

    actions = res_json.get("Actions", {})
    dob_match = actions.get("Verify_DOB") in ["Passed", "Matched"]
    name_match = actions.get("Verify_Name") in ["Passed", "Matched"]

    if not dob_match or not name_match:
        raise AppException(
            status_code=400,
            error_code="KYC_DETAILS_MISMATCH",
            message="Details do not match the official Ghana Card registry record.",
        )

    user.kyc_verified = True
    user.ghana_card = payload.ghana_card_number
    if not user.full_name:
        user.full_name = payload.full_name

    await db.flush()
    return user


async def _send_discord_bug_alert(
    user_phone: str,
    user_name: str,
    title: str,
    description: str,
    device_info: dict[str, Any] | None,
    issue_url: str | None,
) -> None:
    """Post bug report details to the designated Discord bugs channel or general channel."""
    import httpx

    from app.core.config import settings

    webhook_url = settings.DISCORD_BUGS_WEBHOOK_URL or settings.DISCORD_WEBHOOK_URL
    if not webhook_url:
        return

    diag_lines = []
    if device_info:
        for k, v in device_info.items():
            diag_lines.append(f"{k}: {v}")
    diag_str = "\n".join(diag_lines) if diag_lines else "None provided."

    fields: list[dict[str, Any]] = [
        {"name": "📞 User Phone", "value": f"`{user_phone}`", "inline": True},
        {"name": "👤 User Name", "value": user_name, "inline": True},
        {"name": "📝 Bug Description", "value": description, "inline": False},
        {"name": "⚙️ Device Info", "value": f"```\n{diag_str}\n```", "inline": False},
    ]

    if issue_url:
        fields.append(
            {
                "name": "🌐 GitHub Issue",
                "value": f"[View GitHub Issue]({issue_url})",
                "inline": False,
            }
        )

    embed: dict[str, Any] = {
        "title": f"🐛 CediSmart Bug Report: {title}",
        "description": "A user has manually reported a bug from Settings.",
        "color": 15548997,  # Orange/Red color decimal
        "fields": fields,
    }

    payload = {"username": "CediSmart Bug Reporter", "embeds": [embed]}

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            await client.post(webhook_url, json=payload)
    except Exception as e:
        import logging

        logging.getLogger(__name__).error("Failed to notify Discord of user bug: %s", str(e))


async def report_user_bug(
    user_id: uuid.UUID,
    payload: BugReportRequest,
    db: AsyncSession,
) -> dict[str, Any]:
    """Submit a user bug report to GitHub and log alerts on Discord."""
    import logging

    import httpx

    from app.core.config import settings

    logger = logging.getLogger(__name__)
    user = await get_current_user(user_id, db)

    # Format the issue body nicely in Markdown
    device_info_str = ""
    if payload.device_info:
        device_info_str = "\n".join(f"- **{k}**: {v}" for k, v in payload.device_info.items())
    else:
        device_info_str = "None provided"

    body = f"""### Bug Description
{payload.description}

### Reporter Details
- **User ID**: {user.id}
- **Name**: {user.full_name or 'N/A'}
- **Phone**: {user.phone}
- **Email**: {user.email or 'N/A'}

### Device Information
{device_info_str}

### Environment
- **Environment**: {settings.ENVIRONMENT}
"""

    token = settings.GITHUB_ACCESS_TOKEN
    repo = settings.GITHUB_REPO

    issue_number = None
    issue_url = None
    status = "logged_locally"

    if not token:
        logger.warning(
            "GITHUB_ACCESS_TOKEN is not configured. Logging bug report locally.\n"
            "Title: %s\nBody:\n%s",
            payload.title,
            body,
        )
    else:
        # GitHub issues API endpoint
        url = f"https://api.github.com/repos/{repo}/issues"
        headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "User-Agent": "CediSmart-API",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        json_data = {
            "title": payload.title,
            "body": body,
        }

        try:
            async with httpx.AsyncClient() as client:
                response = await client.post(url, headers=headers, json=json_data, timeout=10.0)
                if response.status_code == 201:
                    data = response.json()
                    issue_number = data.get("number")
                    issue_url = data.get("html_url")
                    status = "submitted"
                else:
                    logger.error(
                        "GitHub API returned error status %d: %s. Logging report locally.\n"
                        "Title: %s\nBody:\n%s",
                        response.status_code,
                        response.text,
                        payload.title,
                        body,
                    )
        except Exception as e:
            logger.error(
                "Failed to connect to GitHub API: %s. Logging report locally.\n"
                "Title: %s\nBody:\n%s",
                str(e),
                payload.title,
                body,
            )

    # Post notification to Discord (e.g. #bugs channel)
    await _send_discord_bug_alert(
        user_phone=user.phone,
        user_name=user.full_name or "N/A",
        title=payload.title,
        description=payload.description,
        device_info=payload.device_info,
        issue_url=issue_url,
    )

    return {
        "issue_number": issue_number,
        "issue_url": issue_url,
        "status": status,
    }


async def register_device_token(
    user_id: uuid.UUID,
    payload: DeviceTokenRegisterRequest,
    db: AsyncSession,
) -> None:
    """Register a new device push token for the user, or update if it exists.

    If the token is already registered to a different user, we re-associate it with
    the current user.
    """
    result = await db.execute(select(UserDeviceToken).where(UserDeviceToken.token == payload.token))
    existing_token = result.scalar_one_or_none()

    if existing_token:
        existing_token.user_id = user_id
        existing_token.device_name = payload.device_name
        existing_token.platform = payload.platform
        existing_token.is_active = True
    else:
        new_token = UserDeviceToken(
            user_id=user_id,
            token=payload.token,
            device_name=payload.device_name,
            platform=payload.platform,
            is_active=True,
        )
        db.add(new_token)


async def remove_device_token(
    user_id: uuid.UUID,
    payload: DeviceTokenRemoveRequest,
    db: AsyncSession,
) -> None:
    """Deregister/remove a device push token from the user (e.g. on logout)."""
    result = await db.execute(
        select(UserDeviceToken).where(
            UserDeviceToken.token == payload.token,
            UserDeviceToken.user_id == user_id,
        )
    )
    existing_token = result.scalar_one_or_none()

    if existing_token:
        await db.delete(existing_token)

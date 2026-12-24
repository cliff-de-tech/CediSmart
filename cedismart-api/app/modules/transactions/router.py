"""Transactions module — API router.

All endpoints live under ``/api/v1/transactions`` (prefix set in ``main.py``).
Only the SMS webhook accepts a session-bound SMS credential in place of an access token.

IMPORTANT: ``GET /summary`` is declared before ``GET /{id}`` so FastAPI does
not try to parse the literal string "summary" as a UUID.
"""

import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated

import redis.asyncio as aioredis
from fastapi import APIRouter, Depends, Query
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError  # type: ignore[import-untyped]
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.dependencies import CurrentUser
from app.core.exceptions import AppException
from app.core.redis import get_redis
from app.core.security import decode_token
from app.modules.auth.models import User
from app.modules.auth.service import REFRESH_TOKEN_REDIS_PREFIX
from app.modules.transactions import service
from app.modules.transactions.schemas import (
    BulkCreateRequest,
    BulkCreateResponse,
    PaginationMeta,
    SMSParseRequest,
    SMSParseResponse,
    SMSWebhookRequest,
    TransactionCreateRequest,
    TransactionListResponse,
    TransactionResponse,
    TransactionSummaryResponse,
    TransactionUpdateRequest,
)

router = APIRouter()

DBSession = Annotated[AsyncSession, Depends(get_db)]
RedisConn = Annotated[aioredis.Redis, Depends(get_redis)]


# ---------------------------------------------------------------------------
# GET /summary  — must be declared BEFORE /{id}
# ---------------------------------------------------------------------------


@router.get(
    "/summary",
    response_model=TransactionSummaryResponse,
    status_code=200,
    summary="Current month income/expense summary",
)
async def get_summary(
    user_id: CurrentUser,
    db: DBSession,
    redis: RedisConn,
) -> TransactionSummaryResponse:
    """Return income, expense, and net for the current month with
    month-over-month percentage changes. Cached for 5 minutes.
    """
    result = await service.get_summary(user_id=user_id, db=db, redis=redis)
    return TransactionSummaryResponse(**result)


# ---------------------------------------------------------------------------
# GET /
# ---------------------------------------------------------------------------


@router.get(
    "/",
    response_model=TransactionListResponse,
    status_code=200,
    summary="List transactions (paginated + filtered)",
)
async def list_transactions(
    user_id: CurrentUser,
    db: DBSession,
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    start_date: date | None = Query(None),
    end_date: date | None = Query(None),
    category_id: uuid.UUID | None = Query(None),
    account_id: uuid.UUID | None = Query(None),
    transaction_type: str | None = Query(None, pattern="^(income|expense|transfer)$"),
    search: str | None = Query(None, max_length=100),
    min_amount: Decimal | None = Query(None, ge=0, max_digits=14, decimal_places=2),
    max_amount: Decimal | None = Query(None, ge=0, max_digits=14, decimal_places=2),
    client_id: uuid.UUID | None = Query(None),
) -> TransactionListResponse:
    """Return a paginated list of transactions ordered by date descending.

    Supports filtering by date range, amount range, category, account, transaction type, and search text.
    Soft-deleted transactions are never returned.
    """
    transactions, total = await service.list_transactions(
        user_id=user_id,
        db=db,
        page=page,
        per_page=per_page,
        start_date=start_date,
        end_date=end_date,
        category_id=category_id,
        account_id=account_id,
        transaction_type=transaction_type,
        search=search,
        min_amount=min_amount,
        max_amount=max_amount,
        client_id=client_id,
    )
    return TransactionListResponse(
        data=[TransactionResponse.model_validate(t) for t in transactions],
        pagination=PaginationMeta(page=page, per_page=per_page, total=total),
    )


# ---------------------------------------------------------------------------
# POST /
# ---------------------------------------------------------------------------


@router.post(
    "/",
    response_model=TransactionResponse,
    status_code=201,
    summary="Create a transaction",
)
async def create_transaction(
    body: TransactionCreateRequest,
    user_id: CurrentUser,
    db: DBSession,
    redis: RedisConn,
) -> TransactionResponse:
    """Create an income, expense, or transfer transaction.

    ``amount`` must be positive. Direction is determined by ``transaction_type``.
    ``transaction_date`` is user-provided and may be in the past.
    Supply ``client_id`` (UUID) for offline sync deduplication.
    """
    tx = await service.create_transaction(
        user_id=user_id,
        payload=body,
        db=db,
        redis=redis,
    )
    return TransactionResponse.model_validate(tx)


# ---------------------------------------------------------------------------
# POST /bulk
# ---------------------------------------------------------------------------


@router.post(
    "/bulk",
    response_model=BulkCreateResponse,
    status_code=200,
    summary="Bulk create transactions (offline sync)",
)
async def bulk_create_transactions(
    body: BulkCreateRequest,
    user_id: CurrentUser,
    db: DBSession,
    redis: RedisConn,
) -> BulkCreateResponse:
    """Idempotent bulk create for offline sync (max 100 per call).

    Each item must include a ``client_id``. Transactions whose ``client_id``
    already exists for this user are silently skipped. Per-item errors
    (invalid account, inaccessible category) are collected and returned
    without aborting the whole batch.
    """
    result = await service.bulk_create_transactions(
        user_id=user_id,
        payload=body,
        db=db,
        redis=redis,
    )
    return BulkCreateResponse(**result)


# ---------------------------------------------------------------------------
# GET /{id}
# ---------------------------------------------------------------------------


@router.get(
    "/{transaction_id}",
    response_model=TransactionResponse,
    status_code=200,
    summary="Get transaction detail",
)
async def get_transaction(
    transaction_id: uuid.UUID,
    user_id: CurrentUser,
    db: DBSession,
) -> TransactionResponse:
    """Return a single transaction.

    Returns 404 for both missing and unowned transactions.
    """
    tx = await service.get_transaction(
        transaction_id=transaction_id,
        user_id=user_id,
        db=db,
    )
    return TransactionResponse.model_validate(tx)


# ---------------------------------------------------------------------------
# PATCH /{id}
# ---------------------------------------------------------------------------


@router.patch(
    "/{transaction_id}",
    response_model=TransactionResponse,
    status_code=200,
    summary="Update a transaction",
)
async def update_transaction(
    transaction_id: uuid.UUID,
    body: TransactionUpdateRequest,
    user_id: CurrentUser,
    db: DBSession,
    redis: RedisConn,
) -> TransactionResponse:
    """Partial update — only provided fields are changed.

    ``account_id`` cannot be changed after creation (excluded from schema).
    Invalidates the summary cache.
    """
    tx = await service.update_transaction(
        transaction_id=transaction_id,
        user_id=user_id,
        payload=body,
        db=db,
        redis=redis,
    )
    return TransactionResponse.model_validate(tx)


# ---------------------------------------------------------------------------
# DELETE /{id}
# ---------------------------------------------------------------------------


@router.delete(
    "/{transaction_id}",
    status_code=204,
    summary="Soft-delete a transaction",
)
async def delete_transaction(
    transaction_id: uuid.UUID,
    user_id: CurrentUser,
    db: DBSession,
    redis: RedisConn,
) -> None:
    """Soft-delete a transaction (sets ``is_deleted=True``).

    Financial records are never hard-deleted. The record remains in the
    database but is excluded from all queries and balance calculations.
    """
    await service.delete_transaction(
        transaction_id=transaction_id,
        user_id=user_id,
        db=db,
        redis=redis,
    )


# ---------------------------------------------------------------------------
# POST /parse-sms
# ---------------------------------------------------------------------------


@router.post(
    "/parse-sms",
    response_model=SMSParseResponse,
    status_code=200,
    summary="Parse raw SMS transaction alerts using Gemini AI",
)
async def parse_sms(
    payload: SMSParseRequest,
    user_id: CurrentUser,
    db: DBSession,
) -> SMSParseResponse:
    """Parse a raw transactional SMS (e.g. from MTN MoMo or Telecel Cash) using
    the Gemini AI assistant, resolving the transaction type, amount, category,
    and description details.
    """
    res = await service.parse_sms_with_gemini(
        sms_content=payload.sms,
        db=db,
        user_id=user_id,
    )
    return SMSParseResponse(**res)


async def sms_user(
    credentials: Annotated[HTTPAuthorizationCredentials, Depends(HTTPBearer())],
    redis: RedisConn,
) -> uuid.UUID:
    """Accept ordinary access tokens for Shortcuts and scoped tokens for Android."""
    invalid = AppException(
        status_code=401, error_code="INVALID_TOKEN", message="Invalid or expired token"
    )
    try:
        payload = decode_token(credentials.credentials)
        user_id = uuid.UUID(str(payload.get("sub")))
    except (JWTError, ValueError) as exc:
        raise invalid from exc
    if payload.get("type") == "access":
        return user_id
    session = payload.get("jti")
    if (
        payload.get("type") == "sms"
        and isinstance(session, str)
        and await redis.exists(f"{REFRESH_TOKEN_REDIS_PREFIX}{user_id}:{session}")
    ):
        return user_id
    raise invalid


@router.post(
    "/sms-webhook",
    response_model=TransactionResponse,
    status_code=201,
    summary="Webhook endpoint to parse and log SMS transaction alerts in the background",
)
async def sms_webhook(
    payload: SMSWebhookRequest,
    user_id: Annotated[uuid.UUID, Depends(sms_user)],
    db: DBSession,
    redis: RedisConn,
) -> TransactionResponse:
    """Parse incoming SMS payload from Android or iOS Shortcuts automation,
    log the transaction under the corresponding wallet, and adjust
    ledger balance automatically.
    """
    user = await db.scalar(select(User).where(User.id == user_id))
    if not user or not user.has_premium_access:
        raise AppException(
            status_code=403,
            error_code="PREMIUM_REQUIRED",
            message="Auto-syncing Mobile Money SMS transactions is a premium feature. Please upgrade to Pro.",
        )
    tx = await service.parse_and_log_sms(
        user_id=user_id,
        phone=payload.phone,
        sender=payload.sender,
        sms_text=payload.message_body,
        received_at=payload.received_at,
        db=db,
        redis=redis,
    )
    return TransactionResponse.model_validate(tx)

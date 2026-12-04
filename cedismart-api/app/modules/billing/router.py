import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.dependencies import CurrentUser
from app.core.exceptions import AppException
from app.modules.auth.models import User
from app.modules.billing.schemas import PaymentInitializeRequest, PaymentInitializeResponse
from app.modules.billing.service import BillingService
from app.modules.users.schemas import UserResponse

router = APIRouter()
DBSession = Annotated[AsyncSession, Depends(get_db)]


async def _get_user(user_id: uuid.UUID, db: AsyncSession) -> User:
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if user is None:
        raise AppException(
            status_code=401, error_code="USER_NOT_FOUND", message="User session not found."
        )
    return user


@router.post(
    "/start-trial",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    summary="Start user's 7-day free trial of CediSmart Pro",
)
async def start_trial(user_id: CurrentUser, db: DBSession) -> UserResponse:
    user = await _get_user(user_id, db)
    if user.trial_started_at is not None:
        raise AppException(
            status_code=400,
            error_code="TRIAL_ALREADY_USED",
            message="You have already redeemed or started your free trial.",
        )
    user.trial_started_at = datetime.now(UTC)
    await db.commit()
    return UserResponse.model_validate(user)


@router.post(
    "/cancel",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    summary="Cancel active subscription or opt-out of the free trial",
)
async def cancel_subscription(user_id: CurrentUser, db: DBSession) -> UserResponse:
    user = await _get_user(user_id, db)

    # 1. If in active trial, opt-out by setting start date to past
    if user.is_trial_active:
        from datetime import timedelta

        user.trial_started_at = datetime.now(UTC) - timedelta(days=10)

    # 2. If paid premium member, clear premium fields
    if user.is_premium:
        user.is_premium = False
        user.premium_expires_at = None

    await db.commit()
    return UserResponse.model_validate(user)


@router.post(
    "/initialize",
    response_model=PaymentInitializeResponse,
    status_code=status.HTTP_200_OK,
    summary="Initialize Paystack transaction for premium upgrade",
)
async def initialize_payment(
    body: PaymentInitializeRequest, user_id: CurrentUser, db: DBSession
) -> PaymentInitializeResponse:
    user = await _get_user(user_id, db)
    # Generate default email from phone as Paystack requires email field
    email = f"{user.phone.replace('+', '')}@cedismart.com"

    res = await BillingService.initialize_payment(
        user_id=user_id, email=email, plan=body.plan, db=db
    )
    return PaymentInitializeResponse(
        authorization_url=res["authorization_url"], reference=res["reference"]
    )


@router.post(
    "/paystack-webhook",
    status_code=status.HTTP_200_OK,
    summary="Handle Paystack billing webhook events",
)
async def paystack_webhook(
    request: Request, db: DBSession, x_paystack_signature: Annotated[str | None, Header()] = None
) -> dict[str, str]:
    body_bytes = await request.body()

    if not x_paystack_signature or not BillingService.verify_webhook_signature(
        x_paystack_signature, body_bytes
    ):
        raise AppException(
            status_code=401,
            error_code="INVALID_WEBHOOK_SIGNATURE",
            message="Signature verification failed.",
        )

    try:
        payload = await request.json()
    except Exception:
        # Fallback if body bytes are form encoded or raw
        payload = {}

    event = payload.get("event")

    if event == "charge.success":
        data = payload.get("data", {})
        reference = data.get("reference")
        metadata = data.get("metadata", {})
        user_id_str = metadata.get("user_id")
        plan = metadata.get("plan")

        if user_id_str and plan:
            await BillingService.process_payment_success(
                user_id_str=user_id_str, plan=plan, reference=reference, db=db
            )

    return {"status": "processed"}

import hmac
import json
import re
from datetime import UTC

import pytest
from httpx import AsyncClient, MockTransport, Request, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.auth.models import User
from app.modules.billing import service as billing_service
from tests.conftest import make_auth_headers


@pytest.mark.asyncio
@pytest.mark.parametrize("key", ["sk_test_localfixture", "sk_live_localfixture"])
async def test_initialize_payment(client: AsyncClient, make_user, monkeypatch, key: str) -> None:
    user = await make_user(phone="+233241234567", is_premium=False)
    headers = make_auth_headers(user.id)
    references: set[str] = set()

    def paystack(request: Request) -> Response:
        assert request.url == "https://api.paystack.co/transaction/initialize"
        assert request.headers["authorization"] == f"Bearer {key}"
        payload = json.loads(request.content)
        assert payload["amount"] == 1500
        assert payload["currency"] == "GHS"
        reference = payload["reference"]
        assert re.fullmatch(r"cedi-[a-f0-9]{32}", reference)
        assert reference not in references
        references.add(reference)
        return Response(
            200,
            json={
                "data": {
                    "authorization_url": "https://checkout.paystack.com/example",
                    "reference": reference,
                }
            },
        )

    def payment_http_client(**_kwargs: object) -> AsyncClient:
        return AsyncClient(transport=MockTransport(paystack))

    monkeypatch.setattr(billing_service.settings, "PAYSTACK_SECRET_KEY", key)
    monkeypatch.setattr(billing_service.httpx, "AsyncClient", payment_http_client)
    for _ in range(2):
        resp = await client.post(
            "/api/v1/billing/initialize", json={"plan": "pro"}, headers=headers
        )
        assert resp.status_code == 200
        assert resp.json()["authorization_url"] == "https://checkout.paystack.com/example"
        assert resp.json()["reference"] in references
    assert len(references) == 2


@pytest.mark.asyncio
@pytest.mark.parametrize("key", ["", "dummy", "pk_test_localfixture", "sk_test_"])
async def test_initialize_without_secret_fails_closed(
    client: AsyncClient, make_user, monkeypatch, key: str
) -> None:
    user = await make_user()
    monkeypatch.setattr(billing_service.settings, "PAYSTACK_SECRET_KEY", key)
    resp = await client.post(
        "/api/v1/billing/initialize", json={"plan": "pro"}, headers=make_auth_headers(user.id)
    )
    assert resp.status_code == 503
    assert resp.json()["error"]["code"] == "PAYMENT_GATEWAY_NOT_CONFIGURED"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("key", "signature"),
    [("sk_test_localfixture", None), ("sk_test_localfixture", "invalid"), ("", "0" * 128)],
)
async def test_webhook_requires_valid_signature(
    client: AsyncClient, monkeypatch, key: str, signature: str | None
) -> None:
    monkeypatch.setattr(billing_service.settings, "PAYSTACK_SECRET_KEY", key)
    headers = {"x-paystack-signature": signature} if signature is not None else {}
    resp = await client.post(
        "/api/v1/billing/paystack-webhook", json={"event": "ping"}, headers=headers
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "INVALID_WEBHOOK_SIGNATURE"


@pytest.mark.asyncio
async def test_mock_checkout_is_not_served(client: AsyncClient) -> None:
    response = await client.get("/api/v1/billing/mock-checkout")
    assert response.status_code == 404


@pytest.mark.asyncio
async def test_paystack_webhook_success(
    client: AsyncClient, make_user, db_session: AsyncSession, monkeypatch
) -> None:
    user = await make_user(phone="+233241112222", is_premium=False)
    assert user.is_premium is False

    payload = {
        "event": "charge.success",
        "data": {
            "reference": "cedi-123456",
            "metadata": {"user_id": str(user.id), "plan": "pro"},
        },
    }

    key = "sk_test_localfixture"
    monkeypatch.setattr(billing_service.settings, "PAYSTACK_SECRET_KEY", key)
    body = json.dumps(payload).encode()
    signature = hmac.digest(key.encode(), body, "sha512").hex()
    resp = await client.post(
        "/api/v1/billing/paystack-webhook",
        content=body,
        headers={"content-type": "application/json", "x-paystack-signature": signature},
    )
    assert resp.status_code == 200
    assert resp.json() == {"status": "processed"}

    # Verify is_premium is True in DB
    result = await db_session.execute(select(User).where(User.id == user.id))
    user_db = result.scalar_one()
    assert user_db.is_premium is True


@pytest.mark.asyncio
async def test_start_trial(client: AsyncClient, make_user) -> None:
    user = await make_user(is_premium=False)
    headers = make_auth_headers(user.id)

    # Initialize request
    resp = await client.post("/api/v1/billing/start-trial", headers=headers)
    assert resp.status_code == 200
    body = resp.json()
    assert body["is_trial_active"] is True
    assert body["trial_days_remaining"] == 7
    assert body["has_premium_access"] is True

    # Duplicate call
    resp_dup = await client.post("/api/v1/billing/start-trial", headers=headers)
    assert resp_dup.status_code == 400
    assert resp_dup.json()["error"]["code"] == "TRIAL_ALREADY_USED"


@pytest.mark.asyncio
async def test_trial_countdown_progression(
    client: AsyncClient, make_user, db_session: AsyncSession
) -> None:
    from datetime import datetime, timedelta

    user = await make_user(is_premium=False, phone="+233201119999")
    headers = make_auth_headers(user.id)

    # Start trial 2 days ago
    result = await db_session.execute(select(User).where(User.id == user.id))
    db_user = result.scalar_one()
    db_user.trial_started_at = datetime.now(UTC) - timedelta(days=2, hours=3)
    await db_session.commit()

    resp = await client.get("/api/v1/users/me", headers=headers)
    assert resp.status_code == 200
    body = resp.json()
    assert body["is_trial_active"] is True
    assert body["trial_days_remaining"] == 5

    # Simulate 7.5 days passed (trial expired)
    db_user.trial_started_at = datetime.now(UTC) - timedelta(days=7, hours=12)
    await db_session.commit()

    resp_expired = await client.get("/api/v1/users/me", headers=headers)
    assert resp_expired.status_code == 200
    body_expired = resp_expired.json()
    assert body_expired["is_trial_active"] is False
    assert body_expired["trial_days_remaining"] == 0


@pytest.mark.asyncio
async def test_cancel_trial_and_premium(client: AsyncClient, make_user, db_session) -> None:
    # 1. Test cancel trial
    user = await make_user(is_premium=False)
    headers = make_auth_headers(user.id)
    await client.post("/api/v1/billing/start-trial", headers=headers)

    resp = await client.post("/api/v1/billing/cancel", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["is_trial_active"] is False
    assert resp.json()["has_premium_access"] is False

    # 2. Test cancel paid premium
    user_paid = await make_user(is_premium=True, phone="+233207777777")
    headers_paid = make_auth_headers(user_paid.id)

    resp_paid = await client.post("/api/v1/billing/cancel", headers=headers_paid)
    assert resp_paid.status_code == 200
    assert resp_paid.json()["is_premium"] is False
    assert resp_paid.json()["has_premium_access"] is False

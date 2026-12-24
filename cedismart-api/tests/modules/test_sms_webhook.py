from datetime import UTC

from httpx import AsyncClient

from tests.conftest import assert_error_response, make_auth_headers


async def _setup_momo(client: AsyncClient, make_user) -> tuple:
    user = await make_user(is_premium=True)
    headers = make_auth_headers(user.id)

    # Create a mobile money account with the target phone number
    account_resp = await client.post(
        "/api/v1/accounts/",
        json={
            "name": "MTN Wallet",
            "account_type": "mobile_money",
            "provider": "MTN MoMo",
            "account_number": "0241234567",
            "opening_balance": "100.00",
        },
        headers=headers,
    )
    assert account_resp.status_code == 201

    return user, account_resp.json()["id"], headers


async def test_sms_webhook_income(client: AsyncClient, make_user) -> None:
    _, account_id, headers = await _setup_momo(client, make_user)

    body = (
        "You have received GHS 50.00 from Kojo Mensah (0241234567). "
        "Your new balance is GHS 150.00. Transaction ID: 194827189."
    )
    resp = await client.post(
        "/api/v1/transactions/sms-webhook",
        json={"sender": "MobileMoney", "message_body": body, "phone": "0241234567"},
        headers=headers,
    )
    assert resp.status_code == 201
    res = resp.json()
    assert res["amount"] == "50.0"
    assert res["transaction_type"] == "income"
    assert res["account"]["id"] == account_id

    # The original Android build reads its linked number from the accounts list.
    wallets = await client.get("/api/v1/accounts/", headers=headers)
    assert wallets.json()[0]["account_number"] == "0241234567"

    # Verify duplicate prevention (409)
    resp_dup = await client.post(
        "/api/v1/transactions/sms-webhook",
        json={"sender": "MobileMoney", "message_body": body, "phone": "0241234567"},
        headers=headers,
    )
    assert resp_dup.status_code == 409


async def test_sms_webhook_expense_with_fee(client: AsyncClient, make_user) -> None:
    _, account_id, headers = await _setup_momo(client, make_user)

    body = (
        "You have transferred GHS 20.00 to Kofi Owusu (0244112233). "
        "Fee charged: GHS 0.20. Your new balance is GHS 79.80. "
        "Transaction ID: 194827190."
    )
    resp = await client.post(
        "/api/v1/transactions/sms-webhook",
        json={"sender": "MTNMoMo", "message_body": body, "phone": "0241234567"},
        headers=headers,
    )
    assert resp.status_code == 201
    res = resp.json()
    assert res["amount"] == "20.0"
    assert res["transaction_type"] == "expense"

    # Verify balance reconciliation:
    # Starting opening balance: 100.00
    # SMS says new balance is: 79.80
    # SMS transaction is: 20.00 + 0.20 fee = 20.20
    # Calculated balance is: 100.00 - 20.20 = 79.80
    # Verification of reconciliation: Let's fetch account balance
    acc_resp = await client.get(f"/api/v1/accounts/{account_id}", headers=headers)
    assert acc_resp.status_code == 200
    assert acc_resp.json()["balance"] == "79.80"


async def test_sms_webhook_not_found(client: AsyncClient, make_user) -> None:
    # Test webhook with a phone number that has no linked account
    user = await make_user(is_premium=True)
    headers = make_auth_headers(user.id)

    body = (
        "You have received GHS 50.00 from Kojo Mensah (0241234567). "
        "Your new balance is GHS 150.00. Transaction ID: 194827189."
    )
    resp = await client.post(
        "/api/v1/transactions/sms-webhook",
        json={"sender": "MobileMoney", "message_body": body, "phone": "0249999999"},
        headers=headers,
    )
    assert resp.status_code == 404


async def test_sms_webhook_premium_required(client: AsyncClient, make_user, db_session) -> None:
    from datetime import datetime, timedelta

    # Create an expired user (created 10 days ago, is_premium=False)
    user = await make_user(is_premium=False)
    user.created_at = datetime.now(UTC) - timedelta(days=10)
    db_session.add(user)
    await db_session.flush()

    headers = make_auth_headers(user.id)
    body = (
        "You have received GHS 50.00 from Kojo Mensah (0241234567). "
        "Your new balance is GHS 150.00. Transaction ID: 194827189."
    )
    resp = await client.post(
        "/api/v1/transactions/sms-webhook",
        json={"sender": "MobileMoney", "message_body": body, "phone": "0241234567"},
        headers=headers,
    )
    assert_error_response(resp, 403, "PREMIUM_REQUIRED")


async def test_sms_session_scope_logout_and_zero_balance(
    client: AsyncClient, make_user, fake_redis
) -> None:
    from app.modules.auth.service import _issue_tokens, logout

    user, account_id, headers = await _setup_momo(client, make_user)
    session = await _issue_tokens(user.id, fake_redis)
    resp = await client.post(
        "/api/v1/auth/sms-token", json={"refresh_token": session["refresh_token"]}
    )
    assert resp.status_code == 200
    sms_headers = {"Authorization": "Bearer " + resp.json()["sms_token"]}
    assert (await client.get("/api/v1/accounts/", headers=sms_headers)).status_code == 401
    payload = {
        "sender": "MTN-MoMo",
        "message_body": "Sent GHS 4.00 to Kojo. Fee: GHS 0.10. Balance: GHS 0.00. Transaction ID: 000198.",
    }
    url = "/api/v1/transactions/sms-webhook"
    assert (await client.post(url, json=payload, headers=sms_headers)).status_code == 201
    assert (await client.post(url, json=payload, headers=sms_headers)).status_code == 409
    account = await client.get(f"/api/v1/accounts/{account_id}", headers=headers)
    assert account.json()["balance"] == "0.00"
    await logout(user.id, session["refresh_token"], fake_redis)
    assert (await client.post(url, json=payload, headers=sms_headers)).status_code == 401


async def test_sms_routes_by_provider_and_rejects_ambiguous_wallet(
    client: AsyncClient, make_user
) -> None:
    _, mtn, headers = await _setup_momo(client, make_user)
    url = "/api/v1/transactions/sms-webhook"
    for number in ("+233 27 123 4567", "0277654321"):
        wallet = await client.post(
            "/api/v1/accounts/",
            headers=headers,
            json={
                "name": number,
                "account_number": number,
                "account_type": "mobile_money",
                "provider": "AirtelTigo Money",
            },
        )
        assert wallet.status_code == 201
        data = {
            "phone": "0241234567",
            "sender": "AT Money",
            "message_body": "Received GHS 20.00 from Adjoa. Transaction ID: 000018.",
        }
        result = await client.post(url, headers=headers, json=data)
        if number.startswith("+"):
            assert result.status_code == 201
            assert result.json()["account"]["id"] == wallet.json()["id"]
            first = wallet.json()["id"]
        else:
            assert result.status_code == 404
            data.update(phone="0271234567", message_body="Sent GHS 1.00 to Ama. Txn ID: 018.")
            result = await client.post(url, headers=headers, json=data)
            assert result.status_code == 201
            assert result.json()["account"]["id"] == first
    assert (await client.get(f"/api/v1/accounts/{mtn}", headers=headers)).json()[
        "balance"
    ] == "100.00"


async def test_sms_ignores_untrusted_and_non_transaction_messages(
    client: AsyncClient, make_user
) -> None:
    _, _, headers = await _setup_momo(client, make_user)
    body = "Received GHS 50 from Kofi. Transaction ID: 15545."
    for sender, text in [
        ("FakeMobileMoney", body),
        ("MobileMoney", "OTP 1234. " + body),
        ("MobileMoney", "Win GHS 20.00 today!"),
        ("MobileMoney", "Failed. " + body),
    ]:
        resp = await client.post(
            "/api/v1/transactions/sms-webhook",
            headers=headers,
            json={"sender": sender, "message_body": text},
        )
        assert_error_response(resp, 422, "UNRECOGNIZED_SMS")


async def test_late_confirmation_keeps_date_and_does_not_rewind_newer_activity(
    client: AsyncClient, make_user
) -> None:
    _, _, headers = await _setup_momo(client, make_user)
    path = "/api/v1/transactions/sms-webhook"
    body = {
        "sender": "MobileMoney",
        "message_body": "You have received GHS 50.00 from Kojo Mensah (0241234567). Your new balance is GHS 150.00. Transaction ID: 194827189.",
    }
    assert (await client.post(path, json=body, headers=headers)).status_code == 201
    late = {
        "sender": "MobileMoney",
        "received_at": "2025-01-02T22:03:00Z",
        "message_body": "You have transferred GHS 20.00 to Kofi Owusu (0244112233). Fee charged: GHS 0.20. Your new balance is GHS 79.80. Transaction ID: 194827190.",
    }
    receipt = await client.post(path, json=late, headers=headers)
    assert receipt.status_code == 201, receipt.text
    assert receipt.json()["transaction_date"] == "2025-01-02"
    assert (await client.post(path, json=late, headers=headers)).status_code == 409
    wallets = await client.get("/api/v1/accounts/", headers=headers)
    assert float(wallets.json()[0]["balance"]) == 129.8

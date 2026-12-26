"""Personal MCP pilot tests using dummy profiles and recorded transactions."""

from datetime import UTC, date, datetime, timedelta

from httpx import ASGITransport, AsyncClient

from app.core.config import settings
from app.core.security import hash_pin
from app.main import create_app
from app.modules.accounts.models import FinancialAccount
from app.modules.budgets.models import Budget
from app.modules.categories.models import Category
from app.modules.insights.models import InsightGrant
from app.modules.transactions.models import Transaction
from tests.conftest import TestSessionLocal, make_auth_headers

BASE = "/api/v1/insights"
MCP = "/integrations/mcp"


async def issue(client, user):
    response = await client.post(
        f"{BASE}/grant",
        headers=make_auth_headers(user.id),
        json={"pin": "123456", "consent": True},
    )
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    return response.json()["key"]


async def test_disabled_and_wrong_profile(client, make_user, monkeypatch):
    user = await make_user()
    other = await make_user(phone="+233203456789")
    monkeypatch.setattr(settings, "INSIGHTS_PILOT_USER_ID", None)
    status = await client.get(f"{BASE}/status", headers=make_auth_headers(user.id))
    assert status.json() == {
        "available": False,
        "grant_active": False,
        "expires_at": None,
        "scopes": [],
    }
    result = await client.post(
        f"{BASE}/grant",
        headers=make_auth_headers(user.id),
        json={"pin": "123456", "consent": True},
    )
    assert result.status_code == 404
    monkeypatch.setattr(settings, "INSIGHTS_PILOT_USER_ID", user.id)
    result = await client.post(
        f"{BASE}/grant",
        headers=make_auth_headers(other.id),
        json={"pin": "123456", "consent": True},
    )
    assert result.status_code == 404


async def test_consent_pin_rotation_and_revoke(client, make_user, db_session, monkeypatch):
    user = await make_user()
    monkeypatch.setattr(settings, "INSIGHTS_PILOT_USER_ID", user.id)
    headers = make_auth_headers(user.id)
    for body in (
        {"pin": "123456", "consent": False},
        {"pin": "123456", "consent": True, "user_id": str(user.id)},
    ):
        response = await client.post(f"{BASE}/grant", headers=headers, json=body)
        assert response.status_code == 422
    r = await client.post(f"{BASE}/grant", headers=headers, json={"pin": "111111", "consent": True})
    assert r.status_code == 403
    first = await issue(client, user)
    grant = await db_session.get(InsightGrant, user.id)
    assert grant and grant.key_digest != first and grant.key_digest is not None
    assert len(grant.key_digest) == 64
    second = await issue(client, user)
    assert second != first
    status = await client.get(f"{BASE}/status", headers=headers)
    assert status.json()["grant_active"] is True
    assert "key" not in status.json()
    r = await client.delete(f"{BASE}/grant", headers=headers)
    assert r.status_code == 204
    status = await client.get(f"{BASE}/status", headers=headers)
    assert status.json()["grant_active"] is False


async def test_pin_failure_is_persisted(client, make_user, monkeypatch):
    user = await make_user()
    monkeypatch.setattr(settings, "INSIGHTS_PILOT_USER_ID", user.id)
    headers = make_auth_headers(user.id)
    for _ in range(5):
        r = await client.post(
            f"{BASE}/grant", headers=headers, json={"pin": "111111", "consent": True}
        )
        assert r.status_code == 403
    r = await client.post(f"{BASE}/grant", headers=headers, json={"pin": "123456", "consent": True})
    assert r.status_code == 429


async def test_gateway_actual_reports_and_isolation(client, make_user, db_session, monkeypatch):
    own = await make_user()
    other = await make_user(phone="+233203456789")
    monkeypatch.setattr(settings, "INSIGHTS_PILOT_USER_ID", own.id)
    monkeypatch.setattr(
        "app.modules.insights.gateway.get_session_factory", lambda: TestSessionLocal
    )
    for user, amount, note in [(own, 40, "OWN_PRIVATE_TEXT"), (other, 9999, "OTHER_PRIVATE_TEXT")]:
        acc = FinancialAccount(user_id=user.id, name=note, account_type="cash")
        cat = Category(
            user_id=user.id,
            name="Food" if user.id == own.id else "PRIVATE_OTHER_CATEGORY",
            category_type="expense",
        )
        db_session.add_all([acc, cat])
        await db_session.flush()
        db_session.add(
            Transaction(
                user_id=user.id,
                account_id=acc.id,
                category_id=cat.id,
                amount=amount,
                transaction_type="expense",
                description=note,
                notes=note,
                transaction_date=date(2026, 12, 2),
            )
        )
        db_session.add(
            Budget(
                user_id=user.id,
                category_id=cat.id,
                amount=10000 if user.id == other.id else 100,
                budget_year=2026,
                budget_month=12,
            )
        )
    key = await issue(client, own)

    pilot = create_app()
    mcp = pilot.state.insights_mcp
    async with (
        mcp.session_manager.run(),
        AsyncClient(transport=ASGITransport(app=pilot), base_url="http://test") as ac,
    ):

        def headers(token):
            return {
                "Authorization": f"Bearer {token}",
                "Accept": "application/json, text/event-stream",
                "MCP-Protocol-Version": "2025-11-25",
            }

        async def rpc(method, params=None, token=key):
            return await ac.post(
                MCP,
                headers=headers(token),
                json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
            )

        for wrong in (
            "",
            make_auth_headers(own.id)["Authorization"].split(" ")[1],
            "csi_" + "X" * 43,
        ):
            assert (await rpc("tools/list", token=wrong)).status_code == 401
        init = await rpc(
            "initialize",
            {
                "protocolVersion": "2025-11-25",
                "capabilities": {},
                "clientInfo": {"name": "test", "version": "1"},
            },
        )
        assert init.status_code == 200
        ls = await rpc("tools/list")
        assert ls.status_code == 200
        assert ls.headers["cache-control"] == "no-store"
        tools = ls.json()["result"]["tools"]
        assert {t["name"] for t in tools} == {
            "monthly_summary",
            "spending_categories",
            "budget_progress",
            "monthly_trends",
        }
        for t in tools:
            assert t["annotations"]["readOnlyHint"] is True
            assert "user_id" not in t["inputSchema"]["properties"]
            assert "ctx" not in t["inputSchema"]["properties"]
        for name, args in [
            ("monthly_summary", {"year": 2026, "month": 12}),
            ("spending_categories", {"year": 2026, "month": 12}),
            ("budget_progress", {"year": 2026, "month": 12}),
            ("monthly_trends", {"end_year": 2026, "end_month": 12, "months": 1}),
        ]:
            res = await rpc("tools/call", {"name": name, "arguments": args})
            assert res.status_code == 200
            result = res.json()["result"]
            assert not result.get("isError", False), result
            data = result["structuredContent"]
            assert "9999" not in str(data)
            assert "PRIVATE" not in str(data)
            assert str(own.id) not in str(data)
            assert "40.00" in str(data)
            if name == "budget_progress":
                assert data["budgets"][0]["remaining"] == "60.00"
        missing = await rpc(
            "tools/call", {"name": "monthly_summary", "arguments": {"year": 2026, "month": 1}}
        )
        assert missing.json()["result"]["structuredContent"]["recorded"] is False
        invalid = await rpc(
            "tools/call", {"name": "monthly_summary", "arguments": {"year": 2026, "month": 13}}
        )
        assert invalid.json()["result"]["isError"] is True
        write = await rpc("tools/call", {"name": "transfer_money", "arguments": {}})
        assert write.json()["result"]["isError"] is True
        # Pilot grant cannot be used as a normal app JWT.
        assert (await client.get("/api/v1/users/me", headers=headers(key))).status_code == 401
        new_key = await issue(client, own)
        assert (await rpc("tools/list")).status_code == 401
        assert (await rpc("tools/list", token=new_key)).status_code == 200
        grant = await db_session.get(InsightGrant, own.id)
        grant.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        await db_session.commit()
        assert (await rpc("tools/list", token=new_key)).status_code == 401
        next_key = await issue(client, own)
        await client.delete(f"{BASE}/grant", headers=make_auth_headers(own.id))
        assert (await rpc("tools/list", token=next_key)).status_code == 401
        changed_pin_key = await issue(client, own)
        own.pin_hash = hash_pin("654321")
        await db_session.commit()
        assert (await rpc("tools/list", token=changed_pin_key)).status_code == 401
        own.pin_hash = hash_pin("123456")
        await db_session.commit()
        final_key = await issue(client, own)
        own.is_active = False
        await db_session.commit()
        assert (await rpc("tools/list", token=final_key)).status_code == 401
        monkeypatch.setattr(settings, "INSIGHTS_PILOT_USER_ID", None)
        assert (await rpc("tools/list", token=final_key)).status_code == 404

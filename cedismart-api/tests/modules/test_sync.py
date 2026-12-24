import pytest

from tests.conftest import make_auth_headers

pytestmark = pytest.mark.asyncio


async def test_history_is_scoped_and_merge_is_idempotent(client, make_user):
    a, b = await make_user(), await make_user(phone="+233201234563")
    ha, hb = make_auth_headers(a.id), make_auth_headers(b.id)
    url = "/api/v1/sync/chats"
    assert (await client.get(url)).status_code in [401, 403]
    data = {"owner": str(a.id), "messages": [{"id": "1", "role": "user", "content": "Hi"}]}
    endpoint = url + "/sess_1"
    assert (await client.put(endpoint, json=data, headers=hb)).status_code == 403
    assert (await client.put(endpoint, json=data, headers=ha)).status_code == 200
    assert (await client.get(url, headers=hb)).json()["threads"] == []
    assert (await client.put(endpoint, json={**data, "pinned": True}, headers=ha)).json()["pinned"]
    second = {
        "owner": str(a.id),
        "messages": [
            {"id": "2", "role": "model", "content": 'Hello [PROPOSED_TRANSACTION: {"amount":42}]'}
        ],
    }
    await client.put(endpoint, json=second, headers=ha)
    merged = (await client.put(endpoint, json=data, headers=ha)).json()
    assert [m["content"] for m in merged["messages"]] == ["Hi", "Hello"]
    assert merged["pinned"]
    assert (await client.get("/api/v1/sync/changes", headers=ha)).json()["chats"]
    assert (
        await client.put(endpoint, json={"owner": str(a.id), "deleted": True}, headers=ha)
    ).json()["messages"] == []
    assert (await client.put(endpoint, json=data, headers=ha)).json()["deleted"]
    data["messages"][0]["image_base64"] = "private"
    assert (await client.put(endpoint, json=data, headers=ha)).status_code == 422


async def test_ledger_cursor_changes_only_for_owner(client, make_user):
    a, b = await make_user(), await make_user(phone="+233201234563")
    ha, hb = make_auth_headers(a.id), make_auth_headers(b.id)
    path = "/api/v1/sync/changes"
    before = (await client.get(path, headers=ha)).json()
    r = await client.post(
        "/api/v1/accounts/",
        headers=ha,
        json={"name": "Wallet", "account_type": "cash", "opening_balance": "5.00"},
    )
    assert r.status_code == 201, r.text
    after = (await client.get(path, headers=ha)).json()
    assert before["ledger"] != after["ledger"]
    assert after["chats"] == ""
    assert (await client.get(path, headers=hb)).json()["ledger"] == ""

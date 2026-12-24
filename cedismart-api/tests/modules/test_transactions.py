"""Transactions module integration tests."""

import uuid

from httpx import AsyncClient

from tests.conftest import assert_error_response, make_auth_headers


async def _setup(client: AsyncClient, make_user, *, phone: str = "+233201234567") -> tuple:
    """Create a user, account, and category; return (user, account_id, category_id, headers)."""
    user = await make_user(phone=phone)
    headers = make_auth_headers(user.id)

    account_resp = await client.post(
        "/api/v1/accounts/",
        json={"name": "Cash Wallet", "account_type": "cash", "opening_balance": "1000.00"},
        headers=headers,
    )
    assert account_resp.status_code == 201

    cat_resp = await client.post(
        "/api/v1/categories/",
        json={"name": "Transport", "icon": "bus", "color": "#123456", "category_type": "expense"},
        headers=headers,
    )
    assert cat_resp.status_code == 201

    return user, account_resp.json()["id"], cat_resp.json()["id"], headers


def _tx_payload(account_id: str, category_id: str, **overrides) -> dict:
    return {
        "account_id": account_id,
        "category_id": category_id,
        "amount": "150.00",
        "transaction_type": "expense",
        "description": "Trotro fare",
        "transaction_date": "2026-04-01",
        **overrides,
    }


# ---------------------------------------------------------------------------
# POST /
# ---------------------------------------------------------------------------


async def test_create_transaction(client: AsyncClient, make_user) -> None:
    _, account_id, category_id, headers = await _setup(client, make_user)

    resp = await client.post(
        "/api/v1/transactions/",
        json=_tx_payload(account_id, category_id),
        headers=headers,
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["transaction_type"] == "expense"


async def test_create_transaction_negative_amount(client: AsyncClient, make_user) -> None:
    _, account_id, category_id, headers = await _setup(client, make_user)

    resp = await client.post(
        "/api/v1/transactions/",
        json=_tx_payload(account_id, category_id, amount="-50.00"),
        headers=headers,
    )
    assert resp.status_code == 422


# ---------------------------------------------------------------------------
# GET /
# ---------------------------------------------------------------------------


async def test_list_transactions(client: AsyncClient, make_user) -> None:
    _, account_id, category_id, headers = await _setup(client, make_user)

    await client.post(
        "/api/v1/transactions/",
        json=_tx_payload(account_id, category_id),
        headers=headers,
    )

    resp = await client.get("/api/v1/transactions/", headers=headers)
    assert resp.status_code == 200
    body = resp.json()
    assert body["pagination"]["total"] == 1
    assert len(body["data"]) == 1


async def test_list_history_filters_search_and_paginates_before_limit(
    client: AsyncClient, make_user
) -> None:
    _, account_id, category_id, headers = await _setup(client, make_user)
    bank = await client.post(
        "/api/v1/accounts/",
        json={"name": "Special bank", "account_type": "bank", "opening_balance": "1000.00"},
        headers=headers,
    )
    assert bank.status_code == 201
    bank_id = bank.json()["id"]
    ids = []
    for overrides in [
        {
            "account_id": bank_id,
            "amount": "12.50",
            "description": "Old fare",
            "transaction_date": "2026-03-01",
        },
        {
            "account_id": bank_id,
            "amount": "15.00",
            "description": "Old meal",
            "transaction_date": "2026-03-02",
        },
        {"amount": "200.00", "description": "Newest", "transaction_date": "2026-04-02"},
    ]:
        created = await client.post(
            "/api/v1/transactions/",
            json=_tx_payload(account_id, category_id) | overrides,
            headers=headers,
        )
        assert created.status_code == 201
        ids.append(created.json()["id"])

    # Newest row is outside the filters: the older records must still be on page 1.
    for page, expected in [(1, ids[1]), (2, ids[0])]:
        resp = await client.get(
            "/api/v1/transactions/",
            params={
                "start_date": "2026-03-01",
                "end_date": "2026-03-02",
                "min_amount": "12.50",
                "max_amount": "15",
                "category_id": category_id,
                "account_id": bank_id,
                "transaction_type": "expense",
                "search": "special bank",
                "page": page,
                "per_page": 1,
            },
            headers=headers,
        )
        assert resp.status_code == 200
        assert resp.json()["pagination"]["total"] == 2
        assert [tx["id"] for tx in resp.json()["data"]] == [expected]

    amount = await client.get("/api/v1/transactions/", params={"search": "12.50"}, headers=headers)
    assert amount.status_code == 200
    assert [tx["id"] for tx in amount.json()["data"]] == [ids[0]]
    literal = await client.get("/api/v1/transactions/", params={"search": "%"}, headers=headers)
    assert literal.status_code == 200
    assert literal.json()["pagination"]["total"] == 0


async def test_history_invalid_ranges_are_rejected(client: AsyncClient, make_user) -> None:
    _, _, _, headers = await _setup(client, make_user)
    for params in [
        {"start_date": "2026-04-02", "end_date": "2026-04-01"},
        {"min_amount": "100", "max_amount": "10"},
        {"min_amount": "-1"},
        {"min_amount": "1.001"},
    ]:
        response = await client.get("/api/v1/transactions/", params=params, headers=headers)
        assert response.status_code == 422, response.text


async def test_history_search_is_profile_scoped_and_excludes_deleted(
    client: AsyncClient, make_user
) -> None:
    _, account_id, category_id, headers = await _setup(client, make_user)
    other = await make_user(phone="+233245555555")
    created = await client.post(
        "/api/v1/transactions/",
        json=_tx_payload(account_id, category_id, description="Only my fare"),
        headers=headers,
    )
    assert created.status_code == 201
    response = await client.get(
        "/api/v1/transactions/",
        params={"search": "Only my fare"},
        headers=make_auth_headers(other.id),
    )
    assert response.status_code == 200
    assert response.json()["pagination"]["total"] == 0
    await client.delete(f"/api/v1/transactions/{created.json()['id']}", headers=headers)
    response = await client.get(
        "/api/v1/transactions/", params={"search": "Only my fare"}, headers=headers
    )
    assert response.status_code == 200
    assert response.json()["pagination"]["total"] == 0


# ---------------------------------------------------------------------------
# GET /{id}
# ---------------------------------------------------------------------------


async def test_get_transaction(client: AsyncClient, make_user) -> None:
    _, account_id, category_id, headers = await _setup(client, make_user)

    created = await client.post(
        "/api/v1/transactions/",
        json=_tx_payload(account_id, category_id),
        headers=headers,
    )
    tx_id = created.json()["id"]

    resp = await client.get(f"/api/v1/transactions/{tx_id}", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["id"] == tx_id


async def test_get_transaction_not_found(client: AsyncClient, make_user) -> None:
    _, _, _, headers = await _setup(client, make_user)

    resp = await client.get(f"/api/v1/transactions/{uuid.uuid4()}", headers=headers)
    assert_error_response(resp, 404, "TRANSACTION_NOT_FOUND")


# ---------------------------------------------------------------------------
# PATCH /{id}
# ---------------------------------------------------------------------------


async def test_update_transaction(client: AsyncClient, make_user) -> None:
    _, account_id, category_id, headers = await _setup(client, make_user)

    created = await client.post(
        "/api/v1/transactions/",
        json=_tx_payload(account_id, category_id),
        headers=headers,
    )
    tx_id = created.json()["id"]

    resp = await client.patch(
        f"/api/v1/transactions/{tx_id}",
        json={"description": "Updated description"},
        headers=headers,
    )
    assert resp.status_code == 200
    assert resp.json()["description"] == "Updated description"


# ---------------------------------------------------------------------------
# DELETE /{id}  — soft delete
# ---------------------------------------------------------------------------


async def test_delete_transaction_soft_delete(client: AsyncClient, make_user) -> None:
    _, account_id, category_id, headers = await _setup(client, make_user)

    created = await client.post(
        "/api/v1/transactions/",
        json=_tx_payload(account_id, category_id),
        headers=headers,
    )
    tx_id = created.json()["id"]

    resp = await client.delete(f"/api/v1/transactions/{tx_id}", headers=headers)
    assert resp.status_code == 204

    # Soft-deleted: should not appear in list
    listing = await client.get("/api/v1/transactions/", headers=headers)
    assert listing.json()["pagination"]["total"] == 0


# ---------------------------------------------------------------------------
# POST /bulk
# ---------------------------------------------------------------------------


async def test_bulk_create_transactions(client: AsyncClient, make_user) -> None:
    _, account_id, category_id, headers = await _setup(client, make_user)

    client_id_1 = str(uuid.uuid4())
    client_id_2 = str(uuid.uuid4())

    resp = await client.post(
        "/api/v1/transactions/bulk",
        json={
            "transactions": [
                {**_tx_payload(account_id, category_id), "client_id": client_id_1},
                {
                    **_tx_payload(account_id, category_id, description="Taxi"),
                    "client_id": client_id_2,
                },
            ]
        },
        headers=headers,
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["created"] == 2
    assert body["skipped"] == 0


async def test_bulk_deduplication(client: AsyncClient, make_user) -> None:
    _, account_id, category_id, headers = await _setup(client, make_user)

    same_client_id = str(uuid.uuid4())
    payload = {
        "transactions": [
            {**_tx_payload(account_id, category_id), "client_id": same_client_id},
        ]
    }

    # First bulk call
    await client.post("/api/v1/transactions/bulk", json=payload, headers=headers)
    # Second call with same client_id — should skip
    resp = await client.post("/api/v1/transactions/bulk", json=payload, headers=headers)

    assert resp.status_code == 200
    body = resp.json()
    assert body["created"] == 0
    assert body["skipped"] == 1


# ---------------------------------------------------------------------------
# GET /summary
# ---------------------------------------------------------------------------


async def test_get_summary(client: AsyncClient, make_user) -> None:
    _, _, _, headers = await _setup(client, make_user)

    resp = await client.get("/api/v1/transactions/summary", headers=headers)
    assert resp.status_code == 200
    body = resp.json()
    assert "current_month" in body
    assert "current_month_vs_last" in body


# ---------------------------------------------------------------------------
# POST /parse-sms
# ---------------------------------------------------------------------------


async def test_parse_sms_income_fallback(client: AsyncClient, make_user) -> None:
    _, _, _, headers = await _setup(client, make_user)

    resp = await client.post(
        "/api/v1/transactions/parse-sms",
        json={"sms": "Payment received of GHS 150.00 from John Doe."},
        headers=headers,
    )
    assert resp.status_code == 200
    body = resp.json()
    assert float(body["amount"]) == 150.00
    assert body["transaction_type"] == "income"
    assert "John Doe" in body["description"]
    assert body["category_name"] is not None


async def test_parse_sms_expense_fallback(client: AsyncClient, make_user) -> None:
    _, _, _, headers = await _setup(client, make_user)

    resp = await client.post(
        "/api/v1/transactions/parse-sms",
        json={"sms": "You have sent GHS 45.00 to Telecel Bundle."},
        headers=headers,
    )
    assert resp.status_code == 200
    body = resp.json()
    assert float(body["amount"]) == 45.00
    assert body["transaction_type"] == "expense"
    assert body["description"] == "Telecel Bundle"


async def test_find_saved_transaction_by_client_id_is_exact_and_private(
    client: AsyncClient, make_user
) -> None:
    _, account_id, category_id, headers = await _setup(client, make_user)
    _, other_account, other_category, other_headers = await _setup(
        client, make_user, phone="+233245555555"
    )
    client_id = str(uuid.uuid4())
    first = await client.post(
        "/api/v1/transactions/",
        json=_tx_payload(account_id, category_id, client_id=client_id),
        headers=headers,
    )
    assert first.status_code == 201
    for aid, cid, auth in [
        (account_id, category_id, headers),
        (other_account, other_category, other_headers),
    ]:
        created = await client.post(
            "/api/v1/transactions/", json=_tx_payload(aid, cid), headers=auth
        )
        assert created.status_code == 201
    path = f"/api/v1/transactions/?client_id={client_id}&per_page=1"
    result = await client.get(path, headers=headers)
    assert result.status_code == 200
    assert result.json()["pagination"]["total"] == 1
    assert result.json()["data"][0]["id"] == first.json()["id"]
    other = await client.get(path, headers=other_headers)
    assert other.status_code == 200
    assert other.json()["data"] == []
    assert (
        await client.delete(f"/api/v1/transactions/{first.json()['id']}", headers=headers)
    ).status_code in (200, 204)
    assert (await client.get(path, headers=headers)).json()["data"] == []

"""Reports module integration tests."""

from datetime import date
from unittest.mock import AsyncMock, patch

from httpx import AsyncClient

from app.modules.accounts.models import FinancialAccount
from app.modules.categories.models import Category
from app.modules.transactions.models import Transaction
from tests.conftest import make_auth_headers

_MONTHLY_STUB = {
    "period": "2026-04",
    "total_income": "2000.00",
    "total_expense": "1200.00",
    "net": "800.00",
    "transaction_count": 5,
    "top_expense_category": None,
    "days_with_activity": 3,
}

_CATEGORIES_STUB = {
    "period": {"start": "2026-04-01", "end": "2026-04-30"},
    "total": "1200.00",
    "categories": [],
}

# ---------------------------------------------------------------------------
# GET /reports/monthly
# ---------------------------------------------------------------------------


async def test_monthly_report(client: AsyncClient, make_user) -> None:
    user = await make_user()
    headers = make_auth_headers(user.id)

    with patch(
        "app.modules.reports.service.get_monthly_report",
        new_callable=AsyncMock,
        return_value=_MONTHLY_STUB,
    ):
        resp = await client.get(
            "/api/v1/reports/monthly?year=2026&month=4",
            headers=headers,
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["total_income"] == "2000.00"
    assert body["total_expense"] == "1200.00"


async def test_monthly_report_missing_params(client: AsyncClient, make_user) -> None:
    user = await make_user()
    headers = make_auth_headers(user.id)

    resp = await client.get("/api/v1/reports/monthly", headers=headers)
    assert resp.status_code == 422


# ---------------------------------------------------------------------------
# GET /reports/categories
# ---------------------------------------------------------------------------


async def test_category_report(client: AsyncClient, make_user) -> None:
    user = await make_user()
    headers = make_auth_headers(user.id)

    with patch(
        "app.modules.reports.service.get_category_report",
        new_callable=AsyncMock,
        return_value=_CATEGORIES_STUB,
    ):
        resp = await client.get(
            "/api/v1/reports/categories?start_date=2026-04-01&end_date=2026-04-30",
            headers=headers,
        )

    assert resp.status_code == 200
    assert resp.json()["total"] == "1200.00"


# ---------------------------------------------------------------------------
# GET /reports/trends
# ---------------------------------------------------------------------------


async def test_trends_report(client: AsyncClient, make_user, db_session) -> None:
    user = await make_user()
    account = FinancialAccount(user_id=user.id, name="Wallet", account_type="cash")
    category = Category(user_id=user.id, name="Food", category_type="expense")
    db_session.add_all([account, category])
    await db_session.flush()
    for day, deleted in [
        (date(2025, 10, 31), False),
        (date(2025, 11, 1), False),
        (date(2025, 12, 2), True),
        (date(2026, 1, 31), False),
        (date(2026, 2, 1), False),
    ]:
        db_session.add(
            Transaction(
                user_id=user.id,
                account_id=account.id,
                category_id=category.id,
                transaction_type="expense",
                amount=12.70,
                transaction_date=day,
                is_deleted=deleted,
            )
        )
    await db_session.commit()
    resp = await client.get(
        "/api/v1/reports/trends?months=3&end_year=2026&end_month=1",
        headers=make_auth_headers(user.id),
    )
    assert resp.status_code == 200
    assert [(m["year"], m["month"], m["net"]) for m in resp.json()["months"]] == [
        (2025, 11, "-12.70"),
        (2025, 12, "0.00"),
        (2026, 1, "-12.70"),
    ]


async def test_trends_report_months_out_of_range(client: AsyncClient, make_user) -> None:
    user = await make_user()
    headers = make_auth_headers(user.id)

    resp = await client.get("/api/v1/reports/trends?months=13", headers=headers)
    assert resp.status_code == 422

"""Smart wallet category tests: categorization must not change financial facts."""

from datetime import date
from uuid import UUID

from app.modules.transactions.smart_category_classifier import identify
from tests.conftest import make_auth_headers
from tests.modules.test_sms_webhook import _setup_momo

ROOT = "/api/v1/transactions/smart-categories"


async def sync(client, headers, ref, description, amount="10.00", sender="MobileMoney"):
    sms = f"Payment of GHS {amount} made to {description}. Transaction ID: {ref}."
    response = await client.post(
        "/api/v1/transactions/sms-webhook",
        headers=headers,
        json={"sender": sender, "message_body": sms, "phone": "0241234567"},
    )
    return response


async def activity(client, headers):
    response = await client.get(f"{ROOT}/activity", headers=headers)
    assert response.status_code == 200
    return response.json()["items"]


async def edit(client, headers, tx, **body):
    return await client.patch(
        f"{ROOT}/{tx['id']}",
        headers=headers,
        json={"expected_category_id": tx["category_id"], **body},
    )


def test_conservative_patterns():
    assert identify("expense", "Paid to ECG").category.name == "Utilities"
    assert identify("expense", "Paid to NETFLIX").category.name == "Digital Subscriptions"
    assert identify("expense", "Transferred to Ama Mensah") is None
    assert identify("expense", "Sent to ECG Restaurant") is None
    assert identify("income", "Received from ECG") is None
    assert identify("expense", "Sent to Kojo", "Payment for ECG bill").category.name == "Utilities"


async def test_recognized_category_created_once_and_notices(client, make_user):
    _, account_id, headers = await _setup_momo(client, make_user)
    first = await sync(client, headers, "991001", "NETFLIX")
    assert first.status_code == 201
    assert first.json()["category"]["name"] == "Digital Subscriptions"
    second = await sync(client, headers, "991002", "Netflix")
    assert second.status_code == 201
    assert second.json()["category"]["id"] == first.json()["category"]["id"]
    duplicate = await sync(client, headers, "991001", "NETFLIX")
    assert duplicate.status_code == 409
    notices = await activity(client, headers)
    assert len(notices) == 2
    assert sum(n["created_category"] for n in notices) == 1
    assert all(n["status"] == "categorized" and n["can_undo"] for n in notices)
    assert all(n["initial_category_name"] == "Digital Subscriptions" for n in notices)
    assert "991001" not in str(notices)
    balance = await client.get(f"/api/v1/accounts/{account_id}", headers=headers)
    assert balance.json()["balance"] == "80.00"


async def test_unknown_remember_correction_is_profile_scoped(client, make_user):
    _, account_id, own = await _setup_momo(client, make_user)
    other_user = await make_user(phone="+233203456789", is_premium=True)
    other = make_auth_headers(other_user.id)
    acc = await client.post(
        "/api/v1/accounts/",
        headers=other,
        json={
            "name": "Separate Wallet",
            "account_type": "mobile_money",
            "provider": "MTN MoMo",
            "account_number": "0241234567",
            "opening_balance": "100.00",
        },
    )
    assert acc.status_code == 201
    assert (await sync(client, own, "992001", "Kojo Mensah (0241111111)")).status_code == 201
    item = (await activity(client, own))[0]
    assert item["status"] == "needs_review" and item["can_remember"]
    assert item["category_name"] == "Other Expense"
    denied = await edit(client, other, item, new_category_name="Private category")
    assert denied.status_code == 404
    invalid = await edit(client, own, item, new_category_name="Family Assistance", amount=90)
    assert invalid.status_code == 422
    reviewed = await edit(client, own, item, new_category_name="Family Assistance", remember=True)
    assert reviewed.status_code == 200
    assert reviewed.json()["category_name"] == "Family Assistance"
    assert reviewed.json()["amount"] == item["amount"]
    assert reviewed.json()["transaction_date"] == item["transaction_date"]
    assert reviewed.json()["initial_category_name"] == "Other Expense"
    stale = await edit(client, own, item, new_category_name="Changed")
    assert stale.status_code == 409
    learned = await sync(client, own, "992002", "Kojo Mensah (0241111111)", "5.00")
    assert learned.status_code == 201
    assert learned.json()["category"]["name"] == "Family Assistance"
    unrelated = await sync(client, own, "992003", "Kojo Mensah (0242222222)", "5.00")
    assert unrelated.status_code == 201
    assert unrelated.json()["category"]["name"] == "Other Expense"
    theirs = await sync(client, other, "992004", "Kojo Mensah (0241111111)")
    assert theirs.status_code == 201
    assert theirs.json()["category"]["name"] == "Other Expense"
    assert len(await activity(client, other)) == 1
    balance = await client.get(f"/api/v1/accounts/{account_id}", headers=own)
    assert balance.json()["balance"] == "80.00"


async def test_undo_preserves_balance_and_notices_support_legacy(client, make_user, db_session):
    from sqlalchemy import select

    from app.modules.categories.models import Category
    from app.modules.transactions.models import Transaction

    user, account_id, headers = await _setup_momo(client, make_user)
    synced = await sync(client, headers, "993001", "ECG", "15.00")
    assert synced.status_code == 201
    auto = (await activity(client, headers))[0]
    assert auto["status"] == "categorized"
    undone = await edit(client, headers, auto, undo=True)
    assert undone.status_code == 200
    assert undone.json()["status"] == "needs_review"
    assert undone.json()["category_name"] == "Other Expense"
    assert undone.json()["initial_category_name"] == "Utilities"
    same = await edit(client, headers, undone.json(), undo=True)
    assert same.status_code == 409
    cat = await db_session.scalar(
        select(Category).where(Category.id == UUID(undone.json()["category_id"]))
    )
    assert cat is not None

    tx = Transaction(
        user_id=user.id,
        account_id=UUID(account_id),
        category_id=cat.id,
        amount=2,
        transaction_type="expense",
        transaction_date=date(2026, 12, 1),
        description="Sent to old recipient",
        notes="Mobile money SMS | Ref: 993002",
    )
    manual = Transaction(
        user_id=user.id,
        account_id=UUID(account_id),
        category_id=cat.id,
        amount=3,
        transaction_type="expense",
        transaction_date=date(2026, 12, 1),
        description="Manual transaction",
    )
    db_session.add_all([tx, manual])
    await db_session.commit()
    items = await activity(client, headers)
    assert {item["id"] for item in items} == {auto["id"], str(tx.id)}
    legacy = next(item for item in items if item["is_legacy"])
    assert legacy["status"] == "needs_review"
    updated = await edit(client, headers, legacy, new_category_name="Household")
    assert updated.status_code == 200 and updated.json()["category_name"] == "Household"
    assert updated.json()["amount"] == legacy["amount"]
    balance = await client.get(f"/api/v1/accounts/{account_id}", headers=headers)
    assert balance.json()["balance"] == "80.00"
    page = await client.get(f"{ROOT}/activity?limit=1", headers=headers)
    assert len(page.json()["items"]) == 1 and page.json()["has_more"] is True

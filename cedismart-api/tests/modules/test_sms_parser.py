from app.modules.transactions.sms_parser import parse_sms


def test_parse_mtn_momo_received() -> None:
    body = (
        "You have received GHS 50.00 from Kojo Mensah (0241234567). "
        "Your new balance is GHS 124.50. Transaction ID: 194827189."
    )
    res = parse_sms("MobileMoney", body)
    assert res is not None
    assert res["amount"] == 50.00
    assert res["fee"] == 0.00
    assert res["transaction_type"] == "income"
    assert "Kojo Mensah" in res["description"]
    assert res["reference_id"] == "194827189"
    assert res["new_balance"] == 124.50


def test_parse_mtn_momo_sent() -> None:
    body = (
        "You have transferred GHS 20.00 to Kofi Owusu (0244112233). "
        "Fee charged: GHS 0.20. Your new balance is GHS 80.00. "
        "Transaction ID: 194827190."
    )
    res = parse_sms("MTNMoMo", body)
    assert res is not None
    assert res["amount"] == 20.00
    assert res["fee"] == 0.20
    assert res["transaction_type"] == "expense"
    assert "Kofi Owusu" in res["description"]
    assert res["reference_id"] == "194827190"
    assert res["new_balance"] == 80.00


def test_parse_mtn_momo_payment() -> None:
    body = (
        "Payment of GHS 15.00 made to ECG. "
        "Transaction Fee: GHS 0.15. Your new balance is GHS 65.00. "
        "Transaction ID: 194827191."
    )
    res = parse_sms("MobileMoney", body)
    assert res is not None
    assert res["amount"] == 15.00
    assert res["fee"] == 0.15
    assert res["transaction_type"] == "expense"
    assert "ECG" in res["description"]
    assert res["reference_id"] == "194827191"
    assert res["new_balance"] == 65.00


def test_parse_telecel_received() -> None:
    body = (
        "You have received GHS 100.00 from 0201234567. "
        "Current balance: GHS 150.00. Transaction ID: 123456"
    )
    res = parse_sms("TelecelCash", body)
    assert res is not None
    assert res["amount"] == 100.0
    assert res["fee"] == 0.0
    assert res["transaction_type"] == "income"
    assert "0201234567" in res["description"]
    assert res["reference_id"] == "123456"
    assert res["new_balance"] == 150.0


def test_parse_telecel_sent() -> None:
    body = (
        "You have transferred GHS 30.00 to 0207654321. "
        "Fee: GHS 0.30. Current balance: GHS 120.00. "
        "Transaction ID: 123457"
    )
    res = parse_sms("VodaCash", body)
    assert res is not None
    assert res["amount"] == 30.0
    assert res["fee"] == 0.30
    assert res["transaction_type"] == "expense"
    assert "0207654321" in res["description"]
    assert res["reference_id"] == "123457"
    assert res["new_balance"] == 120.0


def test_parse_tcash_received() -> None:
    body = (
        "You have received GHS 100.00 from 0201234567. "
        "Current balance: GHS 150.00. Transaction ID: 123456"
    )
    res = parse_sms("T-CASH", body)
    assert res is not None
    assert res["amount"] == 100.0
    assert res["fee"] == 0.0
    assert res["transaction_type"] == "income"
    assert "0201234567" in res["description"]
    assert res["reference_id"] == "123456"
    assert res["new_balance"] == 150.0


def test_parse_invalid_format() -> None:
    res = parse_sms("MobileMoney", "Hello World. This is a random text message.")
    assert res is None


def test_telecel_with_zero_padded_reference_and_grouped_amount() -> None:
    body = (
        "Payment made for GHS 1,010.50 to SHOP. Current Balance: GHS 27.86. "
        "Available Balance: GHS 27.86. Transaction ID: 0000123456. E-Levy: GHS 0.00."
    )
    for sender in ("T-CASH", "T Cash", "Telecel Cash", "VodaCash"):
        result = parse_sms(sender, body)
        assert result and result["transaction_type"] == "expense"
        assert result["amount"] == 1010.50
        assert result["new_balance"] == 27.86
        assert result["reference_id"] == "0000123456"


def test_unsupported_confirmation_cannot_set_a_balance() -> None:
    for body in (
        "You have received GHS 0.00. Transaction ID: 1234.",
        "You have received GHS 3.00. Transaction ID: 1234. Balance: GHS 1.234.",
        "You have received GHS 50.00. Balance: GHS 100.00.",
        "Your payment of GHS 5.00 is pending. Transaction ID: 1234.",
    ):
        assert parse_sms("ATMoney", body) is None


def test_parse_telecel_received_with_leading_id_and_security_footer() -> None:
    body = (
        "0000015778165755 Confirmed. You have received GHS1.00 from 233509713076 - "
        "HAGAR FRIMPONG on 2026-12-21 at 09:50:30. Your Telecel Cash balance is GHS1.78. "
        "Reference: T. Stay alert. Never share your PIN or OTP with anyone or click "
        "unknown links. Protect your personal information"
    )
    result = parse_sms("T-CASH", body)
    assert result is not None
    assert result["amount"] == 1.0
    assert result["fee"] == 0.0
    assert result["transaction_type"] == "income"
    assert result["reference_id"] == "0000015778165755"
    assert result["new_balance"] == 1.78
    assert result["description"] == "Received from 233509713076 - HAGAR FRIMPONG"


def test_security_footer_does_not_hide_a_real_one_time_code() -> None:
    body = "Your OTP is 123456. You have received GHS 5.00. Transaction ID: 987654. Stay alert."
    assert parse_sms("T-CASH", body) is None


def test_received_airtime_is_not_a_wallet_transaction() -> None:
    body = (
        "0000015737290909 confirmed from 555. You have received airtime of GHS7.00 "
        "from 233509713076 - HAGAR FRIMPONG on 2026-12-18 at 07:49:30."
    )
    assert parse_sms("T-CASH", body) is None

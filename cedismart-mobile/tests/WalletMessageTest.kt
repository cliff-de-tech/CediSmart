import com.cedismart.app.WalletMessage

fun main() {
    for (code in listOf(-1, 0, 401, 403, 408, 429, 500, 502, 503, 504)) check(WalletMessage.retryable(code))
    for (code in listOf(200, 201, 409, 422)) check(!WalletMessage.retryable(code))
    val receipt = "Payment received for GHS 150.00 from Kofi. Current Balance: GHS 1,240.50. Financial Transaction ID: 29481920192."
    for (sender in listOf("T-CASH", "T Cash", "MobileMoney", "MTN-MoMo", "TelecelCash", "VodaCash", "AT Money", "AirtelTigo Money")) {
        check(WalletMessage.accepts(sender, receipt))
        check(!WalletMessage.accepts(sender, "OTP 1234. $receipt"))
        check(!WalletMessage.accepts(sender, "Win GHS 20!"))
        check(!WalletMessage.accepts(sender, "Payment failed. $receipt"))
    }
    for (sender in listOf("MTN", "MTN ID", "Smart Loan", "MoMo Boost", "FakeMobileMoney", "ATMoney-Promo", "505")) {
        check(!WalletMessage.accepts(sender, receipt))
    }

    // Real Telecel Cash confirmation: numeric ID first, no "Transaction ID" label, security footer.
    val footer = "Stay alert. Never share your PIN or OTP with anyone or click unknown links. " +
        "Protect your personal information"
    val telecel = "0000015778165755 Confirmed. You have received GHS1.00 from 233509713076 - " +
        "HAGAR FRIMPONG on 2026-12-21 at 09:50:30. Your Telecel Cash balance is GHS1.78. " +
        "Reference: T. " + footer
    check(WalletMessage.accepts("T-CASH", telecel))
    // The footer must never hide a real one-time code or a received-airtime alert.
    check(!WalletMessage.accepts("T-CASH", "Your OTP is 123456. GHS 1.00 Transaction ID: 123456789012. " + footer))
    check(!WalletMessage.accepts("T-CASH", "0000015737290909 confirmed from 555. You have received " +
        "airtime of GHS7.00 from 233509713076 - HAGAR FRIMPONG on 2026-12-18 at 07:49:30."))
}

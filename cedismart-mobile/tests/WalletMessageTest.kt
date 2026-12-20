import com.cedismart.app.WalletMessage

fun main() {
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
}

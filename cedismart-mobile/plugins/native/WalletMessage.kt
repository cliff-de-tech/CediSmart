package com.cedismart.app

// Filter locally, before any part of the SMS is persisted or sent to the API.
object WalletMessage {
    private val senders = setOf("mobilemoney", "mtnmomo", "tcash", "telecelcash", "vodacash",
        "vodafonecash", "atmoney", "airteltigomoney")
    private val blocked = Regex("""\b(otp|one[ -]?time|verification code|security code|passcode|pin|failed|unsuccessful|pending|declined|cancelled|reversed|reversal|win|promo|bonus offer|eligible|loan|overdraft|received airtime)\b""")
    // Carriers append a generic fraud warning ("Never share your PIN or OTP..."). It must not make
    // a genuine confirmation look like a one-time-code message, so it is dropped before checking.
    private val footer = Regex("""\b(?:stay alert|never share your|do not share your|protect your personal)\b.*$""")
    private val money = Regex("""(ghs|ghc|gh₵|₵)\s*\d""")
    private val reference = Regex("""\b(transaction|txn|trans)\.?\s*id\b""")
    // Telecel Cash confirmations start with the numeric transaction ID instead of a label.
    private val leadingId = Regex("""^\s*\d{10,20}\b""")

    fun retryable(code: Int) = code <= 0 || code in 500..599 || code in 300..399 ||
        code in setOf(401, 403, 408, 425, 429)

    fun accepts(sender: String, body: String): Boolean {
        if (sender.lowercase().replace(Regex("""[\s-]"""), "") !in senders) return false
        val text = footer.replace(body.lowercase().replace(Regex("""\s+"""), " "), "").trim()
        return body.length <= 1000 && !blocked.containsMatchIn(text) &&
            money.containsMatchIn(text) && (reference.containsMatchIn(text) || leadingId.containsMatchIn(text))
    }
}

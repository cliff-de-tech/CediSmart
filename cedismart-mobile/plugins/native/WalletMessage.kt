package com.cedismart.app

// Filter locally, before any part of the SMS is persisted or sent to the API.
object WalletMessage {
    private val senders = setOf("mobilemoney", "mtnmomo", "tcash", "telecelcash", "vodacash",
        "vodafonecash", "atmoney", "airteltigomoney")
    private val blocked = Regex("""\b(otp|one[ -]?time|verification code|security code|passcode|pin|failed|unsuccessful|pending|declined|cancelled|reversed|reversal|win|promo|bonus offer|eligible|loan|overdraft)\b""")
    private val money = Regex("""(ghs|ghc|gh₵|₵)\s*\d""")
    private val reference = Regex("""\b(transaction|txn|trans)\.?\s*id\b""")

    fun accepts(sender: String, body: String): Boolean {
        if (sender.lowercase().replace(Regex("""[\s-]"""), "") !in senders) return false
        val text = body.lowercase().replace(Regex("""\s+"""), " ")
        return body.length <= 1000 && !blocked.containsMatchIn(text) &&
            money.containsMatchIn(text) && reference.containsMatchIn(text)
    }
}

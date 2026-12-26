"""Deterministic parsing for automatic wallet entries. Manual imports are separate."""

import re
from typing import Literal, NotRequired, TypedDict


class ParsedSMS(TypedDict):
    amount: float
    fee: float
    transaction_type: Literal["income", "expense"]
    description: str
    reference_id: str
    new_balance: float | None
    classification_purpose: NotRequired[str]
    party_number: NotRequired[str | None]


_SENDERS = {
    "mobilemoney": "mtn",
    "mtnmomo": "mtn",
    "tcash": "telecel",
    "telecelcash": "telecel",
    "vodacash": "telecel",
    "vodafonecash": "telecel",
    "atmoney": "at",
    "airteltigomoney": "at",
}
_PROVIDERS = {
    **_SENDERS,
    "mtn": "mtn",
    "telecel": "telecel",
    "vodafone": "telecel",
    "at": "at",
    "airteltigo": "at",
    "mtnmobilemoney": "mtn",
}


def wallet_network(name: str, *, sender: bool = False) -> str | None:
    key = re.sub(r"[\s-]", "", name.lower())
    return (_SENDERS if sender else _PROVIDERS).get(key)


_MONEY = r"(?:GHS|GHC|GH₵|₵)\s*((?:\d{1,3}(?:,\d{3})+|\d{1,12})(?:\.\d{1,2})?)(?!\d|[.,]\d)"
_ID = re.compile(
    r"\b(?:financial )?(?:transaction|txn|trans)\.?\s*id\s*[:#-]?\s*([a-z0-9-]{3,80})\b", re.I
)
_BALANCE = re.compile(r"\bbalance(?: is)?\s*:?\s*" + _MONEY, re.I)
_FEE = re.compile(r"\b(?:fee(?: charged)?|e-levy|charges?)\s*:?\s*" + _MONEY, re.I)
_ACTION = re.compile(
    r"\b(?P<action>payment received|received|cash[ -]?in|deposited|credited|"
    r"payment made|payment|cash[ -]?out|withdrawn|sent|transferred|paid|debited|purchased)"
    r"(?: made)?(?: for| of| with)?\s+" + _MONEY,
    re.I,
)
_REJECT = re.compile(
    r"\b(?:otp|one[ -]?time|verification code|security code|passcode|pin|failed|unsuccessful|"
    r"pending|declined|cancelled|reversed|reversal|win|promo|bonus offer|eligible|loan|overdraft|"
    r"received airtime)\b",
    re.I,
)


# Carriers append a generic fraud warning ("Never share your PIN or OTP..."). It must not make a
# genuine confirmation look like a one-time-code message, so it is dropped before any checks.
_FOOTER = re.compile(
    r"\b(?:stay alert|never share your|do not share your|protect your personal)\b.*$", re.I
)
# Telecel Cash confirmations start with the numeric transaction ID instead of a label.
_LEADING_ID = re.compile(r"^\s*(\d{10,20})\b")


def _number(value: str) -> float:
    return float(value.replace(",", ""))


def parse_sms(sender: str, body: str) -> ParsedSMS | None:
    text = _FOOTER.sub("", " ".join(body.split())).strip()
    if not wallet_network(sender, sender=True) or _REJECT.search(text):
        return None
    reference = _ID.search(text) or _LEADING_ID.match(text)
    action = _ACTION.search(text)
    if not reference or not action or not re.search(r"\d", reference[1]):
        return None

    amount = _number(action[2])
    balance = _BALANCE.search(text)
    # A malformed balance must not become a zero-balance reconciliation.
    if "balance" in text.lower() and not balance:
        return None
    new_balance = _number(balance[1]) if balance else None
    fee = round(sum(_number(m[1]) for m in _FEE.finditer(text)), 2)
    if not 0 < amount < 1e12 or fee >= 1e12 or (new_balance is not None and new_balance >= 1e12):
        return None

    verb = action["action"].lower().replace("-", "").replace(" ", "")
    income = verb in {"received", "paymentreceived", "cashin", "deposited", "credited"}
    party = re.match(r" (?:made )?(?:to|at|from|by) ([^.(]+)", text[action.end() :], re.I)
    description = action["action"].capitalize()
    if party:
        name = re.sub(r"\s+on\s+\d{4}-\d{2}-\d{2}.*$", "", party[1]).strip()
        description += (" from " if income else " to ") + name
    # Purpose text is used locally and never saved as additional raw SMS.
    # Limit to a labelled purpose or an explicit purchase/payment phrase.
    purpose_match = re.search(
        r"\b(?:purpose|payment for|reference)\s*[:=-]?\s*([^.;]{1,100})", text, re.I
    )
    purpose = purpose_match[1].strip() if purpose_match else ""
    if re.fullmatch(r"[\d\W]+", purpose):
        purpose = ""
    after_action = text[action.end() :]
    party_window = re.split(
        r"\b(?:your|current|available|new|transaction|fee|balance|reference|charges?)\b",
        after_action,
        maxsplit=1,
        flags=re.I,
    )[0][:160]
    party_number = re.search(r"(?<!\d)(?:\+?233\d{9}|0\d{9})(?!\d)", party_window)
    # Actual explicit action phrases (e.g. 'airtime purchase') are evidence,
    # unlike generic provider footer text.
    action_window = text[max(0, action.start() - 40) : action.end()]
    if re.search(
        r"\b(?:airtime|data bundle|salary|payroll|refund|insurance premium)\b", action_window, re.I
    ):
        purpose += " " + action_window
    return {
        "amount": amount,
        "fee": fee,
        "transaction_type": "income" if income else "expense",
        "description": description[:255],
        "reference_id": reference[1],
        "new_balance": new_balance,
        "classification_purpose": purpose[:200],
        "party_number": party_number[0] if party_number else None,
    }

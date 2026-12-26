"""Conservative local classifier for synced wallet confirmations.

No model calls or raw SMS disclosure. A category is selected only when provider
confirmed text supplies evidence or the owner explicitly remembered a matching
description. Ambiguous purposes remain reviewable; monetary parsing is separate.
"""

import hashlib
import re
import unicodedata
from dataclasses import dataclass


@dataclass(frozen=True)
class CategorySpec:
    name: str
    icon: str
    color: str
    aliases: tuple[str, ...] = ()


@dataclass(frozen=True)
class PatternRule:
    kind: str
    category: CategorySpec
    pattern: re.Pattern[str]
    reason: str


def rule(
    kind: str, name: str, icon: str, color: str, pattern: str, reason: str, *aliases: str
) -> PatternRule:
    return PatternRule(
        kind, CategorySpec(name, icon, color, aliases), re.compile(pattern, re.I), reason
    )


# Explicit purpose or recognizably named services. Never infer a payment's
# purpose from its amount, time, arbitrary personal name, or transaction ID.
RULES = (
    rule(
        "expense",
        "Utilities",
        "flash-outline",
        "#F39C12",
        r"\b(?:ecg|electricity company (?:of )?ghana|ghana water(?: company)?|gwcl|northern electricity|nedco|electricity bill|water bill|prepaid electricity)\b",
        "Recognized a utility payment.",
        "Electricity & Water",
        "Utility Bills",
    ),
    rule(
        "expense",
        "Airtime & Data",
        "phone-portrait-outline",
        "#7ED321",
        r"\b(?:airtime (?:purchase|top[ -]?up|recharge)|data (?:bundle|purchase)|internet bundle|airtime|bundle purchase)\b",
        "Recognized airtime or a data bundle.",
        "Airtime",
        "Mobile Data",
        "Data & Airtime",
    ),
    rule(
        "expense",
        "Transport & Trotro",
        "bus-outline",
        "#4A90D9",
        r"\b(?:uber|yango|bolt ride|bolt ghana|trotro|ride fare|taxi fare|bus fare|transport fare)\b|^bolt$",
        "Recognized a transport service or fare.",
        "Transport",
        "Transportation",
    ),
    rule(
        "expense",
        "Fuel & Vehicle",
        "car-outline",
        "#607D8B",
        r"\b(?:goil|totalenergies|shell fuel|petrol station|fuel purchase|diesel purchase|vehicle servicing)\b",
        "Recognized fuel or vehicle expenditure.",
        "Fuel",
        "Vehicle Expenses",
        "Fuel & Transport",
    ),
    rule(
        "expense",
        "Food & Chop",
        "fast-food-outline",
        "#FF6B35",
        r"\b(?:kfc|pizza hut|burger king|restaurant|chop bar|food order|meal delivery|canteen|food bill)\b",
        "Recognized food or dining.",
        "Food",
        "Dining",
        "Eating Out",
    ),
    rule(
        "expense",
        "Groceries",
        "basket-outline",
        "#8BC34A",
        r"\b(?:melcom|shoprite|maxmart|supermarket|grocery|groceries)\b",
        "Recognized grocery shopping.",
        "Grocery Shopping",
    ),
    rule(
        "expense",
        "Health & Pharmacy",
        "medical-outline",
        "#E74C3C",
        r"\b(?:pharmacy|pharmaceuticals|hospital bill|medical bill|clinic bill|medical consultation)\b",
        "Recognized a health or pharmacy payment.",
        "Healthcare",
        "Health",
    ),
    rule(
        "expense",
        "Education",
        "school-outline",
        "#3498DB",
        r"\b(?:tuition fee|school fees?|university fee|assessment fee|examination fee|uopeople|university of the people)\b",
        "Recognized an education payment.",
        "Tuition",
        "School Fees",
    ),
    rule(
        "expense",
        "Rent & Housing",
        "home-outline",
        "#9B59B6",
        r"\b(?:rent payment|house rent|apartment rent|monthly rent|rental payment)\b",
        "Recognized a rent payment.",
        "Rent",
        "Housing",
    ),
    rule(
        "expense",
        "Digital Subscriptions",
        "card-outline",
        "#8B5CF6",
        r"\b(?:netflix|spotify|google one|icloud(?:\+)?|youtube premium|disney\+|apple music|subscription payment|subscription renewal)\b",
        "Recognized a digital subscription.",
        "Subscriptions",
        "Streaming",
        "Software Subscriptions",
    ),
    rule(
        "expense",
        "Insurance",
        "shield-checkmark-outline",
        "#00897B",
        r"\b(?:insurance premium|insurance payment|policy premium)\b",
        "Recognized an insurance payment.",
        "Insurance Premiums",
    ),
    rule(
        "expense",
        "Church & Giving",
        "heart-outline",
        "#E91E63",
        r"\b(?:church offering|church tithe|tithe payment|charity donation)\b",
        "Recognized a giving payment.",
        "Giving",
        "Charity",
    ),
    rule(
        "expense",
        "Government & Fees",
        "document-text-outline",
        "#667085",
        r"\b(?:passport fee|ghana card fee|driver.s licen[cs]e fee|government fee)\b",
        "Recognized a government service fee.",
        "Government Fees",
    ),
    rule(
        "income",
        "Salary",
        "cash-outline",
        "#4CAF50",
        r"\b(?:salary|payroll|wage payment)\b",
        "Recognized an explicitly labelled salary.",
        "Wages",
        "Employment Income",
    ),
    rule(
        "income",
        "Freelance",
        "laptop-outline",
        "#2196F3",
        r"\b(?:freelance payment|freelance fee|contractor payment)\b",
        "Recognized a freelance payment.",
        "Freelancing",
    ),
    rule(
        "income",
        "Business Income",
        "trending-up-outline",
        "#FF9800",
        r"\b(?:merchant settlement|sales proceeds|business revenue|business income)\b",
        "Recognized business proceeds.",
        "Sales Revenue",
    ),
    rule(
        "income",
        "Gift & Allowance",
        "gift-outline",
        "#F44336",
        r"\b(?:gift payment|birthday gift|allowance payment)\b",
        "Recognized an explicitly labelled gift or allowance.",
        "Gifts",
        "Allowance",
    ),
    rule(
        "income",
        "Refunds",
        "return-down-back-outline",
        "#0D9488",
        r"\b(?:refund payment|refund received|merchant refund)\b",
        "Recognized an explicitly labelled refund.",
        "Refund",
    ),
)


def normalize(value: str) -> str:
    text = unicodedata.normalize("NFKC", value).casefold()
    return " ".join(re.findall(r"[\w]+", text, flags=re.UNICODE))


def signature(description: str | None, kind: str, party_number: str | None = None) -> str | None:
    """Remember the direction and full normalized party descriptor, not an amount.

    For a generic confirmation without a named party or stable number, do not
    learn a rule broad enough to match every transfer. Include an available
    recipient number rather than treating two names as identical.
    """
    if not description or kind not in {"income", "expense"}:
        return None
    match = re.search(r"\b(?:to|from|at|by)\s+(.+)$", description, re.I)
    party = normalize(match[1]) if match else ""
    if not party or len(party) < 3:
        return None
    # Names with no phone are remembered only with explicit owner consent.
    # An available party number improves specificity; no raw party data is stored.
    number = re.sub(r"\D", "", party_number or "")
    if number.startswith("233") and len(number) == 12:
        number = "0" + number[3:]
    return hashlib.sha256(f"{kind}|{party}|{number}".encode()).hexdigest()


def identify(kind: str, description: str, purpose: str = "") -> PatternRule | None:
    if kind not in {"income", "expense"}:
        return None
    party = re.split(r"\b(?:to|from|at|by)\b", description, maxsplit=1, flags=re.I)[-1].strip()
    evidence = f"{party} {purpose}".strip()
    matches = [r for r in RULES if r.kind == kind and r.pattern.search(evidence)]
    # A labelled purpose can be stronger evidence than a person's name.
    # Exact common category labels/aliases may appear in a wallet reference.
    explicit = normalize(purpose)
    if explicit:
        matches.extend(
            r
            for r in RULES
            if r.kind == kind
            and explicit
            in {normalize(r.category.name), *(normalize(alias) for alias in r.category.aliases)}
        )
    # Multiple conflicting signals require review, not a random tie-break.
    names = {r.category.name for r in matches}
    if len(names) != 1:
        return None
    return matches[0]


DEFAULTS = {
    "expense": CategorySpec("Other Expense", "ellipsis-horizontal-outline", "#9E9E9E"),
    "income": CategorySpec("Mobile Money Received", "wallet-outline", "#9C27B0"),
}

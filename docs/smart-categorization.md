# Smart wallet categorization

Automatic wallet SMS imports previously used a generic income/expense category
for nearly every transaction. Smart categorization changes only the category
assignment—not financial parsing, duplicate detection, the received date,
account identity, amount, fee, or balance reconciliation.

## Decisions and review

- Recognizable, unambiguous transaction text is matched locally against
  Ghana-relevant payment-purpose and merchant rules.
- Reuse an existing canonical or recognized equivalent category, including
  the user's own categories. Create a missing category only from a finite
  purposeful catalog (e.g. Digital Subscriptions, Fuel & Vehicle, Insurance).
  Case-insensitive name matching and atomic insertion prevent repeated
  automatic creation. No arbitrary generated merchant/address names.
- If conflicting or insufficient evidence, use the existing broad Other
  Expense / Mobile Money Received category and a Needs review notice.
- The Home notification bell shows each decision, its reason, and whether a
  category was created. Previously synced entries still in broad categories
  can be reviewed; no historical transactions are silently recategorized.
- Tap a notice to choose an existing category, create a category, or confirm
  the assignment. Remember is opt-in per similar wallet recipient/description
  and direction. An available party number helps disambiguate recipients. A
  remembered preference is scoped to the profile and not a cross-user model.
- Undo reverts an automatically assigned category to review. A matching
  learned rule used for that decision can be forgotten so it does not
  immediately repeat. Normal transaction editing remains available.
- Category-only corrections invalidate summaries, budgets, reports and
  category caches. The API rejects another profile's identifiers, incompatible
  category direction, stale category assignment, and non-category fields.
- Offline imports keep queuing as before. Decisions become available when the
  backend successfully records them; the app refreshes notices on opening the
  bell and through existing profile-scoped ledger sync. Offline review edits
  need a connection and don't claim an unconfirmed save.
- The in-app notice respects the balance visibility setting. Android's existing
  generic wallet sync notification remains unchanged. No additional SMS text
  is sent to an external AI provider for categorization, and no AI model bill
  or new native permission is introduced.
- The read-only Composio grant remains read-only; it cannot access the category
  correction endpoints or raw notices.

## Checks

Test two separate profiles, recognized merchants, equivalent/created categories,
ambiguous payment review, duplicate suppression, existing legacy review, saved
preferences, stale edits, external-account denial, undo, unchanged amounts and
balances, report cache invalidation, mobile notice rendering and stable profile
scoping. The migration adds profile-bound notice and preference tables;
deletion cascades maintain account cleanup. No historical financial row
backfill is performed.

The mobile changes are compatible JavaScript and use the existing Android
runtime v2.2.1, with new What's New notes. Verify backend migration and health
before publishing the compatible OTA, and then smoke-test the notification bell
on the owner's A17 with existing broad-category entries or the next naturally
occurring wallet confirmation.

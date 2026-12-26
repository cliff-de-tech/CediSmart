# Personal read-only AI insights pilot

This is an optional, off-by-default integration for one explicitly invited
CediSmart profile. It is not a public or automatically enabled data feed.

## Operational rollout

1. Deploy the API and migration with `INSIGHTS_PILOT_USER_ID` unset.
   The MCP endpoint returns 404 and all profiles are ineligible to create keys.
   Verify the ordinary API and application remain healthy.
2. Ship the compatible mobile OTA (no new native dependencies), with the
   What's New notes. In Settings → Security → AI assistant integration,
   an uninvited signed-in profile can see its non-secret profile identifier.
3. Confirm the intended account identifier directly with its owner. Set the
   **single** matching profile UUID in `INSIGHTS_PILOT_USER_ID` on the backend
   and restart. Never hard-code a real UUID in this public repository. Configure
   `INSIGHTS_MCP_HOST` to the final HTTPS host, with no URL scheme or path.
4. Verify status for the invited profile and that invalid grants/ordinary JWTs
   are rejected at `https://<backend-host>/integrations/mcp`. This is the
   final Streamable HTTP endpoint (no redirect).
5. The owner opens the integration screen, explicitly agrees to sharing the
   specified aggregate summaries, reenters their security PIN, and generates
   a 30-day key. The token is returned once, stored only as a digest in
   PostgreSQL, bound to the opted-in profile and current PIN version. Rotation,
   revocation, expiry, changing/resetting the PIN, disabling/deleting the
   profile, or removing the allowlist prevents future access. No new grant can
   be created for any other profile. Use TLS; never log keys, paste them into
   chat, put them in URLs, or store them in source code.
6. Register **CediSmart Insights** as a [Composio Custom MCP toolkit](https://docs.composio.dev/docs/extending-sessions/custom-mcp)
   using the final HTTPS MCP endpoint. Use `API_KEY` auth with
   `Authorization: Bearer {{generic_api_key}}`. Prefer a project-private
   toolkit if supported; one-user private toolkits require Pro according to
   Composio's current docs. Do not purchase an upgrade without approval.
   A project-shared toolkit exposes tool metadata only; each data read still
   requires the specific profile grant. Confirm project isolation before
   using that option. In Composio's secure connection form, the owner pastes
   the newly generated key directly. Do not retrieve unrestricted Composio
   project credentials just to automate entry.
7. Sync tools, verify that only the four documented reads are available, then
   perform one expressly authorized summary read using the correct connection.
   Disconnecting Composio should be paired with revoking the CediSmart key.
   Revocation blocks future access; it does not erase prior provider logs or
   information already processed.

For a public rollout, complete privacy notice, data retention and user
consent review first. No public rollout is authorized by the personal pilot.

## Tool surface

- `monthly_summary(year, month)`: recorded income, expenses, net and count.
- `spending_categories(year, month)`: category names and aggregated amounts.
- `budget_progress(year, month)`: limits, spent, remaining and over-budget state.
- `monthly_trends(end_year, end_month, months)`: up to 12 calendar months.

No tool accepts or returns profile IDs, raw transactions, notes, account
metadata, wallet/SMS text, login credentials or payment operations. Reports
reuse existing server-side SQL services instead of querying records externally
or relying on cached data. Category labels are user data, never instructions;
unowned categories cannot expose another profile's category name. A logged
monthly net is not available cash. Zero totals may mean no recorded data or
offline changes not yet synced.

## Safety and test gates

- DB-backed, single-profile auth with 30-day expiry, hashed random keys,
  constant-time comparison, PIN lockout and rotation/revocation.
- Official SDK, stateless JSON Streamable HTTP with host/origin validation,
  32 KiB request cap, process-level throttling and no-store responses.
- Production Docker uses Python 3.12. SDK compatibility requires Pydantic
  2.11+; the lockfile pins Pydantic 2.13.4 and MCP 1.29.0.
- Run backend tests (including isolation and real report queries against dummy
  profiles), migration checks, lint and type-check; run mobile type-check,
  tests and Android bundle export.
- Do not activate or connect until release health checks pass and the owner
  has consciously consented to the exact data scopes.

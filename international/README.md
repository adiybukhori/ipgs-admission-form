# International MBA ODL extension

Development branch only. No existing production route or schema is changed.

## Implemented
- core/journey.mjs: pure, fail-closed workflow evaluation; accepts authoritative ACC and reconciled payment evidence only.
- core/hitpay.mjs: sandbox-only server-side payment request adapter, raw-body event signature validation, and payment request reconciliation candidate.
- Unit tests: node --test international/core/*.test.mjs (fixtures only).

## Required before enabling routes
1. Verify ACC programme mapping and authenticated applicant ownership. Bind verified identity to the existing ACC record; reuse the receipt and document recovery pathway. Never call an existing auto-COL trigger for this flow before official screening clearance.
2. Map the existing partner registration/approval data model; approved partners only. Student referrals require their own attribution and approval rule.
3. Reserve payment orders transactionally in ACC, with unique order and payment identifiers. Keep account credentials server-side. Make webhook processing idempotent; reconcile transaction settlement, refund and dispute events; do not rely on client return URLs or raw webhook payload alone.
4. Bind official screening decisions and assessment results to authenticated staff actions; store actor and timestamp. The AI recommendation is not approval.
5. Provide Hermes a narrowly scoped service identity and audited read/task APIs. No authority to approve eligibility or declare payment successful. Keep deterministic system operations independent of Hermes.
6. Complete authenticated student and partner portals, international staff module, privacy and security reviews, sandbox end-to-end testing, and Cloudflare staging deployment. Official branding assets are handled separately.

The programme identifier in the workflow module is an internal proposed identifier, not a confirmed live ACC catalogue code. Fee configuration is injected from trusted server configuration and never supplied by the browser. No live payment calls are enabled.

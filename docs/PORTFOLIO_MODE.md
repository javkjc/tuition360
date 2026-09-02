# Portfolio/demo mode

Portfolio mode is the safe public demonstration of Tuition360. It is labelled
in the shared shell as Portfolio Demo — synthetic data and contains no real
student, guardian, customer, or staff data.

## Run it

    npm run dev:demo
    npm run build:demo

npm run dev is also intentionally pinned to demo mode for a safe default. The
browser runtime selects TUITION360_MODE=demo, builds the deterministic seed,
and uses the shared EduTrackService over local snapshot storage.

For static hosting, publish `dist/client` after `npm run build:demo`. The
demo-only `wrangler.demo.jsonc` and `worker/demo.ts` contain no D1, Access, or
secret configuration and are not needed by a static host.

## Guarantees

- No D1 binding is needed.
- No Cloudflare Access or identity headers are needed.
- No secrets or API keys are needed.
- The seed is deterministic and resettable from the visible banner.
- Interactions use the same screening, enrolment, lesson, review, report, and
  parent-decision service paths as production.
- T1 student profile, guardian, and enrolment commands use the same service
  contracts locally and do not call the Worker.
- T2 screening saves, scoring, recommendation decisions, and the enrolment
  handoff use the same service and scoring rules locally and do not call the
  Worker.
- The demo repository conforms to the production-facing service/repository
  contracts and does not fork business rules.
- The built demo bundle has a regression scan for reusable auth, Access, and
  secret/config imports.
- Identifying-looking seed content uses demo names, reserved .invalid email
  addresses, and non-routable placeholder phone values.

Resetting the demo restores the full seed snapshot and not just the current
screen. Browser-local settings such as timezone remain separate from the
domain snapshot.

Portfolio mode is suitable for a static/public host only after its build
output is configured for that host. It must never be configured with production
Access credentials, D1 bindings, or secrets. See the API and auth documents for
the separate production trust boundaries.

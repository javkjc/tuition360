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

## Guarantees

- No D1 binding is needed.
- No Cloudflare Access or identity headers are needed.
- No secrets or API keys are needed.
- The seed is deterministic and resettable from the visible banner.
- Interactions use the same screening, enrolment, lesson, review, report, and
  parent-decision service paths as production.
- Identifying-looking seed content uses demo names, reserved .invalid email
  addresses, and non-routable placeholder phone values.

Resetting the demo restores the full seed snapshot and not just the current
screen. Browser-local settings such as timezone remain separate from the
domain snapshot.

Portfolio mode is suitable for a static/public host only after its build
output is configured for that host. It must never be configured with production
Access credentials, D1 bindings, or secrets.

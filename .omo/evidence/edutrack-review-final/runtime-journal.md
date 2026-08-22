# EduTrack Manual QA Runtime Journal

- Reviewed commit: `8ebeb72830aa131536ef645b232f89456ca7ab19`
- Surface: fresh production server from `npm run build` then `npm run start -- --port 4173`
- Constraint: no tracked-file changes; evidence only under `.omo/evidence/edutrack-review-final/`

## Initial symptom

- Invocation: `curl -i --max-time 10 http://127.0.0.1:4173/`
- Observed: `HTTP/1.1 500 Internal Server Error` and body `Internal Server Error`

## Hypotheses

1. The production server is running the wrong/stale output or wrong working directory. Distinguishing evidence: process command/cwd and a fresh rebuild/start response.
2. The production runtime lacks a required environment/configuration or binding. Distinguishing evidence: server stderr/log output and response behavior under the same clean environment.
3. The rendered app throws during server rendering or hydration due to a code/runtime incompatibility. Distinguishing evidence: browser `pageerror`, failed document response, or server stack trace tied to the route.


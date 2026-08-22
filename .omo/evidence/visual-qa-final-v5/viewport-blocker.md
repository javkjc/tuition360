Responsive browser blocker observed on 2026-08-21.

Invocation: in-app Browser viewport capability set({width: 768, height: 1024}) and set({width: 375, height: 812}) against the fresh localhost:4173 server.

Observed: page evaluate reported 1280x720 after both overrides; screenshots labelled tablet/phone are therefore 1280x720 and are not valid tablet/phone evidence. Browser listing exposed only the Codex In-app Browser; no alternate connected browser or local Playwright runner was available.

Result: tablet/phone responsive scenarios are inconclusive and must not be inferred from CSS or the mislabeled captures.

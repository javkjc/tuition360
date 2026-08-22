# Clone / Design-System Fidelity Review

**Recommendation:** REQUEST_CHANGES

## Scope and evidence inspected

- Reference theme: `/Users/javk/.codex/attachments/d0a77594-c5c4-4ee0-92ee-068034c16ef7/image-1.png` (1448 x 1086 PNG)
- All supplied v3 captures: `.omo/evidence/visual-qa-final-v3/01-dashboard.png` through `18-parent-report-mobile.png`
- Capture manifest: `.omo/evidence/visual-qa-final-v3/qa-summary.json`
- Design contract: `DESIGN.md`
- Rendered source: `app/page.tsx`, `app/layout.tsx`, all files under `app/components/`, `app/globals.css`, and `app/lib/demoData.ts`
- Repository provenance: the workspace has no `.git` directory, so no changed-file list or full diff was available to inspect.

Capture signatures are valid PNG and their timestamps are later than the rendered source timestamps. The manifest records every capture as `viewport-only`; it also records `fullPageStitching: false`.

## Findings

### CRITICAL

None. The inspected implementation does not use a screenshot, raster image, canvas, SVG image surrogate, or CSS `background-image` to render the application interface. The only image reference found is the favicon metadata in `app/layout.tsx:19-21`.

### HIGH

1. **The stated token contract is not enforced at runtime.** `DESIGN.md:69-84` establishes a 4px spacing-token system and `DESIGN.md:42-56` establishes the type scale, but `app/globals.css` contains 851 literal `px` values; only 23 are the token declarations at `app/globals.css:55-79`. Representative component rules hard-code component dimensions, spacing, radii, font sizes, and transition durations: `app/globals.css:104-108`, `115`, `131`, `150`, `175`, `221`, `229-235`, `546-574`, and `635-755`. This is a large parallel styling system rather than token-driven implementation. It fails the required reusable design-system criterion even though color variables exist.

2. **The supplied mobile proof is visibly invalid for a full-width responsive surface.** `17-dashboard-mobile.png` and `18-parent-report-mobile.png` render the interface into roughly the left half of their 451px-wide image frames, leaving a large empty right region. This contradicts the intended readable single-column mobile presentation in `DESIGN.md:90-91` and cannot substantiate responsive fidelity. `qa-summary.json` reports no horizontal overflow, but that metric does not explain or clear the visual defect.

3. **Visual coverage is incomplete for a fidelity approval.** Every v3 image is a viewport-only capture and `qa-summary.json` explicitly reports `fullPageStitching: false`. Long surfaces such as the parent report, lesson record, screening workflow, and administration history are only partially visible per capture. The supplied summary names four observed workflow outcomes, but it is not sufficient evidence that all required surface states and lower-page layout match the reference theme.

4. **Diff/provenance evidence is absent.** There is no `.git` repository in the supplied workspace; `git status` and `git diff` cannot run. A fresh clone fidelity review cannot independently verify the claimed changed files or full diff, as required by the review input contract. This is an evidence blocker, not a claim that the current DOM is fake.

### MEDIUM

1. **The runtime palette does not exactly reproduce the provided reference’s blue.** The reference’s palette labels the action blue `#1E3A8A`, while `DESIGN.md:27` and `app/globals.css:12` use `#1E5AA8`. That lighter blue is used for the active rail state, actions, progress bars, and links, making the main accent visibly less navy/ink-like than the target.

2. **The documented light/dark palette has no runtime dark-role implementation.** `DESIGN.md:13-30` documents light and dark values for all foundational roles, but `app/globals.css:3-79` defines only the light values and contains no alternate token scope or media query. The documented palette is therefore not fully represented in the runtime token system.

3. **Iconography is font-glyph based rather than a stable icon primitive.** `app/components/ui.tsx:3-8` renders arbitrary text glyphs, and `app/components/AppShell.tsx:38`, `46`, `60-61`, and `95` supply symbols (including `⚙`) in place of the target’s consistent outlined icon set. This can vary by platform and weakens visual fidelity and system reuse.

### LOW

1. **The design document and token file disagree on token inventory.** `DESIGN.md` defines the documented spacing sequence through `--space-10` with gaps at 7 and 9, while `app/globals.css:55-64` adds undocumented `--space-7` and `--space-9`; the document also specifies display typography but does not expose an equivalent runtime display-size token. This compounds the lack of a single authoritative token source.

## Good — do not regress

- The staff shell is a live semantic DOM tree: `AppShell` supplies an `aside`, `main`, navigation buttons, skip link, and responsive class structure (`app/components/AppShell.tsx:20-67`).
- Shared primitives are genuinely reused: `Button`, `StatusPill`, `Panel`, `ProgressBar`, `ScoreBar`, and `PageHeader` are live React components (`app/components/ui.tsx:11-107`, `app/components/AppShell.tsx:71-96`).
- The navy rail, cool-grey workspace, blue primary actions, teal progress, quiet white panels, thin borders, dense tables, and staff/parent shell split visibly carry the reference’s calm-professional grammar in desktop captures.
- Workflow states are real in source rather than baked pixels: parent decisions, screening completion, enrolment, and lesson completion mutate state in `app/page.tsx:29-47`, with matching v3 captures for accepted parent/staff and lesson-isolation states.
- The baseline semantic/accessibility work is sound: real controls, labelled navigation, a skip link, native table elements, and progressbar ARIA are present (`app/components/AppShell.tsx:21-40`, `app/components/ui.tsx:77-85`).

## Approval gate

Do not approve until the runtime styling is token-driven, the mobile capture/render mismatch is resolved and re-captured full width, and fresh full-surface evidence covers every required state. Provide a repository diff or equivalent immutable changed-file evidence for a provenance-complete re-review.

# EduTrack Design System

## 0. Research Log

- Embedded reference: reviewed the supplied “Calm Professional” visual reference and extracted its navy sidebar, white workspace, medium-blue action, teal progress, compact table, and thin-border grammar.
- Lazyweb: skipped because the supplied reference image is the primary visual contract and this is a focused internal operations prototype.
- Imagen drafts: skipped because the user supplied a complete implementation-oriented reference and the product does not need original imagery.

## 1. Atmosphere & Identity

EduTrack feels like a calm case-management workspace for teachers: trustworthy, precise, and quietly capable. The signature is the navy-to-white contrast between a persistent workflow rail and bright evidence surfaces, with teal reserved for progress that has been earned. The interface is dense enough for daily operations but gives important decisions room to breathe.

## 2. Color

### Palette

| Role | Token | Light | Dark | Usage |
|------|-------|-------|------|-------|
| Surface/primary | --surface-page | #F3F6F8 | #0B1D32 | Cool-grey application canvas |
| Surface/secondary | --surface-panel | #FFFFFF | #102844 | Cards, tables, workflows |
| Surface/elevated | --surface-elevated | #FFFFFF | #173452 | Dialogs, focused panels |
| Text/primary | --text-primary | #10284A | #F4F8FB | Headings, core content |
| Text/secondary | --text-secondary | #52677E | #B6C6D5 | Supporting copy, metadata |
| Text/tertiary | --text-tertiary | #7A8DA2 | #8DA5BA | Quiet labels, disabled content |
| Border/default | --border-default | #D9E2EA | #29445F | Panel outlines, table rows |
| Border/subtle | --border-subtle | #E9EEF2 | #203A54 | Dividers, quiet separations |
| Accent/primary | --accent-primary | #1E3A8A | #4C8FE0 | Primary actions, links, active state |
| Accent/hover | --accent-hover | #172554 | #6DA8EE | Hover and pressed state |
| Status/success | --status-success | #16A39A | #49C5BC | Completed/progress states |
| Status/warning | --status-warning | #B67615 | #E8B45B | Pending and attention states |
| Status/error | --status-error | #B94A4A | #F08A8A | Destructive and invalid states |
| Status/info | --status-info | #315F8C | #8BB7E3 | Informational callouts |
| Navigation/navy | --navy-rail | #0D1B2A | #08121F | Sidebar and high-contrast chrome |
| Navigation/backdrop | --overlay-drawer | rgba(13, 27, 42, 0.34) | rgba(0, 0, 0, 0.52) | Scrim behind the open navigation drawer |

### Rules

- Accent colors are for interaction and status, not decoration.
- Teal is reserved for completed stages, measured progress, and positive outcomes.
- Navy is structural: navigation, strong headings, and selected workflow states.
- Surfaces stay cool, white, and quiet; no gradients, neon, or warm beige.

## 3. Typography

### Scale

| Level | Size | Weight | Line Height | Tracking | Usage |
|-------|------|--------|-------------|----------|-------|
| Display | clamp(2rem, 4vw, 2.75rem) | 700 | 1.1 | -0.03em | Product opening and report headline |
| H1 | 28px | 700 | 1.2 | -0.02em | Page titles |
| H2 | 20px | 700 | 1.3 | -0.01em | Section titles |
| H3 | 16px | 700 | 1.4 | 0 | Panel and table headings |
| Body/lg | 16px | 400 | 1.5 | 0 | Lead copy |
| Body | 14px | 400 | 1.5 | 0 | Default interface text |
| Body/sm | 13px | 400 | 1.45 | 0 | Dense supporting content |
| Caption | 12px | 600 | 1.35 | 0.01em | Metadata and table labels |
| Overline | 11px | 700 | 1.3 | 0.08em | Section markers and nav groups |

### Font Stack

- Primary: Inter, Geist, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif
- Mono: Geist Mono, ui-monospace, SFMono-Regular, Menlo, monospace

### Rules

- Body text never drops below 13px in the staff interface and 14px in parent reports.
- Hierarchy comes from weight, spacing, and contrast; avoid oversized dashboard headings.
- Labels use sentence case except for short overlines.

## 4. Spacing & Layout

### Base Unit

All spacing derives from a base of 4px.

| Token | Value | Usage |
|-------|-------|-------|
| --space-1 | 4px | Icon-to-label and micro gaps |
| --space-2 | 8px | Compact row and inline group spacing |
| --space-3 | 12px | Control padding and tight sections |
| --space-4 | 16px | Default panel and cell padding |
| --space-5 | 20px | Comfortable section inner spacing |
| --space-6 | 24px | Main panel padding |
| --space-8 | 32px | Section separation |
| --space-10 | 40px | Large workflow rhythm |

### Component Tokens

- Metric card tokens cover desktop/mobile height, value type, internal offsets, and interaction movement.
- Comparison chart tokens cover the shared plot height and point size so plotted values and labels stay aligned at every width.
- Control, table, status-pill, and responsive-row tokens cover recurring geometry on the affected operational surfaces.
- Definition tokens cover the operational label column width and row rhythm.
- Shared shell, button, and panel tokens cover control sizing, spacing, and micro-motion.

### Grid

- Max content width: 1440px.
- Staff shell: flexible content with a hidden-by-default left drawer (`--nav-drawer-width: 304px`).
- Content grid: 12px base gap on dense tables, 16px gap on standard panels, 24px on page groups.
- Breakpoints: 640px, 768px, 1024px, 1280px.
- The drawer is available at every viewport size; journey/tables stack into readable blocks on mobile.

## 5. Components

### App Shell
- Structure: `main` scroll region plus a hidden-by-default `aside` navigation drawer and scrim.
- Variants: closed drawer, open drawer, compact top bar, parent report shell.
- Spacing: `--space-4` to `--space-6`.
- States: active route, closed, open, closing, focus-visible.
- Accessibility: landmark navigation, labelled menu button, skip link, visible focus.
- Motion: 220ms transform/opacity for drawer and scrim; disabled under reduced motion.
- Layout: drawer overlays the shell; only `main` owns vertical scrolling.

### Contextual Navigation
- Structure: breadcrumb trail of real parent links plus one deterministic back link above detail-page headers.
- Variants: full desktop hierarchy and compact mobile hierarchy showing the immediate parent and current page.
- States: default, hover, focus-visible, current page.
- Accessibility: semantic breadcrumb navigation, `aria-current="page"`, visible keyboard focus, and no router-history-only fallback.
- Layout: inline on desktop; wraps into a compact stacked affordance on narrow screens.

### Button
- Structure: semantic `button` with optional icon and label.
- Variants: primary, secondary, ghost, danger, compact.
- Spacing: `--space-2` vertical and `--space-3` horizontal.
- States: default, hover, active, focus, disabled, loading.
- Accessibility: descriptive labels, 3:1 focus indicator, no color-only state.
- Motion: 120ms color/transform micro-interaction.
- Layout: cluster.

### Metric Card
- Structure: semantic button for dashboard summary navigation with label, value, detail, and directional affordance.
- States: default, hover, active, focus-visible.
- Accessibility: the destination is named in the accessible label; the visual arrow supplements, rather than replaces, text.
- Motion: 120ms border, shadow, and transform micro-interaction.

### Settings Control
- Structure: labelled native select inside the operational definitions panel.
- States: default, focused, changed.
- Accessibility: the current timezone is visible as the selected option and the control is keyboard reachable.

### Status Pill
- Structure: `span` with text and optional dot.
- Variants: completed, in-progress, upcoming, awaiting, warning, archived.
- Spacing: `--space-1` vertical and `--space-2` horizontal.
- States: default, compact, emphasis.
- Accessibility: text always names the state; color is supplementary.
- Motion: none.
- Layout: inline cluster.

### Panel
- Structure: `section` with optional heading row and content.
- Variants: standard, accent, callout, empty.
- Spacing: `--space-4` to `--space-6`.
- States: default, hoverable, selected, empty, error.
- Accessibility: heading is linked to panel content by document order.
- Motion: 200ms border/shadow on hoverable panels.
- Layout: stack.

### Data Table
- Structure: `table` with `caption`, `thead`, `tbody`, row actions.
- Variants: compact operations table, timeline table, responsive card rows.
- Spacing: `--space-2` to `--space-4`.
- States: default, hover, selected, empty, loading, error.
- Accessibility: headers are real table headers; row actions are labelled.
- Motion: 120ms row background transition.
- Layout: grid/table; on small screens switches to labelled blocks.

### Journey Timeline
- Structure: ordered list of milestone items with connector and detail panel.
- Variants: horizontal desktop, vertical mobile, history grouped by curriculum.
- Spacing: `--space-3` and `--space-6`.
- States: completed, current, upcoming, selected, locked.
- Accessibility: ordered list and explicit stage labels; status text is visible.
- Motion: 200ms connector/color transition; disabled under reduced motion.
- Layout: sequence.

### Form Field
- Structure: `label`, input/select/textarea, helper and inline error.
- Variants: text, select, score, textarea, date.
- Spacing: `--space-2` to `--space-3`.
- States: default, focus, filled, disabled, invalid.
- Accessibility: explicit label, `aria-describedby` for helper/error, keyboard reachable.
- Motion: 120ms border-color transition.
- Layout: stack.

### Report Surface
- Structure: report header + summary + breakdown + recommendation + actions.
- Variants: staff detail, parent preview, print-friendly.
- Spacing: `--space-6` to `--space-10`.
- States: draft, sent, viewed, accepted, discussion requested, revoked.
- Accessibility: document-like headings, clear action grouping, printable contrast.
- Motion: none on parent report content.
- Layout: readable single column with evidence panels.

### Lessons List
- Structure: filterable data table of student lesson records with status, result, last activity, and a labelled row action.
- Variants: all lessons, completed, in progress, and upcoming filters.
- Responsive behavior: full table on desktop/tablet and labelled stacked records on small screens.

### Progress Summary
- Structure: current-enrolment summary, measured lesson progress, take-home counts, screening baseline, journey steps, and recent activity.
- Variants: current operational progress and read-only historical enrolment progress.
- States: no screening, no enrolment, not started, in progress, ready for review, completed, and cancelled.
- Accessibility: every measured value has text counts; progress bars expose `aria-valuenow`, `aria-valuemin`, and `aria-valuemax`; journey status is written text and never colour-only.
- Layout: three-column evidence summary on desktop, two columns at tablet, one readable column on narrow screens; historical records remain separate from current progress.

## 6. Motion & Interaction

| Type | Duration | Easing | Usage |
|------|----------|--------|-------|
| Micro | 120ms | ease-out | Button press and focus treatment |
| Standard | 220ms | ease-in-out | Tabs, filters, panel emphasis |
| Emphasis | 420ms | cubic-bezier(0.16, 1, 0.3, 1) | Journey state reveal |

- Only animate transform, opacity, color, and shadow.
- Every interactive element has hover, active, and focus-visible states.
- `prefers-reduced-motion` disables non-essential transitions.

## 7. Depth & Surface

### Strategy: mixed

- Default surfaces use `1px solid var(--border-default)` with a restrained `0 2px 8px rgba(16, 40, 74, 0.05)` shadow.
- Elevated surfaces use a slightly stronger shadow but never a glow.
- Tables use subtle row dividers and hover tonal shift rather than card nesting.
- The navy rail uses tonal separation and no decorative shadow.

## 8. Accessibility Constraints & Accepted Debt

### Constraints

- WCAG 2.2 AA target.
- Contrast floor: 4.5:1 for body text and 3:1 for large text/UI boundaries.
- Full keyboard reachability with visible focus on every interactive control.
- Status never relies on color alone; reduced-motion preference is respected.
- Primary content reflows to one readable column at 375px without horizontal overflow.

### Accepted Debt

| Item | Location | Why accepted | Owner / Exit |
|------|----------|--------------|--------------|
| Demo data is local in-memory state | app/data/seed.ts | Prototype must be explorable immediately without production auth or persistence | Replace with Cloudflare storage when production architecture is approved |
| Parent preview is a simulated access boundary | app/page.tsx | Demonstrates the report journey without real email or OTP infrastructure | Add verified guardian access before production |

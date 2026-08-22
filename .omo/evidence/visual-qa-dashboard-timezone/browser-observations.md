# Dashboard card and timezone visual QA

## Surface

- Local production server: `http://127.0.0.1:3000/`
- Reference: supplied EduTrack dashboard screenshot with calm professional navy, white, teal, and amber palette.
- Captured states: desktop dashboard, desktop Administration, tablet dashboard, Sydney timezone dashboard, metric hover.

## Interaction evidence

- Each summary card rendered as a semantic `BUTTON` with a descriptive accessible label.
- `Total students: Open students` opened `Students`.
- `Screenings: Open screenings` opened the screening workspace; its page heading is `Communication Assessment` and the Screening nav item is active.
- `Lessons completed: Open lessons` opened `Lesson 1: Baseline Communication` and the Lessons workspace.
- `Pending reviews: Open reviews` opened `Reviews`.
- The dashboard date control opened `Administration`.
- The timezone select started at `Asia/Singapore` with visible option `GMT+8 · Singapore`.
- Selecting `Australia/Sydney` changed the dashboard to `Friday, 21 August 2026` and `Today, 21 Aug GMT+10 Sydney`.
- Reloading after selecting Sydney retained the Sydney timezone, confirming the setting is saved on the device.
- The Sydney dashboard capture was refreshed after commit 0d6218c0a8f99f9d853e96c17f0e8e56d1ff07cb.
- The timezone was restored to `Asia/Singapore` before the final dashboard capture.

## Responsive evidence

- Desktop effective viewport: `1376 × 774`; four metric cards fit in one row with no horizontal overflow.
- Tablet effective viewport: `831 × 957`; four metric cards fit in one row at approximately `191px` each with no horizontal overflow.
- Dashboard and settings controls remained visible and reachable at both sizes.
- The final tablet capture uses the visible viewport rather than the shell's internal full-page compositor, avoiding duplicate content while preserving the measured layout.

## Visual notes

- Cards retain the supplied compact white-panel treatment while adding a quiet directional arrow.
- Hover state changed the card border to the primary accent, raised the shadow, and translated the card upward by approximately `1px`.
- Administration keeps the timezone control in the existing operational definitions panel and uses the existing border, radius, typography, and focus system.
- The timezone status reads `Saved on this device` to match the local-storage behavior.

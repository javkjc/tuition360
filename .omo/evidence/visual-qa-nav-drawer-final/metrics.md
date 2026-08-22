# Navigation drawer QA manifest

- Frozen source commit: `4369bfa9830bc664545f32d0f50e88e01eb8252a` (`Add labeled navigation drawer`)
- Changed files: `DESIGN.md`, `app/components/AppShell.tsx`, `app/globals.css`, `app/lib/demoData.ts`
- Captures refreshed after the final drawer tokenization pass in `app/globals.css`
- Reference: `reference-calm-professional.png`; matched comparison notes: `comparison.md`
- Routes captured: dashboard, students, screening, curriculum, lessons, reviews, reports, content, administration
- Desktop effective viewport: 1376px; `bodyClientWidth=1376`; `bodyScrollWidth=1376`
- Tablet effective viewport: 831px; `bodyClientWidth=831`; `bodyScrollWidth=831`; `mainWidth=831.18px`; drawer width `304px`
- Phone effective viewport: 390px; `bodyClientWidth=390`; `bodyScrollWidth=390`; `mainWidth=390.32px`; drawer width `304px`
- Closed state: drawer `aria-hidden=true`, `aria-expanded=false`, visibility hidden
- Open state: 10 labeled destinations visible, scrim opacity 1, main has `inert`
- Frozen DOM labels: Dashboard, Students, Screening, Curriculum, Lessons, Reviews, Reports, Communication, Administration, Settings
- Frozen keyboard run: main `inert=true`; Tab from Settings wraps to Close navigation; Escape closes and restores focus to Open navigation with main `inert=false`
- Motion: computed drawer transition is `transform 0.22s ease-in-out`; `09-desktop-drawer-transition.jpg` captures the opening state; reduced-motion fallback is declared in `app/globals.css`

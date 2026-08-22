# Frozen browser observations

Captured from the local preview at `http://127.0.0.1:3000/` after head `4369bfa9830bc664545f32d0f50e88e01eb8252a`.

| Effective viewport | Body client width | Body scroll width | Main width | Drawer state |
|--------------------|-------------------|-------------------|------------|--------------|
| 1376px | 1376px | 1376px | full shell | closed then open |
| 831px | 831px | 831px | 831.18px | open |
| 390px | 390px | 390px | 390.32px | open |

Frozen interaction observation: drawer open sets `main[inert]`; the 11 tabbable labels are Close navigation, Dashboard, Students, Screening, Curriculum, Lessons, Reviews, Reports, Communication, Administration, and Settings; Tab from Settings wraps to Close navigation; Escape closes and restores focus to Open navigation; the Communication destination opens Content library and closes the drawer.

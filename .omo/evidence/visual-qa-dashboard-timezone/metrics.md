# QA metrics

| Check | Result |
| --- | --- |
| Desktop horizontal overflow | Pass; `scrollWidth === clientWidth` |
| Tablet horizontal overflow | Pass; `scrollWidth === clientWidth` (`831px`) |
| Metric card semantic element | Pass; all four are `BUTTON` elements |
| Metric card hover | Pass; accent border, raised shadow, translateY(-1px) |
| Default timezone | Pass; `Asia/Singapore` / `GMT+8 · Singapore` |
| Timezone option change | Pass; Sydney updates date and visible timezone label |
| Timezone reload persistence | Pass; Sydney remained selected after reload |
| Build | Pass |
| TypeScript | Pass |
| Lint | Pass |
| Rendered HTML tests | Pass; 3 tests |

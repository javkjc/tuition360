// Tuition360's cursor-pagination contract now lives in the internal
// @zeren/pagination module (packages/zeren-pagination) — a candidate
// reusable capability with zero Tuition360 imports, extracted so it can be
// pulled out into a standalone Zeren package later without touching call
// sites. This file re-exports it under the path every route/repository
// already imports from, so this extraction changes no behavior and no
// call site.
export * from "../packages/zeren-pagination/src/index";

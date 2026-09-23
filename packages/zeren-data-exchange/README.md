# @zeren/data-exchange

A generic tabular import/export core: CSV, XLSX and JSON format adapters
behind one adapter contract, plus capability resolution against a dataset
registry the consuming application supplies. Extracted from Tuition360's
`app/lib/data-exchange` / `app/lib/domain/{csv,xlsx,json-format}.ts`, which
every one of its import/export routes already used identically before this
module existed — this is not new code, it's the same code with a clean
boundary drawn around it.

## Purpose

Give any application with tabular import/export endpoints one place to get:

- CSV, XLSX and JSON parsing and serialisation behind one adapter interface,
  with identical size/row/column/field limits across formats
- CSV formula-injection neutralisation and XLSX structural formula safety
- JSON prototype-pollution defence (forbidden-key rejection, no
  `acc[key] = value` writes)
- a bounded, opaque parse-error shape safe to relay to a client
- capability resolution ("does dataset X support format Y in direction Z?")
  against a registry the application owns

## Non-goals

- **No dataset identity.** This module holds no application dataset ids of
  its own (no `students`, no `widgets`, nothing). Every capability-resolution
  function takes a `DataExchangeRegistry` as an explicit argument — the
  application decides what its datasets are called and what each one
  supports.
- **No domain validation.** Row-level business rules (a valid email, a valid
  enrolment status, …) are entirely the caller's concern. This module only
  produces/consumes canonical `Record<string, string>` rows.
- **No transport.** No HTTP handling, no request/response envelope beyond the
  `{ format, content }` upload shape every format-agnostic route needs.

## Public API

```ts
import {
  // format descriptors + adapter contract (browser-safe: no XLSX/JSON libs)
  DATA_EXCHANGE_FORMATS,
  DataExchangeParseError,
  CSV_FORMAT_ADAPTER,
  parseImportFile,
  isImportFileParseError,
  countByStatus,
  // dataset-registry types + generic capability resolution
  type DataExchangeRegistry,
  isDataExchangeFormatEnabled,
  enabledDataExchangeFormats,
} from "@zeren/data-exchange/core";

import {
  resolveFormatAdapter,
  readDataExchangeUpload,
  isDataExchangeUploadError,
} from "@zeren/data-exchange/formats";
```

A fictional `widgets` dataset works identically to any real one:

```ts
const registry: DataExchangeRegistry = {
  widgets: { import: ["csv", "json"], export: ["csv", "xlsx", "json"] },
};

isDataExchangeFormatEnabled(registry, "widgets", "import", "csv"); // true
isDataExchangeFormatEnabled(registry, "widgets", "import", "xlsx"); // false
resolveFormatAdapter(registry, "widgets", "export", "xlsx"); // adapter
```

## Current adapters/features

- `./csv` — dependency-free RFC 4180 parser/stringifier
- `./xlsx` — `read-excel-file` / `write-excel-file` `/universal` adapter
- `./json-format` — versioned envelope adapter with prototype-pollution
  defence
- `./core` — format descriptors, adapter contract, parse-error shape,
  `parseImportFile`, generic capability resolution
- `./formats` — resolves a format id to a concrete adapter against a
  supplied registry; reads the `{ format, content }` upload envelope

## Maturity

Package-ready internal reusable boundary: packs and installs in isolation
from its real repository location, with no staged copy. Awaiting a second
real application before any cross-application claim.

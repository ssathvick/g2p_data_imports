# OpenG2P Data Imports

This repository contains the Data Imports feature extracted from a Registry staff portal, its API route, native receipt changes, test fixtures and integration notes. The code runs **inside a compatible Next.js Registry host**. The requested separate portal is a design target. This snapshot has no independent sign-in service or deployable application shell.

**Start here** — [Integration guide](docs/INTEGRATION.md) and [bulk duplicate review, spelling and validation proposal](docs/BULK-VALIDATION.md).

## What the code does today

An administrator maps source fields to a Registry template. An operator uploads CSV or XLSX, or fetches CSV from a configured connector. Staff resolve missing values and repeated reference keys before submitting a batch. An independent reviewer returns or approves it. A permitted user transfers only included rows. The native worker processes the file and the portal reconciles the receipt. Registration and publication remain separate.

| Area | Start with |
| --- | --- |
| Portal and source mapping | [DataImports.tsx](registry-ui-source/src/features/data-imports/DataImports.tsx), [SourceEditor.tsx](registry-ui-source/src/features/data-imports/SourceEditor.tsx) |
| Server permissions and state changes | [route.ts](registry-ui-source/src/app/api/data-imports/route.ts) |
| File validation and key comparison | [read-file.ts](registry-ui-source/src/features/data-imports/read-file.ts), [model.ts](registry-ui-source/src/features/data-imports/model.ts) |
| Connected CSV and batch state | [connectors.ts](registry-ui-source/src/features/data-imports/connectors.ts), [store.ts](registry-ui-source/src/features/data-imports/store.ts) |
| Registry transfer, worker and receipts | [native.ts](registry-ui-source/src/features/data-imports/native.ts), [native patch set](operations/registry-import-receipts/) |
| Configuration and host preview | [Data Imports notes](registry-ui-source/DATA-IMPORTS.md) |

Current file limits are **1,000 data rows, 40 columns, 500 characters per cell and 2 MiB**. Matching uses a configured key. This code does not implement fuzzy identity scoring, mass merging, automatic spelling corrections or a multi-million-row ingestion pipeline.

## Run the isolated tests

Use Node.js 24 from this directory. These tests import the supplied TypeScript model and store, substitute the Next.js server marker and use an in-memory SQLite database. No Registry or real data is needed.

```sh
node --test tests/imports.test.mjs
```

For a portal rehearsal, configure a synthetic template with `Reference` as the key (uppercase) and `Test note` as a required text field (trim). Use [the CSV](examples/Ooru-Demo-14Dec.csv) or [the alternative Excel file](examples/Ooru-Demo-Backup.xlsx). Each has three data rows. Row 3 repeats row 2. Exclude it, save, submit, approve under a second account and transfer once. Expect two ingested records corresponding to rows 2 and 4. These files are separate from the bundled preview's built-in sample template.

## Distribution boundary

Only import-specific source and supporting material are included. Use your own Registry identity, navigation, template and backend services. No production configuration, full Registry checkout, local database, real beneficiary data, meeting media or credentials are distributed. The UI source retains its [MPL 2.0 license](LICENSE). Check the target repositories' notices when applying native patches.

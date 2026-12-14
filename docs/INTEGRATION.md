# Integrating the Data Imports reference module

## Choose the host

The supplied code follows the Registry UI folder layout. For an embedded evaluation, merge the indicated directories into a branch of the existing staff application. For the separate portal discussed on 14 December 2026, put the same feature behind its own portal shell and implement the host contracts below. Keep the Registry responsible for its own authorisation, ingestion, identity decisions and publication.

1. Record the current build, route list, permissions and an example receipt in an isolated test environment. Back up any existing review database.
2. Merge [the feature directory](../registry-ui-source/src/features/data-imports/), [the locale page](../registry-ui-source/src/app/%5Blocale%5D/data-imports/page.tsx) and [the API route](../registry-ui-source/src/app/api/data-imports/route.ts) together. Map `@/` to the host `src/` directory. Expose `/{locale}/data-imports` and `/api/data-imports`. Keep the server route on Node.js.
3. Resolve dependencies in the host package manifest and lockfile. The reference manifest uses Next.js 16.4.6, React 19.2.7, lucide-react ^0.555.0, zod ^4.2.1, csv-parse 7.0.3, csv-stringify 6.9.0, read-excel-file 9.3.19, pg 8.23.1 and @types/pg 8.23.1. Provide TypeScript, Node and React types, `server-only` handling, CSS modules and a runtime with `node:sqlite`. Reconcile with the target versions before building.
4. Integrate the host components below. Preserve unrelated routes, registration screens, callbacks and existing role assignments. Confirm that a signed-in request to the API returns the expected JSON. A successful status with an HTML error page is insufficient.
5. Configure the [staging settings and preview](../registry-ui-source/DATA-IMPORTS.md). Run the host's dependency install, type check, build and existing tests. The preview launcher requires the complete host. It starts loopback services, generates local test credentials and uses a mock Registry. Keep preview mode disabled in staging.

## Host contracts to supply

| Area | Required behaviour |
| --- | --- |
| UI context | Provide `useRegistryScope` from `components/shared/RegistryScope`, the locale-aware `Link` from `i18n/navigation`, and `useRbac`, `useAuth` and `useRegister` from the corresponding context modules. Check exact imports in both TSX files, including case. |
| Navigation | Add a Data Imports entry in the dashboard and workspace for eligible roles. Ensure register selection and workspace scope controls appear once. |
| Staff identity | Keep the host's validated session. The pilot `api/me` response includes `registry_scope`, `registry_actor_id` and `data_imports_enabled`. The current adapter expects an authenticated `X-Access-Token` cookie with stable subject. Supply a compatible identity adapter if sessions differ. Never trust a role submitted by the client. |
| Access | Map Field Agent to `field`, First Reviewer to `level1` and Administrator to `admin`. Reject missing or ambiguous grants. Only the batch owner edits an editable batch. A reviewer must be distinct from its owner. An authorised administrator or owner needs `intakeSubmission:edit` to transfer. |
| Server-side integration | Provide the host's `api/me`, `api/permissions` and `api/input-mechanism/get-import-file-configuration` route handlers plus the backend proxy, backend configuration, request envelope and authenticated request utilities imported in [native.ts](../registry-ui-source/src/features/data-imports/native.ts). Preserve the host's request protections and session validation. |

For a separate portal, replace direct host imports with explicit adapters and a dedicated identity client. Use an approved server-side Registry integration. Keep access to receipt data behind that service. Confirm permission scope, session boundaries, register restrictions, document identifiers and retry behaviour before testing real integrations. A second hostname alone does not provide this separation.

## Storage and receipt compatibility

- The reference SQLite review database needs persistent restricted storage, one active writer, backups and a restore test. The read-only Registry connection is a separate dependency. Keep connection strings and connector secrets in the deployment secret store.
- The document API receives `/documents/upload_documents` with logical bucket `data_import_files`. The queue request goes to `/input-mechanism-data/enqueue_import_file`. Verify whether your installed contract uses `document_id` (catalog mode) or `document_store_id`. The receipt query detects queue columns. If both exist, explicitly test which field corresponds to the returned reference.
- Only where required, review the [MinIO compatibility change](../release/registry-data-imports-minio.patch) against the installed document helper in **both** the API and worker. It maps the logical bucket to `data-import-files`. Do not remap existing stored files without a migration plan.
- Use the [native patch directory](../operations/registry-import-receipts/) as a version-specific reference. Check whether equivalent functionality already exists. Review [schema.sql](../operations/registry-import-receipts/schema.sql) with the database owner. The native writer needs read/insert access to the save journal and the receipt reader needs restricted access to document/record numbers, tracking flag, log, queue and applicable template fields. No account-specific grants are bundled.
- Patch file headers use temporary names. Apply `ingest.patch` to `openg2p_registry_core/services/g2p_ingest_service.py`, the three changes `worker.patch`, `worker-terminal.patch` and `worker-success.patch` in that order to `openg2p_registry_celery_worker/tasks/import_file_process_worker.py`, and `beat.patch` to `openg2p_registry_celery_beat/tasks/import_file_process_beat_producer.py`. Check installed paths and API compatibility first. Dry-run against copies, review diffs, build versioned images and test in staging. Avoid applying patches directly to running containers.
- Confirm the sender, intake form, model and semantic pattern. Test with publication disabled. Correlate the batch ID, document reference, native job and source positions. Old jobs may lack durable evidence. Treat an ambiguous save as unresolved until reconciled.

## Release and rollback checks

Demonstrate an unauthorised rejection, independent review, a return and resubmission, a stale edit, one successful transfer, a lost response, a partial receipt and persistence after restart. Compare existing Registry workflows with the baseline. On rollback, stop new submissions, preserve the review volume and outstanding references, restore the prior application build and reconcile native jobs before resuming. Reverting a portal image does not reverse saved rows.

## Source scope

The application files come from the reviewed Registry UI working tree. The isolated preview uses a random per-run connector token. The schema is the import-specific DDL extracted from the deployment helper without tenant grants. The optional storage patch comes from the separate release copy. Cluster automation, host modules and environment-specific setup stay outside this repository.

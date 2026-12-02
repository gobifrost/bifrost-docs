# Bifrost Docs

Bifrost Docs is the installable Bifrost Solution successor to the standalone
`bifrost-docs (legacy standalone service)` service. It replaces the legacy FastAPI/Postgres/Redis/S3
stack with Bifrost tables, organizations, managed files, workflows, roles, and a
native Bifrost agent.

The migration path is API-first. It does not download or unpack an IT Glue account
export on a Bifrost worker. Migration progress is checkpointed per source resource,
and resource IDs are deterministically mapped so interrupted runs can safely resume.
Until cutover, IT Glue is the one-way source of truth for its mapped records. A sync
creates mapped Bifrost copies and overwrites their mapped fields only when the source
has changed; local Bifrost edits remain until that change. It removes an IT
Glue-owned record only after a complete list traversal omits it and a direct API
lookup confirms its absence. Bifrost-authored records are never overwritten by this
migration.

## Current delivery state

Version `0.1.0` is the migration foundation and control-plane slice. It includes:

- portable Solution manifests for tables, files, workflows, configs, app, and agent;
- an asynchronous, paginated IT Glue API client;
- resumable pilot, bulk, delta, and reconciliation orchestration;
- bounded-memory attachment/image transfer using source and destination streams;
- Bifrost organization scope derived from the IT Glue Integration mappings;
- a role-aware app with browse, create, read, update, and delete paths for supported
  documentation records, plus an Administrator-only migration area;
- tenant-scoped configuration types and statuses, including source-mapped copies
  and Administrator-managed native entries;
- an Administrator-confirmed, 100-document bulk archive for native documents;
  IT Glue-owned documents remain under source migration control;
- an agent-first native-document draft/revise/publish flow with no migration actions;
- architecture, parity, cutover, rollback, and acceptance artifacts.

Version `0.2.0` adds the go-live review: a wiki-style Documents experience
(tree navigator, folder index, reader with outline, in-place editor), redesigned
record pages, and a security hardening pass. See
[the 30 November go-live review](docs/GO_LIVE_REVIEW_20261130.md) for evidence.

### Security model

- Browser code reads and writes tables and files directly, so the row and file
  policies in `.bifrost/` are the boundary for those calls. The platform checks
  updates against both the stored row and the proposed row, so a row cannot be
  moved into another organization.
- Solution workflows run with Full Access and bypass those policies. Every
  workflow therefore scopes the organization itself, and any workflow that can
  touch a `restricted` row calls `modules/docs_access.py`, which resolves the
  caller's `Bifrost Docs Administrator` membership from the role directory.
- Customer Editors may write files only beneath `<org>/bifrost/` (native
  authoring); IT Glue-owned files are migration-managed. File-grant rows are
  created only by `docs_ensure_file_grant`.
- Stored IT Glue payloads (`raw`) exclude embedded `_included` records, and
  relationship payloads keep identifiers only.

## Install prerequisites

The Solution references these roles, which Bifrost creates if absent. Assign users
to them in Bifrost after installation:

- `Bifrost Docs Reader`
- `Bifrost Docs Editor`
- `Bifrost Docs Administrator`

Install the Solution globally for the provider-managed, multi-organization model.
The Solution declares an `IT Glue` Integration connection in
`.bifrost/connections.yaml`. After installation, open Bifrost Integrations,
find `IT Glue`, and configure its secret `api_key` with read access to the
organizations and resource types being migrated. For every Bifrost
organization to sync, add an IT Glue mapping:
select that Bifrost organization and set the mapping's external entity ID to its
IT Glue organization ID. The migration reads only those mapped organizations;
it does not create organizations, match names, or accept manual ID pairs. The
Integration can optionally provide `base_url`; otherwise the importer uses
`https://api.itglue.com`. The API key stays in the Integration and is read only
inside the migration workflow. A Solution backup captures the connection
definition, but the actual credential must be verified or re-entered after a
restore.

The administrator's pilot run requires exactly one mapped Bifrost organization
and writes that organization's selected resources. Bulk/delta runs can cover a
selected set or all mapped organizations. Password values, notes and one-time
password seeds are imported encrypted and revealed through an audited workflow (see
`docs/ARCHITECTURE.md`). Do not enter an
API key in an app field or Solution config.

## App, sync, and authoring contract

The app contract is full CRUD for supported documentation records. IT Glue-mapped
records remain editable in Bifrost, but the next source change overwrites mapped
fields; edits persist while the IT Glue source is unchanged. A confirmed source
deletion removes only the corresponding IT Glue-owned copy. Bifrost-authored records
are independent and are never overwritten by the IT Glue migration.

The agent creates and revises native Bifrost document drafts first. Publishing needs
explicit confirmation and a provider or platform `Bifrost Docs Administrator`.
Publishing a Contoso, Inc. document makes it available to Contoso staff only, not customer
users. A future global library is a separate product/authorization decision; it is
not implied by provider publication. Password values are stored only encrypted and
never enter agent context, logs, or the knowledge index; people reveal them through
the audited reveal workflow.

Data another system owns is shown live, not imported. To surface it on an
organization's home page, push a dashboard tile through `modules/dash_tiles.py` or
the `docs_dash_tile_put` workflow; see [dashboard tiles](docs/DASH_TILES.md).

## Development

The workspace intentionally contains no committed instance binding or credential.
Bind it to a non-production Solution install before previewing:

```bash
bifrost solution bind --solution <non-production-install-id>
bifrost solution start bifrost-docs
```

Static checks that do not require a live Bifrost instance:

```bash
python3 -m pytest
cd apps/bifrost-docs && npm install && npm run build
```

See [the cutover runbook](docs/CUTOVER_RUNBOOK.md) before any live migration.
Organization exports (Administration → Exports, `/exports`) give Docs
Administrators a zip of per-kind CSVs, document HTML, attachments and a manifest
for one or more organizations; password values are excluded unless a platform
administrator opts in, and every export is audited. Runbooks (`/runbook`, or
"Print runbook" on an organization's home) are background jobs on the same
machinery that produce one standalone, print-ready HTML file (images embedded,
password values never included); any Docs role may generate one for what it can
see, and only Docs Administrators see other people's runbooks. For disaster
recovery use Bifrost's operator-managed Solution full backup. Select configs, secrets,
table data, and files, then verify export warnings. Current platform export
captures all registered managed files and preserves table document IDs. Tables
above 50,000 rows fail closed; use a larger recovery path for that scope.

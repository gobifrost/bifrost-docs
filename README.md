# Bifrost Docs

Bifrost Docs is an installable [Bifrost](https://github.com/gobifrost/bifrost) Solution for
multi-tenant IT documentation. It is built for managed service providers: one provider
organization documents many customer organizations, and customers can optionally be given
scoped, read-only or editor access to their own records.

It can stand alone, or replace IT Glue through a resumable, API-based migration that keeps
syncing until you cut over.

## What is included

- **Documents.** A wiki with nested folders, an outline, a rich editor, inline images,
  attachments and related items. Drafts are created by people or the agent. Restricted
  documents and folders are visible only to Docs Administrators.
- **Passwords.** Usernames, URLs, notes and password values are stored encrypted, as are
  one-time-password seeds. People reveal or copy a value, or the current TOTP code, through an
  audited workflow. The list offers inline copy-username, copy-password, copy-code and
  open-URL actions. The clipboard clears after 30 seconds.
- **Configurations, locations, domains and SSL certificates.** These include configuration
  types and statuses, network interfaces, and expiry tracking.
- **Live domain and certificate checks.** A daily job, plus a "Check now" button, checks TLS,
  registration (RDAP), DNS snapshots and change history, and website reachability. Results
  feed a health board and an organization home-page tile.
- **Custom assets.** You define asset types and their fields, the same model as IT Glue
  flexible assets.
- **Organization home pages.** Each organization has a dashboard of tiles. Other Solutions,
  workflows and agents can publish their own tiles; see [docs/DASH_TILES.md](docs/DASH_TILES.md).
- **Search and agents.** Catalog search works across record types. The **Bifrost
  Documentation Agent** answers from an index of published, unrestricted documents only, and
  writes drafts that an Editor publishes after confirming. The provider-only **Bifrost Docs
  Maintenance Agent** finds, reviews, edits, renames and archives records across every
  organization in bulk (for example "standardize the names of our Microsoft 365 credentials"),
  showing planned changes before applying them. Its edits are revisioned like any other.
- **Exports and runbooks.** Docs Administrators, including customer administrators for
  their own organization, can export a zip of CSVs, document HTML and attachments.
  Password values can be included by anyone who can see them. Everyone sees the same
  warning before an export starts. Runbooks are a single printable HTML file without
  password values. Both are generated in the background and expire after 1–14 days.
- **Revision history.** Every edit to a document or record keeps the previous version. Anyone
  who can read the record can view its history, and Editors can restore a version. Password
  history never shows old values, but restoring brings an overwritten password back.
- **Access control and audit.** One customer default (every record type, until you narrow it),
  per-organization overrides and per-user grants, modelled on IT Glue's asset-type permissions. Internal staff can be limited by record type
  and organization in Settings → Staff access; Administrators are never limited. Reveals, edits, exports and access changes go to the
  audit trail.
- **IT Glue migration.** Resumable proof, bulk and delta runs from the IT Glue REST API,
  including streamed attachments and images, encrypted password values, and OTP-seed import.
  An optional switch shows "Open in IT Glue" links until cutover.

## Access model

Install the Solution globally. The provider organization's users work across every customer;
customer users only ever see their own organization.

There are three roles: `Bifrost Docs Reader`, `Bifrost Docs Editor` and `Bifrost Docs Administrator`.
Each applies to provider and customer users alike. **[docs/ROLES.md](docs/ROLES.md) has the full matrix of
what each role can do**, and the same table is shown in Settings → Customer access and Staff access.

Bifrost creates these roles if they are missing. Assign users after installation.

Customer users see the record types their organization gets (Settings → Customer access).
Each organization follows the **customer default** unless an administrator customizes it, and
individual people can be granted more. The default starts as every record type, including
Passwords; narrow it before inviting customer users if that is too broad. "Reset all
organizations" puts every organization back on the default. New organizations pick up the
default daily (`docs_seed_access_defaults`).

Enforcement happens in three places:

- **Table and file policies** in `.bifrost/` protect what the browser reads and writes
  directly. They scope by organization, record type and restriction. Customer file access is
  limited to the storage prefixes of the record types they are granted.
- **Workflows** run with full access, so each one checks the caller itself: organization,
  role, provider membership for cross-organization or administrative actions, restriction
  and type grants. The checks are centralised in `modules/docs_access.py`.
- **The agents** never see secret values. The Documentation Agent reads only the curated
  knowledge index. The Maintenance Agent's tools refuse anyone outside the provider
  organization and apply the caller's own staff limits, restriction and Editor checks.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the security and data model.

## Install

Select the target Bifrost instance and organization, then install from Git:

```bash
bifrost solution install-repo https://github.com/gobifrost/bifrost-docs.git --ref main
```

After installing:

1. Assign users to the three Docs roles.
2. Run `docs_secrets_initialize` once, as a provider Docs Administrator or platform
   administrator. It creates the encryption keyring used for password values and OTP seeds.
   Back up that secret config: without it, stored secrets cannot be decrypted.
3. Review the customer default in Settings → Customer access.

To migrate from IT Glue, follow [docs/MIGRATING_FROM_ITGLUE.md](docs/MIGRATING_FROM_ITGLUE.md).

## Develop

The repository contains no instance binding or credentials. Bind it to a non-production
install first:

```bash
bifrost solution bind --solution <non-production-install-id>
bifrost solution start bifrost-docs
```

Checks that need no Bifrost instance:

```bash
python3 -m pytest
cd apps/bifrost-docs && npm install && npx vitest run && npx tsc --noEmit -p . && npm run build
```

To deploy, bump `version` in `bifrost.solution.yaml`, then run `bifrost solution deploy`.

| Path | Purpose |
| --- | --- |
| `apps/bifrost-docs` | React app (Bifrost design system) |
| `functions` | Workflows and agent tools; the server-side authorization boundary |
| `modules` | Shared logic: access checks, IT Glue client, migration, secrets, site checks, tiles |
| `.bifrost` | Tables, policies, claims, workflows, schedules, agent and connection manifests |
| `tests` | Python tests for workflows and modules |

## Security

Report vulnerabilities privately. See [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)

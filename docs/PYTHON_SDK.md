# Bifrost Docs Python SDK

Use a Bifrost API, worker and Python package with Solution export support. Deploy the
Docs descriptor and Python files together and enable SDK access on the installation.
Check the installed contract with `bifrost solution sdk discover bifrost-docs`.
A Python caller can await each operation in its own execution. Each call launches
an isolated process, shares the caller's deadline and adds an invocation audit entry.

## Sync assets from Halo

For a migration, bind the intended installation explicitly. Pass the Bifrost
organization ID from the existing Halo mapping. Use the same source and asset ID
format in the migration and subsequent event handler.

```python
from bifrost import solutions

async def sync_switch(install_id, org_id, halo_id, name, serial, existing_record_id=None):
    docs = await solutions.bind("bifrost-docs", installation_id=install_id)
    values = {"name": name, "configuration_type_name": "Network Switch"}
    if serial:
        values["serial_number"] = serial
    record = {
        "kind": "configurations",
        "organization_id": org_id,
        "source_id": f"asset:{halo_id}",
        "scope_locked": True,
        "values": values,
        "card": {"fields": {"asset_id": {"display": "Halo asset ID", "value": str(halo_id)}}},
    }
    if existing_record_id:
        record["record_id"] = existing_record_id
    result = await docs.records.upsert(source_system="halopsa", records=[record])
    return result["results"][0]
```

Only omit `existing_record_id` for a known source link or a verified new asset.
For an imported configuration, supply its verified Docs ID and a card to attach a
secondary identity. Hold ambiguous matches and cross-client moves for review.
See [identity and moves](RECORD_UPSERT_SCOPE.md#identity-and-moves).

For bulk work, accumulate up to 100 records before each call. Check every
`results` entry, checkpoint successful IDs, and retain failures for review.
An interruption can follow a committed write. Replay with the same IDs.
A provider Docs Editor or Administrator needs access to the affected organizations
and types. The SDK and queued workflow share validation, history and source links.

Use `scope_locked=True` on each sync item to reject customer moves and changes
to the flexible asset type. To store confidential assets, also supply
`require_restricted=True`. This requires administrator access and rejects an
existing unrestricted target. Neither flag changes access to an existing record.

## Match locations and check renewals

Pass `integration_source="halopsa"` to `records.find` for source IDs and the
selected integration card on inventory rows. Only the visible records in each
page are returned. A filtered page cannot establish uniqueness.

Use `records.sync_location("halopsa", site_id, org_id, values, record_id=existing_id)`
to adopt a verified imported location. Use a stable string such as `site:42` for
`site_id`. For a verified new location omit `record_id` and supply a name.
Subsequent calls can omit the target ID. Pass only nonempty address, phone and
name fields owned by the source. Notes and imported identities remain intact.
An archived target or a client move requires review.

Use `assets.expirations("domains")` or `assets.expirations("ssl-certificates")`
for authorized active inventory. Follow `next_offset`. A live expiry is
accompanied by `verified_at` when available. Check its freshness before opening
a ticket. Missing verification warrants review even if an imported date exists.

## Discover and read records

```python
from solutions.bifrost_docs import records

async def read_page(org_id, offset=0):
    page = await records.find("documents", organization_id=org_id, limit=25, offset=offset)
    ids = [item["id"] for item in page["items"]]
    documents = await records.get_many("documents", ids) if ids else []
    return documents, page["next_offset"]
```

Follow `next_offset` until it is null. Filtering can leave a page empty.
Provider reads enforce each record's restrictions. A batch read fails if any
record is inaccessible. Check `record.content_truncated` before using document
HTML as a complete copy. The worker limits requests and responses to 16 MiB.

| Module | Operations |
| --- | --- |
| `catalog` | Caller access, organizations, catalog and knowledge search |
| `records` | Provider find, get, get_many, update_many and archive. Asset creation and sync, editable fields, history and restore |
| `documents` | Tree, draft creation and editing, confirmed publication, updates, archive, delete and folder moves |
| `attachments` | Register a verified upload or delete a registered file |
| `assets` | Manage asset types and check a domain or certificate |
| `integrations` | Source branding and dashboard tiles |
| `passwords` | Create and verify encrypted credentials, rotate secrets and change archive state |

## Credentials

Use a provider Docs editor with password access. New credentials default to
restricted access and require a Docs administrator. Use an immutable account ID,
unique within the organization and source. Keep names, usernames, identifiers,
categories and URLs free of secrets. They are searchable metadata.

```python
from bifrost import SecretString, solutions

async def escrow_account(install_id, org_id, account_id, username, value):
    docs = await solutions.bind("bifrost-docs", installation_id=install_id)
    return await docs.passwords.escrow(
        organization_id=org_id, source_system="provisioning", external_id=str(account_id),
        name="Managed account", username=username, password=SecretString(value),
    )
```

Generate or retrieve the value inside the calling workflow. Keep plaintext out of
workflow inputs, results, logs and public fields. Wrap optional notes and OTP seeds
in SecretString too. Escrow verifies encrypted storage by reading it back and returns
only password_id and outcome (created or unchanged). Persist that ID. An identical
retry is safe. A different value, changed metadata or archived record requires review.
After a timeout, retry with the same material. Never generate another password
blindly. If provisioning fails after escrow, reconcile the account before retrying.

Use `await docs.passwords.set_secret(password_id=record_id, password=SecretString(value))`
for intentional rotations. Omitted fields are preserved and empty strings clear them.
The SDK exposes no plaintext retrieval method.

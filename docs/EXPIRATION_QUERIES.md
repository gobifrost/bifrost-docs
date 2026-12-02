# Querying expirations

Bifrost Docs does not send expiration alerts itself. Every date worth alerting on
is a plain table column, so any workflow can query it on a schedule and alert
however it likes (Halo ticket, Teams, email).

| What | Table | Column |
|---|---|---|
| Domain renewal | `docs-domains` | `expires_on` |
| SSL certificate | `docs-ssl-certificates` | `valid_until` |
| Configuration warranty | `docs-configurations` | `warranty_expires_at` (also `purchased_at`, `installed_at`) |
| Custom asset date fields | `docs-flexible-assets` | `traits.<field key>` (field definitions in `docs-flexible-asset-types.fields`) |

## Live results (preferred)

A daily workflow (`docs_site_checks_run`, 05:23 UTC) checks every domain and SSL
certificate live and writes `docs-site-checks`, one row per record with the
record's id. Prefer these columns: they come from the certificate the site
actually serves and from the registry itself, not from imported dates.

| Column | Meaning |
|---|---|
| `status` | `ok`, `warning`, `critical` or `unknown` (not reachable from Bifrost) |
| `summary`, `findings` | The most urgent finding, and all of them |
| `cert_expires_at`, `cert_trusted`, `cert_live` | Served certificate expiry and trust; `cert_live: false` means only the recorded certificate could be read |
| `registration_expires_at`, `registrar`, `nameservers` | From the registry's RDAP server (refreshed weekly, daily within 60 days of expiry) |
| `web_state`, `web_status`, `dns_changed_at` | Website reachability and the last meaningful DNS change |

`docs-dns-changes` keeps each detected DNS change, and `docs-dash-tiles` holds the
organization summary tile (any workflow may add its own tile with a different
`source_key`). For example, `tables.query("docs-site-checks", where={"status": {"in_": ["warning", "critical"]}})`
lists everything that needs attention.

## Imported dates

Every row has `organization_id`; skip `archived: true` rows (and `is_enabled: false`
configurations), which are retired records.

```python
from datetime import date, timedelta
from bifrost import tables, workflow

@workflow(name="docs_expiring_soon")
async def docs_expiring_soon(days: int = 30) -> list[dict]:
    today = date.today().isoformat()
    horizon = (date.today() + timedelta(days=days)).isoformat()
    due = []
    for table, column in (("docs-domains", "expires_on"), ("docs-ssl-certificates", "valid_until"),
                          ("docs-configurations", "warranty_expires_at")):
        page = await tables.query(table, where={column: {"gte": today, "lte": horizon}, "archived": {"ne": True}}, limit=1000)
        due += [{"table": table, "id": row.id, "organization_id": row.data.get("organization_id"),
                 "name": row.data.get("name"), "expires": row.data.get(column)} for row in page.documents]
    return due
```

Many imported dates are already in the past (for example, most IT Glue
configuration warranties), so filter from today forward, as above, or the first
run reports years of expired records.

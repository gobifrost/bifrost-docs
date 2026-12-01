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

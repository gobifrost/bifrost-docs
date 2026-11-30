"""Administrator maintenance for stored Docs source payloads."""

from __future__ import annotations

import time
from typing import Any

from bifrost import UserError, context, tables, workflow

from modules.itglue_api import scrub_secrets
from modules.migration_core import relationship_source_projection, stored_source_projection

COMPACTABLE_TABLES = (
    "docs-documents",
    "docs-document-folders",
    "docs-password-folders",
    "docs-configurations",
    "docs-locations",
    "docs-flexible-assets",
    "docs-flexible-asset-types",
    "docs-configuration-types",
    "docs-configuration-statuses",
    "docs-relationships",
)
_PAGE = 200


def _require_operator() -> None:
    organization = getattr(context, "organization", None)
    if not (getattr(context, "is_platform_admin", False) or getattr(organization, "is_provider", False)):
        raise UserError("Maintenance is restricted to provider or platform administrators")


def compact_raw(table: str, raw: Any) -> Any:
    if table == "docs-relationships":
        return relationship_source_projection(raw, scrub_secrets) if isinstance(raw, dict) else raw
    if not isinstance(raw, dict) or "_included" not in raw:
        return raw
    return stored_source_projection(raw, scrub_secrets)


@workflow(
    name="docs_compact_stored_sources",
    description="Remove embedded IT Glue included records from stored source payloads, resumably.",
    category="Bifrost Docs Migration",
)
async def docs_compact_stored_sources(table: str | None = None, after_id: str = "", budget_seconds: int = 240, dry_run: bool = False) -> dict[str, Any]:
    """Process tables in order from a cursor until the time budget ends; call again with the returned cursor."""
    _require_operator()
    if table is not None and table not in COMPACTABLE_TABLES:
        raise UserError("Unsupported table")
    deadline = time.monotonic() + max(10, min(int(budget_seconds), 1500))
    order = list(COMPACTABLE_TABLES)
    index = order.index(table) if table else 0
    cursor = after_id or ""
    scanned = changed = 0
    while index < len(order):
        name = order[index]
        page = await tables.query(name, after_document_id=cursor, limit=_PAGE, skip_count=True)
        rows = list(page.documents or [])
        for row in rows:
            scanned += 1
            data = row.data if isinstance(row.data, dict) else {}
            raw = data.get("raw")
            compacted = compact_raw(name, raw)
            if compacted != raw:
                changed += 1
                if not dry_run:
                    await tables.update(name, str(row.id), {"raw": compacted}, scope=data.get("organization_id") or None)
        if len(rows) < _PAGE:
            index += 1
            cursor = ""
        else:
            cursor = str(rows[-1].id)
        if time.monotonic() >= deadline:
            break
    done = index >= len(order)
    return {
        "done": done,
        "next_table": None if done else order[index],
        "next_after_id": None if done else cursor,
        "scanned": scanned,
        "changed": changed,
        "dry_run": dry_run,
    }

"""Administrator maintenance for stored Docs source payloads."""

from __future__ import annotations

import time
from typing import Any

from bifrost import UserError, context, tables, users, workflow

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
    if not dry_run:
        active = await tables.query("docs-migration-runs", where={"status": {"in": ["queued", "running"]}}, limit=1)
        if list(active.documents or []):
            raise UserError("A migration run is active; compact stored sources after it finishes")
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


@workflow(
    name="docs_backfill_audit_actor_names",
    description="Record display names on Docs audit events that only carry a user ID.",
    category="Bifrost Docs Migration",
)
async def docs_backfill_audit_actor_names(after_id: str = "", budget_seconds: int = 240) -> dict[str, Any]:
    _require_operator()
    deadline = time.monotonic() + max(10, min(int(budget_seconds), 1500))
    names: dict[str, str | None] = {}
    cursor = after_id or ""
    scanned = changed = 0
    while time.monotonic() < deadline:
        page = await tables.query("docs-audit-events", after_document_id=cursor, limit=_PAGE, skip_count=True)
        rows = list(page.documents or [])
        for row in rows:
            scanned += 1
            data = row.data if isinstance(row.data, dict) else {}
            actor = str(data.get("actor") or "")
            if data.get("actor_name") or len(actor) != 36:
                continue
            if actor not in names:
                try:
                    user = await users.get(actor)
                except Exception:
                    user = None
                names[actor] = (getattr(user, "name", None) or getattr(user, "email", None)) if user else None
            if names[actor]:
                changed += 1
                await tables.update("docs-audit-events", str(row.id), {"actor_name": names[actor]}, scope=data.get("organization_id") or None)
        if len(rows) < _PAGE:
            return {"done": True, "scanned": scanned, "changed": changed, "next_after_id": None}
        cursor = str(rows[-1].id)
    return {"done": False, "scanned": scanned, "changed": changed, "next_after_id": cursor}

"""One-off consolidation of per-organization IT Glue asset type copies into shared rows."""

from __future__ import annotations

import asyncio
from typing import Any

from bifrost import UserError, context, tables, workflow

from modules import docs_access
from modules.migration_core import shared_asset_type_id, stable_id

TYPES_TABLE = "docs-flexible-asset-types"
ASSETS_TABLE = "docs-flexible-assets"
GRANTS_TABLE = "docs-type-grants"
STAFF_TABLE = "docs-staff-access"
MAP_TABLE = "docs-source-map"
_PAGE = 1000
_CONCURRENCY = 10


def _data(row: Any) -> dict[str, Any]:
    data = getattr(row, "data", None)
    return dict(data) if isinstance(data, dict) else {}


async def _all(table: str, where: dict[str, Any] | None = None) -> list[Any]:
    rows: list[Any] = []
    cursor = ""
    while True:
        page = await tables.query(table, where=where or None, after_document_id=cursor, limit=_PAGE, skip_count=True)
        batch = list(page.documents or [])
        rows.extend(batch)
        if len(batch) < _PAGE:
            return rows
        cursor = str(batch[-1].id)


async def _gather(jobs: list[Any]) -> None:
    for start in range(0, len(jobs), _CONCURRENCY):
        await asyncio.gather(*jobs[start:start + _CONCURRENCY])


def plan_type_consolidation(type_rows: list[tuple[str, dict[str, Any]]], provider_org_id: str) -> tuple[dict[str, dict[str, Any]], dict[str, str]]:
    """Shared rows to write (by shared id) and the old-copy -> shared id map.

    The provider's copy is the template when present; every copy is identical today.
    Native (non IT Glue) rows and rows already shared are left alone.
    """
    groups: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    for row_id, data in type_rows:
        source_id = str(data.get("source_id") or "").strip()
        if data.get("source_system") != "itglue" or not source_id:
            continue
        groups.setdefault(source_id, []).append((row_id, data))
    shared: dict[str, dict[str, Any]] = {}
    remap: dict[str, str] = {}
    for source_id, members in groups.items():
        target = shared_asset_type_id(source_id)
        template = next((data for _, data in members if data.get("organization_id") == provider_org_id), members[0][1])
        shared[target] = {**template, "organization_id": None}
        for row_id, _ in members:
            if row_id != target:
                remap[row_id] = target
    return shared, remap


@workflow(
    name="docs_consolidate_asset_types",
    description="Merge the per-organization copies of each IT Glue asset type into one shared row and repoint assets and grants.",
    category="Bifrost Docs",
)
async def docs_consolidate_asset_types(dry_run: bool = True, delete_copies: bool = False) -> dict[str, Any]:
    if not docs_access.caller_is_provider(context):
        raise UserError("Only provider Docs administrators can consolidate asset types")
    provider = str(getattr(context, "org_id", "") or "")
    type_rows = [(str(row.id), _data(row)) for row in await _all(TYPES_TABLE)]
    shared, remap = plan_type_consolidation(type_rows, provider)
    old_ids = set(remap)

    assets = [row for row in await _all(ASSETS_TABLE) if str(_data(row).get("flexible_asset_type_id") or "") in old_ids]

    grant_writes: dict[str, dict[str, Any]] = {}
    grant_deletes: set[str] = set()
    for row in await _all(GRANTS_TABLE):
        data = _data(row)
        old = str(data.get("type_key") or "")
        if old not in remap:
            continue
        new = remap[old]
        org = str(data.get("organization_id") or "")
        kind = str(data.get("principal_kind") or "")
        principal = str(data.get("principal_id") or "")
        row_id = str(row.id)
        if row_id == stable_id(org, "type-grant", f"{kind}:{principal}:{old}"):
            new_id = stable_id(org, "type-grant", f"{kind}:{principal}:{new}")
        elif row_id == stable_id(org, "type-grant-default", old):
            new_id = stable_id(org, "type-grant-default", new)
        else:
            new_id = row_id
        grant_writes[new_id] = {**data, "type_key": new}
        if new_id != row_id:
            grant_deletes.add(row_id)
    grant_deletes -= set(grant_writes)

    staff_writes: dict[str, dict[str, Any]] = {}
    staff_deletes: set[str] = set()
    for row in await _all(STAFF_TABLE, {"kind": "type"}):
        data = _data(row)
        old = str(data.get("value") or "")
        if old not in remap:
            continue
        new = remap[old]
        new_id = stable_id(str(data.get("organization_id") or ""), "staff-access", f"{data.get('user_id')}:type:{new}")
        staff_writes[new_id] = {**data, "value": new}
        if new_id != str(row.id):
            staff_deletes.add(str(row.id))
    staff_deletes -= set(staff_writes)

    maps = [row for row in await _all(MAP_TABLE, {"resource_type": "flexible_asset_types"})
            if str(_data(row).get("destination_id") or "") in old_ids]

    stats = {
        "dry_run": dry_run, "type_rows": len(type_rows), "shared_types": len(shared), "copies": len(remap),
        "assets_repointed": len(assets), "grants_written": len(grant_writes), "grants_removed": len(grant_deletes),
        "staff_written": len(staff_writes), "staff_removed": len(staff_deletes), "maps_repointed": len(maps),
        "copies_deleted": 0,
    }
    if dry_run:
        return stats

    await _gather([tables.upsert(TYPES_TABLE, type_id, data) for type_id, data in shared.items()])
    await _gather([tables.update(ASSETS_TABLE, str(row.id), {"flexible_asset_type_id": remap[str(_data(row)["flexible_asset_type_id"])]}) for row in assets])
    await _gather([tables.upsert(GRANTS_TABLE, row_id, data) for row_id, data in grant_writes.items()])
    await _gather([tables.delete_document(GRANTS_TABLE, row_id) for row_id in grant_deletes])
    await _gather([tables.upsert(STAFF_TABLE, row_id, data) for row_id, data in staff_writes.items()])
    await _gather([tables.delete_document(STAFF_TABLE, row_id) for row_id in staff_deletes])
    await _gather([tables.update(MAP_TABLE, str(row.id), {"destination_id": remap[str(_data(row)["destination_id"])]}) for row in maps])
    if delete_copies:
        await _gather([tables.delete_document(TYPES_TABLE, row_id) for row_id in remap])
        stats["copies_deleted"] = len(remap)
    return stats

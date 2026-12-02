"""Record-type access for Docs (the IT Glue "asset type" group permissions equivalent).

Grants are rows in ``docs-type-grants``: an organization-wide default plus
optional grants for individual users, unioned. Provider staff see
every type. Table policies enforce grants through the ``docs_allowed_types``
claim; workflows use ``modules.docs_access.allowed_types``.
"""

from __future__ import annotations

from typing import Any

from bifrost import UserError, context, organizations, tables, users, workflow

from modules.docs_access import ALL_ASSETS, CORE_TYPES, DEFAULT_CUSTOMER_TYPES, GRANTS_TABLE, allowed_types, caller_is_provider, grant_file_prefixes, require_docs_admin
from modules.migration_core import stable_id

PRINCIPAL_KINDS = {"organization", "user"}


def _field(item: Any, name: str) -> Any:
    return item.get(name) if isinstance(item, dict) else getattr(item, name, None)


async def _require_access_admin() -> None:
    await require_docs_admin("Managing Docs access")
    if not caller_is_provider():
        raise UserError("Only provider administrators manage Docs access")


async def _grant_rows(organization_id: str) -> list[Any]:
    rows: list[Any] = []
    offset = 0
    while True:
        page = await tables.query(GRANTS_TABLE, where={"organization_id": organization_id}, limit=500, offset=offset)
        batch = list(page.documents or [])
        rows.extend(batch)
        if len(batch) < 500:
            return rows
        offset += len(batch)


def _valid_type_key(key: str) -> bool:
    if key in CORE_TYPES or key == ALL_ASSETS:
        return True
    parts = key.split("-")
    return len(key) == 36 and len(parts) == 5  # a custom asset type ID


@workflow(name="docs_my_access", description="Record types the caller may see in an organization.", category="Bifrost Docs")
async def docs_my_access(organization_id: str | None = None) -> dict[str, Any]:
    target = str(organization_id or getattr(context, "org_id", "") or "")
    if not caller_is_provider() and target != str(getattr(context, "org_id", "") or ""):
        raise UserError("You can view access only for your own organization")
    allowed = await allowed_types(target) if target else None
    return {"organization_id": target, "all_types": allowed is None, "types": sorted(allowed or [])}


@workflow(name="docs_access_overview", description="Organization-wide, role and user record-type grants plus the organization's users.", category="Bifrost Docs")
async def docs_access_overview(organization_id: str) -> dict[str, Any]:
    await _require_access_admin()
    target = str(organization_id or "").strip()
    if not target:
        raise UserError("organization_id is required")
    principals: dict[tuple[str, str], dict[str, Any]] = {}
    for row in await _grant_rows(target):
        data = row.data if isinstance(row.data, dict) else {}
        key = (str(data.get("principal_kind")), str(data.get("principal_id")))
        entry = principals.setdefault(key, {"principal_kind": key[0], "principal_id": key[1], "principal_label": data.get("principal_label") or key[1], "type_keys": []})
        entry["type_keys"].append(str(data.get("type_key")))
    people = []
    for user in await users.list(org_id=target) or []:
        if _field(user, "is_active") is False:
            continue
        people.append({"id": str(_field(user, "id")), "name": _field(user, "name") or _field(user, "email"), "email": _field(user, "email")})
    people.sort(key=lambda person: str(person["name"] or "").casefold())
    return {"organization_id": target, "grants": sorted(principals.values(), key=lambda g: (g["principal_kind"] != "organization", str(g["principal_label"]).casefold())), "users": people}


@workflow(name="docs_set_access", description="Replace the record types granted to an organization, role, or user.", category="Bifrost Docs")
async def docs_set_access(organization_id: str, principal_kind: str, principal_id: str, type_keys: list[str], principal_label: str | None = None) -> dict[str, Any]:
    await _require_access_admin()
    target = str(organization_id or "").strip()
    kind = str(principal_kind or "").strip()
    principal = target if kind == "organization" else str(principal_id or "").strip()
    if not target or kind not in PRINCIPAL_KINDS or not principal:
        raise UserError("organization_id, a principal_kind of organization or user, and principal_id are required")
    keys = sorted({str(key).strip() for key in type_keys or [] if str(key).strip()})
    invalid = [key for key in keys if not _valid_type_key(key)]
    if invalid:
        raise UserError(f"Unknown record types: {', '.join(invalid)}")
    existing = [row for row in await _grant_rows(target) if _field(row.data, "principal_kind") == kind and str(_field(row.data, "principal_id")) == principal]
    keep = {str(_field(row.data, "type_key")) for row in existing
            if _field(row.data, "itglue_path_prefix") == grant_file_prefixes(target, str(_field(row.data, "type_key")))["itglue_path_prefix"]}
    for row in existing:
        if str(_field(row.data, "type_key")) not in keys:
            await tables.delete_document(GRANTS_TABLE, str(row.id), scope=target)
    label = (principal_label or ("Everyone" if kind == "organization" else principal))[:200]
    for key in keys:
        if key in keep:
            continue
        await tables.upsert(GRANTS_TABLE, stable_id(target, "type-grant", f"{kind}:{principal}:{key}"), {
            "organization_id": target, "principal_kind": kind, "principal_id": principal, "principal_label": label, "type_key": key,
            **grant_file_prefixes(target, key),
        })
    return {"organization_id": target, "principal_kind": kind, "principal_id": principal, "type_keys": keys}


@workflow(name="docs_seed_access_defaults", description="Give customer organizations without an organization-wide grant the default record types.", category="Bifrost Docs")
async def docs_seed_access_defaults(dry_run: bool = False) -> dict[str, Any]:
    await _require_access_admin()
    seeded: list[str] = []
    for organization in await organizations.list() or []:
        org_id = str(_field(organization, "id") or "")
        if not org_id or _field(organization, "is_provider") or _field(organization, "is_active") is False:
            continue
        if any(_field(row.data, "principal_kind") == "organization" for row in await _grant_rows(org_id)):
            continue
        seeded.append(org_id)
        if not dry_run:
            await docs_set_access(org_id, "organization", org_id, list(DEFAULT_CUSTOMER_TYPES), "Everyone")
    return {"seeded": len(seeded), "dry_run": dry_run, "default_types": list(DEFAULT_CUSTOMER_TYPES)}


@workflow(name="docs_backfill_grant_file_prefixes", description="Add the per-type managed-file prefixes to existing record-type grants.", category="Bifrost Docs")
async def docs_backfill_grant_file_prefixes(dry_run: bool = False) -> dict[str, Any]:
    """Grants written before file prefixes existed unlock no customer files until backfilled."""
    await _require_access_admin()
    updated = 0
    organization_ids = {str(_field(org, "id") or "") for org in await organizations.list() or []}
    for org_id in sorted(organization_ids - {""}):
        for row in await _grant_rows(org_id):
            data = row.data if isinstance(row.data, dict) else {}
            wanted = grant_file_prefixes(org_id, str(data.get("type_key") or ""))
            if all(data.get(key) == value for key, value in wanted.items()):
                continue
            updated += 1
            if not dry_run:
                await tables.upsert(GRANTS_TABLE, str(row.id), {**data, **wanted})
    return {"updated": updated, "dry_run": dry_run}

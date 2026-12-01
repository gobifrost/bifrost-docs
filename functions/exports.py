"""Organization exports: one zip of per-kind CSVs, attachments and a manifest.

An export covers one or more organizations. ``docs_export_start`` authorizes the
caller and freezes a plan (organizations, the record kinds each may export, and
the restriction/secret settings) into a ``docs-exports`` row. A chain of
asynchronous ``docs_export_step`` executions then pages through each
organization's tables under a time budget, checkpointing CSV page parts to
managed storage, and finally assembles the zip. Each step holds a generation
lease, so a late or duplicate step can never overwrite newer progress.

Workflows run with Full Access, so every access rule the table policies apply
is applied here: provider vs. customer organization scope, the
``docs_allowed_types`` grants, and restricted rows only for Docs
Administrators. Password values are never exported unless a platform
administrator asks for them explicitly; that export is audited per
organization and its zip can be downloaded only by platform administrators.
"""

from __future__ import annotations

import csv
import io
import json
import re
import time
import uuid
import zipfile
from datetime import datetime, timezone
from typing import Any

from bifrost import UserError, context, files, organizations, tables, workflow, workflows

from modules import docs_access
from modules.docs_secrets import decrypt_with, load_keyring

EXPORTS_TABLE = "docs-exports"
AUDIT_TABLE = "docs-audit-events"
STEP_REF = "functions/exports.py::docs_export_step"
EXPORT_LOCATION = "docs-exports"
ACTIVE = frozenset({"queued", "running", "assembling"})
FORMAT_VERSION = 1
PAGE_SIZE = 500
MAX_ROWS_PER_KIND = 50_000
MAX_ORGANIZATIONS = 100
STEP_BUDGET_SECONDS = 240
MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_FILES_BYTES = 50 * 1024 * 1024
_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")

# Columns per kind are fixed so every CSV has a stable header and nothing new
# (imported payloads, ciphertext) can leak in through a schema change.
_SOURCE = ["source_system", "source_id", "source_url", "source_updated_at"]
KINDS: dict[str, dict[str, Any]] = {
    "documents": {"table": "docs-documents", "type_key": "documents", "restricted": True,
                  "columns": ["id", "organization_id", "name", "folder_id", "status", "visibility", "archived", "restricted", "published_at", *_SOURCE, "content"]},
    "document_folders": {"table": "docs-document-folders", "type_key": "documents", "restricted": True,
                         "columns": ["id", "organization_id", "name", "parent_id", "restricted", "source_system", "source_id"]},
    "configurations": {"table": "docs-configurations", "type_key": "configurations", "restricted": False,
                       "columns": ["id", "organization_id", "name", "hostname", "configuration_type_name", "configuration_status_name", "manufacturer_name", "model_name", "serial_number", "asset_tag", "ip_address", "primary_ip", "mac_address", "installed_at", "purchased_at", "warranty_expires_at", "is_enabled", "archived", "interfaces", "notes", "source_system", "source_id", "source_updated_at"]},
    "locations": {"table": "docs-locations", "type_key": "locations", "restricted": False,
                  "columns": ["id", "organization_id", "name", "address_1", "address_2", "city", "region", "postal_code", "country", "phone", "notes", "is_enabled", "archived", "source_system", "source_id", "source_updated_at"]},
    "passwords": {"table": "docs-passwords", "type_key": "passwords", "restricted": True,
                  "columns": ["id", "organization_id", "name", "username", "url", "category_name", "folder_id", "resource_type", "resource_id", "has_password", "has_totp", "has_notes", "restricted", "archived", *_SOURCE]},
    "password_folders": {"table": "docs-password-folders", "type_key": "passwords", "restricted": True,
                         "columns": ["id", "organization_id", "name", "parent_id", "restricted", "source_system", "source_id"]},
    "domains": {"table": "docs-domains", "type_key": "domains", "restricted": True, "optional": True,
                "columns": ["id", "organization_id", "name", "registrar_name", "expires_on", "notes", "restricted", "archived", *_SOURCE]},
    "ssl_certificates": {"table": "docs-ssl-certificates", "type_key": "ssl-certificates", "restricted": True, "optional": True,
                         "columns": ["id", "organization_id", "name", "host", "issued_by", "issuer_organization", "signature_algorithm", "valid_until", "certificate", "notes", "restricted", "archived", *_SOURCE]},
    "flexible_asset_types": {"table": "docs-flexible-asset-types", "type_key": "flexible-assets", "restricted": False,
                             "columns": ["id", "organization_id", "name", "icon", "active", "fields", "source_system", "source_id"]},
    "flexible_assets": {"table": "docs-flexible-assets", "type_key": "flexible-assets", "restricted": True,
                        "columns": ["id", "organization_id", "flexible_asset_type_id", "name", "traits", "is_enabled", "archived", "restricted", "source_system", "source_id", "source_updated_at"]},
    "attachments": {"table": "docs-attachments", "type_key": None, "restricted": True,
                    "columns": ["id", "organization_id", "parent_type", "parent_id", "file_kind", "file_name", "content_type", "size_bytes", "sha256", "restricted", "quarantined", "storage_location", "storage_path", "export_path", "included_in_export"]},
}
KIND_ORDER = tuple(KINDS)
PASSWORD_SECRET_COLUMNS = ["password", "password_notes", "otp_secret"]
_ATTACHMENT_PARENT_KINDS = {"documents": "documents", "configurations": "configurations", "locations": "locations", "flexible_assets": "flexible_assets"}
PUBLIC_FIELDS = ("organization_ids", "organization_names", "kinds", "include_passwords", "status", "phase", "counts",
                 "files_included", "files_skipped", "file_name", "size_bytes", "requested_by", "requested_by_name",
                 "created_at", "updated_at", "completed_at", "error")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _data(row: Any) -> dict[str, Any]:
    value = getattr(row, "data", None)
    return value if isinstance(value, dict) else {}


def _caller_org_id() -> str:
    return str(getattr(context, "org_id", "") or "").strip()


def _is_platform_admin() -> bool:
    return bool(docs_access._identity()[1])


def _organization_field(organization: Any, field: str, default: Any = None) -> Any:
    if isinstance(organization, dict):
        return organization.get(field, default)
    return getattr(organization, field, default)


def _slug(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "-", value).strip("-")[:60] or "organization"


def safe_file_name(value: Any) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", str(value or "").strip()).strip("._")
    return (cleaned or "file")[:180]


def csv_cell(value: Any) -> str:
    """Serialize one value; text that a spreadsheet would run as a formula is quoted."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False, sort_keys=True)
    text = str(value)
    return f"'{text}" if text.startswith(_FORMULA_PREFIXES) else text


def csv_text(columns: list[str], records: list[dict[str, Any]], *, header: bool) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")
    if header:
        writer.writerow(columns)
    for record in records:
        writer.writerow([csv_cell(record.get(column)) for column in columns])
    return buffer.getvalue()


def kind_columns(kind: str, include_passwords: bool) -> list[str]:
    columns = list(KINDS[kind]["columns"])
    if kind == "passwords" and include_passwords:
        columns += PASSWORD_SECRET_COLUMNS
    return columns


def public_export(row_id: str, data: dict[str, Any]) -> dict[str, Any]:
    result = {"id": row_id, **{field: data.get(field) for field in PUBLIC_FIELDS}}
    result["downloadable"] = data.get("status") == "completed" and bool(data.get("file_path"))
    return result


async def _audit(organization_id: str, event_type: str, export_id: str, summary: str, metadata: dict[str, Any] | None = None) -> None:
    user_id, _ = docs_access._identity()
    await tables.insert(AUDIT_TABLE, {
        "organization_id": organization_id,
        "event_type": event_type,
        "entity_type": "export",
        "entity_id": export_id,
        "summary": summary,
        "actor": user_id or "workflow",
        "actor_name": str(getattr(context, "name", None) or getattr(context, "email", None) or "") or None,
        "occurred_at": _now(),
        "metadata": metadata or {},
    })


def normalize_organization_ids(values: Any) -> list[str]:
    if isinstance(values, str):
        values = [values]
    if not isinstance(values, (list, tuple)):
        raise UserError("organization_ids must be a list of organization IDs")
    result: list[str] = []
    for value in values:
        text = str(value or "").strip()
        if text and text not in result:
            result.append(text)
    if not result:
        raise UserError("Choose at least one organization to export")
    if len(result) > MAX_ORGANIZATIONS:
        raise UserError(f"An export can include at most {MAX_ORGANIZATIONS} organizations")
    return result


def normalize_kinds(values: Any) -> list[str]:
    if values is None:
        return list(KIND_ORDER)
    if isinstance(values, str):
        values = [values]
    wanted = {str(value).strip() for value in values or [] if str(value).strip()}
    unknown = wanted - set(KINDS)
    if unknown:
        raise UserError(f"Unknown export kinds: {', '.join(sorted(unknown))}")
    if not wanted:
        raise UserError("Choose at least one kind of record to export")
    return [kind for kind in KIND_ORDER if kind in wanted]


async def _authorized_organizations(organization_ids: list[str]) -> dict[str, str]:
    """Return {id: name} for the organizations this caller may export, or raise."""
    if not docs_access.caller_is_provider():
        own = _caller_org_id()
        if not own or any(org_id != own for org_id in organization_ids):
            raise UserError("You can export only your own organization")
        organization = getattr(context, "organization", None)
        return {own: str(_organization_field(organization, "name", "") or own)}
    directory = {
        str(_organization_field(organization, "id", "") or ""): str(_organization_field(organization, "name", "") or _organization_field(organization, "id", ""))
        for organization in await organizations.list() or []
        if bool(_organization_field(organization, "is_active", True))
    }
    missing = [org_id for org_id in organization_ids if org_id not in directory]
    if missing:
        raise UserError("One or more organizations are not available for export")
    return {org_id: directory[org_id] for org_id in organization_ids}


def _kind_allowed(kind: str, allowed: set[str] | None) -> bool:
    if kind == "attachments":
        return True  # filtered per parent kind while paging
    type_key = KINDS[kind]["type_key"]
    if type_key == "flexible-assets":
        if allowed is None:
            return True
        return docs_access.ALL_ASSETS in allowed or any(key not in docs_access.CORE_TYPES for key in allowed)
    return docs_access.type_allowed(allowed, type_key)


async def build_plan(organization_ids: list[str], kinds: list[str], names: dict[str, str]) -> list[dict[str, Any]]:
    plan: list[dict[str, Any]] = []
    used_dirs: set[str] = set()
    for org_id in organization_ids:
        allowed = await docs_access.allowed_types(org_id)
        org_kinds = [kind for kind in kinds if _kind_allowed(kind, allowed)]
        asset_type_ids = None if allowed is None or docs_access.ALL_ASSETS in allowed else sorted(key for key in allowed if key not in docs_access.CORE_TYPES)
        directory = _slug(names[org_id])
        if directory in used_dirs:
            directory = f"{directory}-{_slug(org_id)[:8]}"
        used_dirs.add(directory)
        plan.append({"id": org_id, "name": names[org_id], "dir": directory, "kinds": org_kinds, "asset_type_ids": asset_type_ids,
                     "allowed_types": None if allowed is None else sorted(allowed)})
    return plan


def _tasks(plan: list[dict[str, Any]]) -> list[tuple[int, str]]:
    return [(index, kind) for index, org in enumerate(plan) for kind in org["kinds"]]


def _restriction_filter(kind: str, include_restricted: bool) -> dict[str, Any]:
    return {} if include_restricted or not KINDS[kind]["restricted"] else {"restricted": False}


def _row_visible(kind: str, data: dict[str, Any], org: dict[str, Any], include_restricted: bool) -> bool:
    if data.get("organization_id") != org["id"]:
        return False
    if KINDS[kind]["restricted"] and not include_restricted and not docs_access.is_unrestricted(data):
        return False
    asset_type_ids = org.get("asset_type_ids")
    if kind == "flexible_assets" and asset_type_ids is not None:
        return str(data.get("flexible_asset_type_id") or "") in asset_type_ids
    if kind == "attachments":
        parent_kind = _ATTACHMENT_PARENT_KINDS.get(str(data.get("parent_type") or ""))
        if parent_kind is None:
            return False
        if parent_kind == "flexible_assets":
            # Per-type asset grants cannot be proven from attachment metadata alone.
            return asset_type_ids is None
        allowed = org.get("allowed_types")
        return docs_access.type_allowed(None if allowed is None else set(allowed), KINDS[parent_kind]["type_key"])
    return True


def _record(kind: str, row_id: str, data: dict[str, Any]) -> dict[str, Any]:
    return {"id": row_id, **{key: value for key, value in data.items() if key in KINDS[kind]["columns"] and key != "id"}}


def _attachment_record(row_id: str, data: dict[str, Any], org: dict[str, Any], state: dict[str, Any]) -> dict[str, Any]:
    record = _record("attachments", row_id, data)
    size = data.get("size_bytes")
    export_path = f"{org['dir']}/files/{safe_file_name(row_id)}/{safe_file_name(data.get('file_name'))}"
    include = (
        not data.get("quarantined") and isinstance(size, int) and 0 <= size <= MAX_FILE_BYTES
        and bool(data.get("storage_path")) and bool(data.get("storage_location"))
        and int(state.get("files_bytes") or 0) + size <= MAX_FILES_BYTES
    )
    if include:
        state["files_bytes"] = int(state.get("files_bytes") or 0) + size
        state["files_included"] = int(state.get("files_included") or 0) + 1
    else:
        state["files_skipped"] = int(state.get("files_skipped") or 0) + 1
    record.update(export_path=export_path if include else "", included_in_export=include)
    return record


async def export_page(export: dict[str, Any], state: dict[str, Any], org: dict[str, Any], kind: str) -> bool:
    """Write the next page of one organization's kind; return True when the kind is complete."""
    spec = KINDS[kind]
    include_restricted = bool(export.get("include_restricted"))
    include_passwords = bool(export.get("include_passwords"))
    where: dict[str, Any] = {"organization_id": org["id"], **_restriction_filter(kind, include_restricted)}
    try:
        page = await tables.query(spec["table"], where=where, after_document_id=state.get("cursor") or "", limit=PAGE_SIZE, skip_count=True)
    except Exception:
        if spec.get("optional") and not state.get("cursor"):
            state.setdefault("unavailable", {}).setdefault(org["id"], []).append(kind)
            return True
        raise
    rows = list(page.documents or [])
    records: list[dict[str, Any]] = []
    keyring = await load_keyring() if kind == "passwords" and include_passwords and rows else None
    allowed_type_ids = set(org.get("asset_type_ids") or [])
    for row in rows:
        row_id = str(row.id)
        data = _data(row)
        if kind == "flexible_asset_types" and org.get("asset_type_ids") is not None:
            if data.get("organization_id") != org["id"] or row_id not in allowed_type_ids:
                continue
        elif not _row_visible(kind, data, org, include_restricted):
            continue
        if kind == "attachments":
            records.append(_attachment_record(row_id, data, org, state))
            continue
        record = _record(kind, row_id, data)
        if keyring is not None:
            secret = decrypt_with(keyring, org["id"], spec["table"], row_id, data)
            record.update(password=secret.get("password", ""), password_notes=secret.get("notes", ""), otp_secret=secret.get("otp_secret", ""))
        records.append(record)
    counts = state.setdefault("counts", {}).setdefault(org["id"], {})
    counts[kind] = int(counts.get(kind) or 0) + len(records)
    if counts[kind] > MAX_ROWS_PER_KIND:
        raise UserError(f"{org['name']} has more than {MAX_ROWS_PER_KIND:,} {kind.replace('_', ' ')}; export fewer kinds or contact support")
    if records:
        path = f"{export['prefix']}/parts/{state['task_index']:04d}-{state.get('page', 0):05d}.csv"
        await files.write(path, csv_text(kind_columns(kind, include_passwords), records, header=False), location=EXPORT_LOCATION, scope=export["scope"])
        state.setdefault("parts", []).append({"task": state["task_index"], "path": path})
    state["page"] = int(state.get("page") or 0) + 1
    if len(rows) < PAGE_SIZE:
        return True
    state["cursor"] = str(rows[-1].id)
    return False


async def assemble(export_id: str, export: dict[str, Any], state: dict[str, Any]) -> tuple[bytes, dict[str, Any]]:
    plan = export["plan"]
    include_passwords = bool(export.get("include_passwords"))
    tasks = _tasks(plan)
    buffer = io.BytesIO()
    failed_files: list[str] = []
    included_bytes = 0
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for task_index, (org_index, kind) in enumerate(tasks):
            org = plan[org_index]
            if kind in (state.get("unavailable") or {}).get(org["id"], []):
                continue
            columns = kind_columns(kind, include_passwords)
            body = [await files.read(part["path"], location=EXPORT_LOCATION, scope=export["scope"]) for part in state.get("parts", []) if part["task"] == task_index]
            archive.writestr(f"{org['dir']}/{kind}.csv", csv_text(columns, [], header=True) + "".join(body))
            if kind != "attachments":
                continue
            for record in csv.DictReader(io.StringIO(csv_text(columns, [], header=True) + "".join(body))):
                if record.get("included_in_export") != "true":
                    continue
                try:
                    content = await files.read_bytes(record["storage_path"], location=record["storage_location"], scope=org["id"])
                except Exception:
                    failed_files.append(record["id"])
                    continue
                archive.writestr(record["export_path"], content)
                included_bytes += len(content)
        manifest = {
            "format": "bifrost-docs-export",
            "format_version": FORMAT_VERSION,
            "export_id": export_id,
            "created_at": export.get("created_at"),
            "completed_at": _now(),
            "requested_by": export.get("requested_by"),
            "secrets_included": include_passwords,
            "restricted_records_included": bool(export.get("include_restricted")),
            "kinds": export.get("kinds"),
            "organizations": [
                {"id": org["id"], "name": org["name"], "directory": org["dir"], "kinds": org["kinds"],
                 "counts": (state.get("counts") or {}).get(org["id"], {}),
                 "unavailable_kinds": (state.get("unavailable") or {}).get(org["id"], [])}
                for org in plan
            ],
            "files": {
                "included": int(state.get("files_included") or 0) - len(failed_files),
                "included_bytes": included_bytes,
                "listed_only": int(state.get("files_skipped") or 0),
                "failed_attachment_ids": failed_files,
                "per_file_limit_bytes": MAX_FILE_BYTES,
                "total_limit_bytes": MAX_FILES_BYTES,
            },
            "notes": [
                "Each organization directory holds one CSV per record kind; documents.csv carries document HTML in its content column.",
                "attachments.csv lists every attachment; files over the size limits are listed with included_in_export=false.",
                "Password values are excluded." if not include_passwords else "passwords.csv contains decrypted password values. Store this file securely.",
            ],
        }
        archive.writestr("manifest.json", json.dumps(manifest, indent=2, ensure_ascii=False))
    return buffer.getvalue(), manifest


async def _get_export(export_id: str) -> dict[str, Any]:
    row = await tables.get(EXPORTS_TABLE, str(export_id or "").strip())
    if row is None:
        raise UserError("Export not found")
    return _data(row)


async def _save(export_id: str, changes: dict[str, Any]) -> None:
    await tables.update(EXPORTS_TABLE, export_id, {**changes, "updated_at": _now()})


async def _dispatch(export_id: str, generation: str) -> None:
    execution_id = await workflows.execute(STEP_REF, input_data={"export_id": export_id, "generation": generation})
    current = await _get_export(export_id)
    if (current.get("state") or {}).get("generation") == generation:
        await _save(export_id, {"execution_id": execution_id})


def _may_view(data: dict[str, Any]) -> bool:
    if docs_access.caller_is_provider():
        return True
    own = _caller_org_id()
    return bool(own) and data.get("requester_organization_id") == own and all(org_id == own for org_id in data.get("organization_ids") or [])


@workflow(name="docs_export_start", description="Start an asynchronous CSV and file export for one or more organizations.", category="Bifrost Docs")
async def docs_export_start(organization_ids: list[str], kinds: list[str] | None = None, include_passwords: bool = False) -> dict[str, Any]:
    await docs_access.require_docs_admin("Exporting organizations")
    org_ids = normalize_organization_ids(organization_ids)
    selected = normalize_kinds(kinds)
    if include_passwords and not _is_platform_admin():
        raise UserError("Only platform administrators can include password values in an export")
    if include_passwords and "passwords" not in selected:
        raise UserError("Include the passwords kind to export password values")
    names = await _authorized_organizations(org_ids)
    plan = await build_plan(org_ids, selected, names)
    include_restricted = await docs_access.caller_is_docs_admin()
    requester_org = _caller_org_id()
    if not requester_org:
        raise UserError("No organization is available to hold this export")
    user_id, _ = docs_access._identity()
    export_id = str(uuid.uuid4())
    generation = str(uuid.uuid4())
    created = _now()
    data = {
        "requested_by": user_id,
        "requested_by_name": str(getattr(context, "name", None) or getattr(context, "email", None) or "") or None,
        "requester_organization_id": requester_org,
        "organization_ids": org_ids,
        "organization_names": [names[org_id] for org_id in org_ids],
        "kinds": selected,
        "include_passwords": bool(include_passwords),
        "include_restricted": include_restricted,
        "plan": plan,
        "prefix": f"{requester_org}/exports/{export_id}",
        "scope": requester_org,
        "status": "queued",
        "phase": "records",
        "state": {"generation": generation, "task_index": 0, "cursor": None, "page": 0, "parts": [], "counts": {}},
        "counts": {},
        "files_included": 0,
        "files_skipped": 0,
        "file_path": None,
        "file_name": None,
        "size_bytes": None,
        "execution_id": None,
        "created_at": created,
        "updated_at": created,
        "completed_at": None,
        "error": None,
    }
    await tables.insert(EXPORTS_TABLE, data, id=export_id)
    for org in plan:
        await _audit(org["id"], "export.requested", export_id, f"Requested an export of {org['name']}",
                     {"kinds": org["kinds"], "secrets_included": bool(include_passwords)})
        if include_passwords:
            await _audit(org["id"], "export.secrets_included", export_id, f"Requested decrypted password values in an export of {org['name']}")
    try:
        await _dispatch(export_id, generation)
    except Exception:
        await _save(export_id, {"status": "failed", "error": "The export could not be scheduled. Resume it to try again."})
        raise UserError("The export could not be scheduled; resume it from the export list") from None
    return public_export(export_id, data)


@workflow(name="docs_export_step", description="Advance one checkpointed organization export by a bounded step.", category="Bifrost Docs")
async def docs_export_step(export_id: str, generation: str) -> dict[str, Any]:
    export = await _get_export(export_id)
    state = dict(export.get("state") or {})
    if not generation or state.get("generation") != generation or export.get("status") not in ACTIVE:
        return {"id": export_id, "status": "superseded"}
    execution_id = getattr(context, "execution_id", None)
    await _save(export_id, {"status": "running", **({"execution_id": str(execution_id)} if execution_id else {})})
    deadline = time.monotonic() + STEP_BUDGET_SECONDS
    plan = export["plan"]
    tasks = _tasks(plan)
    try:
        while state["task_index"] < len(tasks):
            if time.monotonic() >= deadline:
                state["generation"] = generation = str(uuid.uuid4())
                await _save(export_id, {"state": state, "counts": state.get("counts", {}), "files_included": state.get("files_included", 0), "files_skipped": state.get("files_skipped", 0)})
                await _dispatch(export_id, state["generation"])
                return {"id": export_id, "status": "running"}
            if ((await _get_export(export_id)).get("state") or {}).get("generation") != generation:
                return {"id": export_id, "status": "superseded"}
            org_index, kind = tasks[state["task_index"]]
            if await export_page(export, state, plan[org_index], kind):
                state.update(task_index=state["task_index"] + 1, cursor=None, page=0)
            await _save(export_id, {"state": state, "counts": state.get("counts", {}), "files_included": state.get("files_included", 0), "files_skipped": state.get("files_skipped", 0)})
        await _save(export_id, {"status": "assembling", "phase": "assembling"})
        content, manifest = await assemble(export_id, export, state)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
        file_name = f"bifrost-docs-export-{stamp}.zip"
        file_path = f"{export['prefix']}/{file_name}"
        await files.write_bytes(file_path, content, location=EXPORT_LOCATION, scope=export["scope"])
        for part in state.get("parts", []):
            try:
                await files.delete(part["path"], location=EXPORT_LOCATION, scope=export["scope"])
            except Exception:
                pass  # a leftover part holds no more than the finished zip does
        state["parts"] = []
        await _save(export_id, {"status": "completed", "phase": "complete", "state": state, "file_path": file_path, "file_name": file_name,
                                "size_bytes": len(content), "completed_at": _now(), "files_included": manifest["files"]["included"]})
        for org, summary in zip(plan, manifest["organizations"]):
            await _audit(org["id"], "export.completed", export_id, f"Completed an export of {org['name']}",
                         {"counts": summary["counts"], "secrets_included": bool(export.get("include_passwords"))})
        return {"id": export_id, "status": "completed"}
    except Exception as exc:
        message = str(exc) if isinstance(exc, UserError) else f"The export stopped unexpectedly ({type(exc).__name__}). Resume it to continue from its checkpoint."
        await _save(export_id, {"status": "failed", "error": message[:500], "state": state})
        return {"id": export_id, "status": "failed"}


async def _reconcile(export_id: str, data: dict[str, Any]) -> dict[str, Any]:
    if data.get("status") not in ACTIVE or not data.get("execution_id"):
        return data
    try:
        execution = await workflows.get(str(data["execution_id"]))
    except Exception:
        return data
    value = getattr(execution, "status", None)
    status = str(getattr(value, "value", value) or "").lower()
    if status in {"failed", "cancelled", "timeout", "timed_out"}:
        latest = await _get_export(export_id)
        if latest.get("status") in ACTIVE and latest.get("execution_id") == data.get("execution_id"):
            changes = {"status": "failed", "error": "The export worker stopped. Resume it to continue from its checkpoint."}
            await _save(export_id, changes)
            return {**latest, **changes}
    return data


@workflow(name="docs_export_list", description="List organization exports the caller may see, with progress.", category="Bifrost Docs")
async def docs_export_list(limit: int = 50) -> dict[str, Any]:
    await docs_access.require_docs_admin("Viewing exports")
    where = None if docs_access.caller_is_provider() else {"requester_organization_id": _caller_org_id() or "-"}
    page = await tables.query(EXPORTS_TABLE, where=where, order_by="created_at", order_dir="desc", limit=max(1, min(int(limit or 50), 200)))
    exports = []
    for row in page.documents or []:
        data = _data(row)
        if not _may_view(data):
            continue
        exports.append(public_export(str(row.id), await _reconcile(str(row.id), data)))
    return {"exports": exports, "kinds": list(KIND_ORDER), "can_include_passwords": _is_platform_admin()}


async def _viewable_export(export_id: str) -> dict[str, Any]:
    await docs_access.require_docs_admin("Managing exports")
    data = await _get_export(export_id)
    if not _may_view(data):
        raise UserError("Export not found")
    return data


@workflow(name="docs_export_download", description="Return a short-lived download link for a completed organization export.", category="Bifrost Docs")
async def docs_export_download(export_id: str) -> dict[str, Any]:
    data = await _viewable_export(export_id)
    if data.get("include_passwords") and not _is_platform_admin():
        raise UserError("Only platform administrators can download exports that contain password values")
    if data.get("status") != "completed" or not data.get("file_path"):
        raise UserError("This export is not ready to download")
    signed = await files.get_signed_url(str(data["file_path"]), method="GET", location=EXPORT_LOCATION, scope=data.get("scope"), expires_in=300)
    for org_id in data.get("organization_ids") or []:
        await _audit(org_id, "export.downloaded", str(export_id), "Downloaded an organization export", {"secrets_included": bool(data.get("include_passwords"))})
    return {"url": signed["url"], "file_name": data.get("file_name")}


@workflow(name="docs_export_resume", description="Resume a failed organization export from its last checkpoint.", category="Bifrost Docs")
async def docs_export_resume(export_id: str) -> dict[str, Any]:
    data = await _viewable_export(export_id)
    if data.get("include_passwords") and not _is_platform_admin():
        raise UserError("Only platform administrators can resume exports that contain password values")
    if data.get("status") != "failed":
        raise UserError("Only a failed export can be resumed")
    state = dict(data.get("state") or {})
    state["generation"] = str(uuid.uuid4())
    await _save(export_id, {"status": "queued", "error": None, "state": state})
    await _dispatch(export_id, state["generation"])
    return public_export(export_id, {**data, "status": "queued", "error": None})


@workflow(name="docs_export_delete", description="Cancel or delete an organization export and its stored files.", category="Bifrost Docs")
async def docs_export_delete(export_id: str) -> dict[str, Any]:
    data = await _viewable_export(export_id)
    paths = [part["path"] for part in (data.get("state") or {}).get("parts", [])]
    if data.get("file_path"):
        paths.append(str(data["file_path"]))
    # Rotating the lease first stops any in-flight step from writing again.
    await _save(export_id, {"status": "cancelled", "state": {**(data.get("state") or {}), "generation": str(uuid.uuid4())}})
    for path in paths:
        try:
            await files.delete(path, location=EXPORT_LOCATION, scope=data.get("scope"))
        except Exception:
            pass
    await tables.delete_document(EXPORTS_TABLE, str(export_id))
    for org_id in data.get("organization_ids") or []:
        await _audit(org_id, "export.deleted", str(export_id), "Deleted an organization export")
    return {"id": export_id, "deleted": True}

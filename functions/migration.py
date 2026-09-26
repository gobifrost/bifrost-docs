"""Resumable, API-first IT Glue migration workflows for Bifrost Docs."""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from typing import Any, Mapping
from urllib.parse import urljoin, urlparse

from bifrost import UserError, context, files, integrations, organizations, tables, tool, workflow, workflows

from modules.itglue_api import ITGlueClient, ITGlueError, attributes, resource_id, scrub_secrets
from modules.migration_core import (
    DEFAULT_RESOURCE_TYPES,
    RESOURCE_SPECS,
    ResourceSpec,
    attr,
    canonical_source_fingerprint,
    hydrated_document_content_fingerprint,
    migration_item_id,
    migration_cursor_key,
    project_flexible_asset_traits,
    redact_named_fields,
    reconciliation_finding_id,
    safe_file_name,
    source_is_unchanged,
    source_map_id,
    stable_id,
)

RUNS_TABLE = "docs-migration-runs"
ITEMS_TABLE = "docs-migration-items"
MAP_TABLE = "docs-source-map"
ATTACHMENTS_TABLE = "docs-attachments"
RELATIONSHIPS_TABLE = "docs-relationships"
AUDIT_TABLE = "docs-audit-events"
FINDINGS_TABLE = "docs-reconciliation-findings"
FILE_ORG_GRANTS_TABLE = "docs-file-org-grants"
RUN_REF = "functions/migration.py::docs_migration_run"
ACTIVE_STATUSES = {"queued", "running", "cancelling"}
SECRET_COLUMNS = (
    "secret_algorithm",
    "secret_key_version",
    "secret_nonce",
    "secret_ciphertext",
)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _data(row: Any) -> dict[str, Any]:
    if row is None:
        return {}
    value = getattr(row, "data", None)
    if isinstance(value, dict):
        return value
    if isinstance(row, dict):
        nested = row.get("data")
        return nested if isinstance(nested, dict) else row
    return {}


def _value(row: Any, *names: str, default: Any = None) -> Any:
    for name in names:
        if isinstance(row, dict) and name in row:
            return row[name]
        value = getattr(row, name, None)
        if value is not None:
            return value
    return default


def _require_migration_operator() -> None:
    """Keep global IT Glue mapping and run state out of customer-org tools."""
    organization = getattr(context, "organization", None)
    if not (
        getattr(context, "is_platform_admin", False)
        or getattr(organization, "is_provider", False)
    ):
        raise UserError("Migration tools are restricted to provider or platform administrators")


def _absolute_platform_url(value: Any) -> str:
    """Resolve a Bifrost-relative signed URL only against this execution's platform."""
    candidate = str(value or "").strip()
    parsed = urlparse(candidate)
    if parsed.scheme in {"http", "https"} and parsed.netloc:
        return candidate
    if parsed.scheme or parsed.netloc:
        raise ITGlueError("Bifrost returned an invalid destination upload URL")
    public_url = str(getattr(context, "public_url", "") or "").strip().rstrip("/")
    origin = urlparse(public_url)
    if origin.scheme not in {"http", "https"} or not origin.netloc:
        raise ITGlueError("Bifrost did not provide a usable public URL for the upload")
    return urljoin(f"{public_url}/", candidate.lstrip("/"))


async def _folder_is_restricted(
    target_org_id: str, folder_type: str, source_folder_id: Any
) -> bool:
    """Fail closed when a source folder or any ancestor is unavailable or restricted."""
    if source_folder_id in (None, "", 0, "0"):
        return False
    table_name = "docs-document-folders" if folder_type == "document_folders" else "docs-password-folders"
    pending = [str(source_folder_id)]
    seen: set[str] = set()
    while pending:
        current = pending.pop()
        if current in seen:
            continue
        seen.add(current)
        row = await tables.get(table_name, stable_id(target_org_id, folder_type, current))
        if row is None:
            return True
        data = _data(row)
        if data.get("restricted"):
            return True
        parent = data.get("parent_id")
        if parent not in (None, "", 0, "0"):
            pending.append(str(parent))
    return False


async def _get_run(run_id: str) -> tuple[Any, dict[str, Any]]:
    row = await tables.get(RUNS_TABLE, run_id)
    if row is None:
        raise UserError("Migration run not found")
    return row, _data(row)


async def _update_run(run_id: str, changes: dict[str, Any]) -> dict[str, Any]:
    changes["last_checkpoint_at"] = _now()
    row = await tables.update(RUNS_TABLE, run_id, changes)
    return _data(row)


async def _write_audit(
    organization_id: str,
    event_type: str,
    summary: str,
    *,
    entity_type: str = "migration_run",
    entity_id: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    await tables.insert(
        AUDIT_TABLE,
        {
            "organization_id": organization_id,
            "event_type": event_type,
            "entity_type": entity_type,
            "entity_id": entity_id,
            "summary": summary,
            "actor": str(getattr(context, "user_id", None) or "workflow"),
            "occurred_at": _now(),
            "metadata": metadata or {},
        },
    )


@tool(
    name="docs_migration_preflight",
    description="List Bifrost organizations connected to IT Glue for a scoped documentation migration.",
)
async def docs_migration_preflight() -> dict[str, Any]:
    """Return safe connection scope choices without Integration config values."""
    _require_migration_operator()
    mappings = await integrations.list_mappings("IT Glue", scope="global")
    if mappings is None:
        raise UserError("The IT Glue Integration is not available")
    org_rows = await organizations.list()
    names = {
        str(_value(row, "id")): str(_value(row, "name", default=""))
        for row in org_rows or []
    }
    choices = [
        {
            "bifrost_organization_id": str(mapping.organization_id),
            "bifrost_organization_name": names.get(str(mapping.organization_id), ""),
            "itglue_organization_id": str(mapping.entity_id),
            "itglue_organization_name": mapping.entity_name or "",
        }
        for mapping in mappings
        if mapping.organization_id and mapping.entity_id
    ]
    choices.sort(key=lambda item: (item["bifrost_organization_name"].casefold(), item["bifrost_organization_id"]))
    return {"organizations": choices, "count": len(choices), "resource_types": list(DEFAULT_RESOURCE_TYPES)}


@tool(
    name="docs_migration_start",
    description="Start a checkpointed API-first IT Glue to Bifrost Docs migration after operator confirmation.",
)
async def docs_migration_start(
    bifrost_organization_ids: list[str] | None = None,
    resource_types: list[str] | None = None,
    mode: str = "proof",
) -> dict[str, Any]:
    """Create durable run state and dispatch the long-running migration worker."""
    _require_migration_operator()
    if mode not in {"proof", "bulk", "delta", "reconcile"}:
        raise UserError("mode must be proof, bulk, delta, or reconcile")
    selected = list(dict.fromkeys(resource_types or DEFAULT_RESOURCE_TYPES))
    unsupported = sorted(set(selected) - set(DEFAULT_RESOURCE_TYPES))
    if unsupported:
        raise UserError(f"Unsupported resource types: {', '.join(unsupported)}")
    target_ids = [str(item).strip() for item in (bifrost_organization_ids or []) if str(item).strip()]
    if mode == "proof" and len(target_ids) != 1:
        raise UserError("Proof runs require exactly one Bifrost organization")
    if await integrations.get("IT Glue") is None:
        raise UserError("The IT Glue Integration is not available")

    run_id = str(uuid.uuid4())
    run_data = {
        "status": "queued",
        "mode": mode,
        "bifrost_organization_ids": target_ids,
        "resource_types": selected,
        "phase": "organizations",
        "cursors": {},
        "counts": {"succeeded": 0, "failed": 0, "skipped": 0},
        "mapping_queue": [],
        "reconciliation_counts": {},
        "cancel_requested": False,
        "execution_id": None,
        "started_at": None,
        "watermark_started_at": None,
        "source_watermark_at": None,
        "completed_at": None,
        "last_checkpoint_at": _now(),
        "last_error": None,
    }
    await tables.upsert(RUNS_TABLE, run_id, run_data)
    execution_id = await workflows.execute(RUN_REF, input_data={"run_id": run_id})
    await _update_run(run_id, {"execution_id": execution_id})
    return {
        "run_id": run_id,
        "execution_id": execution_id,
        "status": "queued",
        "resource_types": selected,
        "password_values_enabled": False,
    }


@tool(
    name="docs_migration_resume",
    description="Resume an interrupted Bifrost Docs IT Glue migration from persisted checkpoints.",
)
async def docs_migration_resume(
    run_id: str,
    force: bool = False,
) -> dict[str, Any]:
    _require_migration_operator()
    _, run = await _get_run(run_id)
    if run.get("status") == "completed":
        raise UserError("Completed migrations do not need to be resumed")
    if run.get("status") == "completed_with_errors":
        raise UserError("Use retry failures for a migration that completed with errors")
    if run.get("status") in ACTIVE_STATUSES and not force:
        raise UserError(
            "This migration is already active. Use force=true only after confirming its prior "
            "workflow execution is no longer running."
        )
    await _update_run(
        run_id,
        {"status": "queued", "cancel_requested": False, "completed_at": None, "last_error": None},
    )
    execution_id = await workflows.execute(RUN_REF, input_data={"run_id": run_id})
    await _update_run(run_id, {"execution_id": execution_id})
    return {"run_id": run_id, "execution_id": execution_id, "status": "queued"}


@tool(
    name="docs_migration_retry_failures",
    description="Reset failed Bifrost Docs migration items and re-enumerate safely using deterministic IDs.",
)
async def docs_migration_retry_failures(run_id: str) -> dict[str, Any]:
    _require_migration_operator()
    _, run = await _get_run(run_id)
    if run.get("status") in ACTIVE_STATUSES:
        raise UserError("Cancel the active migration before retrying failed items")
    reset = 0
    while True:
        failures = await tables.query(
            ITEMS_TABLE,
            where={"run_id": run_id, "status": "failed"},
            limit=1000,
        )
        if not failures.documents:
            break
        for row in failures.documents:
            await tables.update(
                ITEMS_TABLE,
                str(row.id),
                {"status": "pending", "error_code": None, "error_message": None, "completed_at": None},
            )
            reset += 1
    await _update_run(
        run_id,
        {
            "status": "queued",
            "cancel_requested": False,
            "cursors": {},
            "completed_at": None,
            "last_error": None,
        },
    )
    execution_id = await workflows.execute(RUN_REF, input_data={"run_id": run_id})
    await _update_run(run_id, {"execution_id": execution_id})
    return {"run_id": run_id, "reset_failures": reset, "execution_id": execution_id}


@tool(
    name="docs_migration_cancel",
    description="Request cooperative cancellation of a Bifrost Docs migration at the next resource checkpoint.",
)
async def docs_migration_cancel(run_id: str) -> dict[str, Any]:
    _require_migration_operator()
    _, run = await _get_run(run_id)
    if run.get("status") in {"completed", "completed_with_errors", "cancelled"}:
        return {"run_id": run_id, "status": run.get("status"), "changed": False}
    await _update_run(run_id, {"cancel_requested": True, "status": "cancelling"})
    return {"run_id": run_id, "status": "cancelling", "changed": True}


@tool(
    name="docs_migration_status",
    description="Read checkpoint-backed status, counts, cursors, and recent failures for a Bifrost Docs migration.",
)
async def docs_migration_status(run_id: str | None = None) -> dict[str, Any]:
    _require_migration_operator()
    if run_id:
        row, run = await _get_run(run_id)
    else:
        runs = await tables.query(RUNS_TABLE, order_by="created_at", order_dir="desc", limit=1)
        if not runs.documents:
            return {"run": None, "counts": {}, "failures": [], "findings": []}
        row = runs.documents[0]
        run_id = str(row.id)
        run = _data(row)
    counts = {}
    for status in ("pending", "running", "succeeded", "failed", "skipped"):
        counts[status] = await tables.count(ITEMS_TABLE, where={"run_id": run_id, "status": status})
    failures = await tables.query(
        ITEMS_TABLE,
        where={"run_id": run_id, "status": "failed"},
        order_by="updated_at",
        order_dir="desc",
        limit=25,
    )
    findings = await tables.query(
        FINDINGS_TABLE,
        where={"run_id": run_id},
        order_by="detected_at",
        order_dir="desc",
        limit=50,
    )
    return {
        "run": {"id": str(_value(row, "id")), **run},
        "counts": counts,
        "failures": [{"id": str(item.id), **_data(item)} for item in failures.documents],
        "findings": [{"id": str(item.id), **_data(item)} for item in findings.documents],
    }


async def _resolve_organization_mappings(
    run: dict[str, Any],
) -> list[tuple[str, str]]:
    """Use the existing IT Glue Integration mappings as the sole org authority."""
    mappings = await integrations.list_mappings("IT Glue", scope="global")
    if mappings is None:
        raise UserError("The IT Glue Integration is not available")
    target_filter = set(run.get("bifrost_organization_ids") or [])
    resolved: list[tuple[str, str]] = []
    seen_targets: set[str] = set()
    for mapping in mappings:
        target_id = str(mapping.organization_id or "")
        if not target_id or (target_filter and target_id not in target_filter):
            continue
        source_id = str(mapping.entity_id or "")
        if not source_id:
            raise UserError("An IT Glue Integration mapping has no source organization ID")
        if target_id in seen_targets:
            raise UserError("The IT Glue Integration has duplicate mappings for one Bifrost organization")
        seen_targets.add(target_id)
        await _cleanup_repointed_organization_mapping(target_id, source_id)
        await tables.upsert(
            MAP_TABLE,
            stable_id(target_id, "organization-map", source_id),
            {
                "organization_id": target_id,
                "source_organization_id": source_id,
                "source_organization_name": mapping.entity_name,
                "resource_type": "organization",
                "source_id": source_id,
                "destination_id": target_id,
                "source_updated_at": None,
                "migrated_at": _now(),
            },
        )
        await tables.upsert(
            FILE_ORG_GRANTS_TABLE,
            stable_id(target_id, "file-org-grant", target_id),
            {"organization_id": target_id, "path_prefix": target_id},
        )
        resolved.append((source_id, target_id))
    if target_filter - seen_targets:
        raise UserError("One or more selected Bifrost organizations have no IT Glue Integration mapping")
    if not resolved:
        raise UserError("The IT Glue Integration has no mapped Bifrost organizations")
    return resolved


async def _cleanup_repointed_organization_mapping(
    target_org_id: str, current_source_org_id: str
) -> None:
    """Retire a former IT Glue organization mapping before accepting its replacement.

    A target organization has deterministic destination IDs that do not include
    the IT Glue organization ID.  Repointing its Integration mapping therefore
    has to remove every mapped, IT Glue-owned destination from the prior source
    before a new source can begin writing those IDs.  The old organization map
    remains until its resources are gone, making a failed cleanup safe to
    retry: a later run discovers exactly the remaining old source state.
    """
    while True:
        organization_maps = await tables.query(
            MAP_TABLE,
            where={"organization_id": target_org_id, "resource_type": "organization"},
            limit=100,
        )
        organization_map = next(
            (
                row for row in organization_maps.documents
                if str(_data(row).get("source_organization_id") or "") != current_source_org_id
            ),
            None,
        )
        if organization_map is None:
            return
        organization_data = _data(organization_map)
        old_source_org_id = str(organization_data.get("source_organization_id") or "")
        if not old_source_org_id:
            raise UserError("Refusing to clean an invalid prior IT Glue organization mapping")
        if (
            str(organization_data.get("organization_id") or "") != target_org_id
            or str(organization_data.get("resource_type") or "") != "organization"
            or str(organization_data.get("source_id") or "") != old_source_org_id
            or str(organization_data.get("destination_id") or "") != target_org_id
        ):
            raise UserError("Refusing to clean an invalid prior IT Glue organization mapping")

        while True:
            resource_maps = await tables.query(
                MAP_TABLE,
                where={
                    "organization_id": target_org_id,
                    "source_organization_id": old_source_org_id,
                },
                limit=100,
            )
            resource_map = next(
                (
                    row for row in resource_maps.documents
                    if str(_data(row).get("resource_type") or "") != "organization"
                ),
                None,
            )
            if resource_map is None:
                break
            resource_data = _data(resource_map)
            resource_type = str(resource_data.get("resource_type") or "")
            if (
                str(resource_data.get("organization_id") or "") != target_org_id
                or str(resource_data.get("source_organization_id") or "") != old_source_org_id
            ):
                raise UserError("Refusing to clean an unmatched IT Glue source mapping")
            spec = next((item for item in RESOURCE_SPECS if item.name == resource_type), None)
            source_id = str(resource_data.get("source_id") or "")
            destination_id = str(resource_data.get("destination_id") or "")
            if (
                spec is None
                or not source_id
                or not destination_id
                or str(resource_map.id) != source_map_id(target_org_id, resource_type, source_id)
            ):
                raise UserError("Refusing to clean an invalid prior IT Glue resource mapping")
            await _delete_owned_resource(target_org_id, spec, source_id, destination_id)
        await tables.delete_document(MAP_TABLE, str(organization_map.id))


async def _hydrate_resource(
    client: ITGlueClient,
    spec: ResourceSpec,
    source: dict[str, Any],
) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]]:
    source_id = resource_id(source)
    included: list[dict[str, Any]] = []
    images: list[dict[str, Any]] = []
    data = source
    if spec.name == "flexible_asset_types":
        fields: list[dict[str, Any]] = []
        async for page in client.iter_pages(
            f"/flexible_asset_types/{source_id}/relationships/flexible_asset_fields"
        ):
            fields.extend(page.records)
        source = dict(source)
        source["_fields"] = fields
        return source, [], []

    params: dict[str, Any] = {}
    if spec.include:
        params["include"] = spec.include
    detail = await client.get_document(f"/{spec.name}/{source_id}", params=params)
    if isinstance(detail.get("data"), dict):
        data = detail["data"]
    if isinstance(detail.get("included"), list):
        included = detail["included"]
    if spec.name == "documents":
        sections: list[dict[str, Any]] = []
        async for page in client.iter_pages(
            f"/documents/{source_id}/relationships/sections", params={"sort": "id"}
        ):
            sections.extend(page.records)
        data = dict(data)
        data["_sections"] = sections
        seen_image_ids: set[str] = set()
        for section in sections:
            section_attrs = attributes(section)
            for image in section_attrs.get("document_images") or []:
                if isinstance(image, dict) and image.get("id") is not None:
                    image_id = str(image["id"])
                    if image_id not in seen_image_ids:
                        seen_image_ids.add(image_id)
                        images.append(image)
            content = str(section_attrs.get("content") or "")
            for image_id in re.findall(r"/developer/images/(\d+)", content):
                if image_id in seen_image_ids:
                    continue
                seen_image_ids.add(image_id)
                image_doc = await client.get_document(f"/document_images/{image_id}")
                if isinstance(image_doc.get("data"), dict):
                    images.append(image_doc["data"])
    return data, included, images


def _domain_row(
    spec: ResourceSpec,
    source: dict[str, Any],
    target_org_id: str,
    destination_id: str,
    *,
    flexible_asset_fields: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    attrs = attributes(source)
    base: dict[str, Any] = {
        "organization_id": target_org_id,
        "source_system": "itglue",
        "source_id": resource_id(source),
        "source_updated_at": attr(attrs, "updated_at"),
        "raw": scrub_secrets(source),
    }
    if spec.name in {"document_folders", "password_folders"}:
        base.update(
            name=attr(attrs, "name"),
            parent_id=attr(attrs, "parent_id"),
            ancestor_ids=attr(attrs, "ancestor_ids", default=[]),
            restricted=bool(attr(attrs, "restricted", default=False)),
        )
    elif spec.name in {"configuration_types", "configuration_statuses"}:
        # IT Glue's account-global taxonomy has no enabled lifecycle field.
        # Every mapped copy is active until its source record is removed; native
        # Bifrost taxonomy records use this same field for admin lifecycle control.
        base.update(name=attr(attrs, "name"), active=True)
    elif spec.name == "locations":
        base.update(
            name=attr(attrs, "name"), address_1=attr(attrs, "address_1"),
            address_2=attr(attrs, "address_2"), city=attr(attrs, "city"),
            region=attr(attrs, "region"), postal_code=attr(attrs, "postal_code"),
            country=attr(attrs, "country"), phone=attr(attrs, "phone"),
            archived=bool(attr(attrs, "archived", default=False)),
        )
    elif spec.name == "configurations":
        included = source.get("_included") or []
        interfaces = [item for item in included if str(item.get("type", "")).replace("-", "_") == "configuration_interfaces"]
        base.update(
            name=attr(attrs, "name"), hostname=attr(attrs, "hostname"),
            serial_number=attr(attrs, "serial_number"), manufacturer_name=attr(attrs, "manufacturer_name"),
            model_name=attr(attrs, "model_name"), configuration_type_name=attr(attrs, "configuration_type_name"),
            configuration_status_name=attr(attrs, "configuration_status_name"), interfaces=scrub_secrets(interfaces),
            archived=bool(attr(attrs, "archived", default=False)),
        )
    elif spec.name == "documents":
        sections = source.get("_sections") or []
        section_attrs = [attributes(item) for item in sections if isinstance(item, Mapping)]
        raw_content = "\n".join(str(attr(item, "content", default="") or "") for item in section_attrs)
        rendered = "\n".join(str(attr(item, "rendered_content", default="") or "") for item in section_attrs)
        base.update(
            name=attr(attrs, "name"), source_url=attr(attrs, "resource_url"),
            folder_id=attr(attrs, "document_folder_id", "folder_id"),
            content=raw_content or attr(attrs, "content"), rendered_content=rendered or attr(attrs, "rendered_content"),
            archived=bool(attr(attrs, "archived", default=False)),
            restricted=bool(attr(attrs, "restricted", default=False)),
        )
    elif spec.name == "flexible_asset_types":
        base.update(
            name=attr(attrs, "name"), icon=attr(attrs, "icon"),
            fields=scrub_secrets(source.get("_fields") or []),
        )
    elif spec.name == "flexible_assets":
        traits = attr(attrs, "traits", default={})
        source_type_id = str(attr(attrs, "flexible_asset_type_id", default="") or "")
        safe_traits, secret_fields = project_flexible_asset_traits(
            traits,
            flexible_asset_fields or [],
            source.get("_included") if isinstance(source.get("_included"), list) else [],
            resource_id(source),
        )
        protected_source = redact_named_fields(source, secret_fields)
        base["raw"] = scrub_secrets(protected_source)
        base.update(
            flexible_asset_type_id=(
                stable_id(target_org_id, "flexible_asset_types", source_type_id)
                if source_type_id else ""
            ),
            name=attr(attrs, "name"),
            traits=scrub_secrets(safe_traits),
            secret_fields=secret_fields,
            archived=bool(attr(attrs, "archived", default=False)),
            restricted=bool(attr(attrs, "restricted", default=False)),
            **{name: None for name in SECRET_COLUMNS},
        )
    elif spec.name == "passwords":
        base["raw"] = None
        base.update(
            name=attr(attrs, "name"), source_url=attr(attrs, "resource_url"),
            username=attr(attrs, "username"), url=attr(attrs, "url"),
            notes=None, folder_id=attr(attrs, "password_folder_id"),
            category_name=attr(attrs, "password_category_name"), resource_type=attr(attrs, "resource_type"),
            resource_id=str(attr(attrs, "resource_id", default="") or ""),
            restricted=bool(attr(attrs, "restricted", default=False)),
            archived=bool(attr(attrs, "archived", default=False)),
            has_password=bool(attr(attrs, "has_password", default=False)),
            has_totp=bool(attr(attrs, "has_totp", default=False)),
            **{name: None for name in SECRET_COLUMNS},
        )
    else:
        base["destination_id"] = destination_id
    return base


def _included_of_type(included: list[dict[str, Any]], wanted: str) -> list[dict[str, Any]]:
    normalized = wanted.replace("-", "_")
    return [
        item for item in included
        if str(item.get("type", "")).replace("-", "_") == normalized
    ]


async def _transfer_file(
    client: ITGlueClient,
    target_org_id: str,
    parent_type: str,
    parent_destination_id: str,
    item: dict[str, Any],
    *,
    file_kind: str,
    restricted: bool = False,
) -> None:
    item_id = resource_id(item)
    attrs = attributes(item)
    source_url = attr(attrs, "download_url", "original_src")
    if not source_url:
        raise ITGlueError(f"{file_kind} {item_id} has no download URL")
    file_name = safe_file_name(str(attr(attrs, "attachment_file_name", "name", default=item_id)))
    content_type = str(attr(attrs, "attachment_content_type", "content_type", default="application/octet-stream"))
    try:
        size_bytes = int(attr(attrs, "attachment_file_size", "size"))
    except (TypeError, ValueError):
        size_bytes = None
    destination_id = stable_id(target_org_id, file_kind, item_id)
    location = (
        "docs-restricted-content" if file_kind == "document_image" else "docs-restricted-attachments"
    ) if restricted else (
        "docs-content" if file_kind == "document_image" else "docs-attachments"
    )
    path = f"{target_org_id}/itglue/{parent_type}/{parent_destination_id}/{destination_id}/{file_name}"
    prior = await tables.get(ATTACHMENTS_TABLE, destination_id)
    prior_data = _data(prior)
    source_updated_at = attr(attrs, "updated_at")
    if (
        prior_data.get("source_updated_at") is not None
        and source_updated_at is not None
        and str(prior_data.get("source_updated_at")) == str(source_updated_at)
        and prior_data.get("storage_path") == path
        and await files.exists(path, location=location, scope=target_org_id)
    ):
        return
    signed = await files.get_signed_url(
        path,
        method="PUT",
        content_type=content_type,
        location=location,
        scope=target_org_id,
    )
    signed_url = signed.get("url") if isinstance(signed, dict) else getattr(signed, "url", signed)
    if not signed_url:
        raise ITGlueError("Bifrost did not return a destination upload URL")
    destination_url = _absolute_platform_url(signed_url)
    transferred, sha256, size_verified = await _streamed_transfer(
        client, str(source_url), str(destination_url),
        content_type=content_type, size_bytes=size_bytes,
        file_kind=file_kind, item_id=item_id,
    )
    old_path = prior_data.get("storage_path")
    old_location = prior_data.get("storage_location")
    if old_path and old_location and (old_path != path or old_location != location):
        stat = await files.stat(str(old_path), location=str(old_location), scope=target_org_id)
        if stat.get("exists"):
            await files.delete(
                str(old_path), location=str(old_location), scope=target_org_id,
                expected_version=stat.get("version"),
            )
    await tables.upsert(
        ATTACHMENTS_TABLE,
        destination_id,
        {
            "organization_id": target_org_id,
            "source_system": "itglue",
            "source_id": item_id,
            "parent_type": parent_type,
            "parent_id": parent_destination_id,
            "file_kind": file_kind,
            "restricted": restricted,
            "file_name": file_name,
            "content_type": content_type,
            "size_bytes": transferred,
            "declared_size_bytes": size_bytes,
            "size_verified": size_verified,
            "storage_location": location,
            "storage_path": path,
            "source_updated_at": source_updated_at,
            "sha256": sha256,
            "raw": scrub_secrets(item),
        },
    )


async def _streamed_transfer(
    client: ITGlueClient,
    source_url: str,
    destination_url: str,
    *,
    content_type: str,
    size_bytes: int | None,
    file_kind: str,
    item_id: str,
) -> tuple[int, str, bool]:
    """Call the streaming transfer with file context on failures."""
    try:
        return await client.stream_to_signed_url(
            source_url, destination_url, content_type=content_type, size_bytes=size_bytes
        )
    except Exception as exc:
        from urllib.parse import urlparse as _urlparse

        raise ITGlueError(
            f"[xfer-v6] {file_kind} {item_id} transfer failed "
            f"(host={_urlparse(source_url).netloc}, "
            f"metadata declared {size_bytes} bytes, content_type={content_type}): {exc}"
        ) from exc


async def _store_related_items(
    target_org_id: str,
    source_type: str,
    source_destination_id: str,
    related_items: list[dict[str, Any]],
) -> None:
    for item in related_items:
        item_id = resource_id(item)
        attrs = attributes(item)
        target_source_id = str(attr(attrs, "destination_id", "resource_id", default="") or "")
        target_type = str(attr(attrs, "destination_type", "resource_type", default="unknown") or "unknown")
        await tables.upsert(
            RELATIONSHIPS_TABLE,
            stable_id(target_org_id, "related_item", item_id),
            {
                "organization_id": target_org_id,
                "source_system": "itglue",
                "source_id": item_id,
                "source_type": source_type,
                "source_destination_id": source_destination_id,
                "target_type": target_type,
                "target_source_id": target_source_id,
                "target_destination_id": stable_id(target_org_id, target_type, target_source_id) if target_source_id else None,
                "relationship_type": attr(attrs, "relationship_type", default="related"),
                "raw": scrub_secrets(item),
            },
        )


async def _prune_owned_children(
    target_org_id: str,
    parent_type: str,
    parent_destination_id: str,
    table_name: str,
    seen_source_ids: set[str],
) -> None:
    """Remove child rows omitted by a successfully hydrated parent."""
    parent_field = "parent_id" if table_name == ATTACHMENTS_TABLE else "source_destination_id"
    type_field = "parent_type" if table_name == ATTACHMENTS_TABLE else "source_type"
    offset = 0
    while True:
        page = await tables.query(
            table_name,
            where={
                "organization_id": target_org_id,
                "source_system": "itglue",
                parent_field: parent_destination_id,
                type_field: parent_type,
            },
            limit=100,
            offset=offset,
        )
        if not page.documents:
            break
        removed = 0
        for row in page.documents:
            data = _data(row)
            if (
                data.get("source_system") != "itglue"
                or str(data.get("organization_id") or "") != target_org_id
                or str(data.get(parent_field) or "") != parent_destination_id
                or str(data.get(type_field) or "") != parent_type
            ):
                continue
            if str(data.get("source_id") or "") in seen_source_ids:
                continue
            if table_name == ATTACHMENTS_TABLE:
                path = data.get("storage_path")
                location = data.get("storage_location")
                if path and location:
                    stat = await files.stat(str(path), location=str(location), scope=target_org_id)
                    if stat.get("exists"):
                        await files.delete(
                            str(path), location=str(location), scope=target_org_id,
                            expected_version=stat.get("version"),
                        )
            await tables.delete_document(table_name, str(row.id))
            removed += 1
        offset += len(page.documents) - removed
        if len(page.documents) < 100 and removed == 0:
            break


async def _sync_resource_children(
    client: ITGlueClient,
    target_org_id: str,
    spec: ResourceSpec,
    destination_id: str,
    included: list[dict[str, Any]],
    images: list[dict[str, Any]],
    *,
    restricted: bool,
) -> None:
    """Synchronize source-owned file and relationship children after hydration."""
    attachments = _included_of_type(included, "attachments")
    for attachment in attachments:
        await _transfer_file(
            client, target_org_id, spec.name, destination_id, attachment,
            file_kind="attachment", restricted=restricted,
        )
    for image in images:
        await _transfer_file(
            client, target_org_id, spec.name, destination_id, image,
            file_kind="document_image", restricted=restricted,
        )
    related_items = _included_of_type(included, "related_items")
    await _store_related_items(
        target_org_id,
        spec.name,
        destination_id,
        related_items,
    )
    await _prune_owned_children(
        target_org_id, spec.name, destination_id, ATTACHMENTS_TABLE,
        {resource_id(item) for item in [*attachments, *images]},
    )
    await _prune_owned_children(
        target_org_id, spec.name, destination_id, RELATIONSHIPS_TABLE,
        {resource_id(item) for item in related_items},
    )


async def _write_reconciliation_finding(
    run_id: str,
    source_org_id: str,
    target_org_id: str,
    resource_type: str,
    source_id: str,
    destination_id: str,
    finding_type: str,
    detail: str,
    *,
    status: str = "open",
    severity: str = "warning",
) -> None:
    finding_id = reconciliation_finding_id(
        run_id, target_org_id, resource_type, source_id, finding_type
    )
    await tables.upsert(
        FINDINGS_TABLE,
        finding_id,
        {
            "run_id": run_id,
            "organization_id": target_org_id,
            "source_organization_id": source_org_id,
            "resource_type": resource_type,
            "finding_type": finding_type,
            "source_id": source_id,
            "destination_id": destination_id,
            "severity": severity,
            "status": status,
            "detail": detail,
            "detected_at": _now(),
            "resolved_at": _now() if status == "resolved" else None,
        },
    )


async def _process_resource(
    client: ITGlueClient,
    run_id: str,
    source_org_id: str,
    target_org_id: str,
    spec: ResourceSpec,
    source: dict[str, Any],
    mode: str,
) -> str:
    source_id = resource_id(source)
    destination_id = stable_id(target_org_id, spec.name, source_id)
    item_id = migration_item_id(run_id, target_org_id, spec.name, source_id)
    existing = await tables.get(ITEMS_TABLE, item_id)
    if _data(existing).get("status") == "succeeded":
        return "skipped"
    attempts = int(_data(existing).get("attempts") or 0) + 1
    source_attrs = attributes(source)
    source_updated_at = attr(source_attrs, "updated_at")
    mapped = await tables.get(MAP_TABLE, source_map_id(target_org_id, spec.name, source_id))
    mapped_data = _data(mapped)
    # Read even without a map: a deterministic ID collision must never overwrite
    # a native Bifrost row that merely happens to use this destination ID.
    destination = await tables.get(spec.table, destination_id)
    destination_missing = bool(mapped_data) and destination is None
    flexible_asset_fields = await _flexible_asset_fields(target_org_id, source, spec)
    fingerprint_source = source
    if spec.name == "flexible_assets":
        traits = attr(source_attrs, "traits", default={})
        _, redacted_fields = project_flexible_asset_traits(
            traits, flexible_asset_fields, [], source_id
        )
        fingerprint_source = redact_named_fields(source, redacted_fields)
    source_fingerprint = canonical_source_fingerprint(fingerprint_source)
    destination_data = _data(destination)
    if destination is not None and not _is_source_owned_destination(
        destination_data, target_org_id, source_id
    ):
        await _record_skipped_item(
            run_id,
            target_org_id,
            source_org_id,
            spec.name,
            source_id,
            destination_id,
            source_updated_at,
            existing,
            "native_destination",
        )
        return "skipped"
    prehydrated: tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]] | None = None
    child_only_sync = False
    parent_unchanged = source_is_unchanged(
        source_updated_at,
        mapped_data.get("source_updated_at"),
        destination is not None,
        source_fingerprint,
        mapped_data.get("source_fingerprint"),
    )
    document_needs_child_check = (
        spec.name == "documents" and destination is not None and bool(mapped_data)
    )
    if parent_unchanged and spec.name != "documents" and spec.include:
        # Attachments and related items have their own source lifecycle. The
        # parent list watermark cannot safely suppress their reconciliation.
        hydrated, included, images = await _hydrate_resource(client, spec, source)
        prehydrated = (dict(hydrated), included, images)
        child_only_sync = True
    elif parent_unchanged or document_needs_child_check:
        if spec.name != "documents":
            await _record_skipped_item(
                run_id,
                target_org_id,
                source_org_id,
                spec.name,
                source_id,
                destination_id,
                source_updated_at,
                existing,
                "unchanged",
            )
            return "skipped"
        # The document list watermark does not cover IT Glue attachments,
        # images, or sections. Hydrate documents even when the parent is
        # unchanged, then compare only document-owned source presentation with
        # the last redacted source projection stored in ``raw``. File-only
        # changes reconcile their children without clobbering local edits.
        hydrated, included, images = await _hydrate_resource(client, spec, source)
        hydrated = dict(hydrated)
        hydrated["_included"] = included
        prior_source = destination_data.get("raw")
        if (
            isinstance(prior_source, Mapping)
            and hydrated_document_content_fingerprint(hydrated)
            == hydrated_document_content_fingerprint(prior_source)
        ):
            child_only_sync = True
            prehydrated = (hydrated, included, images)
        else:
            # A section or another document-owned field changed. Treat it as
            # an effective source update and continue through the normal
            # source-authoritative upsert path below.
            prehydrated = (hydrated, included, images)
    await tables.upsert(
        ITEMS_TABLE,
        item_id,
        {
            "run_id": run_id,
            "organization_id": target_org_id,
            "source_organization_id": source_org_id,
            "resource_type": spec.name,
            "source_id": source_id,
            "destination_id": destination_id,
            "status": "running",
            "disposition": (
                "syncing_children" if child_only_sync
                else "repairing_missing_destination" if destination_missing else "upsert"
            ),
            "attempts": attempts,
            "source_updated_at": source_updated_at,
            "started_at": _now(),
            "completed_at": None,
            "error_code": None,
            "error_message": None,
        },
    )
    try:
        if child_only_sync:
            assert prehydrated is not None
            _, included, images = prehydrated
            await _sync_resource_children(
                client,
                target_org_id,
                spec,
                destination_id,
                included,
                images,
                restricted=bool(destination_data.get("restricted")),
            )
            await tables.update(
                ITEMS_TABLE,
                item_id,
                {
                    "status": "skipped",
                    "disposition": "unchanged_children_synced",
                    "completed_at": _now(),
                    "error_code": None,
                    "error_message": None,
                },
            )
            return "skipped"
        if prehydrated is None:
            hydrated, included, images = await _hydrate_resource(client, spec, source)
            hydrated = dict(hydrated)
            hydrated["_included"] = included
        else:
            hydrated, included, images = prehydrated
        hydrated_fields = await _flexible_asset_fields(target_org_id, hydrated, spec)
        domain_row = _domain_row(
            spec,
            hydrated,
            target_org_id,
            destination_id,
            flexible_asset_fields=hydrated_fields,
        )
        if spec.name in {"document_folders", "password_folders"} and await _folder_is_restricted(
            target_org_id, spec.name, domain_row.get("parent_id")
        ):
            domain_row["restricted"] = True
        if spec.name == "documents" and await _folder_is_restricted(
            target_org_id, "document_folders", domain_row.get("folder_id")
        ):
            domain_row["restricted"] = True
        if spec.name == "passwords" and await _folder_is_restricted(
            target_org_id, "password_folders", domain_row.get("folder_id")
        ):
            domain_row["restricted"] = True
        restricted = bool(domain_row.get("restricted"))
        await tables.upsert(spec.table, destination_id, domain_row)

        await _sync_resource_children(
            client,
            target_org_id,
            spec,
            destination_id,
            included,
            images,
            restricted=restricted,
        )
        if spec.name == "documents":
            from functions.indexing import sync_document_index

            await sync_document_index(target_org_id, destination_id)
        await tables.upsert(
            MAP_TABLE,
            source_map_id(target_org_id, spec.name, source_id),
            {
                "organization_id": target_org_id,
                "source_organization_id": source_org_id,
                "source_organization_name": None,
                "resource_type": spec.name,
                "source_id": source_id,
                "destination_id": destination_id,
                "source_updated_at": source_updated_at,
                "source_fingerprint": source_fingerprint,
                "migrated_at": _now(),
            },
        )
        if mode == "reconcile" and destination_missing:
            await _write_reconciliation_finding(
                run_id,
                source_org_id,
                target_org_id,
                spec.name,
                source_id,
                destination_id,
                "destination_missing",
                "Mapped destination row was missing and was recreated by reconciliation.",
                status="resolved",
            )
        await tables.update(
            ITEMS_TABLE,
            item_id,
            {
                "status": "succeeded",
                "disposition": "repaired" if destination_missing else "upserted",
                "completed_at": _now(),
                "error_code": None,
                "error_message": None,
            },
        )
        return "succeeded"
    except Exception as exc:
        code = str(getattr(exc, "status_code", None) or type(exc).__name__)
        message = str(exc)[:1000]
        await tables.update(
            ITEMS_TABLE,
            item_id,
            {"status": "failed", "completed_at": _now(), "error_code": code, "error_message": message},
        )
        if mode == "reconcile" and destination_missing:
            await _write_reconciliation_finding(
                run_id,
                source_org_id,
                target_org_id,
                spec.name,
                source_id,
                destination_id,
                "destination_missing",
                "Mapped destination row is missing and the repair upsert failed.",
            )
        return "failed"


async def _flexible_asset_fields(
    target_org_id: str, source: dict[str, Any], spec: ResourceSpec
) -> list[dict[str, Any]]:
    if spec.name != "flexible_assets":
        return []
    source_type_id = str(attr(attributes(source), "flexible_asset_type_id", default="") or "")
    if not source_type_id:
        return []
    type_row = await tables.get(
        "docs-flexible-asset-types",
        stable_id(target_org_id, "flexible_asset_types", source_type_id),
    )
    fields = _data(type_row).get("fields")
    return fields if isinstance(fields, list) else []


def _is_source_owned_destination(
    data: Mapping[str, Any], target_org_id: str, source_id: str
) -> bool:
    return (
        data.get("source_system") == "itglue"
        and str(data.get("organization_id") or "") == target_org_id
        and str(data.get("source_id") or "") == source_id
    )


async def _record_skipped_item(
    run_id: str,
    target_org_id: str,
    source_org_id: str,
    resource_type: str,
    source_id: str,
    destination_id: str,
    source_updated_at: Any,
    existing: Any,
    disposition: str,
) -> None:
    await tables.upsert(
        ITEMS_TABLE,
        migration_item_id(run_id, target_org_id, resource_type, source_id),
        {
            "run_id": run_id,
            "organization_id": target_org_id,
            "source_organization_id": source_org_id,
            "resource_type": resource_type,
            "source_id": source_id,
            "destination_id": destination_id,
            "status": "skipped",
            "disposition": disposition,
            "attempts": int(_data(existing).get("attempts") or 0),
            "source_updated_at": source_updated_at,
            "started_at": None,
            "completed_at": _now(),
            "error_code": None,
            "error_message": None,
        },
    )


async def _reconcile_resource(
    client: ITGlueClient,
    run_id: str,
    source_org_id: str,
    target_org_id: str,
    spec: ResourceSpec,
) -> dict[str, int]:
    """Remove source-owned records absent from a complete IT Glue enumeration."""
    checked = 0
    stale_source = 0
    deleted = 0
    failed = await tables.count(
        ITEMS_TABLE,
        where={
            "run_id": run_id,
            "organization_id": target_org_id,
            "resource_type": spec.name,
            "status": "failed",
        },
    )
    if failed:
        return {"mapped_checked": 0, "source_missing": 0, "deleted": 0, "deletion_deferred": failed}
    offset = 0
    while True:
        mappings = await tables.query(
            MAP_TABLE,
            where={
                "organization_id": target_org_id,
                "source_organization_id": source_org_id,
                "resource_type": spec.name,
            },
            limit=1000,
            offset=offset,
        )
        for row in mappings.documents:
            data = _data(row)
            source_id = str(data.get("source_id") or "")
            if not source_id:
                continue
            checked += 1
            seen = await tables.get(
                ITEMS_TABLE,
                migration_item_id(run_id, target_org_id, spec.name, source_id),
            )
            if seen is not None:
                continue
            stale_source += 1
            if not await _source_is_confirmed_missing(client, spec, source_id):
                await _write_reconciliation_finding(
                    run_id, source_org_id, target_org_id, spec.name, source_id,
                    str(data.get("destination_id") or ""), "enumeration_omission",
                    "The source record still exists but was omitted from the paginated list; deletion was skipped.",
                )
                continue
            await tables.upsert(
                ITEMS_TABLE,
                migration_item_id(run_id, target_org_id, spec.name, source_id),
                {
                    "run_id": run_id,
                    "organization_id": target_org_id,
                    "source_organization_id": source_org_id,
                    "resource_type": spec.name,
                    "source_id": source_id,
                    "destination_id": str(data.get("destination_id") or ""),
                    "status": "delete_pending",
                    "disposition": "source_missing",
                    "attempts": 0,
                    "started_at": None,
                    "completed_at": None,
                    "error_code": None,
                    "error_message": None,
                },
            )
        if len(mappings.documents) < 1000:
            break
        offset += len(mappings.documents)
    while True:
        pending = await tables.query(
            ITEMS_TABLE,
            where={
                "run_id": run_id,
                "organization_id": target_org_id,
                "resource_type": spec.name,
                "status": "delete_pending",
            },
            limit=100,
        )
        if not pending.documents:
            break
        for item in pending.documents:
            item_data = _data(item)
            source_id = str(item_data.get("source_id") or "")
            destination_id = str(item_data.get("destination_id") or "")
            try:
                if not await _source_is_confirmed_missing(client, spec, source_id):
                    await tables.update(
                        ITEMS_TABLE,
                        str(item.id),
                        {
                            "status": "skipped",
                            "disposition": "source_reappeared",
                            "completed_at": _now(),
                            "error_code": None,
                            "error_message": None,
                        },
                    )
                    continue
                await _delete_owned_resource(target_org_id, spec, source_id, destination_id)
                await tables.update(
                    ITEMS_TABLE,
                    str(item.id),
                    {"status": "deleted", "disposition": "source_removed", "completed_at": _now()},
                )
                deleted += 1
                await _write_audit(
                    target_org_id,
                    "migration.source_removed",
                    "Removed an IT Glue-owned record absent from the completed source enumeration",
                    entity_type=spec.name,
                    entity_id=destination_id,
                    metadata={"source_id": source_id},
                )
            except Exception as exc:
                await tables.update(
                    ITEMS_TABLE,
                    str(item.id),
                    {
                        "status": "failed",
                        "completed_at": _now(),
                        "error_code": type(exc).__name__,
                        "error_message": str(exc)[:1000],
                    },
                )
    return {"mapped_checked": checked, "source_missing": stale_source, "deleted": deleted}


async def _source_is_confirmed_missing(
    client: ITGlueClient, spec: ResourceSpec, source_id: str
) -> bool:
    """Return true only for a fresh, direct source 404 immediately before deletion."""
    try:
        await client.get_document(f"/{spec.name}/{source_id}")
    except ITGlueError as exc:
        if exc.status_code == 404:
            return True
        raise
    return False


async def _delete_owned_resource(
    target_org_id: str, spec: ResourceSpec, source_id: str, destination_id: str
) -> None:
    row = await tables.get(spec.table, destination_id)
    data = _data(row)
    if row is not None and (
        data.get("source_system") != "itglue"
        or str(data.get("organization_id")) != target_org_id
        or str(data.get("source_id")) != source_id
    ):
        raise UserError("Refusing to delete a destination record not owned by this IT Glue source")
    if spec.name == "documents":
        from functions.indexing import delete_document_index

        await delete_document_index(target_org_id, destination_id)
    while True:
        children = await tables.query(
            ATTACHMENTS_TABLE,
            where={
                "organization_id": target_org_id,
                "source_system": "itglue",
                "parent_type": spec.name,
                "parent_id": destination_id,
            },
            limit=100,
        )
        if not children.documents:
            break
        for child in children.documents:
            child_data = _data(child)
            path = child_data.get("storage_path")
            location = child_data.get("storage_location")
            if path and location:
                stat = await files.stat(str(path), location=str(location), scope=target_org_id)
                if stat.get("exists"):
                    await files.delete(
                        str(path), location=str(location), scope=target_org_id,
                        expected_version=stat.get("version"),
                    )
            await tables.delete_document(ATTACHMENTS_TABLE, str(child.id))
    while True:
        relationships = await tables.query(
            RELATIONSHIPS_TABLE,
            where={
                "organization_id": target_org_id,
                "source_system": "itglue",
                "source_type": spec.name,
                "source_destination_id": destination_id,
            },
            limit=100,
        )
        if not relationships.documents:
            break
        for relationship in relationships.documents:
            await tables.delete_document(RELATIONSHIPS_TABLE, str(relationship.id))
    while True:
        incoming_relationships = await tables.query(
            RELATIONSHIPS_TABLE,
            where={
                "organization_id": target_org_id,
                "source_system": "itglue",
                "target_destination_id": destination_id,
            },
            limit=100,
        )
        if not incoming_relationships.documents:
            break
        for relationship in incoming_relationships.documents:
            relationship_data = _data(relationship)
            if (
                relationship_data.get("source_system") != "itglue"
                or str(relationship_data.get("organization_id") or "") != target_org_id
                or str(relationship_data.get("target_destination_id") or "") != destination_id
            ):
                continue
            await tables.delete_document(RELATIONSHIPS_TABLE, str(relationship.id))
    if row is not None:
        await tables.delete_document(spec.table, destination_id)
    await tables.delete_document(MAP_TABLE, source_map_id(target_org_id, spec.name, source_id))


async def _cancel_requested(run_id: str) -> bool:
    _, run = await _get_run(run_id)
    return bool(run.get("cancel_requested"))


async def _lease_owned(run_id: str, lease_id: str) -> bool:
    """Refresh the lease heartbeat and stop superseded workers at checkpoints."""
    _, run = await _get_run(run_id)
    if run.get("lease_id") != lease_id:
        return False
    await _update_run(run_id, {"lease_heartbeat_at": _now()})
    return True


async def _item_counts(run_id: str) -> dict[str, int]:
    return {
        status: await tables.count(ITEMS_TABLE, where={"run_id": run_id, "status": status})
        for status in ("pending", "running", "succeeded", "failed", "skipped", "deleted", "delete_pending")
    }


@workflow(
    name="docs_migration_run",
    description="Long-running, checkpointed IT Glue migration worker. Operational timeout is set in the Solution manifest.",
    category="Bifrost Docs Migration",
)
async def docs_migration_run(run_id: str) -> dict[str, Any]:
    """Execute or resume a migration. Correctness comes from persisted checkpoints."""
    _require_migration_operator()
    _, run = await _get_run(run_id)
    if run.get("status") == "completed":
        return {"run_id": run_id, "status": "completed", "already_complete": True}
    lease_id = str(uuid.uuid4())
    observed_at = _now()
    await _update_run(
        run_id,
        {
            "status": "running",
            "started_at": run.get("started_at") or observed_at,
            "watermark_started_at": run.get("watermark_started_at") or observed_at,
            "completed_at": None,
            "last_error": None,
            "lease_id": lease_id,
            "lease_heartbeat_at": _now(),
        },
    )
    counters = dict(run.get("counts") or {"succeeded": 0, "failed": 0, "skipped": 0})
    cursors = dict(run.get("cursors") or {})
    reconciliation_counts = dict(run.get("reconciliation_counts") or {})
    try:
        org_mappings = await _resolve_organization_mappings(run)
        selected = set(run.get("resource_types") or DEFAULT_RESOURCE_TYPES)
        for source_org_id, target_org_id in org_mappings:
            connection = await integrations.get("IT Glue", scope=target_org_id)
            if connection is None or str(connection.entity_id or "") != source_org_id:
                raise UserError("IT Glue Integration mapping changed during the migration")
            api_key = connection.config.get("api_key")
            if not api_key:
                raise UserError("The IT Glue Integration has no API key configured")
            base_url = connection.config.get("base_url") or "https://api.itglue.com"
            async with ITGlueClient(str(api_key), base_url=str(base_url)) as client:
                await _write_audit(
                    target_org_id,
                    "migration.organization.started",
                    "IT Glue organization migration started",
                    entity_id=run_id,
                    metadata={"source_organization_id": source_org_id},
                )
                for spec in RESOURCE_SPECS:
                    if spec.name not in selected:
                        continue
                    if await _cancel_requested(run_id):
                        await _update_run(run_id, {"status": "cancelled", "completed_at": _now()})
                        return {"run_id": run_id, "status": "cancelled", "counts": counters}
                    if not await _lease_owned(run_id, lease_id):
                        return {"run_id": run_id, "status": "superseded"}
                    cursor_key = migration_cursor_key(source_org_id, target_org_id, spec.name)
                    start_page = int(cursors.get(cursor_key) or 1)
                    endpoint = spec.endpoint.format(org=source_org_id)
                    params: dict[str, Any] = {}
                    if spec.include:
                        params["include"] = spec.include
                    if spec.name == "documents":
                        # IT Glue's organization document relationship defaults
                        # to root-level records. Its literal ``null`` filter is
                        # required to enumerate documents in folders as well.
                        params["filter[document_folder_id]"] = "null"
                    await _update_run(run_id, {"phase": spec.name, "cursors": cursors, "counts": counters})
                    try:
                        async for page in client.iter_pages(endpoint, params=params, start_page=start_page):
                            if not await _lease_owned(run_id, lease_id):
                                return {"run_id": run_id, "status": "superseded"}
                            for source in page.records:
                                result = await _process_resource(
                                    client,
                                    run_id,
                                    source_org_id,
                                    target_org_id,
                                    spec,
                                    source,
                                    str(run.get("mode") or "proof"),
                                )
                                counters[result] = int(counters.get(result) or 0) + 1
                            cursors[cursor_key] = page.number + 1
                            await _update_run(run_id, {"cursors": cursors, "counts": counters})
                    except ITGlueError as exc:
                        if exc.status_code != 404:
                            raise
                        # An org-relationship list route can 404 when the
                        # organization has no records of that type (observed
                        # for flexible_assets). Treat it as an empty
                        # enumeration so one empty type cannot interrupt the
                        # whole run; per-item 404s are still recorded as
                        # failed items by _process_resource.
                        await _write_audit(
                            target_org_id,
                            "migration.spec.empty",
                            f"IT Glue list route returned 404; treated as empty for {spec.name}",
                            entity_id=run_id,
                            metadata={"source_organization_id": source_org_id, "endpoint": endpoint},
                        )
                        continue
                    if run.get("mode") in {"proof", "bulk", "delta", "reconcile"}:
                        reconciliation_counts[cursor_key] = await _reconcile_resource(
                            client, run_id, source_org_id, target_org_id, spec
                        )
                        await _update_run(
                            run_id,
                            {"reconciliation_counts": reconciliation_counts},
                        )

        counters = await _item_counts(run_id)
        final_status = "completed_with_errors" if counters.get("failed") else "completed"
        await _update_run(
            run_id,
            {
                "status": final_status,
                "phase": "complete",
                "counts": counters,
                "source_watermark_at": _now(),
                "completed_at": _now(),
            },
        )
        return {"run_id": run_id, "status": final_status, "counts": counters}
    except Exception as exc:
        await _update_run(
            run_id,
            {"status": "interrupted", "last_error": str(exc)[:1000], "counts": counters},
        )
        raise

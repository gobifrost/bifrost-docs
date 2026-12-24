"""Authorized, short-lived delivery links for managed Docs files."""

from __future__ import annotations

import asyncio
from typing import Any

from bifrost import UserError, context, files, organizations, tables, workflow

from functions import attachments
from modules import assets, docs_access


ATTACHMENTS_TABLE = attachments.ATTACHMENTS_TABLE
DOCUMENTS_TABLE = attachments.DOCUMENTS_TABLE
_MAX_DOWNLOADS = 100
_MAX_CONCURRENT_OPERATIONS = 25


def _data(row: Any) -> dict[str, Any]:
    value = getattr(row, "data", None)
    if isinstance(value, dict):
        return value
    if isinstance(row, dict):
        nested = row.get("data")
        return nested if isinstance(nested, dict) else row
    return {}


def _field(value: Any, name: str) -> Any:
    return value.get(name) if isinstance(value, dict) else getattr(value, name, None)


def _caller_org_id() -> str:
    organization_id = str(getattr(context, "org_id", "") or "").strip()
    if not organization_id:
        raise UserError("No organization is available for file downloads")
    return organization_id


def _require_target_org(organization_id: Any) -> str:
    target = str(organization_id or "").strip()
    if not target:
        raise UserError("Attachment metadata is missing its organization")
    if not docs_access.caller_is_provider(context) and target != _caller_org_id():
        raise UserError("You can download files only for your own organization")
    return target


async def require_active_org(organization_id: str) -> str:
    """Require an explicitly active directory record for a Docs organization.

    Organization models may default a missing ``is_active`` field to ``True``.
    A delivery workflow must never rely on that default, so a missing field is
    treated as unavailable rather than active.
    """
    target = str(organization_id or "").strip()
    if not target:
        raise UserError("organization_id is required")
    organization = await organizations.get(target)
    if organization is None or str(_field(organization, "id") or "") != target:
        raise UserError("The attachment organization is no longer available")
    fields_set = getattr(organization, "model_fields_set", None)
    has_status = (
        "is_active" in organization
        if isinstance(organization, dict)
        else fields_set is None and hasattr(organization, "is_active")
        or fields_set is not None and "is_active" in fields_set
    )
    if not has_status or _field(organization, "is_active") is not True:
        raise UserError("The attachment organization is not active")
    return target


def _attachment_ids(values: list[str]) -> list[str]:
    if not isinstance(values, list):
        raise UserError("attachment_ids must be a list of attachment IDs")
    if not values:
        raise UserError("Select at least one file to download")
    if len(values) > _MAX_DOWNLOADS:
        raise UserError(f"Select at most {_MAX_DOWNLOADS} files to download at once")
    ids: list[str] = []
    for value in values:
        if not isinstance(value, str) or not value.strip():
            raise UserError("attachment_ids must contain non-empty attachment IDs")
        ids.append(value.strip())
    return ids


def _validate_file_metadata(attachment_id: str, data: dict[str, Any]) -> tuple[str, str, str | None]:
    source_system = str(data.get("source_system") or "").strip()
    if source_system not in {"bifrost", "itglue"}:
        raise UserError("Attachment metadata has an unsupported source")
    if source_system == "itglue" and data.get("metadata_registered") is not True:
        raise UserError("Imported attachment metadata has not been verified")
    if source_system == "bifrost" and data.get("metadata_registered") is False:
        raise UserError("Native attachment metadata has not been verified")
    if data.get("quarantined") or data.get("integrity_error"):
        raise UserError("Attachment is unavailable while its integrity is under review")
    restricted = data.get("restricted")
    if type(restricted) is not bool:
        raise UserError("Attachment restriction metadata is invalid")
    size = data.get("size_bytes")
    if isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise UserError("Attachment size metadata is invalid")
    attachments._validate_content_type(str(data.get("content_type") or ""))
    parent_type, _ = attachments._parent_table(data.get("parent_type"))
    file_kind = str(data.get("file_kind") or "").strip()
    if file_kind == "attachment":
        expected_location = attachments._attachment_location(restricted)
    elif file_kind == "document_image":
        if parent_type != "documents" or data.get("metadata_registered") is not True:
            raise UserError("Inline image metadata is not verified")
        expected_location = attachments._content_location(restricted)
    else:
        raise UserError("Attachment file kind is not permitted")
    location = str(data.get("storage_location") or "").strip()
    if location != expected_location:
        raise UserError("Attachment storage location does not match its restriction")
    organization_id = _require_target_org(data.get("organization_id"))
    path = attachments.validate_owned_attachment_storage_path(organization_id, attachment_id, data)
    return organization_id, parent_type, path


async def _validated_download(attachment_id: str) -> tuple[str, str, str, str]:
    row = await tables.get(ATTACHMENTS_TABLE, attachment_id)
    if row is None:
        raise UserError("Attachment not found")
    data = _data(row)
    organization_id, parent_type, path = _validate_file_metadata(attachment_id, data)
    _, parent_table = attachments._parent_table(parent_type)
    if attachments._grant_type(parent_type) in assets.KINDS:
        await assets.require_ready()
    parent = await tables.get(parent_table, str(data.get("parent_id") or ""), scope=organization_id)
    if parent is None:
        raise UserError("Attachment parent record was not found")
    parent_data = _data(parent)
    if str(parent_data.get("organization_id") or "") != organization_id:
        raise UserError("Attachment parent record has moved organizations")
    # Locations have no restriction column. Their attachment's own flag
    # still applies, including admin-only native uploads.
    if parent_type == "locations" and "restricted" not in parent_data:
        parent_data = {**parent_data, "restricted": data["restricted"]}
    if type(parent_data.get("restricted")) is not bool or parent_data["restricted"] is not data["restricted"]:
        raise UserError("Attachment restriction state no longer matches its parent")
    await docs_access.require_unrestricted_or_admin(parent_data, "This attachment")
    asset_type_id: str | None = None
    if parent_table == assets.ASSETS_TABLE:
        asset_type_id = str(parent_data.get("flexible_asset_type_id") or "")
        recorded_type = str(data.get("flexible_asset_type_id") or "")
        if not recorded_type and data.get("source_system") == "itglue":
            # Historical recovery rows can lack a type. Match the metadata
            # policy: only an all-assets grant can read an untyped attachment.
            await docs_access.require_type(organization_id, "flexible-assets")
            attachments.validate_owned_attachment_storage_path(
                organization_id, attachment_id, {**data, "flexible_asset_type_id": asset_type_id}
            )
        elif recorded_type != asset_type_id:
            raise UserError("Attachment type metadata no longer matches its parent")
        if (
            not asset_type_id
            or not assets.matches_kind(attachments._grant_type(parent_type), parent_data)
        ):
            raise UserError("Attachment type metadata no longer matches its parent")
    await docs_access.require_type(organization_id, attachments._grant_type(parent_type), asset_type_id)
    await require_active_org(organization_id)
    location = str(data["storage_location"])
    if str(data.get("source_system") or "").strip() == "bifrost":
        stat = await files.stat(path, location=location, scope=organization_id)
        if not isinstance(stat, dict) or stat.get("exists") is not True:
            raise UserError("Native attachment file could not be verified")
        reported_size = stat.get("size", stat.get("size_bytes"))
        try:
            if isinstance(reported_size, bool) or int(reported_size) != data["size_bytes"]:
                raise UserError("Native attachment file size no longer matches its metadata")
        except (TypeError, ValueError):
            raise UserError("Native attachment file metadata has an invalid size") from None
    return attachment_id, organization_id, path, location


def _signed_response(signed: Any) -> tuple[str, dict[str, str]]:
    url = signed.get("url") if isinstance(signed, dict) else getattr(signed, "url", None)
    headers = signed.get("headers", {}) if isinstance(signed, dict) else getattr(signed, "headers", {})
    if not isinstance(url, str) or not url:
        raise UserError("Could not issue a download link for this attachment")
    if headers is None:
        headers = {}
    if not isinstance(headers, dict) or not all(isinstance(key, str) and isinstance(value, str) for key, value in headers.items()):
        raise UserError("Could not issue safe download headers for this attachment")
    return url, dict(headers)


@workflow(
    name="docs_file_downloads",
    description="Return short-lived signed GET links for authorized Docs attachments and inline images.",
    category="Bifrost Docs",
)
async def docs_file_downloads(attachment_ids: list[str]) -> dict[str, list[dict[str, Any]]]:
    """Issue 30-second links only after revalidating each file and its parent."""
    await docs_access.require_docs_user("Downloading Docs files")
    semaphore = asyncio.Semaphore(_MAX_CONCURRENT_OPERATIONS)

    async def validate(attachment_id: str) -> tuple[str, str, str, str]:
        async with semaphore:
            return await _validated_download(attachment_id)

    # Validation intentionally completes for the whole batch before the first
    # signed URL exists. A bad later ID must not leave earlier download links
    # active, and the bounded batches keep all 30-second links similarly fresh.
    validated = await asyncio.gather(*(validate(attachment_id) for attachment_id in _attachment_ids(attachment_ids)))

    async def sign(file_id: str, organization_id: str, path: str, location: str) -> dict[str, Any]:
        async with semaphore:
            signed = await files.get_signed_url(
                path,
                method="GET",
                location=location,
                scope=organization_id,
                expires_in=30,
            )
            url, headers = _signed_response(signed)
            return {"id": file_id, "url": url, "headers": headers}

    downloads = await asyncio.gather(*(sign(*item) for item in validated))
    return {"files": list(downloads)}

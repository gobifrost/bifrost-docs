"""Short-lived, server-authorized uploads for native Bifrost Docs files.

The browser receives authority only for an opaque, unregistered staging key.
Promotion to a readable native key always happens in this workflow after the
organization, parent record, type grant, and caller's edit rights are checked
again.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
import re
from typing import Any

from bifrost import UserError, context, files, tables, workflow

from functions import attachments
from functions.attachments import docs_register_attachment
from functions.file_delivery import require_active_org
from modules import assets, docs_access
from modules.managed_files import complete_signed_upload


DOCUMENTS_TABLE = attachments.DOCUMENTS_TABLE
UPLOAD_TICKETS_TABLE = attachments.AUDIT_TABLE
_UPLOAD_LIFETIME_SECONDS = 30
_STAGING_SEGMENT = ".uploads"
_SHA256 = re.compile(r"^[0-9a-f]{64}$", re.IGNORECASE)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _new_id() -> str:
    return str(uuid.uuid4())


def _data(row: Any) -> dict[str, Any]:
    value = getattr(row, "data", None)
    if isinstance(value, dict):
        return value
    if isinstance(row, dict):
        nested = row.get("data")
        return nested if isinstance(nested, dict) else row
    return {}


def _caller_org_id() -> str:
    org_id = str(getattr(context, "org_id", "") or "").strip()
    if not org_id:
        raise UserError("No organization is available for file uploads")
    return org_id


def _require_target_org(organization_id: Any) -> str:
    target = str(organization_id or "").strip()
    if not target:
        raise UserError("organization_id is required")
    if not docs_access.caller_is_provider(context) and target != _caller_org_id():
        raise UserError("You can upload files only for your own organization")
    return target


def _file_kind(value: str, parent_type: str, content_type: str) -> str:
    kind = str(value or "attachment").strip()
    # Keep the validation in one place with registration, which is also the
    # final guard when a parent changes while a URL is outstanding.
    return attachments._validate_file_kind(parent_type, kind, content_type)


def _location(restricted: bool, file_kind: str) -> str:
    return attachments._content_location(restricted) if file_kind == "document_image" else attachments._attachment_location(restricted)


def _path_parent_type(parent_type: str, parent_data: dict[str, Any]) -> str:
    stored_parent_type = attachments._asset_parent_type(parent_type, parent_data)
    if stored_parent_type == "flexible_assets":
        return assets.file_segment(str(parent_data.get("flexible_asset_type_id") or ""))
    return stored_parent_type


async def _require_parent_access(
    organization_id: str, parent_id: str, parent_type: str, action: str
) -> tuple[str, dict[str, Any], bool]:
    _, normalized_parent_type, parent_data, parent_org, restricted = await attachments._require_parent_access(
        parent_id, parent_type, action
    )
    if parent_org != organization_id:
        raise UserError("Parent record belongs to another organization")
    return normalized_parent_type, parent_data, restricted


def _signed_response(signed: Any) -> tuple[str, dict[str, str]]:
    url = signed.get("url") if isinstance(signed, dict) else getattr(signed, "url", None)
    headers = signed.get("headers", {}) if isinstance(signed, dict) else getattr(signed, "headers", {})
    if not isinstance(url, str) or not url:
        raise UserError("Could not issue an upload link")
    if not isinstance(headers, dict) or not all(isinstance(key, str) and isinstance(value, str) for key, value in headers.items()):
        raise UserError("Could not issue safe upload headers")
    return url, dict(headers)


def _expires_at(value: Any) -> datetime:
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        raise UserError("Upload ticket expiry is invalid") from None
    if parsed.tzinfo is None:
        raise UserError("Upload ticket expiry is invalid")
    return parsed.astimezone(timezone.utc)


def _validate_sha256(value: str) -> str:
    digest = str(value or "").strip()
    if not _SHA256.fullmatch(digest):
        raise UserError("sha256 must be a 64-character hexadecimal digest")
    return digest.lower()


async def _ticket(upload_id: str) -> tuple[dict[str, Any], dict[str, Any]]:
    row = await tables.get(UPLOAD_TICKETS_TABLE, upload_id)
    if row is None:
        raise UserError("Upload ticket not found")
    ticket = _data(row)
    metadata = ticket.get("metadata")
    if ticket.get("event_type") != "file_upload.pending" or not isinstance(metadata, dict):
        raise UserError("Upload ticket is invalid")
    return ticket, dict(metadata)


async def _mark_ticket(upload_id: str, organization_id: str, ticket: dict[str, Any], metadata: dict[str, Any], state: str) -> None:
    updated = dict(metadata)
    updated["state"] = state
    updated["state_changed_at"] = _now().isoformat()
    await tables.update(UPLOAD_TICKETS_TABLE, upload_id, {"metadata": updated}, scope=organization_id)


async def _revalidate_ticket(metadata: dict[str, Any], action: str) -> tuple[str, str, dict[str, Any], bool]:
    organization_id = _require_target_org(metadata.get("organization_id"))
    actor, _ = docs_access.audit_actor(context)
    if not actor or actor != str(metadata.get("actor") or ""):
        raise UserError("This upload ticket belongs to a different caller")
    if _expires_at(metadata.get("expires_at")) <= _now():
        raise UserError("Upload ticket has expired; start a new upload")
    await require_active_org(organization_id)
    parent_id = str(metadata.get("parent_id") or "").strip()
    parent_type = str(metadata.get("parent_type") or "").strip()
    if not parent_id:
        raise UserError("Upload ticket parent is invalid")
    normalized_parent_type, parent_data, restricted = await _require_parent_access(
        organization_id, parent_id, parent_type, action
    )
    if restricted is not metadata.get("restricted"):
        raise UserError("Parent restriction changed; start a new upload")
    if str(parent_data.get("flexible_asset_type_id") or "") != str(metadata.get("flexible_asset_type_id") or ""):
        raise UserError("Parent type changed; start a new upload")
    return organization_id, normalized_parent_type, parent_data, restricted


async def _delete_unregistered_final(metadata: dict[str, Any]) -> None:
    """Remove only the just-promoted key if final authorization changed mid-move."""
    organization_id = str(metadata["organization_id"])
    path = str(metadata["final_path"])
    location = str(metadata["location"])
    try:
        stat = await files.stat(path, location=location, scope=organization_id)
        version = stat.get("version") if isinstance(stat, dict) else None
        if isinstance(stat, dict) and stat.get("exists") and version:
            await files.delete(path, location=location, scope=organization_id, expected_version=str(version))
    except Exception:
        # The object is not registered, and a later retry will still refuse to
        # overwrite it.  Do not hide the authorization failure with cleanup.
        pass


@workflow(
    name="docs_file_upload_prepare",
    description="Issue a 30-second private staging upload for a currently authorized Docs parent.",
    category="Bifrost Docs",
)
async def docs_file_upload_prepare(
    organization_id: str,
    parent_id: str,
    parent_type: str,
    file_name: str,
    content_type: str,
    size_bytes: int,
    file_kind: str = "attachment",
) -> dict[str, Any]:
    """Create an opaque single-use ticket and sign only its unregistered stage."""
    target = _require_target_org(organization_id)
    safe_parent_id = str(parent_id or "").strip()
    normalized_parent_type, parent_data, restricted = await _require_parent_access(
        target, safe_parent_id, parent_type, "Preparing a file upload"
    )
    await require_active_org(target)
    safe_name = str(file_name or "").strip()
    if not safe_name or attachments.safe_file_name(safe_name) != safe_name:
        raise UserError("file_name must already be a safe filename")
    safe_content_type = attachments._validate_content_type(content_type)
    safe_size = attachments._validate_size(size_bytes)
    safe_file_kind = _file_kind(file_kind, normalized_parent_type, safe_content_type)
    upload_id = _new_id()
    attachment_id = _new_id()
    stage_path = f"{target}/bifrost/{_STAGING_SEGMENT}/{upload_id}"
    path_parent_type = _path_parent_type(normalized_parent_type, parent_data)
    final_path = f"{target}/bifrost/{path_parent_type}/{safe_parent_id}/{attachment_id}/{safe_name}"
    location = _location(restricted, safe_file_kind)
    # Only the signed PUT is a bearer credential. Allow time for the
    # transfer and authenticated finalization of a large file.
    expires_at = _now() + timedelta(minutes=15)
    actor, actor_name = docs_access.audit_actor(context)
    if not actor:
        raise UserError("No caller is available for file uploads")
    metadata = {
        "state": "pending",
        "organization_id": target,
        "actor": actor,
        "parent_id": safe_parent_id,
        "parent_type": normalized_parent_type,
        "flexible_asset_type_id": str(parent_data.get("flexible_asset_type_id") or ""),
        "restricted": restricted,
        "file_kind": safe_file_kind,
        "file_name": safe_name,
        "content_type": safe_content_type,
        "size_bytes": safe_size,
        "attachment_id": attachment_id,
        "stage_path": stage_path,
        "final_path": final_path,
        "location": location,
        "expires_at": expires_at.isoformat(),
    }
    await tables.insert(
        UPLOAD_TICKETS_TABLE,
        {
            "organization_id": target,
            "event_type": "file_upload.pending",
            "entity_type": "file_upload",
            "entity_id": upload_id,
            "summary": "file upload pending",
            "actor": actor,
            "actor_name": actor_name,
            "occurred_at": _now().isoformat(),
            "metadata": metadata,
        },
        id=upload_id,
        scope=target,
    )
    signed = await files.get_signed_url(
        stage_path,
        method="PUT",
        content_type=safe_content_type,
        location=location,
        scope=target,
        expires_in=_UPLOAD_LIFETIME_SECONDS,
    )
    url, headers = _signed_response(signed)
    return {
        "upload_id": upload_id,
        "attachment_id": attachment_id,
        "url": url,
        "headers": headers,
        "expires_at": expires_at.isoformat(),
    }


@workflow(
    name="docs_file_upload_finalize",
    description="Verify and promote one staged Docs upload after rechecking current write authority.",
    category="Bifrost Docs",
)
async def docs_file_upload_finalize(upload_id: str, sha256: str) -> dict[str, Any]:
    """Finalize exactly one ticket without allowing a replay to overwrite a file."""
    ticket_id = str(upload_id or "").strip()
    if not ticket_id:
        raise UserError("upload_id is required")
    ticket, metadata = await _ticket(ticket_id)
    state = str(metadata.get("state") or "")
    if state == "finalized":
        raise UserError("Upload ticket has already been finalized")
    if state != "pending":
        raise UserError("Upload ticket is no longer pending")
    digest = _validate_sha256(sha256)
    organization_id, parent_type, _parent_data, _restricted = await _revalidate_ticket(
        metadata, "Finalizing a file upload"
    )
    stage_path = str(metadata.get("stage_path") or "")
    final_path = str(metadata.get("final_path") or "")
    location = str(metadata.get("location") or "")
    if not stage_path or not final_path or not location:
        raise UserError("Upload ticket storage metadata is invalid")
    await complete_signed_upload(
        path=stage_path,
        location=location,
        scope=organization_id,
        content_type=str(metadata["content_type"]),
        size_bytes=int(metadata["size_bytes"]),
        sha256=digest,
    )
    stat = await files.stat(stage_path, location=location, scope=organization_id)
    if not isinstance(stat, dict) or stat.get("exists") is not True:
        raise UserError("Staged upload was not found; start a new upload")
    reported_size = stat.get("size", stat.get("size_bytes"))
    try:
        if isinstance(reported_size, bool) or int(reported_size) != metadata["size_bytes"]:
            raise UserError("Staged upload size does not match the requested file")
    except (KeyError, TypeError, ValueError):
        raise UserError("Staged upload metadata has an invalid size") from None
    final_stat = await files.stat(final_path, location=location, scope=organization_id)
    if isinstance(final_stat, dict) and final_stat.get("exists"):
        raise UserError("Upload destination already exists; start a new upload")
    try:
        await files.move(stage_path, final_path, location=location, scope=organization_id, on_conflict="error")
    except Exception as error:
        raise UserError("Could not promote the upload without overwriting an existing file") from error
    try:
        promoted = await files.stat(final_path, location=location, scope=organization_id)
        if not promoted or promoted.get("version") != f"sha256:{digest}":
            raise UserError("Uploaded file changed during transfer")
        # A durable move can outlive the initial check, so inspect the active
        # organization and parent a second time before metadata becomes live.
        await _revalidate_ticket(metadata, "Finalizing a file upload")
        registration = await docs_register_attachment(
            parent_document_id=str(metadata["parent_id"]),
            storage_path=final_path,
            file_name=str(metadata["file_name"]),
            content_type=str(metadata["content_type"]),
            size_bytes=int(metadata["size_bytes"]),
            parent_type=parent_type,
            file_kind=str(metadata["file_kind"]),
        )
    except Exception:
        # Registration may have succeeded before a later audit write failed.
        # Never remove bytes already referenced by a registered attachment.
        if await tables.get(attachments.ATTACHMENTS_TABLE, metadata["attachment_id"], scope=organization_id) is None:
            await _delete_unregistered_final(metadata)
        raise
    await _mark_ticket(ticket_id, organization_id, ticket, metadata, "finalized")
    return {
        "attachment_id": str(registration["attachment_id"]),
        "organization_id": organization_id,
        "storage_location": str(registration["storage_location"]),
    }


@workflow(
    name="docs_file_upload_abort",
    description="Discard an unfinalized private Docs upload stage owned by the current caller.",
    category="Bifrost Docs",
)
async def docs_file_upload_abort(upload_id: str) -> dict[str, Any]:
    """Best-effort cleanup that cannot delete a promoted native attachment."""
    ticket_id = str(upload_id or "").strip()
    if not ticket_id:
        raise UserError("upload_id is required")
    ticket, metadata = await _ticket(ticket_id)
    if str(metadata.get("state") or "") != "pending":
        raise UserError("Only a pending upload can be aborted")
    organization_id, _parent_type, _parent_data, _restricted = await _revalidate_ticket(
        metadata, "Aborting a file upload"
    )
    stage_path = str(metadata.get("stage_path") or "")
    location = str(metadata.get("location") or "")
    if stage_path and location:
        stat = await files.stat(stage_path, location=location, scope=organization_id)
        version = stat.get("version") if isinstance(stat, dict) else None
        if isinstance(stat, dict) and stat.get("exists") and version:
            await files.delete(stage_path, location=location, scope=organization_id, expected_version=str(version))
    await _mark_ticket(ticket_id, organization_id, ticket, metadata, "aborted")
    return {"upload_id": ticket_id, "organization_id": organization_id, "aborted": True}

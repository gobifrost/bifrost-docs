from typing import Any

from bifrost import UserError, export

from functions import agent_tools, record_writes, revisions


@export
async def find(
    kind: str,
    organization_id: str | None = None,
    name_contains: str | None = None,
    archived: bool | None = False,
    flexible_asset_type_id: str | None = None,
    limit: int = 100,
    offset: int = 0,
    integration_source: str | None = None,
) -> dict[str, Any]:
    """Find visible records as provider staff. Follow next_offset even on empty pages. Supply integration_source for source IDs and that integration’s display card on assets, locations, domains and certificates. Locations include linked_source_id when bound to that integration, preserving original source_id."""
    return await agent_tools.find_records(
        integration_source=record_writes._source(integration_source) if integration_source is not None else None,
        kind=kind,
        organization_id=organization_id,
        name_contains=name_contains,
        archived=archived,
        flexible_asset_type_id=flexible_asset_type_id,
        limit=limit,
        offset=offset,
    )


@export
async def get(kind: str, record_id: str) -> dict[str, Any]:
    """Read a record as provider staff. Document HTML is capped at 60,000 characters. Secrets are excluded."""
    return await agent_tools.docs_agent_get_record(kind=kind, record_id=record_id)


@export
async def get_many(kind: str, record_ids: list[str]) -> list[dict[str, Any]]:
    """Read up to 25 records in order. Any missing or inaccessible record fails the whole read."""
    if not isinstance(record_ids, list) or not 1 <= len(record_ids) <= 25:
        raise UserError("Supply between 1 and 25 record IDs")
    if any(not isinstance(value, str) or not value.strip() for value in record_ids):
        raise UserError("Each record ID must be a nonempty string")
    return await agent_tools.read_records(kind, record_ids)


@export
async def update_many(kind: str, changes: list[dict[str, Any]]) -> dict[str, Any]:
    """Edit up to 50 records as provider staff. Each change contains record_id and values."""
    return await agent_tools.docs_agent_update_records(kind=kind, changes=changes)


@export
async def set_archived(kind: str, record_ids: list[str], archived: bool = True) -> dict[str, Any]:
    """Archive or restore up to 100 records as provider staff. Check failed for individual errors."""
    return await agent_tools.docs_agent_set_archived(kind=kind, record_ids=record_ids, archived=archived)


@export
async def create(kind: str, organization_id: str, request_id: str, values: dict[str, Any]) -> dict[str, Any]:
    """Create a native configuration or custom asset with initial history."""
    return await record_writes.docs_create_record(
        kind=kind, organization_id=organization_id, request_id=request_id, values=values
    )


@export
async def upsert(source_system: str, records: list[dict[str, Any]]) -> dict[str, Any]:
    """Sync 1–100 configurations or custom assets by source ID. Set scope_locked on a row to reject organization and asset type moves. Set require_restricted to create restricted or reject an unrestricted match. Inspect results for per-record failures."""
    return await record_writes.docs_upsert_records(source_system=source_system, records=records)


@export
async def update(kind: str, record_id: str, values: dict[str, Any]) -> dict[str, Any]:
    """Edit a configuration, location, domain, certificate, custom asset, or a password's details (never its value), keeping a revision of the previous values."""
    return await revisions.docs_update_record(kind=kind, record_id=record_id, values=values)


@export
async def history(kind: str, record_id: str) -> dict[str, Any]:
    """Earlier revisions of a document or record, newest first, without secret values."""
    return await revisions.docs_list_revisions(kind=kind, record_id=record_id)


@export
async def restore(revision_id: str) -> dict[str, Any]:
    """Restore a document or record to an earlier revision (the current state is kept as a new revision)."""
    return await revisions.docs_restore_revision(revision_id=revision_id)


@export
async def sync_location(
    source_system: str, source_id: str, organization_id: str, values: dict[str, str],
    record_id: str | None = None, require_existing_link: bool = False,
    expected_record: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Sync one provider-managed location. Supply record_id to link an imported location. For events, also set require_existing_link to reject first adoption. For reviewed unrestricted records, pass expected_record with source_system, source_id and the prior value of each supplied field. Omitted fields, notes and provenance are preserved. Moves and archived targets are rejected."""
    return await record_writes.sync_location(source_system, source_id, organization_id, values, record_id,
                                             require_existing_link=require_existing_link, expected_record=expected_record)

from typing import Any

from bifrost import export

from functions import asset_types, site_monitor


@export
async def manage_type(
    action: str,
    type_id: str | None = None,
    values: dict[str, Any] | None = None,
    request_id: str | None = None,
) -> dict[str, str]:
    """Create, import, update, or delete one shared custom asset type with an audit event."""
    return await asset_types.docs_manage_asset_type(
        action=action, type_id=type_id, values=values, request_id=request_id
    )


@export
async def check_site(type_key: str, target_id: str) -> dict[str, Any]:
    """Re-check one domain or SSL certificate live and return the result."""
    return await site_monitor.docs_site_check_now(type_key=type_key, target_id=target_id)


@export
async def expirations(kind: str, organization_id: str | None = None, offset: int = 0, limit: int = 100) -> dict[str, Any]:
    """Page through visible active domains or certificates. Includes recorded dates and matching live check timestamps. Check freshness before acting."""
    from bifrost import UserError, tables
    from functions import agent_tools

    if kind not in ("domains", "ssl-certificates"):
        raise UserError("Choose domains or ssl-certificates")
    page = await agent_tools.docs_agent_find_records(
        kind=kind, organization_id=organization_id, archived=False, offset=offset, limit=limit
    )
    targets = {item["id"]: item for item in page["items"]}
    if not targets:
        return page
    checks = await tables.query(site_monitor.CHECKS_TABLE, document_ids=list(targets), limit=len(targets), skip_count=True)
    for row in checks.documents:
        target = targets.get(str(row.id))
        check = row.data or {}
        if (not target or check.get("organization_id") != target["organization_id"]
                or check.get("target_id") != target["id"] or check.get("type_key") != kind
                or check.get("target_name") != target.get("name")
                or bool(check.get("restricted")) != target["restricted"]):
            continue
        if kind == "ssl-certificates":
            endpoint = site_monitor.target_host(kind, target)
            if endpoint is None or endpoint != (check.get("host"), check.get("port")):
                continue
        target["checked_at"] = check.get("checked_at")
        if kind == "domains":
            if (check.get("registration") or {}).get("verified") is True:
                target["live_expires_at"] = check.get("registration_expires_at")
                target["verified_at"] = check.get("registration_checked_at")
        elif (check.get("cert_live") is True and check.get("cert_hostname_match") is True
              and check.get("cert_expires_at")
              and check["cert_expires_at"] == (check.get("tls") or {}).get("not_after")):
            target["live_expires_at"] = check.get("cert_expires_at")
            target["verified_at"] = check.get("checked_at")
    return page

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

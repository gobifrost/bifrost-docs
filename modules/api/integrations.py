from typing import Any

from bifrost import export

from functions import dash, integration_sources
from modules import dash_tiles


@export
async def sources() -> dict[str, Any]:
    """Discover visible integration card and dashboard sources with provider-managed branding."""
    return await integration_sources.docs_integration_sources_admin_list()


@export
async def save_source(source_key: str, name: str = "", icon: str = "") -> dict[str, Any]:
    """Save provider-managed display branding for a discovered integration source."""
    return await integration_sources.docs_integration_sources_save(
        source_key=source_key, name=name, icon=icon
    )


@export
async def branding(source_keys: list[str]) -> dict[str, Any]:
    """Return branding only for explicitly requested integration source keys."""
    return await integration_sources.docs_integration_source_branding(source_keys=source_keys)


@export
async def put_tile(
    organization_id: str,
    source_key: str,
    title: str,
    status: str = "ok",
    value: str = "",
    message: str = "",
    detail: str = "",
    html: str = "",
    link: str = "",
    type_key: str = "",
    restricted: bool = False,
    stale_after_hours: int = dash_tiles.DEFAULT_STALE_HOURS,
    sort: int = 100,
) -> dict[str, Any]:
    """Create or replace one source's dashboard tile on an organization's home page."""
    return await dash.docs_dash_tile_put(
        organization_id=organization_id,
        source_key=source_key,
        title=title,
        status=status,
        value=value,
        message=message,
        detail=detail,
        html=html,
        link=link,
        type_key=type_key,
        restricted=restricted,
        stale_after_hours=stale_after_hours,
        sort=sort,
    )


@export
async def remove_tile(organization_id: str, source_key: str) -> dict[str, Any]:
    """Remove one source's dashboard tile from an organization's home page."""
    return await dash.docs_dash_tile_remove(organization_id=organization_id, source_key=source_key)

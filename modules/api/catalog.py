from typing import Any

from bifrost import export

from functions import access, catalog, indexing


@export
async def organizations() -> dict[str, Any]:
    """Return the Docs organization scope that the authenticated caller may use."""
    return await catalog.docs_list_organizations()


@export
async def search(query: str, organization_id: str | None = None, limit_per_type: int = 10) -> dict[str, Any]:
    """Search authorized Bifrost Docs documents, configurations, locations, domains, SSL certificates, flexible assets, and password metadata without revealing secrets."""
    return await catalog.docs_search_catalog(
        query=query, organization_id=organization_id, limit_per_type=limit_per_type
    )


@export
async def search_knowledge(query: str, organization_id: str | None = None, limit: int = 5) -> dict[str, Any]:
    """Search safe, non-restricted Bifrost Docs document excerpts for one authorized organization and return source citations."""
    return await indexing.docs_search_knowledge(query=query, organization_id=organization_id, limit=limit)


@export
async def my_access(organization_id: str | None = None) -> dict[str, Any]:
    """Record types the caller may see in an organization."""
    return await access.docs_my_access(organization_id=organization_id)

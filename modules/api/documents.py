from typing import Any

from bifrost import export

from functions import authoring, catalog, document_mutations, folders


@export
async def index(organization_id: str | None = None) -> dict[str, Any]:
    """Return the lightweight document tree (folder and document titles) that the caller may read."""
    return await catalog.docs_document_index(organization_id=organization_id)


@export
async def create_draft(
    organization_id: str,
    title: str,
    content: str,
    source_refs: list[dict[str, str]] | None = None,
    folder_id: str | None = None,
    inline_images: list[dict[str, str]] | None = None,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Create a bounded, tenant-scoped Bifrost Docs draft with safe ticket citations and inline screenshots."""
    return await authoring.docs_create_draft(
        organization_id=organization_id,
        title=title,
        content=content,
        source_refs=source_refs,
        folder_id=folder_id,
        inline_images=inline_images,
        metadata=metadata,
    )


@export
async def update_draft(
    document_id: str,
    title: str | None = None,
    content: str | None = None,
    source_refs: list[dict[str, str]] | None = None,
    folder_id: str | None = authoring._FOLDER_UNSET,
    inline_images: list[dict[str, str]] | None = None,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Update a bounded Bifrost Docs native draft and attach inline screenshots before provider Docs Admin publication."""
    return await authoring.docs_update_draft(
        document_id=document_id,
        title=title,
        content=content,
        source_refs=source_refs,
        folder_id=folder_id,
        inline_images=inline_images,
        metadata=metadata,
    )


@export
async def publish(document_id: str, confirmed: bool = False) -> dict[str, str]:
    """Publish a confirmed native Bifrost Docs draft and index its safe organization-scoped content."""
    return await authoring.docs_publish_draft(document_id=document_id, confirmed=confirmed)


@export
async def update(
    document_id: str,
    title: str | None = None,
    content: str | None = None,
    folder_id: str | None = document_mutations._FOLDER_UNSET,
    metadata: dict[str, Any] | None = None,
) -> dict[str, str]:
    """Update title, content, and folder for one tenant-scoped Bifrost Docs document."""
    return await document_mutations.docs_update_document(
        document_id=document_id, title=title, content=content, folder_id=folder_id, metadata=metadata
    )


@export
async def set_archived(document_ids: list[str], archived: bool = True) -> dict[str, Any]:
    """Archive or restore a bounded selection of Bifrost Docs documents."""
    return await document_mutations.docs_bulk_archive_documents(document_ids=document_ids, archived=archived)


@export
async def delete(document_id: str) -> dict[str, str]:
    """Delete one tenant-scoped Bifrost Docs document and its managed children."""
    return await document_mutations.docs_delete_document(document_id=document_id)


@export
async def move_folder(folder_id: str, parent_id: str | None = None) -> dict[str, Any]:
    """Move a local Bifrost Docs folder copy and recompute its visible descendant hierarchy."""
    return await folders.docs_move_document_folder(folder_id=folder_id, parent_id=parent_id)

from typing import Any

from bifrost import export

from functions import attachments


@export
async def register(
    parent_document_id: str,
    storage_path: str,
    file_name: str,
    content_type: str,
    size_bytes: int,
    parent_type: str = "documents",
) -> dict[str, Any]:
    """Register a verified browser-uploaded Bifrost Docs record attachment."""
    return await attachments.docs_register_attachment(
        parent_document_id=parent_document_id,
        storage_path=storage_path,
        file_name=file_name,
        content_type=content_type,
        size_bytes=size_bytes,
        parent_type=parent_type,
    )


@export
async def delete(attachment_id: str) -> dict[str, Any]:
    """Delete a verified Bifrost Docs attachment file and its metadata with version protection."""
    return await attachments.docs_delete_attachment(attachment_id=attachment_id)

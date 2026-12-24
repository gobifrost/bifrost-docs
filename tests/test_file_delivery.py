from __future__ import annotations

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from functions import file_delivery
from modules import docs_access


ORG = "customer-a"
PARENT_ID = "document-1"


class _Tables:
    def __init__(self, rows: dict[tuple[str, str], dict]):
        self.rows = rows

    async def get(self, table: str, row_id: str, **_):
        data = self.rows.get((table, row_id))
        return SimpleNamespace(data=data) if data is not None else None


def _set_caller(monkeypatch) -> None:
    caller = SimpleNamespace(
        org_id=ORG,
        user_id="user-1",
        is_platform_admin=False,
        organization=SimpleNamespace(is_provider=False),
    )
    monkeypatch.setattr(file_delivery, "context", caller)
    monkeypatch.setattr(docs_access, "context", caller)


def _active_org() -> SimpleNamespace:
    return SimpleNamespace(id=ORG, is_active=True, model_fields_set={"id", "is_active"})


def _parent(*, restricted: bool = False) -> dict:
    return {"organization_id": ORG, "restricted": restricted}


def _imported_attachment(attachment_id: str, *, file_kind: str = "attachment") -> dict:
    location = "docs-content" if file_kind == "document_image" else "docs-attachments"
    return {
        "organization_id": ORG,
        "source_system": "itglue",
        "source_id": f"source-{attachment_id}",
        "parent_type": "documents",
        "parent_id": PARENT_ID,
        "file_kind": file_kind,
        "restricted": False,
        "file_name": f"{attachment_id}.png",
        "content_type": "image/png",
        "size_bytes": 12,
        "metadata_registered": True,
        "storage_location": location,
        "storage_path": f"{ORG}/itglue/documents/{PARENT_ID}/{attachment_id}/version-1/{attachment_id}.png",
    }


def test_file_downloads_issue_30_second_links_for_imported_attachment_and_inline_image(monkeypatch) -> None:
    attachment = _imported_attachment("attachment-1")
    image = _imported_attachment("image-1", file_kind="document_image")
    tables = _Tables(
        {
            (file_delivery.ATTACHMENTS_TABLE, "attachment-1"): attachment,
            (file_delivery.ATTACHMENTS_TABLE, "image-1"): image,
            (file_delivery.DOCUMENTS_TABLE, PARENT_ID): _parent(),
        }
    )
    signed = AsyncMock(
        side_effect=lambda path, **_: {"url": f"https://storage.test/{path}", "headers": {"x-download": "signed"}}
    )
    monkeypatch.setattr(file_delivery, "tables", tables)
    monkeypatch.setattr(file_delivery.files, "get_signed_url", signed)
    monkeypatch.setattr(file_delivery.organizations, "get", AsyncMock(return_value=_active_org()))
    _set_caller(monkeypatch)

    result = asyncio.run(file_delivery.docs_file_downloads(["attachment-1", "image-1"]))

    assert result == {
        "files": [
            {"id": "attachment-1", "url": f"https://storage.test/{attachment['storage_path']}", "headers": {"x-download": "signed"}},
            {"id": "image-1", "url": f"https://storage.test/{image['storage_path']}", "headers": {"x-download": "signed"}},
        ]
    }
    assert signed.await_args_list[0].args == (attachment["storage_path"],)
    assert signed.await_args_list[0].kwargs == {"method": "GET", "location": "docs-attachments", "scope": ORG, "expires_in": 30}
    assert signed.await_args_list[1].args == (image["storage_path"],)
    assert signed.await_args_list[1].kwargs == {"method": "GET", "location": "docs-content", "scope": ORG, "expires_in": 30}


def test_file_downloads_verify_native_storage_before_issuing_a_link(monkeypatch) -> None:
    attachment_id = "123e4567-e89b-12d3-a456-426614174000"
    path = f"{ORG}/bifrost/documents/{PARENT_ID}/{attachment_id}/guide.pdf"
    attachment = {
        "organization_id": ORG,
        "source_system": "bifrost",
        "source_id": attachment_id,
        "parent_type": "documents",
        "parent_id": PARENT_ID,
        "file_kind": "attachment",
        "restricted": False,
        "file_name": "guide.pdf",
        "content_type": "application/pdf",
        "size_bytes": 42,
        "storage_location": "docs-attachments",
        "storage_path": path,
    }
    tables = _Tables(
        {
            (file_delivery.ATTACHMENTS_TABLE, attachment_id): attachment,
            (file_delivery.DOCUMENTS_TABLE, PARENT_ID): _parent(),
        }
    )
    stat = AsyncMock(return_value={"exists": True, "size": 42})
    signed = AsyncMock(return_value={"url": "https://storage.test/native", "headers": {}})
    monkeypatch.setattr(file_delivery, "tables", tables)
    monkeypatch.setattr(file_delivery.files, "stat", stat)
    monkeypatch.setattr(file_delivery.files, "get_signed_url", signed)
    monkeypatch.setattr(file_delivery.organizations, "get", AsyncMock(return_value=_active_org()))
    _set_caller(monkeypatch)

    assert asyncio.run(file_delivery.docs_file_downloads([attachment_id])) == {
        "files": [{"id": attachment_id, "url": "https://storage.test/native", "headers": {}}]
    }
    stat.assert_awaited_once_with(path, location="docs-attachments", scope=ORG)


def test_file_downloads_refuse_tampered_paths_and_inactive_organizations(monkeypatch) -> None:
    attachment = _imported_attachment("attachment-1")
    attachment["storage_path"] = "other-org/itglue/documents/document-1/attachment-1/version-1/attachment-1.png"
    tables = _Tables(
        {
            (file_delivery.ATTACHMENTS_TABLE, "attachment-1"): attachment,
            (file_delivery.DOCUMENTS_TABLE, PARENT_ID): _parent(),
        }
    )
    signed = AsyncMock()
    monkeypatch.setattr(file_delivery, "tables", tables)
    monkeypatch.setattr(file_delivery.files, "get_signed_url", signed)
    monkeypatch.setattr(file_delivery.organizations, "get", AsyncMock(return_value=_active_org()))
    _set_caller(monkeypatch)

    with pytest.raises(file_delivery.UserError, match="organization-prefixed"):
        asyncio.run(file_delivery.docs_file_downloads(["attachment-1"]))
    signed.assert_not_awaited()

    attachment["storage_path"] = f"{ORG}/itglue/documents/{PARENT_ID}/attachment-1/version-1/attachment-1.png"
    inactive = SimpleNamespace(id=ORG, is_active=False, model_fields_set={"id", "is_active"})
    monkeypatch.setattr(file_delivery.organizations, "get", AsyncMock(return_value=inactive))
    with pytest.raises(file_delivery.UserError, match="active"):
        asyncio.run(file_delivery.docs_file_downloads(["attachment-1"]))
    signed.assert_not_awaited()


def test_file_downloads_validate_the_entire_batch_before_issuing_any_link(monkeypatch) -> None:
    valid = _imported_attachment("valid")
    invalid = _imported_attachment("invalid")
    invalid["quarantined"] = True
    tables = _Tables(
        {
            (file_delivery.ATTACHMENTS_TABLE, "valid"): valid,
            (file_delivery.ATTACHMENTS_TABLE, "invalid"): invalid,
            (file_delivery.DOCUMENTS_TABLE, PARENT_ID): _parent(),
        }
    )
    signed = AsyncMock()
    monkeypatch.setattr(file_delivery, "tables", tables)
    monkeypatch.setattr(file_delivery.files, "get_signed_url", signed)
    monkeypatch.setattr(file_delivery.organizations, "get", AsyncMock(return_value=_active_org()))
    _set_caller(monkeypatch)

    with pytest.raises(file_delivery.UserError, match="integrity"):
        asyncio.run(file_delivery.docs_file_downloads(["valid", "invalid"]))
    signed.assert_not_awaited()


def test_location_has_no_restriction_column(monkeypatch):
    attachment = _imported_attachment("loc-file")
    attachment.update(parent_type="locations", storage_path=attachment["storage_path"].replace("/documents/", "/locations/"))
    tables = _Tables({
        (file_delivery.ATTACHMENTS_TABLE, "loc-file"): attachment,
        ("docs-locations", PARENT_ID): {"organization_id": ORG},
    })
    _set_caller(monkeypatch)
    monkeypatch.setattr(file_delivery, "tables", tables)
    monkeypatch.setattr(file_delivery.organizations, "get", AsyncMock(return_value=_active_org()))
    signed = AsyncMock(return_value={"url": "https://storage.test/file"})
    monkeypatch.setattr(file_delivery.files, "get_signed_url", signed)
    asyncio.run(file_delivery.docs_file_downloads(["loc-file"]))
    signed.assert_awaited_once()


def test_untyped_recovered_asset_needs_all_assets_and_current_parent(monkeypatch, docs_grants):
    attachment = _imported_attachment("recovered")
    attachment.update(parent_type="flexible_assets", storage_path=attachment["storage_path"].replace("/documents/", "/flexible_assets/"))
    parent = {**_parent(), "flexible_asset_type_id": "network"}
    tables = _Tables({
        (file_delivery.ATTACHMENTS_TABLE, "recovered"): attachment,
        (file_delivery.assets.ASSETS_TABLE, PARENT_ID): parent,
    })
    _set_caller(monkeypatch)
    monkeypatch.setattr(file_delivery, "tables", tables)
    monkeypatch.setattr(file_delivery.assets, "require_ready", AsyncMock())
    monkeypatch.setattr(file_delivery.organizations, "get", AsyncMock(return_value=_active_org()))
    signed = AsyncMock(return_value={"url": "https://storage.test/file"})
    monkeypatch.setattr(file_delivery.files, "get_signed_url", signed)
    docs_grants.type_keys = ["network"]
    with pytest.raises(file_delivery.UserError):
        asyncio.run(file_delivery.docs_file_downloads(["recovered"]))
    signed.assert_not_awaited()
    docs_grants.type_keys = [docs_access.ALL_ASSETS]
    asyncio.run(file_delivery.docs_file_downloads(["recovered"]))
    parent["restricted"] = True
    with pytest.raises(file_delivery.UserError):
        asyncio.run(file_delivery.docs_file_downloads(["recovered"]))
    signed.assert_awaited_once()


def test_staff_access_is_live_across_customers_without_path_rows(monkeypatch, docs_roles):
    _set_caller(monkeypatch)
    docs_roles.members["role-admin"].clear()
    file_delivery.context.org_id = "provider"
    file_delivery.context.organization.is_provider = True
    limits = [(docs_access.TYPES_LIMITED, "user-1"), ("type", "documents")]

    async def grants(*args, **kwargs):
        return SimpleNamespace(documents=[
            SimpleNamespace(data={"user_id": "user-1", "kind": kind, "value": value})
            for kind, value in limits
        ])

    monkeypatch.setattr(docs_access, "tables", SimpleNamespace(query=grants))
    records = {}
    for org in [ORG, "customer-b"]:
        attachment = _imported_attachment(org)
        attachment.update(organization_id=org, parent_id=org, storage_path=f"{org}/itglue/documents/{org}/{org}/v-1/{org}.png")
        records[file_delivery.ATTACHMENTS_TABLE, org] = attachment
        records[file_delivery.DOCUMENTS_TABLE, org] = {"organization_id": org, "restricted": False}
    monkeypatch.setattr(file_delivery, "tables", _Tables(records))
    monkeypatch.setattr(file_delivery.organizations, "get", AsyncMock(side_effect=lambda org: {"id": org, "is_active": True}))
    signed = AsyncMock(return_value={"url": "https://storage.test/file"})
    monkeypatch.setattr(file_delivery.files, "get_signed_url", signed)
    asyncio.run(file_delivery.docs_file_downloads([ORG, "customer-b"]))
    limits.extend([(docs_access.ORGS_LIMITED, "user-1"), ("org", ORG), ("path", "customer-b/itglue")])
    with pytest.raises(file_delivery.UserError):
        asyncio.run(file_delivery.docs_file_downloads(["customer-b"]))
    limits.remove(("type", "documents"))
    with pytest.raises(file_delivery.UserError):
        asyncio.run(file_delivery.docs_file_downloads([ORG]))
    file_delivery.context.organization.is_provider = False
    with pytest.raises(file_delivery.UserError):
        asyncio.run(file_delivery.docs_file_downloads([ORG]))
    assert signed.await_count == 2

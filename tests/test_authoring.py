from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from functions import authoring


class _Tables:
    def __init__(self) -> None:
        self.rows: dict[str, dict] = {}
        self.inserts: list[tuple[str, str | None, dict, dict]] = []
        self.updates: list[tuple[str, str, dict, dict]] = []

    async def insert(self, table: str, data: dict, **kwargs):
        row_id = kwargs.get("id") or f"row-{len(self.rows) + 1}"
        self.rows[row_id] = dict(data)
        self.inserts.append((table, kwargs.get("id"), dict(data), kwargs))
        return SimpleNamespace(id=row_id, data=dict(data))

    async def get(self, table: str, row_id: str, **kwargs):
        data = self.rows.get(row_id)
        return SimpleNamespace(id=row_id, data=dict(data)) if data else None

    async def update(self, table: str, row_id: str, data: dict, **kwargs):
        self.rows[row_id].update(data)
        self.updates.append((table, row_id, dict(data), kwargs))
        return SimpleNamespace(id=row_id, data=dict(self.rows[row_id]))


def _set_context(monkeypatch, *, org_id: str, provider: bool = False, platform: bool = False) -> None:
    monkeypatch.setattr(
        authoring,
        "context",
        SimpleNamespace(
            org_id=org_id,
            user_id="user-1",
            is_platform_admin=platform,
            organization=SimpleNamespace(is_provider=provider),
        ),
    )


def test_customer_author_cannot_create_a_document_for_another_organization(monkeypatch) -> None:
    _set_context(monkeypatch, org_id="customer-a")
    monkeypatch.setattr(authoring, "tables", _Tables())

    with pytest.raises(authoring.UserError, match="only for your own organization"):
        asyncio.run(
            authoring.docs_create_draft(
                organization_id="customer-b",
                title="Recovery procedure",
                content="Contact the service desk and follow the recovery procedure.",
            )
        )


def test_create_draft_writes_a_native_scoped_draft_and_audit_event(monkeypatch) -> None:
    tables = _Tables()
    _set_context(monkeypatch, org_id="provider", provider=True)
    monkeypatch.setattr(authoring, "tables", tables)
    monkeypatch.setattr(authoring.uuid, "uuid4", lambda: "native-doc-1")

    result = asyncio.run(
        authoring.docs_create_draft(
            organization_id="customer-a",
            title="VPN recovery",
            content="Use the managed VPN client, then contact the service desk if access fails.",
            source_refs=[{"ticket_id": "HD-123", "ticket_url": "https://halo.example/tickets/123"}],
        )
    )

    assert result == {"document_id": "native-doc-1", "organization_id": "customer-a", "status": "draft"}
    document = tables.rows["native-doc-1"]
    assert document["source_system"] == "bifrost"
    assert document["source_id"] == "native-doc-1"
    assert document["status"] == "draft"
    assert document["visibility"] == "organization"
    assert document["source_refs"] == [{"ticket_id": "HD-123", "ticket_url": "https://halo.example/tickets/123"}]
    assert all(table != authoring.DOCUMENTS_TABLE or data["source_system"] == "bifrost" for table, _, data, _ in tables.inserts)
    audit = next(data for table, _, data, _ in tables.inserts if table == authoring.AUDIT_TABLE)
    assert audit["event_type"] == "document.draft_created"
    assert audit["organization_id"] == "customer-a"


def test_publish_requires_provider_context_confirmation_and_indexes_only_published_content(monkeypatch) -> None:
    tables = _Tables()
    tables.rows["native-doc-1"] = {
        "organization_id": "customer-a",
        "source_system": "bifrost",
        "source_id": "native-doc-1",
        "name": "VPN recovery",
        "content": "Use the managed VPN client.",
        "rendered_content": "Use the managed VPN client.",
        "status": "draft",
        "archived": False,
        "restricted": False,
    }
    _set_context(monkeypatch, org_id="customer-a")
    monkeypatch.setattr(authoring, "tables", tables)
    synced: list[tuple[str, str]] = []

    async def sync(org_id: str, doc_id: str) -> None:
        synced.append((org_id, doc_id))

    monkeypatch.setattr(authoring, "sync_document_index", sync)
    with pytest.raises(authoring.UserError, match="provider or platform"):
        asyncio.run(authoring.docs_publish_draft("native-doc-1", confirmed=True))
    assert synced == []

    _set_context(monkeypatch, org_id="provider", provider=True)
    with pytest.raises(authoring.UserError, match="confirmation"):
        asyncio.run(authoring.docs_publish_draft("native-doc-1", confirmed=False))
    assert synced == []

    result = asyncio.run(authoring.docs_publish_draft("native-doc-1", confirmed=True))
    assert result == {"document_id": "native-doc-1", "organization_id": "customer-a", "status": "published"}
    assert tables.rows["native-doc-1"]["status"] == "published"
    assert synced == [("customer-a", "native-doc-1")]
    assert any(data["event_type"] == "document.published" for table, _, data, _ in tables.inserts if table == authoring.AUDIT_TABLE)


def test_publish_reverts_to_draft_when_knowledge_indexing_fails(monkeypatch) -> None:
    tables = _Tables()
    tables.rows["native-doc-1"] = {
        "organization_id": "customer-a",
        "source_system": "bifrost",
        "source_id": "native-doc-1",
        "name": "VPN recovery",
        "content": "Use the managed VPN client.",
        "status": "draft",
        "archived": False,
        "restricted": False,
    }
    _set_context(monkeypatch, org_id="provider", provider=True)
    monkeypatch.setattr(authoring, "tables", tables)

    async def failing_sync(*_args: str) -> None:
        raise RuntimeError("embedding service unavailable")

    monkeypatch.setattr(authoring, "sync_document_index", failing_sync)

    with pytest.raises(authoring.UserError, match="reverted to draft"):
        asyncio.run(authoring.docs_publish_draft("native-doc-1", confirmed=True))

    assert tables.rows["native-doc-1"]["status"] == "draft"
    assert tables.rows["native-doc-1"]["published_at"] is None
    assert any(
        data["event_type"] == "document.publish_reverted"
        for table, _, data, _ in tables.inserts
        if table == authoring.AUDIT_TABLE
    )


def test_secret_like_native_content_is_rejected_before_any_write(monkeypatch) -> None:
    tables = _Tables()
    _set_context(monkeypatch, org_id="customer-a")
    monkeypatch.setattr(authoring, "tables", tables)

    with pytest.raises(authoring.UserError, match="secret-like"):
        asyncio.run(
            authoring.docs_create_draft(
                organization_id="customer-a",
                title="VPN recovery",
                content="api_key = abcdefghijklmnop",
            )
        )
    assert tables.inserts == []


def test_update_and_archive_only_mutate_native_drafts_and_remove_index(monkeypatch) -> None:
    tables = _Tables()
    tables.rows["native-doc-1"] = {
        "organization_id": "customer-a",
        "source_system": "bifrost",
        "source_id": "native-doc-1",
        "name": "Old title",
        "content": "Old safe content.",
        "status": "draft",
        "archived": False,
        "restricted": False,
    }
    _set_context(monkeypatch, org_id="customer-a")
    monkeypatch.setattr(authoring, "tables", tables)
    synced: list[tuple[str, str]] = []

    async def sync(org_id: str, doc_id: str) -> None:
        synced.append((org_id, doc_id))

    monkeypatch.setattr(authoring, "sync_document_index", sync)

    updated = asyncio.run(
        authoring.docs_update_draft(
            "native-doc-1",
            title="New title",
            content="New safe content.",
            source_refs=[{"ticket_id": "HD-124", "ticket_url": "https://halo.example/tickets/124"}],
        )
    )
    archived = asyncio.run(authoring.docs_archive_native("native-doc-1"))

    assert updated["status"] == "draft"
    assert archived["status"] == "archived"
    assert tables.rows["native-doc-1"]["name"] == "New title"
    assert tables.rows["native-doc-1"]["archived"] is True
    assert synced == [("customer-a", "native-doc-1")]
    assert {data["event_type"] for table, _, data, _ in tables.inserts if table == authoring.AUDIT_TABLE} == {
        "document.draft_updated",
        "document.archived",
    }


def test_archive_remains_safe_and_auditable_when_index_cleanup_fails(monkeypatch) -> None:
    tables = _Tables()
    tables.rows["native-doc-1"] = {
        "organization_id": "customer-a",
        "source_system": "bifrost",
        "source_id": "native-doc-1",
        "name": "VPN recovery",
        "content": "Use the managed VPN client.",
        "status": "published",
        "archived": False,
        "restricted": False,
    }
    _set_context(monkeypatch, org_id="customer-a")
    monkeypatch.setattr(authoring, "tables", tables)

    async def failing_sync(*_args: str) -> None:
        raise RuntimeError("knowledge cleanup unavailable")

    monkeypatch.setattr(authoring, "sync_document_index", failing_sync)

    with pytest.raises(authoring.UserError, match="knowledge cleanup is pending"):
        asyncio.run(authoring.docs_archive_native("native-doc-1"))

    assert tables.rows["native-doc-1"]["status"] == "archived"
    assert tables.rows["native-doc-1"]["archived"] is True
    assert any(
        data["event_type"] == "document.archived_index_pending"
        for table, _, data, _ in tables.inserts
        if table == authoring.AUDIT_TABLE
    )

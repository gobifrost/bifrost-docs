import asyncio
from types import SimpleNamespace

import pytest

from functions import maintenance


def test_compaction_only_rewrites_rows_with_included_records(monkeypatch):
    rows = {
        "docs-documents": [
            SimpleNamespace(id="a", data={"organization_id": "o", "raw": {"id": "1", "_included": [{"attributes": {"notes": "x"}}]}}),
            SimpleNamespace(id="b", data={"organization_id": "o", "raw": {"id": "2"}}),
        ],
        "docs-relationships": [
            SimpleNamespace(id="r", data={"organization_id": "o", "raw": {"id": "9", "attributes": {"resource-id": 1, "notes": "secret"}}}),
        ],
    }
    updates = []

    async def query(table, after_document_id="", limit=200, skip_count=True, where=None):
        if table == "docs-migration-runs":
            return SimpleNamespace(documents=[])
        return SimpleNamespace(documents=rows.get(table, []) if not after_document_id else [])

    async def update(table, row_id, data, scope=None):
        updates.append((table, row_id, data["raw"], scope))

    monkeypatch.setattr(maintenance, "context", SimpleNamespace(is_platform_admin=True, organization=None))
    monkeypatch.setattr(maintenance, "tables", SimpleNamespace(query=query, update=update))
    result = asyncio.run(maintenance.docs_compact_stored_sources())
    assert result["done"] is True
    assert [(t, r) for t, r, _, _ in updates] == [("docs-documents", "a"), ("docs-relationships", "r")]
    assert updates[0][2] == {"id": "1"} and updates[0][3] == "o"
    assert "secret" not in str(updates[1][2])


def test_compaction_requires_an_operator(monkeypatch):
    monkeypatch.setattr(maintenance, "context", SimpleNamespace(is_platform_admin=False, organization=SimpleNamespace(is_provider=False)))
    with pytest.raises(maintenance.UserError):
        asyncio.run(maintenance.docs_compact_stored_sources())


def test_compaction_waits_for_active_migrations(monkeypatch):
    async def query(table, **kwargs):
        return SimpleNamespace(documents=[SimpleNamespace(id="run-1", data={"status": "running"})] if table == "docs-migration-runs" else [])
    monkeypatch.setattr(maintenance, "context", SimpleNamespace(is_platform_admin=True, organization=None))
    monkeypatch.setattr(maintenance, "tables", SimpleNamespace(query=query))
    with pytest.raises(maintenance.UserError, match="active"):
        asyncio.run(maintenance.docs_compact_stored_sources())

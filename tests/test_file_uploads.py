from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from functions import file_uploads


class _Tables:
    def __init__(self) -> None:
        self.rows: dict[tuple[str, str], dict] = {}
        self.inserts: list[tuple[str, str, dict, dict]] = []
        self.updates: list[tuple[str, str, dict, dict]] = []

    async def get(self, table: str, row_id: str, **kwargs):
        data = self.rows.get((table, row_id))
        return SimpleNamespace(id=row_id, data=dict(data)) if data is not None else None

    async def insert(self, table: str, data: dict, *, id: str, **kwargs):
        self.rows[(table, id)] = dict(data)
        self.inserts.append((table, id, dict(data), kwargs))
        return SimpleNamespace(id=id, data=dict(data))

    async def update(self, table: str, row_id: str, data: dict, **kwargs):
        self.rows[(table, row_id)].update(data)
        self.updates.append((table, row_id, dict(data), kwargs))


class _Files:
    def __init__(self) -> None:
        self.stats: dict[tuple[str, str, str], dict] = {}
        self.signed: list[tuple[str, dict]] = []
        self.moves: list[tuple[str, str, dict]] = []

    async def get_signed_url(self, path: str, **kwargs):
        self.signed.append((path, kwargs))
        return {"url": f"https://upload.invalid/{path}", "headers": {"x-test": "signed"}}

    async def stat(self, path: str, **kwargs):
        return self.stats.get((path, kwargs["location"], kwargs["scope"]), {"exists": False})

    async def move(self, source: str, destination: str, **kwargs):
        self.moves.append((source, destination, kwargs))
        key = (source, kwargs["location"], kwargs["scope"])
        stat = self.stats.pop(key)
        destination_key = (destination, kwargs["location"], kwargs["scope"])
        if self.stats.get(destination_key, {}).get("exists"):
            raise RuntimeError("file_exists")
        self.stats[destination_key] = {**stat, "exists": True, "version": "sha256:" + "a" * 64}
        return destination

    async def delete(self, path: str, **kwargs):
        self.stats.pop((path, kwargs["location"], kwargs["scope"]), None)


def _configure(monkeypatch):
    tables = _Tables()
    files = _Files()
    tables.rows[(file_uploads.DOCUMENTS_TABLE, "doc-1")] = {
        "organization_id": "org-a", "restricted": False,
    }
    monkeypatch.setattr(file_uploads, "tables", tables)
    monkeypatch.setattr(file_uploads, "files", files)
    monkeypatch.setattr(file_uploads, "context", SimpleNamespace(org_id="org-a", user_id="user-1", organization=SimpleNamespace(is_provider=False)))
    monkeypatch.setattr(file_uploads.attachments, "tables", tables)
    monkeypatch.setattr(file_uploads.attachments, "context", file_uploads.context)
    monkeypatch.setattr(file_uploads, "require_active_org", lambda org: _active(org))
    monkeypatch.setattr(file_uploads, "_new_id", lambda: "123e4567-e89b-12d3-a456-426614174000")
    return tables, files


async def _active(org: str) -> None:
    assert org == "org-a"


def test_prepare_issues_only_a_30_second_private_staging_upload(monkeypatch) -> None:
    tables, files = _configure(monkeypatch)

    prepared = asyncio.run(file_uploads.docs_file_upload_prepare(
        organization_id="org-a", parent_id="doc-1", parent_type="documents",
        file_name="guide.pdf", content_type="application/pdf", size_bytes=42,
    ))

    assert prepared["attachment_id"] == "123e4567-e89b-12d3-a456-426614174000"
    assert prepared["upload_id"] == "123e4567-e89b-12d3-a456-426614174000"
    assert prepared["headers"] == {"x-test": "signed"}
    stage_path, signed = files.signed[0]
    assert stage_path == "org-a/bifrost/.uploads/123e4567-e89b-12d3-a456-426614174000"
    assert signed == {
        "method": "PUT", "content_type": "application/pdf", "location": "docs-attachments",
        "scope": "org-a", "expires_in": 30,
    }
    ticket = tables.rows[(file_uploads.UPLOAD_TICKETS_TABLE, prepared["upload_id"])]
    assert ticket["event_type"] == "file_upload.pending"
    assert ticket["metadata"]["state"] == "pending"
    assert ticket["metadata"]["final_path"] == "org-a/bifrost/documents/doc-1/123e4567-e89b-12d3-a456-426614174000/guide.pdf"


def test_finalize_rechecks_live_access_moves_create_only_and_rejects_replay(monkeypatch) -> None:
    tables, files = _configure(monkeypatch)
    ids = iter(("upload-1", "attachment-1"))
    monkeypatch.setattr(file_uploads, "_new_id", lambda: next(ids))
    completions: list[dict] = []

    async def complete(**kwargs):
        completions.append(kwargs)

    registered: list[dict] = []

    async def register(**kwargs):
        registered.append(kwargs)
        return {"attachment_id": "attachment-1", "storage_location": "docs-attachments"}

    monkeypatch.setattr(file_uploads, "complete_signed_upload", complete)
    monkeypatch.setattr(file_uploads, "docs_register_attachment", register)
    prepared = asyncio.run(file_uploads.docs_file_upload_prepare(
        organization_id="org-a", parent_id="doc-1", parent_type="documents",
        file_name="guide.pdf", content_type="application/pdf", size_bytes=42,
    ))
    stage = "org-a/bifrost/.uploads/upload-1"
    files.stats[(stage, "docs-attachments", "org-a")] = {"exists": True, "size": 42, "version": "stage-v1"}

    result = asyncio.run(file_uploads.docs_file_upload_finalize(prepared["upload_id"], "a" * 64))

    assert result == {"attachment_id": "attachment-1", "organization_id": "org-a", "storage_location": "docs-attachments"}
    assert completions == [{"path": stage, "location": "docs-attachments", "scope": "org-a", "content_type": "application/pdf", "size_bytes": 42, "sha256": "a" * 64}]
    assert files.moves == [(stage, "org-a/bifrost/documents/doc-1/attachment-1/guide.pdf", {"location": "docs-attachments", "scope": "org-a", "on_conflict": "error"})]
    assert registered == [{"parent_document_id": "doc-1", "storage_path": "org-a/bifrost/documents/doc-1/attachment-1/guide.pdf", "file_name": "guide.pdf", "content_type": "application/pdf", "size_bytes": 42, "parent_type": "documents", "file_kind": "attachment"}]
    assert tables.rows[(file_uploads.UPLOAD_TICKETS_TABLE, "upload-1")]["metadata"]["state"] == "finalized"
    with pytest.raises(file_uploads.UserError, match="already been finalized"):
        asyncio.run(file_uploads.docs_file_upload_finalize(prepared["upload_id"], "a" * 64))
    assert len(files.moves) == 1


def test_finalize_does_not_move_when_parent_access_changed(monkeypatch) -> None:
    _tables, files = _configure(monkeypatch)
    ids = iter(("upload-1", "attachment-1"))
    monkeypatch.setattr(file_uploads, "_new_id", lambda: next(ids))
    prepared = asyncio.run(file_uploads.docs_file_upload_prepare(
        organization_id="org-a", parent_id="doc-1", parent_type="documents",
        file_name="guide.pdf", content_type="application/pdf", size_bytes=42,
    ))
    files.stats[("org-a/bifrost/.uploads/upload-1", "docs-attachments", "org-a")] = {"exists": True, "size": 42}

    async def denied(*_args, **_kwargs):
        raise file_uploads.UserError("Adding an attachment requires Bifrost Docs Editor or Administrator access")

    monkeypatch.setattr(file_uploads, "_require_parent_access", denied)
    with pytest.raises(file_uploads.UserError, match="Editor"):
        asyncio.run(file_uploads.docs_file_upload_finalize(prepared["upload_id"], "a" * 64))
    assert files.moves == []


def test_finalize_rejects_an_invalid_digest_before_promoting_the_stage(monkeypatch) -> None:
    _tables, files = _configure(monkeypatch)
    ids = iter(("upload-1", "attachment-1"))
    monkeypatch.setattr(file_uploads, "_new_id", lambda: next(ids))
    prepared = asyncio.run(file_uploads.docs_file_upload_prepare(
        organization_id="org-a", parent_id="doc-1", parent_type="documents",
        file_name="guide.pdf", content_type="application/pdf", size_bytes=42,
    ))
    with pytest.raises(file_uploads.UserError, match="sha256"):
        asyncio.run(file_uploads.docs_file_upload_finalize(prepared["upload_id"], "not-a-digest"))
    assert files.moves == []

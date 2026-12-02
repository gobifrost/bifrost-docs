"""Revision history: edits keep the previous values; restore brings them back."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from functions import revisions as revision_workflows
from modules import docs_access, revisions


class RecordTables:
    def __init__(self, rows):
        self.rows = rows
        self.audits = []

    async def get(self, table, row_id, **_):
        data = self.rows.get((table, row_id))
        return SimpleNamespace(id=row_id, data=dict(data)) if data is not None else None

    async def update(self, table, row_id, changes, **_):
        self.rows[(table, row_id)].update(changes)

    async def insert(self, table, data, **_):
        assert table == "docs-audit-events"
        self.audits.append(data)


@pytest.fixture
def env(monkeypatch, revision_store):
    rows = {
        ("docs-configurations", "cfg-1"): {"organization_id": "org-a", "name": "Firewall", "hostname": "fw-01", "restricted": False},
        ("docs-passwords", "pw-1"): {"organization_id": "org-a", "name": "Admin", "restricted": False, "secret_ciphertext": "OLD", "secret_nonce": "N1", "has_password": True},
        ("docs-configurations", "cfg-b"): {"organization_id": "org-b", "name": "Other", "restricted": False},
    }
    store = RecordTables(rows)
    ctx = SimpleNamespace(org_id="org-a", user_id="user-1", name="Pat", is_platform_admin=False, organization=SimpleNamespace(is_provider=False))
    monkeypatch.setattr(revision_workflows, "tables", store)
    monkeypatch.setattr(revision_workflows, "context", ctx)
    monkeypatch.setattr(revisions, "context", ctx)
    monkeypatch.setattr(docs_access, "context", ctx)
    return SimpleNamespace(store=store, revisions=revision_store, ctx=ctx)


def test_edit_keeps_a_revision_and_restore_brings_it_back(env) -> None:
    result = asyncio.run(revision_workflows.docs_update_record("configurations", "cfg-1", {"hostname": "fw-02"}))
    assert result["changed"] == ["Hostname"]
    assert env.store.rows[("docs-configurations", "cfg-1")]["hostname"] == "fw-02"

    listed = asyncio.run(revision_workflows.docs_list_revisions("configurations", "cfg-1"))
    [revision] = listed["revisions"]
    assert revision["changed"] == ["Hostname"] and revision["values"]["hostname"] == "fw-01" and revision["actor_name"] == "Pat"

    asyncio.run(revision_workflows.docs_restore_revision(revision["id"]))
    assert env.store.rows[("docs-configurations", "cfg-1")]["hostname"] == "fw-01"
    actions = [row["action"] for row in env.revisions.rows.values()]
    assert sorted(actions) == ["edit", "restore"]  # the restore itself can be undone
    assert [audit["event_type"] for audit in env.store.audits] == ["record.updated", "record.restored"]


def test_unchanged_saves_and_unknown_fields_are_rejected_or_skipped(env) -> None:
    assert asyncio.run(revision_workflows.docs_update_record("configurations", "cfg-1", {"hostname": "fw-01"}))["changed"] == []
    assert env.revisions.rows == {}
    with pytest.raises(docs_access.UserError, match="cannot be edited"):
        asyncio.run(revision_workflows.docs_update_record("configurations", "cfg-1", {"organization_id": "org-b"}))
    with pytest.raises(docs_access.UserError, match="cannot be edited"):
        asyncio.run(revision_workflows.docs_update_record("configurations", "cfg-1", {"restricted": False}))


def test_readers_view_but_cannot_edit_or_restore(env, docs_roles) -> None:
    asyncio.run(revision_workflows.docs_update_record("configurations", "cfg-1", {"hostname": "fw-02"}))
    revision_id = next(iter(env.revisions.rows))
    docs_roles.members = {"role-admin": set(), "role-editor": set(), "role-reader": {"user-1"}}
    assert asyncio.run(revision_workflows.docs_list_revisions("configurations", "cfg-1"))["revisions"]
    with pytest.raises(docs_access.UserError, match="Editor"):
        asyncio.run(revision_workflows.docs_restore_revision(revision_id))
    with pytest.raises(docs_access.UserError, match="Editor"):
        asyncio.run(revision_workflows.docs_update_record("configurations", "cfg-1", {"hostname": "fw-03"}))


def test_other_organizations_records_are_not_found(env) -> None:
    with pytest.raises(docs_access.UserError, match="not found"):
        asyncio.run(revision_workflows.docs_list_revisions("configurations", "cfg-b"))
    with pytest.raises(docs_access.UserError, match="not found"):
        asyncio.run(revision_workflows.docs_update_record("configurations", "cfg-b", {"name": "Mine"}))


def test_password_revisions_hide_secrets_but_restore_them(env) -> None:
    before = env.store.rows[("docs-passwords", "pw-1")]
    asyncio.run(revisions.record("passwords", "pw-1", "org-a", dict(before)))
    env.store.rows[("docs-passwords", "pw-1")].update(secret_ciphertext="NEW", secret_nonce="N2")
    listed = asyncio.run(revision_workflows.docs_list_revisions("passwords", "pw-1"))
    [revision] = listed["revisions"]
    assert revision["changed"] == ["Password value"]
    assert "secret_ciphertext" not in revision["values"] and "secret_ciphertext" not in listed["current"]
    asyncio.run(revision_workflows.docs_restore_revision(revision["id"]))
    assert env.store.rows[("docs-passwords", "pw-1")]["secret_ciphertext"] == "OLD"


def test_history_is_capped_per_record(env) -> None:
    for index in range(revisions.KEEP_PER_RECORD + 5):
        asyncio.run(revision_workflows.docs_update_record("configurations", "cfg-1", {"hostname": f"fw-{index:03d}"}))
    assert len(env.revisions.rows) == revisions.KEEP_PER_RECORD

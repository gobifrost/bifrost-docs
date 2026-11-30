import asyncio
from types import SimpleNamespace

import pytest

from modules import docs_access


class _Roles:
    def __init__(self, members):
        self.members = members
        self.calls = 0

    async def list(self):
        return [SimpleNamespace(id="r-editor", name="Bifrost Docs Editor"), SimpleNamespace(id="r-admin", name=docs_access.ADMIN_ROLE)]

    async def list_users(self, role_id):
        self.calls += 1
        return self.members.get(role_id, [])


def _ctx(monkeypatch, *, user="u-1", original=None, platform=False, original_platform=False):
    monkeypatch.setattr(docs_access, "context", SimpleNamespace(user_id=user, original_user_id=original, is_platform_admin=platform, original_user_is_platform_admin=original_platform))


def test_docs_administrator_membership_is_resolved_for_the_original_caller(monkeypatch):
    _ctx(monkeypatch, user="service-identity", original="u-1")
    monkeypatch.setattr(docs_access, "roles", _Roles({"r-admin": ["u-1"]}))
    assert asyncio.run(docs_access.caller_is_docs_admin()) is True


def test_editor_is_not_a_docs_administrator(monkeypatch):
    _ctx(monkeypatch, user="u-2")
    monkeypatch.setattr(docs_access, "roles", _Roles({"r-admin": ["u-1"], "r-editor": ["u-2"]}))
    assert asyncio.run(docs_access.caller_is_docs_admin()) is False
    with pytest.raises(docs_access.UserError, match="restricted"):
        asyncio.run(docs_access.require_unrestricted_or_admin({"restricted": True}))


def test_platform_admin_needs_no_role_lookup(monkeypatch):
    _ctx(monkeypatch, user="u-9", original="u-9", original_platform=True)
    fake = _Roles({})
    monkeypatch.setattr(docs_access, "roles", fake)
    assert asyncio.run(docs_access.caller_is_docs_admin()) is True
    assert fake.calls == 0


def test_missing_role_fails_closed(monkeypatch):
    _ctx(monkeypatch, user="u-1")

    class NoRoles:
        async def list(self):
            return []
    monkeypatch.setattr(docs_access, "roles", NoRoles())
    assert asyncio.run(docs_access.caller_is_docs_admin()) is False


def test_run_as_identity_does_not_lend_its_authority(monkeypatch):
    # The acting identity is a platform admin and a Docs Administrator; the original caller is neither.
    _ctx(monkeypatch, user="service-admin", original="u-editor", platform=True, original_platform=False)
    monkeypatch.setattr(docs_access, "roles", _Roles({"r-admin": ["service-admin"], "r-editor": ["u-editor"]}))
    assert asyncio.run(docs_access.caller_is_docs_admin()) is False
    assert asyncio.run(docs_access.caller_can_edit()) is True


def test_reader_cannot_edit(monkeypatch):
    _ctx(monkeypatch, user="u-reader")
    monkeypatch.setattr(docs_access, "roles", _Roles({"r-admin": [], "r-editor": []}))
    with pytest.raises(docs_access.UserError, match="Editor"):
        asyncio.run(docs_access.require_editor("Creating a draft"))


def test_unclassified_rows_are_treated_as_restricted(monkeypatch):
    _ctx(monkeypatch, user="u-editor")
    monkeypatch.setattr(docs_access, "roles", _Roles({"r-admin": [], "r-editor": ["u-editor"]}))
    with pytest.raises(docs_access.UserError):
        asyncio.run(docs_access.require_unrestricted_or_admin({}))
    asyncio.run(docs_access.require_unrestricted_or_admin({"restricted": False}))

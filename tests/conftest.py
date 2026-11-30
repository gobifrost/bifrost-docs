"""Shared fixtures: workflows resolve Docs roles from the role directory."""

from types import SimpleNamespace

import pytest

from modules import docs_access


class FakeRoles:
    def __init__(self, admins=("user-1",), editors=("user-1",)) -> None:
        self.members = {"role-admin": set(admins), "role-editor": set(editors)}

    async def list(self):
        return [SimpleNamespace(id="role-admin", name=docs_access.ADMIN_ROLE), SimpleNamespace(id="role-editor", name=docs_access.EDITOR_ROLE)]

    async def list_users(self, role_id):
        return sorted(self.members.get(role_id, set()))


@pytest.fixture(autouse=True)
def docs_roles(request, monkeypatch):
    """Default caller "user-1" is a Docs Editor and Administrator."""
    if request.module.__name__.endswith("test_docs_access"):
        return None
    roles = FakeRoles()
    monkeypatch.setattr(docs_access, "roles", roles)
    monkeypatch.setattr(docs_access, "_identity", lambda: ("user-1", False))
    return roles

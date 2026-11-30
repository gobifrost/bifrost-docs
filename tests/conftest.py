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


class FakeGrants:
    """Grant table where every organization grants every record type by default."""

    def __init__(self, type_keys=("documents", "passwords", "configurations", "locations", "flexible-assets:*")) -> None:
        self.type_keys = list(type_keys)

    async def query(self, table, where=None, limit=500, offset=0, **_):
        org = (where or {}).get("organization_id")
        rows = [SimpleNamespace(id=f"g-{key}", data={"organization_id": org, "principal_kind": "organization", "principal_id": org, "type_key": key}) for key in self.type_keys]
        return SimpleNamespace(documents=rows[offset:offset + limit])


@pytest.fixture(autouse=True)
def docs_grants(request, monkeypatch):
    if request.module.__name__.endswith("test_docs_access"):
        return None
    grants = FakeGrants()
    monkeypatch.setattr(docs_access, "tables", grants)
    return grants


@pytest.fixture(autouse=True)
def docs_roles(request, monkeypatch):
    """Default caller "user-1" is a Docs Editor and Administrator."""
    if request.module.__name__.endswith("test_docs_access"):
        return None
    roles = FakeRoles()
    monkeypatch.setattr(docs_access, "roles", roles)
    monkeypatch.setattr(docs_access, "_identity", lambda: ("user-1", False))
    return roles

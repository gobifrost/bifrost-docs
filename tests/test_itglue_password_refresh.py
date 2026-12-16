from types import SimpleNamespace

import pytest

from functions import migration, secrets
from modules import docs_secrets
from modules.migration_core import RESOURCE_SPECS, stable_id

ORG = "org-a"
SOURCE_ID = "7"
ROW_ID = stable_id(ORG, "passwords", SOURCE_ID)
TABLE = "docs-passwords"
KEYRING = (1, {1: b"k" * 32})
SEED = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"


@pytest.mark.asyncio
@pytest.mark.parametrize("path", ["delta", "forced-backfill"])
@pytest.mark.parametrize("scenario", ["omitted", "explicit-clear", "supplied", "missing-key", "damaged-ciphertext"])
async def test_itglue_refresh_keeps_only_omitted_seed(monkeypatch, password_journal, path, scenario):
    row = {
        "organization_id": ORG, "source_system": "itglue", "source_id": SOURCE_ID,
        "name": "Original name", "has_totp": False,
        **docs_secrets.encrypt_with(KEYRING, ORG, TABLE, ROW_ID, {"password": "local", "notes": "local"}),
    }
    attrs = {"name": "Source name", "password": "upstream", "notes": "", "otp-enabled": False}
    if scenario == "explicit-clear":
        attrs["otp-secret"] = ""
    if scenario == "supplied":
        attrs["otp-secret"] = "JBSWY3DPEHPK3PXP"
    unreadable = scenario in {"missing-key", "damaged-ciphertext"}
    detail = {"id": SOURCE_ID, "type": "passwords", "attributes": attrs}
    writes = []
    item_updates = []

    async def get(table, row_id, **kwargs):
        if table == TABLE and row_id == ROW_ID:
            return SimpleNamespace(id=ROW_ID, data=dict(row))
        if table == migration.MAP_TABLE:
            return SimpleNamespace(data={"source_updated_at": "2026-01-01T00:00:00Z"})
        return None

    async def write(table, row_id, data, **kwargs):
        if table == TABLE:
            assert password_journal.locks
            writes.append(dict(data))
            row.update(data)
        if table == migration.ITEMS_TABLE:
            item_updates.append(dict(data))

    async def query(table, **kwargs):
        return SimpleNamespace(documents=[await get(table, ROW_ID)])

    async def fake_detail():
        # Another writer finished after sync/backfill captured its first snapshot.
        row.update(docs_secrets.encrypt_with(
            KEYRING, ORG, TABLE, ROW_ID, {"password": "local", "notes": "local", "otp_secret": SEED}
        ))
        row["has_totp"] = True
        if scenario == "missing-key":
            row["secret_key_version"] = 99
        if scenario == "damaged-ciphertext":
            row["secret_ciphertext"] = "damaged"
        return detail

    async def noop(*args, **kwargs):
        pass

    store = SimpleNamespace(get=get, update=write, upsert=write, query=query)
    if path == "delta":
        async def hydrate(*args, **kwargs):
            return await fake_detail(), [], []

        monkeypatch.setattr(migration, "tables", store)
        monkeypatch.setattr(migration, "_KEYRING", KEYRING)
        monkeypatch.setattr(migration, "_hydrate_resource", hydrate)
        monkeypatch.setattr(migration, "_sync_resource_children", noop)
        monkeypatch.setattr(migration, "_record_unclassified_restriction", noop)
        spec = next(spec for spec in RESOURCE_SPECS if spec.name == "passwords")
        source = {"id": SOURCE_ID, "attributes": {"updated-at": "2026-01-02T00:00:00Z"}}
        result = await migration._process_resource(None, "run-1", "source-org", ORG, spec, source, "delta")
        if unreadable:
            assert result == "failed" and item_updates[-1]["status"] == "failed"
        else:
            assert result == "succeeded" and row["name"] == "Source name"
    else:
        class Client:
            def __init__(self, *args, **kwargs):
                pass

            async def get_document(self, *args, **kwargs):
                return {"data": await fake_detail()}

            __aexit__ = noop

        async def connection(*args, **kwargs):
            return SimpleNamespace(config={"api_key": "dummy"})

        async def load_keyring():
            return KEYRING

        monkeypatch.setattr(secrets, "tables", store)
        monkeypatch.setattr(secrets, "integrations", SimpleNamespace(get=connection))
        monkeypatch.setattr(secrets, "ITGlueClient", Client)
        monkeypatch.setattr(secrets, "initialize_keyring", noop)
        monkeypatch.setattr(secrets, "load_keyring", load_keyring)
        monkeypatch.setattr(secrets, "require_docs_admin", noop)
        monkeypatch.setattr(secrets, "caller_is_provider", lambda: True)
        result = await secrets.docs_secrets_backfill(force=True)
        assert (result["encrypted"], result["errors"]) == ((0, 1) if unreadable else (1, 0))

    assert not password_journal.locks
    if unreadable:
        assert writes == []
        assert row["secret_key_version"] == 99 or row["secret_ciphertext"] == "damaged"
    else:
        assert len(writes) == 1
        expected = {"password": "upstream"}
        if scenario == "omitted":
            expected["otp_secret"] = SEED
        if scenario == "supplied":
            expected["otp_secret"] = attrs["otp-secret"]
        assert docs_secrets.decrypt_with(KEYRING, ORG, TABLE, ROW_ID, row) == expected
        assert row["has_totp"] == ("otp_secret" in expected)
        assert row["has_notes"] is False and row["itglue_otp_enabled"] is False

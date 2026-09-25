from __future__ import annotations

from types import SimpleNamespace

import pytest

from functions import migration
from modules.migration_core import RESOURCE_SPECS, stable_id


def _spec(name: str):
    return next(item for item in RESOURCE_SPECS if item.name == name)


def test_configuration_taxonomy_specs_copy_account_global_resources_per_tenant() -> None:
    """Configuration taxonomy must participate in the normal source-owned lifecycle."""
    assert _spec("configuration_types").endpoint == "/configuration_types"
    assert _spec("configuration_types").table == "docs-configuration-types"
    assert _spec("configuration_statuses").endpoint == "/configuration_statuses"
    assert _spec("configuration_statuses").table == "docs-configuration-statuses"


@pytest.mark.parametrize(
    ("resource_type", "table"),
    [
        ("configuration_types", "docs-configuration-types"),
        ("configuration_statuses", "docs-configuration-statuses"),
    ],
)
def test_configuration_taxonomy_projection_preserves_name_provenance_and_is_active_by_default(
    resource_type: str, table: str
) -> None:
    source = {
        "id": "taxonomy-1",
        "attributes": {"name": "Network equipment", "updated-at": "2026-09-22T12:00:00Z"},
    }

    row = migration._domain_row(
        _spec(resource_type), source, "org-a", stable_id("org-a", resource_type, "taxonomy-1")
    )

    assert _spec(resource_type).table == table
    assert row == {
        "organization_id": "org-a",
        "source_system": "itglue",
        "source_id": "taxonomy-1",
        "source_updated_at": "2026-09-22T12:00:00Z",
        "raw": source,
        "name": "Network equipment",
        "active": True,
    }


@pytest.mark.asyncio
async def test_flexible_asset_processing_redacts_password_kinds_and_ambiguous_rich_traits(monkeypatch) -> None:
    """The production upsert path must use stored field metadata, not an injected hint."""
    source = {
        "id": "asset-1",
        "type": "flexible-assets",
        "attributes": {
            "name": "Firewall",
            "flexible-asset-type-id": "type-9",
            "traits": {
                "admin-password": "never-table-this",
                "hostname": "fw-01",
                "unmapped-rich-value": {"password": "also-never-table-this"},
            },
        },
    }
    included = [
        {
            "id": "cell-1",
            "type": "passwords",
            "attributes": {
                "name": "Admin Password",
                "resource-type": "StructuredData::Cell",
                "resource-id": "asset-1",
            },
        }
    ]
    upserts: list[tuple[str, str, dict]] = []

    async def get(table, row_id):
        if table == "docs-flexible-asset-types":
            return SimpleNamespace(data={"fields": [
                {
                    "id": "field-password",
                    "type": "flexible-asset-fields",
                    "attributes": {
                        "name": "Admin Password",
                        "name-key": "admin-password",
                        "kind": "Password",
                    },
                },
                {
                    "id": "field-hostname",
                    "type": "flexible-asset-fields",
                    "attributes": {
                        "name": "Hostname",
                        "name-key": "hostname",
                        "kind": "Text",
                    },
                },
            ]})
        return None

    async def upsert(table, row_id, data):
        upserts.append((table, row_id, data))

    async def update(*args, **kwargs):
        return None

    async def hydrate(*args, **kwargs):
        return source, included, []

    async def no_op(*args, **kwargs):
        return None

    monkeypatch.setattr(migration.tables, "get", get)
    monkeypatch.setattr(migration.tables, "upsert", upsert)
    monkeypatch.setattr(migration.tables, "update", update)
    monkeypatch.setattr(migration, "_hydrate_resource", hydrate)
    monkeypatch.setattr(migration, "_prune_owned_children", no_op)

    result = await migration._process_resource(
        object(), "run-1", "itglue-1", "org-a", _spec("flexible_assets"), source, "bulk"
    )

    assert result == "succeeded"
    row = next(data for table, _, data in upserts if table == "docs-flexible-assets")

    assert row["flexible_asset_type_id"] == stable_id(
        "org-a", "flexible_asset_types", "type-9"
    )
    assert row["secret_fields"] == ["admin-password", "unmapped-rich-value"]
    assert row["secret_ciphertext"] is None
    assert row["traits"]["admin-password"] == "[REDACTED]"
    assert row["traits"]["hostname"] == "fw-01"
    assert row["traits"]["unmapped-rich-value"] == "[REDACTED]"
    assert row["raw"]["attributes"]["traits"]["admin-password"] == "[REDACTED]"
    assert "never-table-this" not in str(row)
    assert "also-never-table-this" not in str(row)


def test_password_projection_keeps_only_metadata_and_source_link() -> None:
    source = {
        "id": "password-source-1",
        "type": "passwords",
        "attributes": {
            "name": "Production VPN",
            "username": "ops@example.test",
            "resource-url": "https://app.itglue.test/passwords/1",
            "password": "secret-value",
            "otp-secret": "otp-value",
        },
    }

    row = migration._domain_row(
        _spec("passwords"), source, "org-a", "password-destination-1"
    )

    assert row["name"] == "Production VPN"
    assert row["source_url"] == "https://app.itglue.test/passwords/1"
    assert row["has_password"] is False
    assert row["has_totp"] is False
    assert row["raw"] is None
    assert all(row[column] is None for column in migration.SECRET_COLUMNS)
    assert "secret-value" not in str(row)
    assert "otp-value" not in str(row)

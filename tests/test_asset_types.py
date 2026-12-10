from __future__ import annotations

from functions.asset_types import plan_type_consolidation
from modules.migration_core import shared_asset_type_id


def test_copies_collapse_to_one_shared_row_per_source_type() -> None:
    rows = [
        ("copy-a", {"organization_id": "org-a", "source_system": "itglue", "source_id": "9", "name": "Wireless", "fields": ["a"]}),
        ("copy-p", {"organization_id": "provider", "source_system": "itglue", "source_id": "9", "name": "Wireless", "fields": ["p"]}),
        ("copy-b", {"organization_id": "org-b", "source_system": "itglue", "source_id": "10", "name": "Email"}),
        ("native", {"organization_id": "org-a", "source_system": "bifrost", "source_id": "x", "name": "Mine"}),
    ]
    shared, remap = plan_type_consolidation(rows, "provider")
    wireless, email = shared_asset_type_id("9"), shared_asset_type_id("10")
    assert set(shared) == {wireless, email}
    # The provider's copy is the template, and shared rows belong to no organization.
    assert shared[wireless]["fields"] == ["p"] and shared[wireless]["organization_id"] is None
    assert remap == {"copy-a": wireless, "copy-p": wireless, "copy-b": email}


def test_rerun_leaves_already_shared_rows_alone() -> None:
    wireless = shared_asset_type_id("9")
    shared, remap = plan_type_consolidation([(wireless, {"organization_id": None, "source_system": "itglue", "source_id": "9"})], "provider")
    assert set(shared) == {wireless} and remap == {}

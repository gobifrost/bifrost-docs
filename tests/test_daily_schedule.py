"""The fixed global monitor does not confer provider scope on callers or access jobs."""

import asyncio
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
import yaml

from functions import access, site_monitor, staff_access
from modules import docs_access

ROOT = Path(__file__).resolve().parents[1]
DAILY = {"docs_site_checks_run", "docs_seed_access_defaults", "docs_refresh_staff_file_paths"}


def test_daily_schedule_targets_existing_admin_workflows():
    events = yaml.safe_load((ROOT / ".bifrost/events.yaml").read_text())["events"]
    workflows = yaml.safe_load((ROOT / ".bifrost/workflows.yaml").read_text())["workflows"]
    targets = [workflows[s["workflow_id"]] for event in events.values() if event["is_active"]
               and event["schedule_enabled"] for s in event["subscriptions"] if s["is_active"]]
    daily = [w for w in targets if w["name"] in DAILY]
    assert sorted(w["name"] for w in daily) == sorted(DAILY)
    for workflow in daily:
        assert workflow["access_level"] == "role_based"
        assert workflow["role_names"] == [docs_access.ADMIN_ROLE]


def scheduled(monkeypatch, org_id, *, admin=True):
    org = SimpleNamespace(id=org_id, is_provider=org_id == "provider") if org_id else None
    ctx = SimpleNamespace(org_id=org_id, organization=org, is_platform_admin=False,
                          user_id="user-1" if admin else "global-default",
                          event=SimpleNamespace(type="schedule", organization_id="provider"))
    for module in (site_monitor, access, staff_access, docs_access):
        monkeypatch.setattr(module, "context", ctx)
    monkeypatch.setattr(docs_access, "_identity", lambda: docs_access._identity_of(ctx))
    monkeypatch.setattr(access.assets, "require_ready", AsyncMock())


@pytest.mark.parametrize("org_id,admin", [(None, False), (None, True), ("customer", True)])
def test_schedule_metadata_does_not_grant_provider_scope(monkeypatch, org_id, admin):
    scheduled(monkeypatch, org_id, admin=admin)
    with pytest.raises(access.UserError, match="provider organization"):
        asyncio.run(access.docs_seed_access_defaults())
    with pytest.raises(staff_access.UserError, match="provider organization"):
        asyncio.run(staff_access.docs_refresh_staff_file_paths())
    with pytest.raises(site_monitor.UserError, match="Administrator access|restricted to provider"):
        asyncio.run(site_monitor.docs_site_checks_run("other-customer"))


def test_daily_provider_context_without_platform_admin(monkeypatch):
    scheduled(monkeypatch, "provider")
    monkeypatch.setattr(site_monitor, "_all", AsyncMock(return_value=[]))
    monkeypatch.setattr(site_monitor, "_bootstrap", AsyncMock(return_value={}))
    monkeypatch.setattr(access, "_saved_default_types", AsyncMock(return_value=["documents"]))
    monkeypatch.setattr(access, "_modes_by_org", AsyncMock(return_value=({}, {})))
    monkeypatch.setattr(access, "_customer_organizations", AsyncMock(return_value=[("new", "New")]))
    monkeypatch.setattr(access, "_apply_default", AsyncMock())
    monkeypatch.setattr(staff_access, "_active_organization_ids", AsyncMock(return_value=["new"]))
    monkeypatch.setattr(staff_access, "_rows", AsyncMock(return_value=[]))
    assert asyncio.run(site_monitor.docs_site_checks_run())["targets"] == 0
    assert all(call.args[1] is None for call in site_monitor._all.await_args_list)
    assert asyncio.run(access.docs_seed_access_defaults())["seeded"] == 1
    access._apply_default.assert_awaited_once_with(["new"], ["documents"])
    assert asyncio.run(staff_access.docs_refresh_staff_file_paths()) == {"refreshed": 0}
    staff_access._rows.assert_awaited_once_with("provider")

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from functions import migration


@pytest.mark.asyncio
@pytest.mark.parametrize('worker_status,cancel_requested,expected', [
    ('Failed', False, 'interrupted'), ('Cancelled', True, 'cancelled'),
    ('Success', False, 'interrupted'), ('Running', False, 'running'),
])
async def test_status_exposes_resume_after_worker_loss_without_dispatching_duplicate(monkeypatch, worker_status, cancel_requested, expected):
    run = {'status': 'running', 'execution_id': 'worker-a', 'cancel_requested': cancel_requested, 'cursors': {'org:documents': 4}}
    monkeypatch.setattr(migration, '_require_migration_operator', lambda: None)
    monkeypatch.setattr(migration, '_get_run', AsyncMock(return_value=(SimpleNamespace(id='run'), run)))
    monkeypatch.setattr(migration.workflows, 'get', AsyncMock(return_value=SimpleNamespace(status=SimpleNamespace(value=worker_status))))
    monkeypatch.setattr(migration.tables, 'count', AsyncMock(return_value=0))
    monkeypatch.setattr(migration.tables, 'query', AsyncMock(return_value=SimpleNamespace(documents=[])))
    write = AsyncMock()
    dispatch = AsyncMock()
    monkeypatch.setattr(migration, '_update_run', write)
    monkeypatch.setattr(migration.workflows, 'execute', dispatch)
    result = await migration.docs_migration_status('run')
    assert result['run']['status'] == expected
    assert result['run']['cursors'] == {'org:documents': 4}
    if expected != 'running':
        assert write.call_args.args[1]['status'] == expected
        assert 'stopped' in result['run']['last_error'].lower()
    else:
        write.assert_not_called()
    dispatch.assert_not_called()


@pytest.mark.asyncio
async def test_status_of_old_failed_worker_cannot_overwrite_concurrent_resume(monkeypatch):
    old = {'status': 'running', 'execution_id': 'worker-old'}
    newer = {'status': 'queued', 'execution_id': 'worker-new'}
    monkeypatch.setattr(migration, '_require_migration_operator', lambda: None)
    monkeypatch.setattr(migration, '_get_run', AsyncMock(side_effect=[(SimpleNamespace(id='run'), old), (SimpleNamespace(id='run'), newer)]))
    monkeypatch.setattr(migration.workflows, 'get', AsyncMock(return_value=SimpleNamespace(status='Failed')))
    monkeypatch.setattr(migration.tables, 'count', AsyncMock(return_value=0))
    monkeypatch.setattr(migration.tables, 'query', AsyncMock(return_value=SimpleNamespace(documents=[])))
    write = AsyncMock()
    monkeypatch.setattr(migration, '_update_run', write)
    result = await migration.docs_migration_status('run')
    assert result['run']['execution_id'] == 'worker-new'
    assert result['run']['status'] == 'queued'
    write.assert_not_called()

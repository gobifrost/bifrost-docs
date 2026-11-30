"""Server-side role checks for Docs workflows.

Solution workflows run with Full Access, so table and file policies do not
protect rows a workflow reads or writes on a caller's behalf. The execution
context exposes no role claims; role membership is resolved from the role
directory for the original caller instead.
"""

from __future__ import annotations

from typing import Any

from bifrost import UserError, context, roles

ADMIN_ROLE = "Bifrost Docs Administrator"


def _caller_user_id() -> str:
    return str(getattr(context, "original_user_id", None) or getattr(context, "user_id", "") or "")


def _field(item: Any, name: str) -> Any:
    return item.get(name) if isinstance(item, dict) else getattr(item, name, None)


async def caller_has_role(role_name: str) -> bool:
    user_id = _caller_user_id()
    if not user_id:
        return False
    for role in await roles.list() or []:
        if str(_field(role, "name") or "") == role_name:
            members = await roles.list_users(str(_field(role, "id")))
            return user_id in {str(member) for member in members or []}
    return False


async def caller_is_docs_admin() -> bool:
    """Platform admins and Bifrost Docs Administrators may handle restricted rows."""
    if getattr(context, "original_user_is_platform_admin", False) or getattr(context, "is_platform_admin", False):
        return True
    return await caller_has_role(ADMIN_ROLE)


async def require_unrestricted_or_admin(data: dict[str, Any] | None, noun: str = "This record") -> None:
    if isinstance(data, dict) and data.get("restricted") is True and not await caller_is_docs_admin():
        raise UserError(f"{noun} is restricted to Bifrost Docs Administrators")

"""Server-side role checks for Docs workflows.

Solution workflows run with Full Access, so table and file policies do not
protect rows a workflow reads or writes on a caller's behalf. Agent tool calls
are authorized by the agent's ACL rather than each workflow's role list. The
execution context exposes no role claims, so role membership is resolved from
the role directory for the original caller (never a Run As identity).
"""

from __future__ import annotations

from typing import Any

from bifrost import UserError, context, roles

ADMIN_ROLE = "Bifrost Docs Administrator"
EDITOR_ROLE = "Bifrost Docs Editor"


def _identity() -> tuple[str, bool]:
    """Original caller and their platform-admin fact.

    When the runtime records an original user, it is authoritative: a Run As
    identity must not lend its own roles or platform status to the caller.
    """
    original = getattr(context, "original_user_id", None)
    if original:
        return str(original), bool(getattr(context, "original_user_is_platform_admin", False))
    return str(getattr(context, "user_id", "") or ""), bool(getattr(context, "is_platform_admin", False))


def _field(item: Any, name: str) -> Any:
    return item.get(name) if isinstance(item, dict) else getattr(item, name, None)


async def _member_roles(user_id: str, wanted: set[str]) -> set[str]:
    found: set[str] = set()
    if not user_id:
        return found
    for role in await roles.list() or []:
        name = str(_field(role, "name") or "")
        if name in wanted:
            members = await roles.list_users(str(_field(role, "id")))
            if user_id in {str(member) for member in members or []}:
                found.add(name)
    return found


async def caller_has_role(role_name: str) -> bool:
    user_id, _ = _identity()
    return role_name in await _member_roles(user_id, {role_name})


async def caller_is_docs_admin() -> bool:
    """Platform admins and Bifrost Docs Administrators may handle restricted rows."""
    user_id, platform_admin = _identity()
    if platform_admin:
        return True
    return ADMIN_ROLE in await _member_roles(user_id, {ADMIN_ROLE})


async def caller_can_edit() -> bool:
    user_id, platform_admin = _identity()
    if platform_admin:
        return True
    return bool(await _member_roles(user_id, {ADMIN_ROLE, EDITOR_ROLE}))


async def require_editor(action: str = "This action") -> None:
    if not await caller_can_edit():
        raise UserError(f"{action} requires Bifrost Docs Editor or Administrator access")


async def require_docs_admin(action: str = "This action") -> None:
    if not await caller_is_docs_admin():
        raise UserError(f"{action} requires Bifrost Docs Administrator access")


def is_unrestricted(data: dict[str, Any] | None) -> bool:
    """Only an explicit ``restricted: false`` is open, matching the table policies."""
    return isinstance(data, dict) and data.get("restricted") is False


async def require_unrestricted_or_admin(data: dict[str, Any] | None, noun: str = "This record") -> None:
    if isinstance(data, dict) and not is_unrestricted(data) and not await caller_is_docs_admin():
        raise UserError(f"{noun} is restricted to Bifrost Docs Administrators")

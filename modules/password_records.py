"""Commit new password records and verify identical retries."""

from __future__ import annotations

from bifrost import UserError, tables

from modules import docs_access, docs_secrets, record_journal

TABLE = "docs-passwords"


async def create(keyring, row_id: str, metadata: dict, payload: dict[str, str]) -> dict[str, str]:
    org = metadata["organization_id"]
    async with record_journal.exclusive(org, "passwords", row_id):
        row = await tables.get(TABLE, row_id, scope=org)
        current = row.data if row is not None else {}
        if row is not None:
            await docs_access.require_unrestricted_or_admin(current, "This credential")
            if any(current.get(field) != value for field, value in metadata.items()):
                raise UserError("Credential identity or metadata conflict")
        pending = await record_journal.pending(org, "passwords", row_id)
        if pending:
            await record_journal.finish(org, "passwords", row_id, pending, current)
        if row is None:
            patch = {
                **metadata,
                **docs_secrets.encrypt_with(keyring, org, TABLE, row_id, payload),
                "has_password": True,
                "has_notes": bool(payload.get("notes")),
                "has_totp": bool(payload.get("otp_secret")),
            }
            await record_journal.commit(
                "passwords", org, row_id, {}, patch, ["Password value"], "create", metadata["source_system"]
            )
            stored = await tables.get(TABLE, row_id, scope=org)
            current = stored.data if stored is not None else {}
        if (
            any(current.get(field) != value for field, value in metadata.items())
            or docs_secrets.decrypt_with(keyring, org, TABLE, row_id, current) != payload
        ):
            raise UserError("Stored credential differs from the request")
        return {"password_id": row_id, "outcome": "created" if row is None else "unchanged"}

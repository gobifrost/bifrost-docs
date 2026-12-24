from typing import Any

from bifrost import UserError, export, tables

from functions import record_writes, revisions, secrets
from modules import docs_access, docs_secrets, record_journal


@export(sensitive=("password", "notes", "otp_secret"))
async def set_secret(
    password_id: str,
    password: str | None = None,
    notes: str | None = None,
    otp_secret: str | None = None,
) -> dict[str, Any]:
    """Update an existing password. Pass SecretString for each supplied secret. Omit to preserve or pass an empty value to clear."""
    return await secrets.docs_set_password_secret(
        password_id=password_id, password=password, notes=notes, otp_secret=otp_secret
    )


@export
async def set_archived(password_id: str, archived: bool) -> dict[str, Any]:
    """Archive or unarchive a password record."""
    return await revisions.docs_set_password_archived(
        password_id=password_id, archived=archived
    )


@export(sensitive=("password", "notes", "otp_secret"))
async def escrow(
    organization_id: str,
    source_system: str,
    external_id: str,
    name: str,
    username: str,
    password: str,
    *,
    restricted: bool = True,
    notes: str | None = None,
    otp_secret: str | None = None,
    url: str | None = None,
    category_name: str | None = None,
) -> dict[str, Any]:
    """Create and verify a credential or confirm an identical retry. Use set_secret for rotation."""
    await docs_access.require_editor("Escrowing credentials")
    if not docs_access.caller_is_provider():
        raise UserError("Credential escrow requires a provider caller")
    org = await record_writes._organization(organization_id)
    await docs_access.require_type(org, "passwords")
    if not isinstance(restricted, bool):
        raise UserError("restricted must be a boolean")
    await docs_access.require_unrestricted_or_admin(
        {"restricted": restricted}, "This credential"
    )

    source = record_writes._source(source_system)
    external = record_writes._text(external_id, "external_id")
    row_id = record_journal.key("escrow", org, source, external)
    metadata = {
        "organization_id": org,
        "source_system": source,
        "source_id": external,
        "name": record_writes._text(name, "name", 1000),
        "username": record_writes._text(username, "username", 1000),
        "url": record_writes._text(url, "url", 2048) if url is not None else None,
        "category_name": record_writes._text(category_name, "category_name")
        if category_name is not None
        else None,
        "restricted": restricted,
        "archived": False,
    }
    if not isinstance(password, str) or not password:
        raise UserError("A nonempty password is required")
    payload = {"password": password}
    if notes:
        payload["notes"] = notes
    if otp_secret is not None and not otp_secret.strip():
        raise UserError("Omit an unused OTP seed")
    if otp_secret:
        payload["otp_secret"] = otp_secret.strip()
        docs_secrets.totp_code(payload["otp_secret"])

    public_fields = [v for v in metadata.values() if isinstance(v, str)]
    if any(secret in field for secret in payload.values() for field in public_fields):
        raise UserError("Credential material must be separate from public fields")

    table = secrets.PASSWORDS_TABLE
    keyring = await docs_secrets.load_keyring()
    async with record_journal.exclusive(org, "passwords", row_id):
        row = await tables.get(table, row_id, scope=org)
        current = secrets._data(row)
        if row is not None:
            await docs_access.require_unrestricted_or_admin(current, "This credential")
            if any(current.get(field) != value for field, value in metadata.items()):
                raise UserError("Escrow identity or metadata conflict")
        pending = await record_journal.pending(org, "passwords", row_id)
        if pending:
            await record_journal.finish(org, "passwords", row_id, pending, current)
        if row is None:
            patch = {
                **metadata,
                **docs_secrets.encrypt_with(keyring, org, table, row_id, payload),
                "has_password": True,
                "has_notes": bool(notes),
                "has_totp": bool(otp_secret),
            }
            await record_journal.commit(
                "passwords",
                org,
                row_id,
                {},
                patch,
                ["Password value"],
                "create",
                source,
            )
            current = secrets._data(await tables.get(table, row_id, scope=org))
        if (
            any(current.get(field) != value for field, value in metadata.items())
            or docs_secrets.decrypt_with(keyring, org, table, row_id, current)
            != payload
        ):
            raise UserError("Stored credential differs from escrow request")
        return {
            "password_id": row_id,
            "outcome": "created" if row is None else "unchanged",
        }

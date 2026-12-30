"""Accept browser password inputs without keeping plaintext in workflow history."""

from __future__ import annotations

import json
import time
from typing import Any

from bifrost import UserError
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from modules import docs_secrets

_TICKET_SCOPE = "password-input"
_TTL_SECONDS = 600
_INFO = b"bifrost-docs:password-input:v1"
_FIELDS = {"password", "notes", "otp_secret"}


def _binding(actor: str, target: str, expires_at: int) -> str:
    return json.dumps([actor, target, expires_at], separators=(",", ":"))


def issue(keyring, org: str, actor: str, target: str) -> dict[str, Any]:
    private = ec.generate_private_key(ec.SECP256R1())
    private_bytes = private.private_bytes(
        serialization.Encoding.DER, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    )
    expires_at = int(time.time()) + _TTL_SECONDS
    ticket = docs_secrets.encrypt_with(
        keyring, org, _TICKET_SCOPE, _binding(actor, target, expires_at),
        {"private_key": docs_secrets._b64(private_bytes)},
    )
    public_bytes = private.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    return {"public_key": docs_secrets._b64(public_bytes), "expires_at": expires_at, "ticket": ticket}


def decrypt(keyring, org: str, actor: str, target: str, envelope: dict) -> dict[str, str]:
    try:
        expires_at = envelope["expires_at"]
        ciphertext = envelope["ciphertext"]
        nonce = envelope["nonce"]
        public_key = envelope["public_key"]
        if type(expires_at) is not int or not all(isinstance(value, str) for value in (ciphertext, nonce, public_key)):
            raise ValueError
        if len(ciphertext) > 120_000 or len(nonce) != 16 or len(public_key) != 88:
            raise ValueError
        if not isinstance(envelope["ticket"], dict):
            raise ValueError
        if not int(time.time()) < expires_at <= int(time.time()) + _TTL_SECONDS:
            raise UserError("This password save expired. Try saving again.")
        ticket = docs_secrets.decrypt_with(
            keyring, org, _TICKET_SCOPE, _binding(actor, target, expires_at), envelope["ticket"]
        )
        private = serialization.load_der_private_key(docs_secrets._unb64(ticket["private_key"]), password=None)
        peer = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), docs_secrets._unb64(public_key))
        shared = private.exchange(ec.ECDH(), peer)
        key = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=_INFO).derive(shared)
        payload = json.loads(AESGCM(key).decrypt(
            docs_secrets._unb64(nonce), docs_secrets._unb64(ciphertext), None
        ))
        if not isinstance(payload, dict) or set(payload) - _FIELDS or not all(
            isinstance(value, str) for value in payload.values()
        ):
            raise ValueError
    except (InvalidTag, KeyError, TypeError, ValueError):
        raise UserError("The encrypted password input is invalid. Try saving again.") from None
    return payload

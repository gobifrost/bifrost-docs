import { useWorkflowMutation } from "@/lib/data";

export const PASSWORD_WRITE_KEY = "functions/secrets.py::docs_password_write_key";
export const CREATE_PASSWORD = "functions/secrets.py::docs_create_password";

type PasswordWriteKey = { public_key: string; expires_at: number; ticket: Record<string, unknown> };
type PasswordTarget = { organization_id: string; request_id: string } | { password_id: string };

export type PasswordSecret = { password?: string; notes?: string; otp_secret?: string };

function encode(bytes: Uint8Array) {
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""));
}

/** Workflow inputs are retained in execution history. Seal secret fields before submitting them. */
export function usePasswordInput() {
  const prepare = useWorkflowMutation<PasswordWriteKey>(PASSWORD_WRITE_KEY);
  return async (target: PasswordTarget, secret: PasswordSecret) => {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) throw new Error("Open Docs over HTTPS to save passwords.");
    const challenge = await prepare.mutate(target);
    if (!challenge?.public_key || !challenge.ticket) throw new Error("Could not prepare an encrypted password save.");

    const algorithm = { name: "ECDH", namedCurve: "P-256" };
    const publicBytes = Uint8Array.from(atob(challenge.public_key), character => character.charCodeAt(0));
    const serverKey = await subtle.importKey("raw", publicBytes, algorithm, false, []);
    const clientKey = await subtle.generateKey(algorithm, false, ["deriveBits"]);
    const shared = await subtle.deriveBits({ name: "ECDH", public: serverKey }, clientKey.privateKey, 256);
    const material = await subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
    const utf8 = new TextEncoder();
    const key = await subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: utf8.encode("bifrost-docs:password-input:v1") },
      material, { name: "AES-GCM", length: 256 }, false, ["encrypt"],
    );
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, utf8.encode(JSON.stringify(secret)));
    return {
      public_key: encode(new Uint8Array(await subtle.exportKey("raw", clientKey.publicKey))),
      expires_at: challenge.expires_at,
      ticket: challenge.ticket,
      nonce: encode(nonce),
      ciphertext: encode(new Uint8Array(ciphertext)),
    };
  };
}

import { useId, useRef, useState, type ReactNode } from "react";
import { Eye, EyeOff, KeyRound, Loader2 } from "lucide-react";
import { BfAlert } from "@/components/bifrost/BfAlert";
import { BfButton } from "@/components/bifrost/BfButton";
import { BfDialog } from "@/components/bifrost/BfDialog";
import { BfTextField, BfTextarea } from "@/components/bifrost/BfField";
import { useWorkflowMutation } from "@/lib/data";
import { CREATE_PASSWORD, usePasswordInput, type PasswordSecret } from "@/lib/password-input";
import "./SecretField.css";

export const SET_SECRET = "functions/secrets.py::docs_set_password_secret";

type Details = { name: string; username: string; url: string; category_name: string };
type Props = {
  onClose: () => void;
} & (
  | { organizationId: string; organizationField?: ReactNode; onCreated: (id: string) => void }
  | { passwordId: string; hasTotp: boolean; details?: Details; warning?: string | null; onSaved: () => void }
);
const emptyDetails = { name: "", username: "", url: "", category_name: "" };

export function PasswordEditor(props: Props) {
  const creating = "organizationId" in props;
  const showDetails = creating || Boolean(props.details);
  const hasTotp = !creating && props.hasTotp;
  const create = useWorkflowMutation<{ password_id: string }>(CREATE_PASSWORD);
  const update = useWorkflowMutation(SET_SECRET);
  const seal = usePasswordInput();
  const formId = useId();
  const requestId = useRef<string>();
  const submitting = useRef(false);
  const [details, setDetails] = useState<Details>(!creating && props.details ? props.details : emptyDetails);
  const [password, setPassword] = useState("");
  const [notes, setNotes] = useState("");
  const [otp, setOtp] = useState("");
  const [clearOtp, setClearOtp] = useState(false);
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const hasSecretChanges = Boolean(password || notes || otp.trim() || clearOtp);
  const original = !creating && props.details;
  const hasDetailsChanges = original && Object.entries(details).some(([field, value]) => value !== original[field as keyof Details]);
  const canSubmit = creating
    ? Boolean(props.organizationId && details.name.trim() && password)
    : (!showDetails || Boolean(details.name.trim())) && (hasSecretChanges || hasDetailsChanges);
  const title = creating ? "New password" : showDetails ? "Edit password" : "Change password";

  async function submit() {
    if (!canSubmit || submitting.current) return;
    submitting.current = true;
    setError("");
    setSaving(true);
    try {
      const secret: PasswordSecret = {};
      if (password) secret.password = password;
      if (notes) secret.notes = notes;
      if (clearOtp || otp.trim()) secret.otp_secret = clearOtp ? "" : otp.trim();
      const fields = {
        name: details.name.trim(), username: details.username.trim(),
        url: details.url.trim(), category_name: details.category_name.trim(),
      };
      if (creating) {
        requestId.current ??= crypto.randomUUID();
        const target = { organization_id: props.organizationId, request_id: requestId.current };
        const encrypted_input = await seal(target, secret);
        const result = await create.mutate({ ...target, ...fields, encrypted_input });
        if (!result?.password_id) throw new Error("Creation was not confirmed. Retry to check whether it was saved.");
        props.onCreated(result.password_id);
      } else {
        const target = { password_id: props.passwordId };
        const encrypted_input = hasSecretChanges ? await seal(target, secret) : undefined;
        await update.mutate({ ...target, ...(showDetails ? { details: fields } : {}), ...(encrypted_input ? { encrypted_input } : {}) });
        props.onSaved();
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the password.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  const showText = show ? "Hide typed password" : "Show typed password";
  return <BfDialog drawer={showDetails} open onOpenChange={(open) => { if (!open && !saving) props.onClose(); }}
    title={title}
    description={creating ? undefined : "Leave secret fields blank to keep their current values."}
    footer={<>
      <BfButton type="button" variant="secondary" disabled={saving} onClick={props.onClose}>Cancel</BfButton>
      <BfButton type="submit" form={formId} disabled={saving || !canSubmit}
        icon={saving ? <Loader2 className="spin" size={15} /> : <KeyRound size={15} />}>
        {saving ? "Saving…" : creating ? "Create password" : "Save changes"}
      </BfButton>
    </>}>
    <form id={formId} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <fieldset className="editor-form password-editor__fields" disabled={saving}>
        {!creating && props.warning && <BfAlert tone="warning" title="Synced from IT Glue">{props.warning}</BfAlert>}
        {creating && props.organizationField}
        {showDetails && <>
          <BfTextField label="Name" required maxLength={1000} value={details.name} onChange={(event) => setDetails({ ...details, name: event.target.value })} />
          <BfTextField label="Username" maxLength={1000} autoComplete="off" value={details.username} onChange={(event) => setDetails({ ...details, username: event.target.value })} />
          <BfTextField label="Website" maxLength={2048} inputMode="url" placeholder="https://" value={details.url} onChange={(event) => setDetails({ ...details, url: event.target.value })} />
          <BfTextField label="Category" maxLength={1000} value={details.category_name} onChange={(event) => setDetails({ ...details, category_name: event.target.value })} />
        </>}
        <div className="secret-editor__password">
          <BfTextField label={creating ? "Password" : "New password"} required={creating} type={show ? "text" : "password"} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
          <button type="button" className="secret-field__button" onClick={() => setShow(!show)} aria-label={showText} title={showText}>
            {show ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
        <BfTextarea label="Notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
        <BfTextField label="TOTP secret" hint="Optional. Enter the Base32 setup key from the service’s authenticator settings." type="password" autoComplete="off" value={otp} onChange={(event) => { setOtp(event.target.value); setClearOtp(false); }} />
        {hasTotp && <label className="secret-editor__clear"><input type="checkbox" checked={clearOtp} onChange={(event) => setClearOtp(event.target.checked)} /> Remove the saved TOTP secret</label>}
        {error && <BfAlert tone="danger" title="Could not save password">{error}</BfAlert>}
      </fieldset>
    </form>
  </BfDialog>;
}

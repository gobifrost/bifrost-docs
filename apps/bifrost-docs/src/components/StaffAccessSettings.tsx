import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Loader2, UserRound } from "lucide-react";
import { tables, useWorkflowMutation } from "@/lib/data";
import { BfAlert } from "@/components/bifrost/BfAlert";
import { BfButton } from "@/components/bifrost/BfButton";
import { BfChip } from "@/components/bifrost/BfChip";
import { BfMultiSelect } from "@/components/bifrost/BfCombobox";
import { BfSwitch } from "@/components/bifrost/BfSelection";
import { useDocsOrganizations } from "@/components/layout/useDocsOrganizations";
import { TypePicker, typeSummary } from "./AccessSettings";
import "./AccessSettings.css";

export const STAFF_WORKFLOWS = {
  overview: "functions/staff_access.py::docs_staff_access_overview",
  set: "functions/staff_access.py::docs_set_staff_access",
} as const;

export type StaffMember = { id: string; name: string; email?: string; role: string | null; unlimited: boolean; type_keys: string[] | null; organization_ids: string[] | null };
type Draft = { limitTypes: boolean; types: Set<string>; limitOrgs: boolean; orgs: string[] };
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const ROLE_LABEL: Record<string, string> = { "Bifrost Docs Administrator": "Administrator", "Bifrost Docs Editor": "Editor", "Bifrost Docs Reader": "Reader", "Platform administrator": "Platform admin" };

/** Limit individual provider staff to some record types and/or organizations. Administrators always see everything. */
export function StaffAccessSettings() {
  const { organizations } = useDocsOrganizations();
  const overview = useWorkflowMutation<{ staff: StaffMember[] }>(STAFF_WORKFLOWS.overview);
  const setAccess = useWorkflowMutation(STAFF_WORKFLOWS.set);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [assetTypes, setAssetTypes] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [editing, setEditing] = useState("");
  const [draft, setDraft] = useState<Draft>({ limitTypes: false, types: new Set(), limitOrgs: false, orgs: [] });

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [result, types] = await Promise.all([
        overview.mutate({}),
        tables.query("docs-flexible-asset-types", { limit: 500, offset: 0, order_by: "name", order_dir: "asc" }),
      ]);
      setStaff(result?.staff ?? []);
      setAssetTypes((types.documents ?? []).map(document => ({ id: document.id, name: String(document.data?.name ?? "Custom asset") })));
    } catch (failure) { setError(errorText(failure)); } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { void load(); }, [load]);

  const assetNames = useMemo(() => new Map(assetTypes.map(type => [type.id, type.name])), [assetTypes]);
  const orgNames = useMemo(() => new Map(organizations.map(org => [org.id, org.name])), [organizations]);

  function startEdit(person: StaffMember) {
    setEditing(person.id); setSaved("");
    setDraft({ limitTypes: person.type_keys !== null, types: new Set(person.type_keys ?? []), limitOrgs: person.organization_ids !== null, orgs: person.organization_ids ?? [] });
  }
  async function save(person: StaffMember) {
    setError(""); setSaved("");
    try {
      await setAccess.mutate({ user_id: person.id, type_keys: draft.limitTypes ? [...draft.types] : null, organization_ids: draft.limitOrgs ? draft.orgs : null });
      setEditing(""); setSaved(`Access saved for ${person.name}.`); await load();
    } catch (failure) { setError(errorText(failure)); }
  }

  const orgSummary = (ids: string[] | null) => ids === null ? "All organizations" : ids.length ? ids.map(id => orgNames.get(id) ?? "Organization").join(", ") : "No organizations";
  return <div className="access-settings">
    <p className="access-settings__intro">Staff see every organization and record type unless you limit them here. Administrators always see everything. Roles (Reader, Editor, Administrator) are assigned in Bifrost.</p>
    {loading && !staff.length ? <p className="access-settings__muted"><Loader2 className="spin" size={14} />Loading staff…</p> : <section className="access-card" aria-labelledby="staff-access-heading">
      <header><h2 id="staff-access-heading"><UserRound size={15} aria-hidden="true" />Staff</h2></header>
      <ul className="access-list">{staff.map(person => <li key={person.id}>
        <div className="access-list__who"><span><strong>{person.name}</strong><small>{person.role ? <BfChip tone={person.unlimited ? "info" : "neutral"}>{ROLE_LABEL[person.role] ?? person.role}</BfChip> : <BfChip tone="warning">No Docs role</BfChip>}</small></span></div>
        {editing === person.id ? <div className="access-list__edit">
          <BfSwitch checked={draft.limitTypes} onChange={limitTypes => setDraft({ ...draft, limitTypes })} label="Limit record types" />
          {draft.limitTypes && <TypePicker value={draft.types} onChange={types => setDraft({ ...draft, types })} assetTypes={assetTypes} />}
          <BfSwitch checked={draft.limitOrgs} onChange={limitOrgs => setDraft({ ...draft, limitOrgs })} label="Limit organizations" />
          {draft.limitOrgs && <BfMultiSelect label="Organizations" value={draft.orgs} onValueChange={orgs => setDraft({ ...draft, orgs })} placeholder="Choose organizations" searchPlaceholder="Search organizations" maxDisplayedItems={4}
            options={organizations.map(org => ({ value: org.id, label: org.name }))} />}
          <div className="access-list__buttons"><BfButton variant="secondary" onClick={() => setEditing("")}>Cancel</BfButton><BfButton disabled={setAccess.loading} onClick={() => void save(person)}>Save</BfButton></div>
        </div> : <>
          <span className="access-list__types">{person.unlimited ? "Everything" : `${person.type_keys === null ? "All record types" : typeSummary(person.type_keys, assetNames)} · ${orgSummary(person.organization_ids)}`}</span>
          <span className="access-list__buttons">{!person.unlimited && <BfButton variant="ghost" aria-label={`Edit access for ${person.name}`} onClick={() => startEdit(person)}>Edit</BfButton>}</span>
        </>}
      </li>)}</ul>
    </section>}
    {saved && <p role="status" className="access-settings__saved"><Check size={14} aria-hidden="true" />{saved}</p>}
    {error && <BfAlert tone="danger" title="Staff access could not be saved">{error}</BfAlert>}
  </div>;
}

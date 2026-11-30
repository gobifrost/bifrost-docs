import { useCallback, useEffect, useMemo, useState } from "react";
import { tables, useWorkflowMutation } from "bifrost";
import { Check, Loader2, Plus, Trash2, UserRound, Users } from "lucide-react";
import { BfAlert } from "@/components/bifrost/BfAlert";
import { BfButton } from "@/components/bifrost/BfButton";
import { BfCombobox } from "@/components/bifrost/BfCombobox";
import { BfSelect, BfTextField } from "@/components/bifrost/BfField";
import { BfSwitch } from "@/components/bifrost/BfSelection";
import { useDocsOrganizations } from "@/components/layout/useDocsOrganizations";
import { useDocsSettings } from "@/lib/docs-settings";
import "./AccessSettings.css";

type Grant = { principal_kind: "organization" | "role" | "user"; principal_id: string; principal_label: string; type_keys: string[] };
type Person = { id: string; name: string; email?: string };
const CORE = [{ key: "documents", label: "Documents" }, { key: "passwords", label: "Passwords" }, { key: "configurations", label: "Configurations" }, { key: "locations", label: "Locations" }];
const ALL_ASSETS = "flexible-assets:*";
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function TypePicker({ value, onChange, assetTypes }: { value: Set<string>; onChange: (next: Set<string>) => void; assetTypes: Array<{ id: string; name: string }> }) {
  const toggle = (key: string) => { const next = new Set(value); if (next.has(key)) next.delete(key); else next.add(key); onChange(next); };
  const allAssets = value.has(ALL_ASSETS);
  return <div className="type-picker">
    <div className="type-picker__group">{CORE.map(item => <label key={item.key} className={`type-chip${value.has(item.key) ? " is-on" : ""}`}><input type="checkbox" checked={value.has(item.key)} onChange={() => toggle(item.key)} />{value.has(item.key) && <Check size={13} aria-hidden="true" />}{item.label}</label>)}</div>
    <div className="type-picker__group"><label className={`type-chip${allAssets ? " is-on" : ""}`}><input type="checkbox" checked={allAssets} onChange={() => toggle(ALL_ASSETS)} />{allAssets && <Check size={13} aria-hidden="true" />}All custom assets</label>
      {!allAssets && assetTypes.map(type => <label key={type.id} className={`type-chip is-asset${value.has(type.id) ? " is-on" : ""}`}><input type="checkbox" checked={value.has(type.id)} onChange={() => toggle(type.id)} />{value.has(type.id) && <Check size={13} aria-hidden="true" />}{type.name}</label>)}
    </div>
  </div>;
}

function typeSummary(keys: string[], assetNames: Map<string, string>) {
  return keys.map(key => key === ALL_ASSETS ? "All custom assets" : CORE.find(item => item.key === key)?.label ?? assetNames.get(key) ?? "Custom asset").join(", ") || "No record types";
}

/** IT Glue-style record-type access: organization-wide default plus role and person grants. */
export function AccessSettings() {
  const { organizations, organizationId, setOrganizationId, loading: orgsLoading } = useDocsOrganizations();
  const overview = useWorkflowMutation<{ grants: Grant[]; users: Person[] }>("functions/access.py::docs_access_overview");
  const setAccess = useWorkflowMutation("functions/access.py::docs_set_access");
  const [grants, setGrants] = useState<Grant[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [assetTypes, setAssetTypes] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [everyone, setEveryone] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState<{ kind: "user" | "role"; id: string; label: string; types: Set<string> } | null>(null);
  const [editing, setEditing] = useState<string>("");
  const [editTypes, setEditTypes] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    if (!organizationId) return;
    setLoading(true); setError("");
    try {
      const [result, types] = await Promise.all([
        overview.mutate({ organization_id: organizationId }),
        tables.query("docs-flexible-asset-types", { where: { organization_id: organizationId }, limit: 500, offset: 0, order_by: "name", order_dir: "asc" }),
      ]);
      setGrants(result?.grants ?? []); setPeople(result?.users ?? []);
      setAssetTypes((types.documents ?? []).map(document => ({ id: document.id, name: String(document.data?.name ?? "Custom asset") })));
      setEveryone(new Set((result?.grants ?? []).find(grant => grant.principal_kind === "organization")?.type_keys ?? []));
    } catch (failure) { setError(errorText(failure)); } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);
  useEffect(() => { setGrants([]); setPeople([]); setAdding(null); setEditing(""); setSaved(""); void load(); }, [load]);

  const assetNames = useMemo(() => new Map(assetTypes.map(type => [type.id, type.name])), [assetTypes]);
  const others = grants.filter(grant => grant.principal_kind !== "organization");
  async function save(kind: Grant["principal_kind"], id: string, label: string, keys: Set<string>, message: string) {
    setError(""); setSaved("");
    try { await setAccess.mutate({ organization_id: organizationId, principal_kind: kind, principal_id: id, principal_label: label, type_keys: [...keys] }); setSaved(message); await load(); return true; }
    catch (failure) { setError(errorText(failure)); return false; }
  }
  const selectedName = organizations.find(org => org.id === organizationId)?.name ?? "this organization";
  return <div className="access-settings">
    <BfSelect label="Organization" value={organizationId} onChange={event => setOrganizationId(event.target.value)} disabled={orgsLoading} options={[{ value: "", label: orgsLoading ? "Loading organizations…" : "Choose an organization" }, ...organizations.map(org => ({ value: org.id, label: org.name }))]} />
    <p className="access-settings__intro">Provider staff see every record type. Customer users see the types granted to <strong>everyone</strong> in their organization, plus anything granted to their Bifrost role or to them personally. Restricted records still require a Docs Administrator, and Readers can reveal passwords only when Passwords is granted.</p>
    {!organizationId ? <BfAlert tone="info" title="Choose an organization">Access is configured per customer organization.</BfAlert> : loading && !grants.length ? <p className="access-settings__muted"><Loader2 className="spin" size={14} /> Loading access…</p> : <>
      <section className="access-card" aria-labelledby="access-everyone">
        <header><h2 id="access-everyone"><Users size={15} aria-hidden="true" />Everyone in {selectedName}</h2><BfButton disabled={setAccess.loading} onClick={() => void save("organization", organizationId, "Everyone", everyone, "Organization access saved.")}>Save</BfButton></header>
        <TypePicker value={everyone} onChange={setEveryone} assetTypes={assetTypes} />
      </section>
      <section className="access-card" aria-labelledby="access-extra">
        <header><h2 id="access-extra"><UserRound size={15} aria-hidden="true" />Additional access</h2>{!adding && <BfButton variant="secondary" icon={<Plus size={15} />} onClick={() => setAdding({ kind: "user", id: "", label: "", types: new Set(["passwords"]) })}>Grant access</BfButton>}</header>
        {others.length === 0 && !adding && <p className="access-settings__muted">No one has access beyond the organization default.</p>}
        <ul className="access-list">{others.map(grant => { const key = `${grant.principal_kind}:${grant.principal_id}`; return <li key={key}>
          <div className="access-list__who">{grant.principal_kind === "role" ? <Users size={15} aria-hidden="true" /> : <UserRound size={15} aria-hidden="true" />}<span><strong>{grant.principal_label}</strong><small>{grant.principal_kind === "role" ? "Bifrost role" : "Person"}</small></span></div>
          {editing === key ? <div className="access-list__edit"><TypePicker value={editTypes} onChange={setEditTypes} assetTypes={assetTypes} /><div className="access-list__buttons"><BfButton variant="secondary" onClick={() => setEditing("")}>Cancel</BfButton><BfButton disabled={setAccess.loading} onClick={async () => { if (await save(grant.principal_kind, grant.principal_id, grant.principal_label, editTypes, "Access updated.")) setEditing(""); }}>Save</BfButton></div></div>
            : <><span className="access-list__types">{typeSummary(grant.type_keys, assetNames)}</span><span className="access-list__buttons"><BfButton variant="ghost" onClick={() => { setEditing(key); setEditTypes(new Set(grant.type_keys)); }}>Edit</BfButton><BfButton variant="ghost" className="is-destructive" aria-label={`Remove access for ${grant.principal_label}`} icon={<Trash2 size={15} />} onClick={() => void save(grant.principal_kind, grant.principal_id, grant.principal_label, new Set(), "Access removed.")} /></span></>}
        </li>; })}</ul>
        {adding && <div className="access-add">
          <BfSelect label="Grant to" value={adding.kind} onChange={event => setAdding({ ...adding, kind: event.target.value as "user" | "role", id: "", label: "" })} options={[{ value: "user", label: "A person" }, { value: "role", label: "A Bifrost role" }]} />
          {adding.kind === "user" ? <BfCombobox label="Person" placeholder={people.length ? "Choose a person" : "No users in this organization yet"} searchPlaceholder="Search people" options={people.map(person => ({ value: person.id, label: person.name, description: person.email }))} value={adding.id} onValueChange={id => setAdding({ ...adding, id, label: people.find(person => person.id === id)?.name ?? id })} />
            : <BfTextField label="Role name" hint="Exact Bifrost role name, e.g. Acme – Documentation Viewers." value={adding.id} onChange={event => setAdding({ ...adding, id: event.target.value, label: event.target.value })} />}
          <TypePicker value={adding.types} onChange={types => setAdding({ ...adding, types })} assetTypes={assetTypes} />
          <div className="access-list__buttons"><BfButton variant="secondary" onClick={() => setAdding(null)}>Cancel</BfButton><BfButton disabled={!adding.id.trim() || !adding.types.size || setAccess.loading} onClick={async () => { if (await save(adding.kind, adding.id.trim(), adding.label.trim() || adding.id.trim(), adding.types, "Access granted.")) setAdding(null); }}>Grant</BfButton></div>
        </div>}
      </section>
    </>}
    {saved && <p role="status" className="access-settings__saved"><Check size={14} aria-hidden="true" />{saved}</p>}
    {error && <BfAlert tone="danger" title="Access could not be saved">{error}</BfAlert>}
  </div>;
}

export function ItGlueSettings() {
  const { settings, update } = useDocsSettings();
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  return <section className="access-card">
    <header><h2>IT Glue links</h2></header>
    <p className="access-settings__intro">While IT Glue remains the source of truth, records link back to their IT Glue pages. Turn this off at cutover: links and “Open in IT Glue” actions disappear everywhere, and stored source references are kept only as provenance.</p>
    <BfSwitch label="Show IT Glue links" description={settings.itglueLinksEnabled ? "Links to IT Glue are visible." : "IT Glue links are hidden."} checked={settings.itglueLinksEnabled} onChange={async checked => { setBusy(true); setError(""); try { await update({ itglueLinksEnabled: checked }); } catch (failure) { setError(errorText(failure)); } finally { setBusy(false); } }} />
    {busy && <p className="access-settings__muted"><Loader2 className="spin" size={14} /> Saving…</p>}
    {error && <BfAlert tone="danger" title="Setting could not be saved">{error}</BfAlert>}
  </section>;
}

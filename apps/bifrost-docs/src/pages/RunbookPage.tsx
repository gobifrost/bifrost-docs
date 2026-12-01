import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Loader2, Printer } from "lucide-react";
import { tables } from "@/lib/data";
import { BfAlert } from "@/components/bifrost/BfAlert";
import { BfButton } from "@/components/bifrost/BfButton";
import { BfMultiSelect } from "@/components/bifrost/BfCombobox";
import { BfCheckbox } from "@/components/bifrost/BfSelection";
import { DocumentBody, RichContent } from "@/components/RichContent";
import { useDocsOrganizations } from "@/components/layout/useDocsOrganizations";
import { looksLikeHtml } from "@/lib/document-content";
import { loadRunbook, loadRunbookChoices, RUNBOOK_SECTIONS, type RunbookOrganization, type RunbookRecord, type RunbookSectionKind } from "@/lib/runbook";
import type { TableQuery } from "@/lib/table-query";
import "./RunbookPage.css";

export const RUNBOOK_PATH = "/runbook";
const query = tables.query as unknown as TableQuery;
const DEFAULT_SECTIONS: RunbookSectionKind[] = ["documents", "configurations", "locations", "passwords", "domains", "ssl-certificates", "flexible-assets"];
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const anchor = (...parts: string[]) => `runbook-${parts.join("-").replace(/[^A-Za-z0-9_-]/g, "_")}`;
const sectionLabel = (kind: RunbookSectionKind) => RUNBOOK_SECTIONS.find((section) => section.kind === kind)?.label ?? kind;

function RecordList({ records, organizationId }: { records: RunbookRecord[]; organizationId: string }) {
  if (!records.length) return <p className="runbook__empty">None recorded.</p>;
  return <div className="runbook__records">{records.map((record) => <section key={record.id} className="runbook__record" id={anchor(organizationId, record.id)}>
    <h4>{record.name}</h4>
    {record.fields.length ? <dl>{record.fields.map((field) => <div key={field.label}><dt>{field.label}</dt><dd>{field.html && looksLikeHtml(field.value) ? <RichContent html={field.value} organizationId={organizationId} /> : field.value}</dd></div>)}</dl> : <p className="runbook__empty">No details recorded.</p>}
  </section>)}</div>;
}

function OrganizationRunbook({ organization, sections, generatedAt }: { organization: RunbookOrganization; sections: RunbookSectionKind[]; generatedAt: string }) {
  const shown = sections.filter((kind) => kind === "documents" ? organization.documents.length > 0 : (organization.groups[kind as Exclude<RunbookSectionKind, "documents">]?.length ?? 0) > 0);
  const folders: Array<{ path: string; documents: RunbookOrganization["documents"] }> = [];
  for (const document of organization.documents) {
    const last = folders[folders.length - 1];
    if (last && last.path === document.folderPath) last.documents.push(document);
    else folders.push({ path: document.folderPath, documents: [document] });
  }
  return <article className="runbook__organization" aria-label={`${organization.name} runbook`}>
    <header className="runbook__cover">
      <p className="runbook__kicker">IT documentation runbook</p>
      <h1>{organization.name}</h1>
      <p className="runbook__meta">Generated {generatedAt}</p>
      <p className="runbook__meta">Password values are never included; they are shown masked.</p>
    </header>
    <nav className="runbook__toc" aria-label={`${organization.name} contents`}>
      <h2>Contents</h2>
      {shown.length ? <ol>{shown.map((kind) => <li key={kind}><a href={`#${anchor(organization.id, kind)}`}>{sectionLabel(kind)}</a>
        <ol>{kind === "documents"
          ? organization.documents.map((document) => <li key={document.id}><a href={`#${anchor(organization.id, document.id)}`}>{document.folderPath ? `${document.folderPath} / ` : ""}{document.name}</a></li>)
          : (organization.groups[kind as Exclude<RunbookSectionKind, "documents">] ?? []).map((group) => kind === "flexible-assets" ? <li key={group.title}>{group.title} ({group.records.length})</li> : <li key={group.title}>{group.records.length} {group.records.length === 1 ? "record" : "records"}</li>)}
        </ol>
      </li>)}</ol> : <p className="runbook__empty">No records were found for the selected content.</p>}
      {organization.unavailable.length > 0 && <ul className="runbook__unavailable">{organization.unavailable.map((item) => <li key={item.kind}>{sectionLabel(item.kind)}: {item.reason}</li>)}</ul>}
    </nav>
    {shown.map((kind) => <section key={kind} className="runbook__section" id={anchor(organization.id, kind)}>
      <h2>{sectionLabel(kind)}</h2>
      {kind === "documents" ? folders.map((folder) => <div key={folder.path || "unfiled"}>
        <h3 className="runbook__folder">{folder.path || "Unfiled documents"}</h3>
        {folder.documents.map((document) => <article key={document.id} className="runbook__document" id={anchor(organization.id, document.id)}>
          <h3>{document.name}</h3>
          {!document.content ? <p className="runbook__empty">This document has no content.</p> : looksLikeHtml(document.content) ? <RichContent html={document.content} title={document.name} organizationId={organization.id} /> : <DocumentBody content={document.content} />}
        </article>)}
      </div>) : (organization.groups[kind as Exclude<RunbookSectionKind, "documents">] ?? []).map((group) => <div key={group.title}>
        {kind === "flexible-assets" && <h3>{group.title}</h3>}
        <RecordList records={group.records} organizationId={organization.id} />
      </div>)}
    </section>)}
  </article>;
}

export function RunbookPage() {
  const { organizations, organizationId, loading: organizationsLoading, error: organizationsError, mode } = useDocsOrganizations();
  const [organizationIds, setOrganizationIds] = useState<string[]>([]);
  const [sections, setSections] = useState<RunbookSectionKind[]>(DEFAULT_SECTIONS);
  const [folderKeys, setFolderKeys] = useState<string[]>([]);
  const [assetTypeKeys, setAssetTypeKeys] = useState<string[]>([]);
  const [choices, setChoices] = useState<{ folders: Array<{ key: string; label: string }>; assetTypes: Array<{ key: string; label: string }> }>({ folders: [], assetTypes: [] });
  const [result, setResult] = useState<RunbookOrganization[] | null>(null);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState("");
  const [generatedAt, setGeneratedAt] = useState("");
  const request = useRef(0);
  const fixed = mode.kind === "fixed" || organizations.length === 1;

  useEffect(() => {
    if (organizationIds.length || !organizations.length) return;
    const initial = organizationId && organizations.some((organization) => organization.id === organizationId) ? organizationId : fixed ? organizations[0].id : "";
    if (initial) setOrganizationIds([initial]);
  }, [organizations, organizationId, fixed, organizationIds.length]);

  const selectedOrganizations = useMemo(() => organizationIds.flatMap((id) => organizations.filter((organization) => organization.id === id)), [organizationIds, organizations]);
  const choicesKey = selectedOrganizations.map((organization) => organization.id).join(",");
  useEffect(() => {
    let active = true;
    setFolderKeys([]); setAssetTypeKeys([]);
    if (!selectedOrganizations.length) { setChoices({ folders: [], assetTypes: [] }); return; }
    loadRunbookChoices(query, selectedOrganizations).then((loaded) => { if (active) setChoices(loaded); }).catch(() => { if (active) setChoices({ folders: [], assetTypes: [] }); });
    return () => { active = false; };
  }, [choicesKey]);

  function toggleSection(kind: RunbookSectionKind, checked: boolean) {
    setSections((current) => checked ? DEFAULT_SECTIONS.filter((candidate) => candidate === kind || current.includes(candidate)) : current.filter((candidate) => candidate !== kind));
  }

  async function build() {
    if (!selectedOrganizations.length || !sections.length) return;
    const current = ++request.current;
    setBuilding(true); setError("");
    try {
      const loaded = await loadRunbook(query, { organizations: selectedOrganizations, sections, folderKeys, assetTypeKeys }, () => current === request.current);
      if (current !== request.current) return;
      setGeneratedAt(new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "short" }).format(new Date()));
      setResult(loaded);
    } catch (failure) {
      if (current === request.current) setError(errorText(failure));
    } finally {
      if (current === request.current) setBuilding(false);
    }
  }

  if (result) {
    return <div className="docs-page runbook-page">
      <div className="runbook-toolbar" role="toolbar" aria-label="Runbook actions">
        <BfButton variant="secondary" icon={<ArrowLeft size={15} />} onClick={() => setResult(null)}>Change selection</BfButton>
        <BfButton icon={<Printer size={15} />} onClick={() => window.print()}>Print / Save as PDF</BfButton>
      </div>
      <div className="runbook-output">
        {result.map((organization) => <OrganizationRunbook key={organization.id} organization={organization} sections={sections} generatedAt={generatedAt} />)}
      </div>
    </div>;
  }

  return <div className="docs-page runbook-page">
    <section className="page-heading"><div><p className="section-kicker">Print</p><h1>Runbook</h1><p>Bundle documentation for one or more organizations into a printable runbook with a cover and contents for each.</p></div></section>
    <div className="runbook-config">
      {organizationsError && <BfAlert tone="danger" title="Organizations could not load">{organizationsError}</BfAlert>}
      <BfMultiSelect label="Organizations" value={organizationIds} onValueChange={setOrganizationIds} loading={organizationsLoading} disabled={fixed && organizationIds.length > 0}
        placeholder="Choose organizations" searchPlaceholder="Search organizations" maxDisplayedItems={3}
        options={organizations.map((organization) => ({ value: organization.id, label: organization.name }))}
        hint={fixed ? "Runbooks include your organization only." : "Each organization gets its own cover page and contents."} />
      <fieldset className="runbook-config__sections">
        <legend>Include</legend>
        {RUNBOOK_SECTIONS.map((section) => <div key={section.kind} className="runbook-config__section">
          <BfCheckbox checked={sections.includes(section.kind)} onChange={(checked) => toggleSection(section.kind, checked)}>{section.label}</BfCheckbox>
          <small>{section.description}</small>
        </div>)}
      </fieldset>
      {sections.includes("documents") && <BfMultiSelect label="Document folders" value={folderKeys} onValueChange={setFolderKeys} disabled={!selectedOrganizations.length}
        placeholder="All folders" searchPlaceholder="Search folders" options={choices.folders.map((folder) => ({ value: folder.key, label: folder.label }))}
        hint="Leave empty to include every document you can read." />}
      {sections.includes("flexible-assets") && <BfMultiSelect label="Custom asset types" value={assetTypeKeys} onValueChange={setAssetTypeKeys} disabled={!selectedOrganizations.length}
        placeholder="All asset types" searchPlaceholder="Search asset types" options={choices.assetTypes.map((type) => ({ value: type.key, label: type.label }))}
        hint="Leave empty to include every custom asset type." />}
      {error && <BfAlert tone="danger" title="The runbook could not be built">{error}</BfAlert>}
      <div>
        <BfButton icon={building ? <Loader2 size={15} className="spin" /> : <BookOpen size={15} />} disabled={building || !selectedOrganizations.length || !sections.length} onClick={() => void build()}>
          {building ? "Building runbook…" : "Build runbook"}
        </BfButton>
      </div>
    </div>
  </div>;
}

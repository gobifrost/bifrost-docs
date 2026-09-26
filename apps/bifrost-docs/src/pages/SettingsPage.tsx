import { useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { tables, useWorkflowMutation } from "bifrost";
import { BfAlert } from "@/components/bifrost/BfAlert";
import { BfButton } from "@/components/bifrost/BfButton";
import { BfDataTable, type BfDataColumn } from "@/components/bifrost/BfDataTable";
import { BfTextField } from "@/components/bifrost/BfField";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfigurationTaxonomyAdmin } from "@/components/ConfigurationTaxonomy";
import { useDocsOrganizations } from "@/components/layout/useDocsOrganizations";
import { cn } from "@/lib/ds-utils";

type Row = Record<string, unknown> & { id: string };

function asText(value: unknown, fallback = "—"): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

const SECTIONS = [
  { path: "/settings/configuration-types", label: "Configuration types" },
  { path: "/settings/configuration-statuses", label: "Configuration statuses" },
  { path: "/settings/custom-asset-types", label: "Custom asset types" },
  { path: "/settings/knowledge", label: "Knowledge & agent" },
  { path: "/settings/backup", label: "Backup & recovery" },
];

function TaxonomySection({ kind }: { kind: "type" | "status" }) {
  const { organizations, organizationId, setOrganizationId, loading } = useDocsOrganizations();
  const [selected, setSelected] = useState("");
  useEffect(() => {
    if (!selected && organizationId) setSelected(organizationId);
  }, [organizationId, selected]);
  return (
    <div className="grid gap-4">
      <BfTextField
        label="Bifrost organization"
        hint="Native taxonomy is scoped to one organization."
        value={selected}
        onChange={(event) => {
          setSelected(event.target.value);
          setOrganizationId(event.target.value);
        }}
        placeholder={loading ? "Loading organizations…" : "Paste an organization ID"}
      />
      {organizations.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {organizations.slice(0, 12).map((org) => (
            <BfButton
              key={org.id}
              variant={selected === org.id ? "primary" : "secondary"}
              onClick={() => {
                setSelected(org.id);
                setOrganizationId(org.id);
              }}
            >
              {org.name}
            </BfButton>
          ))}
        </div>
      )}
      {selected ? (
        <ConfigurationTaxonomyAdmin organizationId={selected} initialKind={kind} hideHeader />
      ) : (
        <BfAlert tone="info" title="Choose a Bifrost organization">Select the organization whose taxonomy you want to manage.</BfAlert>
      )}
    </div>
  );
}

function CustomAssetTypesSection() {
  const [types, setTypes] = useState<Row[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    tables
      .query("docs-flexible-asset-types", { limit: 200, order_by: "name", order_dir: "asc" })
      .then((result) => {
        if (!active) return;
        setTypes((Array.isArray(result.documents) ? result.documents : []).map((doc) => ({ ...(doc.data ?? {}), id: doc.id })));
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  const selected = types.find((type) => type.id === selectedId) ?? null;
  const fields = Array.isArray(selected?.fields) ? (selected?.fields as Array<Record<string, unknown>>) : [];
  const columns: Array<BfDataColumn<Row>> = [
    { id: "name", header: "Type", accessor: (row) => asText(row.name) },
    {
      id: "fields",
      header: "Fields",
      accessor: (row) => (Array.isArray(row.fields) ? `${(row.fields as unknown[]).length} definitions` : "—"),
      width: "30%",
    },
  ];
  return (
    <div className="grid gap-4">
      <BfAlert tone="info" title="Migration-owned types">
        Flexible asset types arrive from IT Glue; their lifecycle follows the source. Field visibility below is read-only.
      </BfAlert>
      <BfDataTable
        rows={types}
        columns={columns}
        getRowId={(row) => row.id}
        ariaLabel="Custom asset types"
        loading={loading}
        emptyState={{ title: "No custom asset types", description: "Run an IT Glue migration to import type definitions." }}
        onRowActivate={(row) => setSelectedId(row.id)}
      />
      {selected && (
        <Card>
          <CardHeader>
            <CardTitle>{asText(selected.name)}</CardTitle>
          </CardHeader>
          <CardContent>
            {fields.length === 0 ? (
              <p className="text-sm text-muted-foreground">No field definitions returned.</p>
            ) : (
              <ul className="grid gap-2">
                {fields.map((field, index) => {
                  const attrs = (field.attributes ?? field) as Record<string, unknown>;
                  return (
                    <li key={index} className="flex items-baseline justify-between gap-4 border-b border-[var(--bf-line)] pb-2 text-sm last:border-0">
                      <span className="font-medium">{asText(attrs.name, `Field ${index + 1}`)}</span>
                      <span className="text-muted-foreground">{asText(attrs.kind, "field")}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function KnowledgeSection() {
  const { organizations, organizationId, setOrganizationId, loading: orgsLoading } = useDocsOrganizations();
  const sync = useWorkflowMutation("functions/indexing.py::docs_sync_knowledge_index");
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState("");
  async function runSync() {
    if (!organizationId) {
      setError("Choose a Bifrost organization first.");
      return;
    }
    setError("");
    setResult(null);
    try {
      const outcome = (await sync.mutate({ organization_id: organizationId })) as Record<string, unknown>;
      setResult(outcome);
    } catch (syncError) {
      setError(syncError instanceof Error ? syncError.message : String(syncError));
    }
  }
  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Knowledge index repair</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3">
          <p className="text-sm text-muted-foreground">
            Rebuilds the safe search subset (non-restricted, non-archived, non-secret documents) for one organization in bounded pages.
          </p>
          {organizations.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {organizations.slice(0, 12).map((org) => (
                <BfButton key={org.id} variant={organizationId === org.id ? "primary" : "secondary"} onClick={() => setOrganizationId(org.id)}>
                  {org.name}
                </BfButton>
              ))}
            </div>
          )}
          <div>
            <BfButton onClick={runSync} disabled={sync.loading || orgsLoading || !organizationId}>
              {sync.loading ? "Syncing…" : "Sync knowledge page"}
            </BfButton>
          </div>
          {error && <BfAlert tone="danger" title="Knowledge sync failed">{error}</BfAlert>}
          {result && (
            <BfAlert tone="success" title="Knowledge sync complete">
              Indexed {String(result.indexed ?? "?")}, removed {String(result.removed ?? "?")} of {String(result.processed ?? "?")} processed.
              {result.next_offset != null ? " More pages remain — run again." : ""}
            </BfAlert>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function BackupSection() {
  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Platform backup</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-2 text-sm">
          <p>Recovery uses the Bifrost platform full backup, not an app export.</p>
          <ul className="list-disc pl-5 text-muted-foreground">
            <li>Limited to 50,000 rows per table and 1,000 managed files per solution.</li>
            <li>The restore artifact is retained for seven days.</li>
            <li>After a restore, verify the IT Glue integration credential before any migration recovery run.</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

function SettingsLayout() {
  return (
    <div className="docs-page">
      <section className="page-heading">
        <div>
          <p className="section-kicker">Administration</p>
          <h1>Settings</h1>
          <p>Taxonomy, knowledge, and recovery for Bifrost Docs.</p>
        </div>
      </section>
      <div className="settings-layout">
        <nav aria-label="Settings sections" className="settings-nav">
          {SECTIONS.map((section) => (
            <NavLink
              key={section.path}
              to={section.path}
              className={({ isActive }) =>
                cn(
                  "block rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  isActive ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-muted-foreground hover:text-foreground hover:bg-muted",
                )
              }
            >
              {section.label}
            </NavLink>
          ))}
        </nav>
        <div className="min-w-0">
          <Routes>
            <Route index element={<Navigate to="configuration-types" replace />} />
            <Route path="configuration-types" element={<TaxonomySection kind="type" />} />
            <Route path="configuration-statuses" element={<TaxonomySection kind="status" />} />
            <Route path="custom-asset-types" element={<CustomAssetTypesSection />} />
            <Route path="knowledge" element={<KnowledgeSection />} />
            <Route path="backup" element={<BackupSection />} />
          </Routes>
        </div>
      </div>
    </div>
  );
}

export function SettingsRoutes({ isAdmin }: { isAdmin: boolean }) {
  if (!isAdmin) {
    return (
      <div className="route-state">
        <BfAlert tone="warning" title="Settings require administration access">
          A Bifrost Docs Administrator can manage taxonomy, knowledge, and recovery.
        </BfAlert>
      </div>
    );
  }
  return <SettingsLayout />;
}

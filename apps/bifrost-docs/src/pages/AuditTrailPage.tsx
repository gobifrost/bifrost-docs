import { useEffect, useState } from "react";
import { tables } from "bifrost";
import { BfAlert } from "@/components/bifrost/BfAlert";
import { useDocsOrganizations } from "@/components/layout/useDocsOrganizations";
import { BfTextField } from "@/components/bifrost/BfField";
import { BfButton } from "@/components/bifrost/BfButton";
import { BfChip } from "@/components/bifrost/BfChip";
import { BfDataTable, type BfDataColumn } from "@/components/bifrost/BfDataTable";
import { useTableInvalidation } from "@/lib/table-realtime";

type Row = Record<string, unknown> & { id: string };

function asText(value: unknown, fallback = "—"): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function timeLabel(value: unknown): string {
  if (typeof value !== "string" || !value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? value
    : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
}

const PAGE_SIZE = 50;

const columns: Array<BfDataColumn<Row>> = [
  { id: "event", header: "Event", accessor: (row) => asText(row.event_type), width: "22%" },
  { id: "entity", header: "Entity", accessor: (row) => `${asText(row.entity_type)} · ${asText(row.entity_id)}`, width: "26%" },
  { id: "summary", header: "Summary", accessor: (row) => asText(row.summary) },
  { id: "actor", header: "Actor", accessor: (row) => asText(row.actor), width: "16%" },
  { id: "when", header: "Occurred", accessor: (row) => timeLabel(row.occurred_at), width: "18%" },
];

export function AuditTrailPage({ global = false }: { global?: boolean }) {
  const { organizationId, mode } = useDocsOrganizations();
  const scope = global && mode.kind !== "fixed" ? "" : organizationId;
  const [search, setSearch] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState(1);
  const [state, setState] = useState<{ rows: Row[]; total: number; loading: boolean; error: Error | null }>({
    rows: [],
    total: 0,
    loading: true,
    error: null,
  });
  const [tableId, setTableId] = useState<string | null>(null);
  const [tableScope, setTableScope] = useState("");
  const scopeKey = `audit:${scope}`;
  useEffect(() => {
    setTableId(null); setTableScope("");
    setState({ rows: [], total: 0, loading: true, error: null });
  }, [scopeKey]);

  useEffect(() => {
    let active = true;
    setState((current) => ({ ...current, loading: true, error: null }));
    tables
      .query("docs-audit-events", { where: { ...(scope ? { organization_id: scope } : {}), ...(search.trim() ? { event_type: { $ilike: `%${search.trim()}%` } } : {}) }, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, order_by: "occurred_at", order_dir: "desc" })
      .then((result) => {
        if (!active) return;
        setTableId(typeof result.table_id === "string" ? result.table_id : null); setTableScope(scopeKey);
        const documents = Array.isArray(result.documents) ? result.documents : [];
        setState({
          rows: documents.map((doc) => ({ ...(doc.data ?? {}), id: doc.id })),
          total: Number(result.total) || 0,
          loading: false,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (active) { setTableId(null); setTableScope(""); setState({ rows: [], total: 0, loading: false, error: error instanceof Error ? error : new Error(String(error)) }); }
      });
    return () => {
      active = false;
    };
  }, [page, scope, search, refresh, scopeKey]);
  useTableInvalidation(tableScope === scopeKey ? tableId : null, scope || null, () => setRefresh((value) => value + 1), () => { setTableId(null); setTableScope(""); setState({ rows: [], total: 0, loading: false, error: null }); });

  return (
    <div className="docs-page">
      <section className="page-heading">
        <div>
          <p className="section-kicker">Activity</p>
          <h1>{global ? "Global audit trail" : "Audit trail"}</h1>
          <p>Migration runs, documentation changes, and attachment actions in your Bifrost scope.</p>
        </div>
        <div className="scope-note">
          <BfChip>Policy-scoped</BfChip>
        </div>
      </section>
      <div className="flex flex-wrap gap-3 items-end"><BfTextField label="Filter events" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search event types…" /><BfButton variant="secondary" onClick={() => setRefresh((value) => value + 1)}>Refresh</BfButton></div>
      {state.error ? (
        <BfAlert tone="danger" title="Audit trail could not load">{state.error.message}<BfButton variant="secondary" onClick={() => setRefresh((value) => value + 1)}>Retry</BfButton></BfAlert>
      ) : (
        <BfDataTable
          rows={state.rows}
          columns={columns}
          getRowId={(row) => row.id}
          ariaLabel="Audit trail"
          caption={`${state.total} ${state.total === 1 ? "event" : "events"} in this Bifrost scope`}
          loading={state.loading}
          emptyState={{ title: "No audit events yet", description: "Migration runs and record changes will appear here." }}
          pagination={{ page, pageSize: PAGE_SIZE, total: state.total, onPageChange: setPage }}
        />
      )}
    </div>
  );
}

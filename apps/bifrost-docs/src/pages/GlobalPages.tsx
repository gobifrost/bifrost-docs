import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { tables } from "bifrost";
import { BfTextField } from "@/components/bifrost/BfField";
import { BfButton } from "@/components/bifrost/BfButton";
import { BfAlert } from "@/components/bifrost/BfAlert";
import { BfDataTable, type BfDataColumn, type BfDataTableSort } from "@/components/bifrost/BfDataTable";
import { displayAssetValue, safeAssetFields, type AssetField } from "@/components/AssetFields";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { catalogEntry, catalogSearchWhere, isCatalogKind, type CatalogKind } from "@/lib/catalog";
import { useOrgNameMap } from "@/components/layout/useOrgNameMap";
import { useDocsOrganizations } from "@/components/layout/useDocsOrganizations";
import { loadTableCountsSnapshot, type TableQuery } from "@/lib/table-query";
import { useTableInvalidation, useTableInvalidations } from "@/lib/table-realtime";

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

const PAGE_SIZE = 25;

const GLOBAL_KINDS: CatalogKind[] = ["documents", "passwords", "configurations", "locations", "flexible-assets"];

function useGlobalCounts(organizationId: string) {
  const [totals, setTotals] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [tableIds, setTableIds] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    setTotals({}); setLoading(true); setError("");
    loadTableCountsSnapshot(
      tables.query as TableQuery,
      GLOBAL_KINDS.map((kind) => ({ key: kind, table: catalogEntry(kind).table })),
      organizationId ? { organization_id: organizationId } : undefined,
    ).then((next) => {
      if (active) { setTotals(next.counts); setTableIds(next.tableIds); setLoading(false); }
    }).catch((failure: unknown) => {
      if (active) { setTotals({}); setTableIds([]); setError(failure instanceof Error ? failure.message : String(failure)); setLoading(false); }
    });
    return () => {
      active = false;
    };
  }, [refresh, organizationId]);
  useTableInvalidations(tableIds, organizationId || null, () => setRefresh((value) => value + 1), () => { setTotals({}); setTableIds([]); setLoading(false); setError(""); });
  return { totals, loading, error, retry: () => setRefresh((value) => value + 1) };
}

function useListedAssetFields(typeId: string | undefined, organizationId: string) {
  const [fields, setFields] = useState<AssetField[]>([]);
  const [loading, setLoading] = useState(Boolean(typeId));
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [tableId, setTableId] = useState<string | null>(null);
  const [tableScope, setTableScope] = useState("");
  const scope = `${organizationId}:${typeId ?? ""}`;
  useEffect(() => {
    setFields([]); setTableId(null); setTableScope(""); setLoading(Boolean(typeId)); setError("");
  }, [scope, typeId]);
  useEffect(() => {
    if (!typeId) return;
    let active = true;
    setLoading(true); setError("");
    tables.get("docs-flexible-asset-types", typeId).then((type) => {
      if (!active) return;
      setTableId(typeof type?.table_id === "string" ? type.table_id : null); setTableScope(scope);
      setFields(safeAssetFields(type?.data?.fields).filter((field) => field.showInList));
      setLoading(false);
    }).catch((failure: unknown) => {
      if (active) { setFields([]); setTableId(null); setTableScope(""); setError(failure instanceof Error ? failure.message : String(failure)); setLoading(false); }
    });
    return () => { active = false; };
  }, [typeId, refresh, scope]);
  useTableInvalidation(tableScope === scope ? tableId : null, organizationId || null, () => setRefresh((value) => value + 1), () => { setFields([]); setTableId(null); setTableScope(""); setLoading(false); setError(""); });
  return { fields, loading, error, retry: () => setRefresh((value) => value + 1) };
}

export function GlobalPage() {
  const { organizationId } = useDocsOrganizations();
  const { totals, loading, error, retry } = useGlobalCounts(organizationId);
  return (
    <div className="docs-page">
      <section className="page-heading">
        <div>
          <p className="section-kicker">Cross-organization</p>
          <h1>Global view</h1>
          <p>Every organization in your Bifrost scope, side by side.</p>
        </div>
      </section>
      {error && <BfAlert tone="danger" title="Global counts could not load">{error}<div className="mt-2"><BfButton variant="secondary" onClick={retry}>Retry</BfButton></div></BfAlert>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {GLOBAL_KINDS.map((kind) => {
          const entry = catalogEntry(kind);
          return (
            <Link
              key={kind}
              to={`/global/${kind}`}
              className="rounded-[var(--bf-radius-surface)] no-underline outline-none focus-visible:ring-2 focus-visible:ring-[var(--bf-primary)]"
            >
              <Card className="transition-colors hover:border-[var(--bf-primary)]">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">{entry.label}</CardTitle>
                </CardHeader>
                <CardContent>
                  {loading ? (
                    <Skeleton className="h-7 w-20" />
                  ) : error ? (
                    <p className="text-sm font-medium text-muted-foreground">Unavailable</p>
                  ) : (
                    <p className="text-2xl font-semibold tabular-nums">{totals[kind].toLocaleString()}</p>
                  )}
                  <p className="text-xs text-muted-foreground">records across organizations</p>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

export function GlobalKindPage() {
  const { kind, typeId } = useParams<{ kind: string; typeId?: string }>();
  const navigate = useNavigate();
  const names = useOrgNameMap();
  const { organizationId } = useDocsOrganizations();
  const [page, setPage] = useState(1);
  const [searchParams] = useSearchParams();
  const initialSearch = searchParams.get("q") ?? "";
  const [search, setSearch] = useState(() => initialSearch);
  const [refresh, setRefresh] = useState(0);
  const [sort, setSort] = useState<BfDataTableSort>({ columnId: "updated", direction: "descending" });
  useEffect(() => { setPage(1); setSearch(initialSearch); }, [kind, typeId, initialSearch]);
  const [state, setState] = useState<{ rows: Row[]; total: number; loading: boolean; error: Error | null }>({
    rows: [],
    total: 0,
    loading: true,
    error: null,
  });
  const [tableId, setTableId] = useState<string | null>(null);

  const normalizedKind = typeId || kind === "assets" ? "flexible-assets" : kind;
  const validKind =
    normalizedKind && isCatalogKind(normalizedKind) && normalizedKind !== "document-folders" && normalizedKind !== "password-folders" && normalizedKind !== "flexible-asset-types"
      ? (normalizedKind as CatalogKind)
      : null;
  const entry = validKind ? catalogEntry(validKind) : null;
  const tableScope = `${entry?.table ?? ""}:${organizationId}`;
  const [resolvedTableScope, setResolvedTableScope] = useState("");
  const assetFields = useListedAssetFields(validKind === "flexible-assets" ? typeId : undefined, organizationId);
  useEffect(() => {
    setTableId(null); setResolvedTableScope("");
    setState({ rows: [], total: 0, loading: Boolean(entry), error: null });
  }, [tableScope, entry]);

  const columns: Array<BfDataColumn<Row>> = useMemo(
    () => {
      if (!entry) return [];
      return [
        { id: "name", header: entry.singular, accessor: (row) => asText(row.name), sortable: true, sortValue: (row) => asText(row.name) },
        {
          id: "organization",
          header: "Organization",
          accessor: (row) => names[String(row.organization_id ?? "")] ?? asText(row.organization_id),
          width: "24%",
        },
        ...(validKind === "passwords" ? [{ id: "username", header: "Username", accessor: (row: Row) => asText(row.username) }, { id: "category", header: "Category", accessor: (row: Row) => asText(row.category_name) }] : validKind === "configurations" ? [{ id: "type", header: "Type", accessor: (row: Row) => asText(row.configuration_type_name) }, { id: "status", header: "Status", accessor: (row: Row) => asText(row.configuration_status_name) }, { id: "hostname", header: "Hostname", accessor: (row: Row) => asText(row.hostname) }] : validKind === "locations" ? [{ id: "address", header: "Address", accessor: (row: Row) => [row.address_1, row.city, row.region].filter(Boolean).join(", ") || "—" }] : validKind === "flexible-assets" ? assetFields.fields.map((field) => ({ id: `trait:${field.key}`, header: field.name, accessor: (row: Row) => displayAssetValue(field, row.traits && typeof row.traits === "object" ? (row.traits as Record<string, unknown>)[field.key] : undefined) })) : []),
        { id: "updated", header: "Source updated", accessor: (row) => timeLabel(row.source_updated_at ?? row.updated_at), width: "20%", sortable: true, sortValue: (row) => String(row.source_updated_at ?? row.updated_at ?? "") },
      ];
    },
    [assetFields.fields, entry, names, validKind],
  );

  useEffect(() => {
    if (!entry) {
      setTableId(null);
      setResolvedTableScope("");
      setState({ rows: [], total: 0, loading: false, error: null });
      return;
    }
    let active = true;
    setState((current) => ({ ...current, loading: true, error: null }));
    const where: Record<string, unknown> =
      { ...(catalogSearchWhere(entry, search) ?? {}), ...(organizationId ? { organization_id: organizationId } : {}), ...(validKind === "flexible-assets" && typeId ? { flexible_asset_type_id: typeId } : {}) };
    tables
      .query(entry.table, { where: Object.keys(where).length ? where : undefined, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, order_by: sort.columnId === "name" ? "name" : sort.columnId === "updated" ? "updated_at" : "name", order_dir: sort.direction === "ascending" ? "asc" : "desc" })
      .then((result) => {
        if (!active) return;
        setTableId(typeof result.table_id === "string" ? result.table_id : null);
        setResolvedTableScope(tableScope);
        const documents = Array.isArray(result.documents) ? result.documents : [];
        setState({
          rows: documents.map((doc) => ({ ...(doc.data ?? {}), id: doc.id })),
          total: Number(result.total) || 0,
          loading: false,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (active) { setTableId(null); setResolvedTableScope(""); setState({ rows: [], total: 0, loading: false, error: error instanceof Error ? error : new Error(String(error)) }); }
      });
    return () => {
      active = false;
    };
  }, [entry, page, typeId, validKind, search, refresh, sort, organizationId, tableScope]);
  useTableInvalidation(resolvedTableScope === tableScope ? tableId : null, organizationId || null, () => setRefresh((value) => value + 1), () => { setTableId(null); setResolvedTableScope(""); setState({ rows: [], total: 0, loading: false, error: null }); });

  if (!entry || !validKind) {
    return (
      <div className="route-state">
        <BfAlert tone="warning" title="Unknown global view">Choose a record type from the Global view.</BfAlert>
      </div>
    );
  }

  return (
    <div className="docs-page">
      <section className="page-heading">
        <div>
          <p className="section-kicker">Global view</p>
          <h1>{entry.label}</h1>
          <p>{entry.description}</p>
        </div>
      </section>
      {assetFields.error && <BfAlert tone="danger" title="Asset type fields could not load">{assetFields.error}<div className="mt-2"><BfButton variant="secondary" onClick={assetFields.retry}>Retry</BfButton></div></BfAlert>}
      <div className="flex flex-wrap items-end gap-3"><BfTextField label={`Search ${entry.label.toLowerCase()}`} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} /><BfButton variant="secondary" onClick={() => setRefresh((value) => value + 1)}>Refresh</BfButton></div>
      <BfDataTable
        rows={state.rows}
        minWidth={`${Math.max(640, columns.length * 145)}px`}
        columns={columns}
        getRowId={(row) => row.id}
        ariaLabel={`Global ${entry.label}`}
        caption={`${state.total} records across organizations`}
        loading={state.loading}
        sort={sort}
        onSortChange={(next) => { setSort(next); setPage(1); }}
        error={state.error ? { title: "Global view could not load", description: state.error.message, onRetry: () => setRefresh((value) => value + 1) } : undefined}
        emptyState={{ title: "No records yet", description: "Run an IT Glue migration to make records available here." }}
        pagination={{ page, pageSize: PAGE_SIZE, total: state.total, onPageChange: setPage }}
        getRowHref={(row) => `/${validKind}/${row.id}`}
        onRowActivate={(row) => navigate(`/${validKind}/${row.id}`)}
      />
    </div>
  );
}

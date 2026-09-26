import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { tables } from "bifrost";
import { BfAlert } from "@/components/bifrost/BfAlert";
import { BfDataTable, type BfDataColumn } from "@/components/bifrost/BfDataTable";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { catalogEntry, isCatalogKind, type CatalogKind } from "@/lib/catalog";
import { useOrgNameMap } from "@/components/layout/useOrgNameMap";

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

function useGlobalCounts() {
  const [totals, setTotals] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    Promise.all(
      GLOBAL_KINDS.map(async (kind) => {
        try {
          const result = await tables.query(catalogEntry(kind).table, { limit: 1 });
          return [kind, Number(result.total) || 0] as const;
        } catch {
          return [kind, 0] as const;
        }
      }),
    ).then((entries) => {
      if (active) {
        setTotals(Object.fromEntries(entries));
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);
  return { totals, loading };
}

export function GlobalPage() {
  const { totals, loading } = useGlobalCounts();
  return (
    <div className="docs-page">
      <section className="page-heading">
        <div>
          <p className="section-kicker">Cross-organization</p>
          <h1>Global view</h1>
          <p>Every organization in your Bifrost scope, side by side.</p>
        </div>
      </section>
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
                  ) : (
                    <p className="text-2xl font-semibold tabular-nums">{(totals[kind] ?? 0).toLocaleString()}</p>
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
  const [page, setPage] = useState(1);
  const [state, setState] = useState<{ rows: Row[]; total: number; loading: boolean; error: Error | null }>({
    rows: [],
    total: 0,
    loading: true,
    error: null,
  });

  const normalizedKind = kind === "assets" ? "flexible-assets" : kind;
  const validKind =
    normalizedKind && isCatalogKind(normalizedKind) && normalizedKind !== "document-folders" && normalizedKind !== "password-folders" && normalizedKind !== "flexible-asset-types"
      ? (normalizedKind as CatalogKind)
      : null;
  const entry = validKind ? catalogEntry(validKind) : null;

  const columns: Array<BfDataColumn<Row>> = useMemo(
    () => {
      if (!entry) return [];
      return [
        { id: "name", header: entry.singular, accessor: (row) => asText(row.name) },
        {
          id: "organization",
          header: "Organization",
          accessor: (row) => names[String(row.organization_id ?? "")] ?? asText(row.organization_id),
          width: "24%",
        },
        { id: "updated", header: "Source updated", accessor: (row) => timeLabel(row.source_updated_at ?? row.updated_at), width: "20%" },
      ];
    },
    [entry, names],
  );

  useEffect(() => {
    if (!entry) {
      setState({ rows: [], total: 0, loading: false, error: null });
      return;
    }
    let active = true;
    setState((current) => ({ ...current, loading: true, error: null }));
    const where: Record<string, unknown> =
      validKind === "flexible-assets" && typeId ? { flexible_asset_type_id: typeId } : {};
    tables
      .query(entry.table, { where: Object.keys(where).length ? where : undefined, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, order_by: "updated_at", order_dir: "desc" })
      .then((result) => {
        if (!active) return;
        const documents = Array.isArray(result.documents) ? result.documents : [];
        setState({
          rows: documents.map((doc) => ({ ...(doc.data ?? {}), id: doc.id })),
          total: Number(result.total) || 0,
          loading: false,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (active) setState((current) => ({ ...current, loading: false, error: error instanceof Error ? error : new Error(String(error)) }));
      });
    return () => {
      active = false;
    };
  }, [entry, page, typeId, validKind]);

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
      <BfDataTable
        rows={state.rows}
        columns={columns}
        getRowId={(row) => row.id}
        ariaLabel={`Global ${entry.label}`}
        caption={`${state.total} records across organizations`}
        loading={state.loading}
        error={state.error ? { title: "Global view could not load", description: state.error.message } : undefined}
        emptyState={{ title: "No records yet", description: "Run an IT Glue migration to make records available here." }}
        pagination={{ page, pageSize: PAGE_SIZE, total: state.total, onPageChange: setPage }}
        onRowActivate={(row) => navigate(`/${validKind}/${row.id}`)}
      />
    </div>
  );
}

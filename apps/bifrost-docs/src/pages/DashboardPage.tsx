import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import { FileText, History, KeyRound, Layers, MapPin, Server } from "lucide-react";
import { tables } from "bifrost";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useDocsOrganizations } from "@/components/layout/useDocsOrganizations";
import { useRecentRecords } from "@/components/layout/recentRecords";
import { BfAlert } from "@/components/bifrost/BfAlert";
import { BfButton } from "@/components/bifrost/BfButton";
import { loadTableCountsSnapshot, type TableQuery } from "@/lib/table-query";
import { useTableInvalidations } from "@/lib/table-realtime";

const QUICK_LINKS = [
  { kind: "documents", label: "Documents", icon: FileText, table: "docs-documents" },
  { kind: "passwords", label: "Passwords", icon: KeyRound, table: "docs-passwords" },
  { kind: "configurations", label: "Configurations", icon: Server, table: "docs-configurations" },
  { kind: "locations", label: "Locations", icon: MapPin, table: "docs-locations" },
  { kind: "flexible-assets", label: "Assets", icon: Layers, table: "docs-flexible-assets" },
  { kind: "audit", label: "Audit trail", icon: History, table: "docs-audit-events", href: "/audit-trail" },
];

const KIND_DETAIL_ROUTES: Record<string, string> = {
  documents: "documents",
  passwords: "passwords",
  configurations: "configurations",
  locations: "locations",
  "flexible-assets": "flexible-assets",
};

function useTotals(organizationId: string) {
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
      QUICK_LINKS.map(({ kind, table }) => ({ key: kind, table })),
      organizationId ? { organization_id: organizationId } : undefined,
    ).then((next) => {
      if (active) { setTotals(next.counts); setTableIds(next.tableIds); setLoading(false); }
    }).catch((failure: unknown) => {
      if (active) { setTotals({}); setTableIds([]); setError(failure instanceof Error ? failure.message : String(failure)); setLoading(false); }
    });
    return () => {
      active = false;
    };
  }, [organizationId, refresh]);
  useTableInvalidations(tableIds, organizationId || null, () => setRefresh((value) => value + 1), () => {
    setTotals({});
    setTableIds([]);
    setLoading(false);
    setError("");
  });
  return { totals, loading, error, retry: () => setRefresh((value) => value + 1) };
}

export function DashboardPage() {
  const { organizations, selected, organizationId } = useDocsOrganizations();
  const { totals, loading, error, retry } = useTotals(organizationId);
  const recent = useRecentRecords()
    .filter((item) => KIND_DETAIL_ROUTES[item.kind] && (!organizationId || item.organizationId === organizationId))
    .slice(0, 8);

  return (
    <div className="docs-page">
      <section className="page-heading">
        <div>
          <p className="section-kicker">{selected ? selected.name : "Global View"}</p>
          <h1>Dashboard</h1>
          <p>Documentation across your Bifrost scope, imported from IT Glue and authored natively.</p>
        </div>
      </section>

      {error && <BfAlert tone="danger" title="Dashboard counts could not load">{error}<div className="mt-2"><BfButton variant="secondary" onClick={retry}>Retry</BfButton></div></BfAlert>}

      <section aria-label="Quick links">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {QUICK_LINKS.map((item) => {
            const Icon = item.icon;
            const href = organizationId ? `/org/${organizationId}/${item.kind === "audit" ? "audit-trail" : item.kind === "flexible-assets" ? "assets" : item.kind}` : item.href ?? `/browse?type=${item.kind}`;
            return (
              <Link
                key={item.kind}
                to={href}
                className="rounded-[var(--bf-radius-surface)] no-underline outline-none focus-visible:ring-2 focus-visible:ring-[var(--bf-primary)]"
              >
                <Card className="transition-colors hover:border-[var(--bf-primary)]">
                  <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-2">
                    <Icon className="h-5 w-5 text-[var(--bf-primary)]" aria-hidden="true" />
                    <CardTitle className="text-base">{item.label}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {loading ? (
                      <Skeleton className="h-7 w-20" />
                    ) : error ? (
                      <p className="text-sm font-medium text-muted-foreground">Unavailable</p>
                    ) : (
                      <p className="text-2xl font-semibold tabular-nums">{totals[item.kind].toLocaleString()}</p>
                    )}
                    <p className="text-xs text-muted-foreground">records in scope</p>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      </section>

      <section aria-label="Organizations">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <CardTitle>Organizations</CardTitle>
            {organizations.length > 8 && <Link to="/organizations" className="text-sm font-medium text-[var(--bf-primary)]">View all</Link>}
          </CardHeader>
          <CardContent>
            {organizations.length === 0 ? (
              <p className="text-sm text-muted-foreground">Your Bifrost scope covers everything visible to your account.</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {organizations.slice(0, 8).map((org) => (
                  <li key={org.id} className="flex items-center justify-between gap-2 rounded-md border border-[var(--bf-line)] px-3 py-2 text-sm">
                    <Link to={`/org/${org.id}`} className="truncate">{org.name}</Link>
                    {selected?.id === org.id && <Badge variant="secondary">Current</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>

      <section aria-label="Recently viewed">
        <Card>
          <CardHeader>
            <CardTitle>Recently viewed</CardTitle>
          </CardHeader>
          <CardContent>
            {recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">Records you open will appear here.</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {recent.map((item) => (
                  <li key={`${item.kind}:${item.id}`}>
                    <Link
                      to={`/org/${encodeURIComponent(item.organizationId)}/${KIND_DETAIL_ROUTES[item.kind]}/${item.id}`}
                      className="block truncate rounded-md border border-[var(--bf-line)] px-3 py-2 text-sm transition-colors hover:border-[var(--bf-primary)]"
                    >
                      {item.name}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import { FileText, History, KeyRound, Layers, MapPin, Server } from "lucide-react";
import { tables } from "bifrost";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useDocsOrganizations } from "@/components/layout/useDocsOrganizations";
import { readRecentRecords } from "@/components/layout/recentRecords";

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

function useTotals() {
  const [totals, setTotals] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    Promise.all(
      QUICK_LINKS.map(async (item) => {
        try {
          const result = await tables.query(item.table, { limit: 1 });
          return [item.kind, Number(result.total) || 0] as const;
        } catch {
          return [item.kind, 0] as const;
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

export function DashboardPage() {
  const { organizations, selected } = useDocsOrganizations();
  const { totals, loading } = useTotals();
  const recent = readRecentRecords().filter((item) => KIND_DETAIL_ROUTES[item.kind]).slice(0, 8);

  return (
    <div className="docs-page">
      <section className="page-heading">
        <div>
          <p className="section-kicker">{selected ? selected.name : "Global View"}</p>
          <h1>Dashboard</h1>
          <p>Documentation across your Bifrost scope, imported from IT Glue and authored natively.</p>
        </div>
      </section>

      <section aria-label="Quick links">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {QUICK_LINKS.map((item) => {
            const Icon = item.icon;
            const href = item.href ?? `/browse?type=${item.kind}`;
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
                    ) : (
                      <p className="text-2xl font-semibold tabular-nums">{(totals[item.kind] ?? 0).toLocaleString()}</p>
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
          <CardHeader>
            <CardTitle>Organizations</CardTitle>
          </CardHeader>
          <CardContent>
            {organizations.length === 0 ? (
              <p className="text-sm text-muted-foreground">Your Bifrost scope covers everything visible to your account.</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {organizations.slice(0, 8).map((org) => (
                  <li key={org.id} className="flex items-center justify-between gap-2 rounded-md border border-[var(--bf-line)] px-3 py-2 text-sm">
                    <span className="truncate">{org.name}</span>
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
                      to={`/${KIND_DETAIL_ROUTES[item.kind]}/${item.id}`}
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

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Layers } from "lucide-react";
import { tables } from "bifrost";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useDocsOrganizations } from "@/components/layout/useDocsOrganizations";
import { BfAlert } from "@/components/bifrost/BfAlert";
import { BfButton } from "@/components/bifrost/BfButton";
import { Skeleton } from "@/components/ui/skeleton";
import { loadTableCounts, queryAllPages, type TableQuery } from "@/lib/table-query";

export type AssetTypeSummary = { id: string; name: string; fields: number; assets: number };

function fieldCount(data: Record<string, unknown>): number {
  return Array.isArray(data.fields) ? data.fields.length : 0;
}

/** Card grid of flexible asset types, mirroring the original assets index. */
export function AssetTypeGrid({ onSelect }: { onSelect: (typeId: string) => void }) {
  const { organizationId } = useDocsOrganizations();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [types, setTypes] = useState<AssetTypeSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true); setError("");
    setTypes([]);
    queryAllPages(
      tables.query as TableQuery,
      "docs-flexible-asset-types",
      { order_by: "name", order_dir: "asc", where: organizationId ? { organization_id: organizationId } : undefined },
      { isCurrent: () => active },
    )
      .then(async (documents) => {
        if (!active || documents === null) return;
        const rows = documents.map((doc) => ({
          id: doc.id,
          name: typeof doc.data?.name === "string" && doc.data.name ? doc.data.name : doc.id,
          fields: fieldCount(doc.data ?? {}),
        })).sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
        const counts = await loadTableCounts(
          tables.query as TableQuery,
          rows.map((row) => ({
            key: row.id,
            table: "docs-flexible-assets",
            where: { flexible_asset_type_id: row.id, ...(organizationId ? { organization_id: organizationId } : {}) },
          })),
        );
        if (!active) return;
        setTypes(rows.map((row) => ({ ...row, assets: counts[row.id] })));
        setLoading(false);
      })
      .catch((failure) => {
        if (active) { setError(failure instanceof Error ? failure.message : String(failure)); setLoading(false); }
      });
    return () => {
      active = false;
    };
  }, [organizationId, refresh]);

  if (loading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Loading asset types">
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} className="h-28 w-full" />
        ))}
      </div>
    );
  }

  if (error) return <BfAlert tone="danger" title="Asset types could not load">{error}<BfButton variant="secondary" onClick={() => setRefresh((value) => value + 1)}>Retry</BfButton></BfAlert>;
  if (types.length === 0) {
    return <p className="text-sm text-muted-foreground">No flexible asset types were imported for this scope.</p>;
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {types.map((type) => (
        <button
          key={type.id}
          type="button"
          onClick={() => onSelect(type.id)}
          className="rounded-[var(--bf-radius-surface)] text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--bf-primary)]"
        >
          <Card className="transition-colors hover:border-[var(--bf-primary)]">
            <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-2">
              <Layers className="h-5 w-5 text-[var(--bf-primary)]" aria-hidden="true" />
              <CardTitle className="text-base">{type.name}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold tabular-nums">{type.assets.toLocaleString()}</p>
              <p className="text-xs text-muted-foreground">
                {type.assets === 1 ? "record" : "records"} · {type.fields} {type.fields === 1 ? "field" : "fields"}
              </p>
            </CardContent>
          </Card>
        </button>
      ))}
    </div>
  );
}

export function AssetTypeLink({ typeId, fallback }: { typeId: string; fallback: string }) {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    tables
      .get("docs-flexible-asset-types", typeId)
      .then((doc) => {
        if (active && doc && typeof doc.data?.name === "string") setName(doc.data.name);
      })
      .catch(() => {
        /* name stays fallback */
      });
    return () => {
      active = false;
    };
  }, [typeId]);
  return <Link to={`/flexible-asset-types/${typeId}`}>{name ?? fallback}</Link>;
}

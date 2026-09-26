import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Layers } from "lucide-react";
import { tables } from "bifrost";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export type AssetTypeSummary = { id: string; name: string; fields: number; assets: number };

function fieldCount(data: Record<string, unknown>): number {
  return Array.isArray(data.fields) ? data.fields.length : 0;
}

/** Card grid of flexible asset types, mirroring the original assets index. */
export function AssetTypeGrid({ onSelect }: { onSelect: (typeId: string) => void }) {
  const [types, setTypes] = useState<AssetTypeSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    tables
      .query("docs-flexible-asset-types", { limit: 200, order_by: "name", order_dir: "asc" })
      .then(async (result) => {
        const rows = (Array.isArray(result.documents) ? result.documents : []).map((doc) => ({
          id: doc.id,
          name: typeof doc.data?.name === "string" && doc.data.name ? doc.data.name : doc.id,
          fields: fieldCount(doc.data ?? {}),
        }));
        const counts = await Promise.all(
          rows.map(async (row) => {
            try {
              const counted = await tables.query("docs-flexible-assets", {
                where: { flexible_asset_type_id: row.id },
                limit: 1,
              });
              return Number(counted.total) || 0;
            } catch {
              return 0;
            }
          }),
        );
        if (!active) return;
        setTypes(rows.map((row, index) => ({ ...row, assets: counts[index] ?? 0 })));
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Loading asset types">
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} className="h-28 w-full" />
        ))}
      </div>
    );
  }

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

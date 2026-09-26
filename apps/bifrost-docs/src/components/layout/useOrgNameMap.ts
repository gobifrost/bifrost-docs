import { useEffect, useState } from "react";
import { useBifrostContext } from "bifrost";

/** Organization id → display name for global tables. Best-effort cached. */
export function useOrgNameMap() {
  const { authedFetch } = useBifrostContext();
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    let active = true;
    authedFetch("/api/organizations")
      .then(async (response) => {
        if (!response.ok) return;
        const payload: unknown = await response.json();
        if (!active || !Array.isArray(payload)) return;
        const map: Record<string, string> = {};
        for (const item of payload) {
          if (item && typeof item === "object") {
            const value = item as Record<string, unknown>;
            if (typeof value.id === "string") {
              map[value.id] = typeof value.name === "string" && value.name ? value.name : value.id;
            }
          }
        }
        setNames((current) => (JSON.stringify(current) === JSON.stringify(map) ? current : map));
      })
      .catch(() => {
        /* names stay unresolved */
      });
    return () => {
      active = false;
    };
  }, [authedFetch]);
  return names;
}

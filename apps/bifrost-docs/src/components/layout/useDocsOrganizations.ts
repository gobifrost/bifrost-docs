import { useCallback, useEffect, useRef, useState } from "react";
import { useBifrostContext } from "bifrost";
import { organizationTargetMode } from "@/lib/organization-target";

export type DocsOrganization = { id: string; name: string };

const STORAGE_KEY = "bifrost-docs-org";

function readStored(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Bifrost organizations visible to the viewer, plus a persisted selection. */
export function useDocsOrganizations() {
  const { orgScope, authedFetch } = useBifrostContext();
  const mode = organizationTargetMode(orgScope);
  const [organizations, setOrganizations] = useState<DocsOrganization[]>([]);
  const [organizationId, setOrganizationIdState] = useState(() =>
    mode.kind === "fixed" ? mode.organizationId : readStored(),
  );
  const [loading, setLoading] = useState(mode.kind !== "fixed");
  const [error, setError] = useState("");
  const loadedKey = useRef<string | null>(mode.kind === "fixed" ? `fixed:${mode.organizationId}` : null);

  useEffect(() => {
    if (mode.kind === "fixed") {
      setOrganizationIdState(mode.organizationId);
      setLoading(false);
      return;
    }
    // Load once per scope: an unstable fetch function must not refetch forever.
    const key = "picker";
    if (loadedKey.current === key) return;
    let active = true;
    setLoading(true);
    authedFetch("/api/organizations")
      .then(async (response) => {
        if (!response.ok) throw new Error(`Unable to load organizations (${response.status}).`);
        return response.json() as Promise<unknown>;
      })
      .then((response) => {
        if (!active) return;
        loadedKey.current = key;
        const items = Array.isArray(response) ? response : [];
        const available = items
          .map((item): DocsOrganization | null => {
            if (!item || typeof item !== "object") return null;
            const value = item as Record<string, unknown>;
            const id = typeof value.id === "string" ? value.id : "";
            return id ? { id, name: typeof value.name === "string" && value.name ? value.name : id } : null;
          })
          .filter((item): item is DocsOrganization => item !== null);
        // Idempotent updates: a fresh-but-equal list must not retrigger renders.
        setOrganizations((current) =>
          JSON.stringify(current) === JSON.stringify(available) ? current : available,
        );
        setOrganizationIdState((current) => {
          if (current && available.some((org) => org.id === current)) return current;
          const stored = readStored();
          if (stored && available.some((org) => org.id === stored)) return stored;
          return "";
        });
        setLoading(false);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : String(loadError));
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [authedFetch, mode.kind, mode.kind === "fixed" ? mode.organizationId : ""]);

  const setOrganizationId = useCallback(
    (id: string) => {
      setOrganizationIdState(id);
      try {
        if (id) window.localStorage.setItem(STORAGE_KEY, id);
        else window.localStorage.removeItem(STORAGE_KEY);
      } catch {
        /* persistence is best-effort */
      }
    },
    [],
  );

  const selected = organizations.find((org) => org.id === organizationId) ?? null;
  return { mode, organizations, organizationId, selected, setOrganizationId, loading, error };
}

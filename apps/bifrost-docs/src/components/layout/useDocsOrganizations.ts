import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useBifrostContext } from "bifrost";
import { useLocation } from "react-router-dom";
import { organizationTargetMode } from "@/lib/organization-target";

export type DocsOrganization = { id: string; name: string };
export type DocsOrganizationViewer = { is_superuser?: boolean; organization_id?: string | null };
const STORAGE_KEY = "bifrost-docs-org";
function readStored(): string {
  try { return window.localStorage.getItem(STORAGE_KEY) ?? ""; } catch { return ""; }
}
function useOrganizationState(viewer?: DocsOrganizationViewer | null) {
  const { orgScope, authedFetch } = useBifrostContext();
  const { pathname } = useLocation();
  const identityScope = viewer && !viewer.is_superuser ? viewer.organization_id : null;
  const mode = organizationTargetMode(orgScope || identityScope);
  const awaitingViewer = viewer === null;
  const missingCustomerScope = Boolean(viewer && !viewer.is_superuser && !identityScope && !orgScope);
  const fixedId = mode.kind === "fixed" ? mode.organizationId : "";
  const [organizations, setOrganizations] = useState<DocsOrganization[]>([]);
  const [selection, setSelection] = useState(readStored);
  const [loading, setLoading] = useState(() => !fixedId);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const fetchRef = useRef(authedFetch);
  fetchRef.current = authedFetch;
  useEffect(() => {
    if (awaitingViewer || missingCustomerScope) {
      setOrganizations([]);
      setLoading(awaitingViewer);
      setError(missingCustomerScope ? "Your Bifrost account has no assigned organization." : "");
      return;
    }
    if (fixedId) {
      // Customer scopes arrive from the host SDK and are already authoritative.
      // The organization directory is platform-admin-only, so never use it to
      // rediscover a customer's own organization.
      setOrganizations([]);
      setLoading(false);
      setError("");
      return;
    }
    let active = true;
    setLoading(true); setError("");
    fetchRef.current("/api/organizations").then(async (response) => {
      if (!response.ok) throw new Error(`Unable to load organizations (${response.status}).`);
      return response.json() as Promise<unknown>;
    }).then((response) => {
      if (!active) return;
      const rows = Array.isArray(response) ? response : [];
      const available = rows.flatMap((item): DocsOrganization[] => {
        if (!item || typeof item !== "object") return [];
        const value = item as Record<string, unknown>;
        if (typeof value.id !== "string" || !value.id || (fixedId && value.id !== fixedId)) return [];
        return [{ id: value.id, name: typeof value.name === "string" && value.name ? value.name : value.id }];
      });
      setOrganizations(available);
      setSelection((current) => current && available.some((org) => org.id === current) ? current : "");
      setLoading(false);
    }).catch((loadError: unknown) => {
      if (active) { setError(loadError instanceof Error ? loadError.message : String(loadError)); setLoading(false); }
    });
    return () => { active = false; };
  }, [fixedId, attempt, awaitingViewer, missingCustomerScope]);
  const routeId = /^\/org\/([^/]+)/.exec(pathname)?.[1];
  // A deep link owns the visual filter synchronously; Bifrost still authorizes every query.
  const organizationId = fixedId || (routeId ? decodeURIComponent(routeId) : pathname.startsWith("/global") ? "" : selection);
  const availableOrganizations = useMemo(
    () => fixedId ? [{ id: fixedId, name: "Your organization" }] : organizations,
    [fixedId, organizations],
  );
  const setOrganizationId = useCallback((id: string) => {
    if (fixedId && id !== fixedId) return;
    setSelection(id);
    try { if (id) window.localStorage.setItem(STORAGE_KEY, id); else window.localStorage.removeItem(STORAGE_KEY); } catch { /* best effort */ }
  }, [fixedId]);
  const selected = availableOrganizations.find((org) => org.id === organizationId) ?? null;
  return useMemo(() => ({ mode, organizations: availableOrganizations, organizationId, selected, setOrganizationId, loading, error, retry: () => setAttempt((value) => value + 1) }), [mode.kind, fixedId, availableOrganizations, organizationId, selected, setOrganizationId, loading, error]);
}
type OrganizationState = ReturnType<typeof useOrganizationState>;
const OrganizationContext = createContext<OrganizationState | null>(null);
export function DocsOrganizationsProvider({ children, viewer }: { children: ReactNode; viewer?: DocsOrganizationViewer | null }) {
  const state = useOrganizationState(viewer);
  return createElement(OrganizationContext.Provider, { value: state }, children);
}
export function useDocsOrganizations(): OrganizationState {
  const state = useContext(OrganizationContext);
  if (!state) throw new Error("Docs organization selection requires DocsOrganizationsProvider.");
  return state;
}

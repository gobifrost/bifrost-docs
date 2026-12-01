import { useEffect, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { FileText, History, ScrollText, Home, KeyRound, Layers, MapPin, PanelLeft, PanelLeftClose, Search, Server, X, Globe, ShieldCheck, Printer } from "lucide-react";
import { tables } from "@/lib/data";
import { cn } from "@/lib/ds-utils";
import { enabledRecordWhere, isCatalogKind } from "@/lib/catalog";
import { canSeeType, useMyAccess } from "@/lib/docs-settings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { BfAlert } from "@/components/bifrost/BfAlert";
import { BfButton } from "@/components/bifrost/BfButton";
import { loadTableCountsSnapshot, type TableQuery } from "@/lib/table-query";
import { loadAssetTypeCounts, loadGlobalAssetTypeGroups } from "@/lib/global-asset-types";
import { useTableInvalidations } from "@/lib/table-realtime";
import { useDocsOrganizations } from "./useDocsOrganizations";
import { useSidebarCollapse } from "./useSidebarCollapse";
import { BifrostSignature } from "./BifrostSignature";
import { RecentDropdown } from "./RecentDropdown";
import { ChevronDown } from "lucide-react";

type SidebarCounts = Record<string, number>;

const CORE_TABLES: Array<{ kind: string; table: string }> = [
  { kind: "passwords", table: "docs-passwords" },
  { kind: "locations", table: "docs-locations" },
  { kind: "documents", table: "docs-documents" },
  { kind: "configurations", table: "docs-configurations" },
  { kind: "domains", table: "docs-domains" },
  { kind: "ssl-certificates", table: "docs-ssl-certificates" },
];

function useCoreCounts(organizationId: string, ready = true) {
  const [counts, setCounts] = useState<SidebarCounts>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [tableIds, setTableIds] = useState<string[]>([]);
  const [tableScope, setTableScope] = useState("");
  const [snapshotScope, setSnapshotScope] = useState("");
  const scope = `core-counts:${organizationId}`;
  useEffect(() => { setCounts({}); setTableIds([]); setTableScope(""); setSnapshotScope(""); setLoading(true); setError(""); }, [scope]);
  useEffect(() => {
    let active = true;
    if (!ready) return; // an empty organization means "global" only once the caller's scope is known
    setLoading(true); setError("");
    loadTableCountsSnapshot(
      tables.query as TableQuery,
      CORE_TABLES.map(({ kind, table }) => ({ key: kind, table, ...(kind === "documents" ? { where: { archived: { ne: true } } } : {}) })),
      { ...enabledRecordWhere(), ...(organizationId ? { organization_id: organizationId } : {}) },
      { isCurrent: () => active },
    )
      .then((next) => { if (active) { setCounts(next.counts); setTableIds(next.tableIds); setTableScope(scope); setSnapshotScope(scope); setLoading(false); } })
      .catch((failure: unknown) => { if (active) { setCounts({}); setTableIds([]); setTableScope(""); setSnapshotScope(""); setError(failure instanceof Error ? failure.message : String(failure)); setLoading(false); } });
    return () => {
      active = false;
    };
  }, [organizationId, refresh, scope, ready]);
  useTableInvalidations(tableScope === scope ? tableIds : [], organizationId || null, () => setRefresh((value) => value + 1), () => { setCounts({}); setTableIds([]); setTableScope(""); setSnapshotScope(""); setLoading(false); setError(""); });
  return { counts, loading, error, hasSnapshot: snapshotScope === scope, retry: () => setRefresh((value) => value + 1) };
}

type SidebarAssetType = { id: string; name: string; count: number };

/** Asset types plus their enabled record counts, counted the same way as the core entries. */
function useAssetTypes(organizationId: string, ready = true) {
  const [types, setTypes] = useState<SidebarAssetType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [tableIds, setTableIds] = useState<string[]>([]);
  const [tableScope, setTableScope] = useState("");
  const [snapshotScope, setSnapshotScope] = useState("");
  const scope = `asset-types:${organizationId}`;
  useEffect(() => { setTypes([]); setTableIds([]); setTableScope(""); setSnapshotScope(""); setLoading(true); setError(""); }, [scope]);
  useEffect(() => {
    let active = true;
    let tableId: string | null = null;
    if (!ready) return;
    setLoading(true); setError("");
    loadGlobalAssetTypeGroups(tables.query as TableQuery, organizationId, {
      isCurrent: () => active,
      onTableResolved: (id) => { tableId = id; },
    }).then(async (groups) => {
      if (!active || groups === null) return;
      const counts = await loadAssetTypeCounts(tables.query as TableQuery, groups, organizationId, { isCurrent: () => active });
      if (!active) return;
      setTableIds([...new Set([...(tableId ? [tableId] : []), ...counts.tableIds])]);
      setTableScope(scope);
      setSnapshotScope(scope);
      setTypes(groups.map((group) => ({ id: group.id, name: group.name, count: counts.counts[group.id] ?? 0 })));
      setLoading(false);
    }).catch((failure: unknown) => {
      if (active) { setTypes([]); setTableIds([]); setTableScope(""); setSnapshotScope(""); setError(failure instanceof Error ? failure.message : String(failure)); setLoading(false); }
    });
    return () => { active = false; };
  }, [organizationId, refresh, scope, ready]);
  useTableInvalidations(tableScope === scope ? tableIds : [], organizationId || null, () => setRefresh((value) => value + 1), () => { setTypes([]); setTableIds([]); setTableScope(""); setSnapshotScope(""); setLoading(false); setError(""); });
  return { types, loading, error, hasSnapshot: snapshotScope === scope, retry: () => setRefresh((value) => value + 1) };
}

function NavItem({
  name,
  href,
  icon: Icon,
  count,
  onClick,
  isCollapsed,
  isCurrent,
}: {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  count?: number;
  onClick?: () => void;
  isCollapsed?: boolean;
  isCurrent?: boolean;
}) {
  const { pathname, search } = useLocation();
  const active = isCurrent ?? (href.includes("?") ? `${pathname}${search}` === href : pathname === href || (href !== "/" && !/^\/org\/[^/]+$/.test(href) && pathname.startsWith(`${href}/`)));
  const linkContent = (
    <Link
      to={href}
      data-sidebar-nav-item
      data-active={active || undefined}
      aria-current={active ? "page" : undefined}
      aria-label={name}
      onClick={onClick}
      className={cn(
        "flex items-center rounded-md text-sm font-medium transition-colors",
        isCollapsed ? "justify-center px-2 py-2" : "justify-between gap-3 px-3 py-2",
        active
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
      )}
    >
      <span className={cn("flex items-center", isCollapsed ? "" : "gap-3")}>
        <Icon className="h-4 w-4" />
        {!isCollapsed && <span>{name}</span>}
      </span>
      {!isCollapsed && count !== undefined && (
        <Badge variant="secondary" className="tabular-nums" title={`${count.toLocaleString()} enabled records`}>
          {count.toLocaleString()}
        </Badge>
      )}
    </Link>
  );

  if (!isCollapsed) return linkContent;
  return (
    <Tooltip delayDuration={0}>
      <TooltipTrigger asChild>{linkContent}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        <span className="flex items-center gap-2">
          <span>{name}</span>
          {count !== undefined && (
            <Badge variant="secondary" className="tabular-nums text-xs">
              {count.toLocaleString()} enabled
            </Badge>
          )}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

function NavSection({
  title,
  children,
  isCollapsed,
  count,
}: {
  title: string;
  children: React.ReactNode;
  isCollapsed?: boolean;
  count?: number;
}) {
  const [isOpen, setIsOpen] = useState(true);
  if (isCollapsed) return <div className="space-y-0.5">{children}</div>;
  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger data-sidebar-section className="flex items-center justify-between w-full text-xs font-semibold uppercase hover:text-sidebar-foreground transition-colors">
        <span className="flex items-center gap-2">
          <span>{title}</span>
          {count !== undefined && <Badge variant="secondary" className="tabular-nums" title={`${count.toLocaleString()} enabled records`}>{count.toLocaleString()}</Badge>}
        </span>
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-200", isOpen ? "rotate-0" : "-rotate-90")} />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-0.5 mt-1">{children}</CollapsibleContent>
    </Collapsible>
  );
}


export function Sidebar({
  isMobileMenuOpen,
  setIsMobileMenuOpen,
  onSearchClick,
}: {
  isMobileMenuOpen: boolean;
  setIsMobileMenuOpen: (open: boolean) => void;
  onSearchClick: () => void;
}) {
  const { organizationId, settled } = useDocsOrganizations();
  const { pathname, search } = useLocation();
  const catalogKind = new URLSearchParams(search).get("type");
  const documentCatalog = /^(?:\/org\/[^/]+)?\/browse$/.test(pathname) && (!isCatalogKind(catalogKind) || catalogKind === "documents");
  const documentWorkspace = Boolean(organizationId) && (documentCatalog || /^(?:\/org\/[^/]+)?\/documents(?:\/|$)/.test(pathname));
  const { isCollapsed: desktopCollapsed, toggle } = useSidebarCollapse(documentWorkspace);
  const [isMobile, setIsMobile] = useState(() => typeof window.matchMedia === "function" ? !window.matchMedia("(min-width: 1024px)").matches : false);
  const isCollapsed = desktopCollapsed && !isMobile;
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(min-width: 1024px)");
    const update = () => { setIsMobile(!media.matches); if (media.matches) setIsMobileMenuOpen(false); };
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [setIsMobileMenuOpen]);
  const href = (kind: string) => organizationId ? `/org/${organizationId}/${kind === "flexible-assets" ? "assets" : kind}` : `/global/${kind}`;
  const { counts, hasSnapshot: hasCountsSnapshot, error: countsError, retry: retryCounts } = useCoreCounts(organizationId, settled);
  const { types, hasSnapshot: hasTypesSnapshot, error: typesError, retry: retryTypes } = useAssetTypes(organizationId, settled);
  const closeMobileMenu = () => setIsMobileMenuOpen(false);
  const access = useMyAccess(organizationId);
  const visibleTypes = types.filter((item) => canSeeType(access, "flexible-assets", item.id));
  const customAssetCount = hasTypesSnapshot && !typesError ? visibleTypes.reduce((sum, item) => sum + item.count, 0) : undefined;
  const loading = (!hasCountsSnapshot && !countsError) || (!hasTypesSnapshot && !typesError);

  const navigation = (
      <aside
        className={cn(
          "docs-shell__sidebar",
          isMobile
            ? "docs-shell__sidebar--dialog"
            : undefined,
        )}
        data-collapsed={isCollapsed || undefined}
      >
        <div className="docs-shell__rail-top">
          <NavLink to="/" className="docs-shell__rail-brand" aria-label="Bifrost Docs home" onClick={closeMobileMenu}>
            <BifrostSignature product="Docs" />
          </NavLink>
          <div className="docs-shell__rail-controls" aria-label="Catalog tools">
            <Button variant="ghost" className="docs-shell__rail-control" onClick={() => { closeMobileMenu(); onSearchClick(); }} aria-label="Search catalog">
              <Search aria-hidden="true" />
              {!isCollapsed && <span>Search catalog</span>}
            </Button>
            <RecentDropdown collapsed={isCollapsed} onNavigate={closeMobileMenu} />
          </div>
        </div>
        <div className="docs-shell__rail-actions">
          <Button variant="ghost" size="icon" className="docs-shell__rail-close lg:hidden" onClick={closeMobileMenu} aria-label="Close navigation">
            <X className="h-5 w-5" />
          </Button>
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="docs-shell__rail-toggle hidden lg:flex" onClick={toggle} aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!isCollapsed}>
                {isCollapsed ? <PanelLeft className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>{isCollapsed ? "Expand sidebar" : "Collapse sidebar"}</TooltipContent>
          </Tooltip>
        </div>
        <nav className="docs-shell__sidebar-nav" aria-label="Documentation navigation" aria-busy={loading}>
          {(
            <div className="space-y-6">
              {countsError && <BfAlert tone="danger" title="Navigation counts could not load">{countsError}<div className="mt-2"><BfButton variant="secondary" onClick={retryCounts}>Retry</BfButton></div></BfAlert>}
              <NavItem name="Home" href={organizationId ? `/org/${organizationId}` : "/"} icon={Home} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
              <NavSection title="Core" isCollapsed={isCollapsed}>
                {canSeeType(access, "passwords") && <NavItem name="Passwords" href={href("passwords")} icon={KeyRound} count={counts.passwords} onClick={closeMobileMenu} isCollapsed={isCollapsed} />}
                {canSeeType(access, "locations") && <NavItem name="Locations" href={href("locations")} icon={MapPin} count={counts.locations} onClick={closeMobileMenu} isCollapsed={isCollapsed} />}
                {canSeeType(access, "documents") && <NavItem name="Documents" href={href("documents")} icon={FileText} count={counts.documents} onClick={closeMobileMenu} isCollapsed={isCollapsed} isCurrent={documentCatalog || undefined} />}
                {canSeeType(access, "configurations") && <NavItem name="Configurations" href={href("configurations")} icon={Server} count={counts.configurations} onClick={closeMobileMenu} isCollapsed={isCollapsed} />}
                {canSeeType(access, "domains") && <NavItem name="Domains" href={href("domains")} icon={Globe} count={counts.domains} onClick={closeMobileMenu} isCollapsed={isCollapsed} />}
                {canSeeType(access, "ssl-certificates") && <NavItem name="SSL certificates" href={href("ssl-certificates")} icon={ShieldCheck} count={counts["ssl-certificates"]} onClick={closeMobileMenu} isCollapsed={isCollapsed} />}
                <NavItem name="Audit Trail" href={organizationId ? `/org/${organizationId}/audit-trail` : "/global/audit-trail"} icon={ScrollText} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
                <NavItem name="Runbook" href="/runbook" icon={Printer} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
              </NavSection>
              <NavSection title="Custom Assets" isCollapsed={isCollapsed} count={customAssetCount}>
                {typesError ? (
                  !isCollapsed && <BfAlert tone="danger" title="Custom asset types could not load">{typesError}<div className="mt-2"><BfButton variant="secondary" onClick={retryTypes}>Retry</BfButton></div></BfAlert>
                ) : !hasTypesSnapshot ? (
                  !isCollapsed && <div className="space-y-2 px-3 py-1" aria-label="Loading custom asset types">{[0, 1, 2, 3].map(key => <div key={key} className="h-4 rounded bg-[var(--bf-cool)]" style={{ width: `${60 + key * 8}%` }} />)}</div>
                ) : isCollapsed ? (
                  <NavItem name="Custom assets" href={organizationId ? `/org/${organizationId}/assets` : "/global/flexible-assets"} icon={Layers} count={customAssetCount} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
                ) : visibleTypes.length === 0 ? (
                  !isCollapsed && <div className="px-3 py-2 text-sm text-muted-foreground">No custom asset types</div>
                ) : (
                  visibleTypes.map((item) => (
                    <NavItem key={item.id} name={item.name} href={organizationId ? `/org/${organizationId}/assets/${item.id}` : `/global/assets/${item.id}`} icon={Layers} count={item.count} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
                  ))
                )}
              </NavSection>
            </div>
          )}
        </nav>
      </aside>
  );
  if (isMobile) return <TooltipProvider><Dialog open={isMobileMenuOpen} onOpenChange={setIsMobileMenuOpen}><DialogContent showCloseButton={false} aria-describedby={undefined} className="left-0 top-0 h-full max-h-none w-64 max-w-[calc(100vw-3rem)] translate-x-0 translate-y-0 gap-0 p-0"><DialogTitle className="sr-only">Documentation navigation</DialogTitle>{navigation}</DialogContent></Dialog></TooltipProvider>;
  return <TooltipProvider>{navigation}</TooltipProvider>;
}

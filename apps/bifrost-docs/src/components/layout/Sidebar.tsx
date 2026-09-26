import { useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import {
  FileText,
  History,
  Home,
  KeyRound,
  Layers,
  MapPin,
  PanelLeft,
  PanelLeftClose,
  Server,
  X,
} from "lucide-react";
import { tables } from "bifrost";
import { cn } from "@/lib/ds-utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useSidebarCollapse } from "./useSidebarCollapse";
import { ChevronDown } from "lucide-react";

type SidebarCounts = Record<string, number>;

const CORE_TABLES: Array<{ kind: string; table: string }> = [
  { kind: "passwords", table: "docs-passwords" },
  { kind: "locations", table: "docs-locations" },
  { kind: "documents", table: "docs-documents" },
  { kind: "configurations", table: "docs-configurations" },
];

function useCoreCounts() {
  const [counts, setCounts] = useState<SidebarCounts>({});
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    Promise.all(
      CORE_TABLES.map(async ({ kind, table }) => {
        try {
          const result = await tables.query(table, { limit: 1 });
          return [kind, Number(result.total) || 0] as const;
        } catch {
          return [kind, 0] as const;
        }
      }),
    ).then((entries) => {
      if (active) {
        setCounts(Object.fromEntries(entries));
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);
  return { counts, loading };
}

function useAssetTypes() {
  const [types, setTypes] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    tables
      .query("docs-flexible-asset-types", { limit: 100, order_by: "name", order_dir: "asc" })
      .then((result) => {
        if (!active) return;
        setTypes(
          (Array.isArray(result.documents) ? result.documents : []).map((doc) => ({
            id: doc.id,
            name: typeof doc.data?.name === "string" && doc.data.name ? doc.data.name : doc.id,
          })),
        );
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  return { types, loading };
}

function NavItem({
  name,
  href,
  icon: Icon,
  count,
  onClick,
  isCollapsed,
}: {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  count?: number;
  onClick?: () => void;
  isCollapsed?: boolean;
}) {
  const linkContent = (
    <NavLink
      to={href}
      onClick={onClick}
      className={({ isActive }) =>
        cn(
          "flex items-center rounded-md text-sm font-medium transition-colors",
          isCollapsed ? "justify-center px-2 py-2" : "justify-between gap-3 px-3 py-2",
          isActive
            ? "bg-sidebar-accent text-sidebar-accent-foreground"
            : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        )
      }
    >
      <span className={cn("flex items-center", isCollapsed ? "" : "gap-3")}>
        <Icon className="h-4 w-4" />
        {!isCollapsed && <span>{name}</span>}
      </span>
      {!isCollapsed && count !== undefined && (
        <Badge variant="secondary" className="tabular-nums">
          {count.toLocaleString()}
        </Badge>
      )}
    </NavLink>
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
              {count.toLocaleString()}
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
}: {
  title: string;
  children: React.ReactNode;
  isCollapsed?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(true);
  if (isCollapsed) return <div className="space-y-0.5">{children}</div>;
  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger className="flex items-center justify-between w-full px-3 py-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider hover:text-sidebar-foreground transition-colors">
        <span>{title}</span>
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-200", isOpen ? "rotate-0" : "-rotate-90")} />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-0.5 mt-1">{children}</CollapsibleContent>
    </Collapsible>
  );
}

function SidebarSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-9 w-full rounded-md" />
      <div className="space-y-2">
        <Skeleton className="h-5 w-16" />
        <Skeleton className="h-9 w-full rounded-md" />
        <Skeleton className="h-9 w-full rounded-md" />
        <Skeleton className="h-9 w-full rounded-md" />
        <Skeleton className="h-9 w-full rounded-md" />
      </div>
    </div>
  );
}

export function Sidebar({
  isMobileMenuOpen,
  setIsMobileMenuOpen,
  isAdmin,
}: {
  isMobileMenuOpen: boolean;
  setIsMobileMenuOpen: (open: boolean) => void;
  isAdmin: boolean;
}) {
  const { isCollapsed, toggle } = useSidebarCollapse();
  const { counts, loading: countsLoading } = useCoreCounts();
  const { types, loading: typesLoading } = useAssetTypes();
  const closeMobileMenu = () => setIsMobileMenuOpen(false);
  const loading = countsLoading || typesLoading;

  return (
    <TooltipProvider>
      {isMobileMenuOpen && (
        <div className="fixed inset-0 bg-black/50 z-40 lg:hidden" onClick={closeMobileMenu} />
      )}
      <aside
        className={cn(
          "fixed lg:static inset-y-0 left-0 z-50 bg-sidebar border-r border-sidebar-border flex flex-col transition-all duration-300 lg:translate-x-0",
          isMobileMenuOpen ? "translate-x-0 w-64" : "-translate-x-full w-64",
          isCollapsed ? "lg:w-16" : "lg:w-64",
        )}
      >
        <div className={cn("h-16 flex items-center border-b border-sidebar-border", isCollapsed ? "justify-center px-2" : "justify-between px-4")}>
          {!isCollapsed && (
            <NavLink to="/" className="flex items-center gap-2 text-sm font-semibold text-sidebar-foreground">
              Bifrost Docs
            </NavLink>
          )}
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={closeMobileMenu} aria-label="Close navigation">
            <X className="h-5 w-5" />
          </Button>
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" className="hidden lg:flex h-8 w-8" onClick={toggle} aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!isCollapsed}>
                {isCollapsed ? <PanelLeft className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>{isCollapsed ? "Expand sidebar" : "Collapse sidebar"}</TooltipContent>
          </Tooltip>
        </div>
        <nav className={cn("flex-1 overflow-y-auto", isCollapsed ? "p-2" : "p-4")}>
          {loading ? (
            <SidebarSkeleton />
          ) : (
            <div className="space-y-6">
              <NavItem name="Home" href="/" icon={Home} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
              <NavSection title="Core" isCollapsed={isCollapsed}>
                <NavItem name="Passwords" href="/browse?type=passwords" icon={KeyRound} count={counts.passwords} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
                <NavItem name="Locations" href="/browse?type=locations" icon={MapPin} count={counts.locations} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
                <NavItem name="Documents" href="/browse?type=documents" icon={FileText} count={counts.documents} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
                <NavItem name="Configurations" href="/browse?type=configurations" icon={Server} count={counts.configurations} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
                <NavItem name="Audit Trail" href="/audit-trail" icon={History} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
              </NavSection>
              {isAdmin && (
                <NavSection title="Administration" isCollapsed={isCollapsed}>
                  <NavItem name="Data operations" href="/migration" icon={History} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
                  <NavItem name="Configuration taxonomy" href="/configuration-taxonomy" icon={Server} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
                  <NavItem name="Settings" href="/settings" icon={Layers} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
                </NavSection>
              )}
              <NavSection title="Custom Assets" isCollapsed={isCollapsed}>
                {types.length === 0 ? (
                  !isCollapsed && <div className="px-3 py-2 text-sm text-muted-foreground">No custom asset types</div>
                ) : (
                  types.map((item) => (
                    <NavItem key={item.id} name={item.name} href="/browse?type=flexible-assets" icon={Layers} onClick={closeMobileMenu} isCollapsed={isCollapsed} />
                  ))
                )}
              </NavSection>
            </div>
          )}
        </nav>
      </aside>
    </TooltipProvider>
  );
}

import { useEffect, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { Menu, Search } from "lucide-react";
import { cn } from "@/lib/ds-utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { OrgSelector } from "./OrgSelector";
import { RecentDropdown } from "./RecentDropdown";

const SEARCH_KINDS = [
  { kind: "documents", label: "Documents" },
  { kind: "passwords", label: "Passwords" },
  { kind: "configurations", label: "Configurations" },
  { kind: "locations", label: "Locations" },
  { kind: "flexible-assets", label: "Assets" },
] as const;

function SearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<string>("documents");

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const params = new URLSearchParams({ type: kind });
    if (query.trim()) params.set("q", query.trim());
    navigate(`/browse?${params.toString()}`);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Search the catalog</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Record type">
            {SEARCH_KINDS.map((item) => (
              <Button
                key={item.kind}
                type="button"
                variant={kind === item.kind ? "default" : "outline"}
                size="sm"
                onClick={() => setKind(item.kind)}
              >
                {item.label}
              </Button>
            ))}
          </div>
          <Input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by name..."
            aria-label="Search query"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">Search</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function Header({
  onMobileMenuToggle,
  showMobileToggle,
}: {
  onMobileMenuToggle: () => void;
  showMobileToggle: boolean;
}) {
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <header className="h-16 border-b border-border bg-background flex items-center justify-between px-4 lg:px-6 shrink-0">
      <div className="flex items-center gap-4 min-w-0">
        {showMobileToggle && (
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={onMobileMenuToggle} aria-label="Open navigation">
            <Menu className="h-5 w-5" />
          </Button>
        )}
        <OrgSelector />
        <nav className="hidden md:flex items-center gap-1 ml-4" aria-label="Primary">
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              cn(
                "px-3 py-2 text-sm font-medium rounded-md transition-colors",
                isActive ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground hover:bg-muted",
              )
            }
          >
            Dashboard
          </NavLink>
        </nav>
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          className="hidden sm:flex items-center gap-2 text-muted-foreground hover:text-foreground"
          onClick={() => setSearchOpen(true)}
        >
          <Search className="h-4 w-4" />
          <span>Search...</span>
          <kbd className="pointer-events-none ml-2 inline-flex h-5 select-none items-center gap-1 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground">
            <span className="text-xs">⌘</span>K
          </kbd>
        </Button>
        <Button variant="ghost" size="icon" className="sm:hidden" onClick={() => setSearchOpen(true)} aria-label="Search">
          <Search className="h-5 w-5" />
        </Button>
        <RecentDropdown />
      </div>
      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
    </header>
  );
}

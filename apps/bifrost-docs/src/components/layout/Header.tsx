import { BifrostHeader } from "bifrost";
import { Menu, ShieldCheck } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ds-utils";
import { SearchDialog } from "./SearchDialog";
import { OrgSelector } from "./OrgSelector";
import { ADMINISTRATION_PATH, ADMINISTRATION_SECTIONS } from "@/pages/AdministrationPage";

const administrationPaths = [ADMINISTRATION_PATH, ...ADMINISTRATION_SECTIONS.map((section) => section.href)];

export function Header({
  isAdmin = false,
  onMobileMenuToggle,
  searchOpen,
  onSearchOpenChange,
}: {
  /** Same gate the sidebar's Administration section used: Docs administrators and platform admins. */
  isAdmin?: boolean;
  onMobileMenuToggle: () => void;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
}) {
  const { pathname } = useLocation();
  const administrationCurrent = administrationPaths.some((path) => pathname === path || pathname.startsWith(`${path}/`));
  return (
    <>
      <BifrostHeader
        className="docs-shell__header"
        title="Docs"
        logo={null}
        action={(
          <div className="docs-shell__header-action">
            <Button variant="ghost" size="icon" className="docs-shell__menu-button" onClick={onMobileMenuToggle} aria-label="Open navigation">
              <Menu className="h-5 w-5" />
            </Button>
            {isAdmin && (
              <Link
                to={ADMINISTRATION_PATH}
                className={cn("docs-shell__header-link", administrationCurrent && "is-current")}
                aria-current={administrationCurrent ? "page" : undefined}
                title="Administration"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>Administration</span>
              </Link>
            )}
            <OrgSelector />
          </div>
        )}
      />
      <SearchDialog open={searchOpen} onOpenChange={onSearchOpenChange} />
    </>
  );
}

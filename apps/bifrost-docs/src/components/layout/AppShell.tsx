import { useState } from "react";
import { Header } from "./Header";
import { Sidebar } from "./Sidebar";
import { DocsOrganizationsProvider, type DocsOrganizationViewer } from "./useDocsOrganizations";

export function AppShell({ children, isAdmin, viewer }: { children: React.ReactNode; isAdmin: boolean; viewer?: DocsOrganizationViewer | null }) {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  return (
    <DocsOrganizationsProvider viewer={viewer}><div className="h-full min-h-0 flex bg-background overflow-hidden">
      <Sidebar isMobileMenuOpen={isMobileMenuOpen} setIsMobileMenuOpen={setIsMobileMenuOpen} isAdmin={isAdmin} />
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        <Header onMobileMenuToggle={() => setIsMobileMenuOpen(true)} showMobileToggle />
        <main className="flex-1 overflow-auto p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div></DocsOrganizationsProvider>
  );
}

import { Link } from "react-router-dom";
import { ChevronRight, DatabaseZap, FileArchive, Printer, ScrollText, Settings as SettingsIcon, Tags } from "lucide-react";
import "./AdministrationPage.css";

export const ADMINISTRATION_PATH = "/administration";

/** Administrative and operational tools; the sidebar is reserved for documentation content. */
export const ADMINISTRATION_SECTIONS = [
  { name: "Data operations", href: "/migration", icon: DatabaseZap, description: "Run and monitor IT Glue migrations, recover exports, and review reconciliation findings." },
  { name: "Exports", href: "/exports", icon: FileArchive, description: "Export one or more organizations as a zip of CSV files, document HTML, attachments, and a manifest." },
  { name: "Runbooks", href: "/runbook", icon: Printer, description: "Generate a print-ready runbook file for one or more organizations." },
  { name: "Audit trail", href: "/global/audit-trail", icon: ScrollText, description: "Who viewed, changed, revealed, or exported documentation, across every organization." },
  { name: "Configuration types & statuses", href: "/settings/configuration-types", icon: Tags, description: "Manage the configuration types and statuses used to classify devices." },
  { name: "Settings", href: "/settings", icon: SettingsIcon, description: "Access, IT Glue links, custom asset types, knowledge, and backup and recovery." },
] as const;

export function AdministrationPage() {
  return <div className="docs-page administration-page">
    <section className="page-heading"><div><p className="section-kicker">Administrator area</p><h1>Administration</h1><p>Operational and configuration tools for Bifrost Docs administrators.</p></div></section>
    <nav aria-label="Administration sections">
      <ul className="administration-page__list">
        {ADMINISTRATION_SECTIONS.map(({ name, href, icon: Icon, description }) => <li key={href}>
          <Link to={href} className="administration-page__item">
            <span className="administration-page__icon" aria-hidden="true"><Icon size={18} /></span>
            <span className="administration-page__copy"><strong>{name}</strong><small>{description}</small></span>
            <ChevronRight size={16} aria-hidden="true" className="administration-page__chevron" />
          </Link>
        </li>)}
      </ul>
    </nav>
  </div>;
}

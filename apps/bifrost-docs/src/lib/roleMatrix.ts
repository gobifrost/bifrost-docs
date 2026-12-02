/**
 * What each Docs role can do. One source for Settings → Access and docs/ROLES.md
 * (a test keeps the markdown in sync). Mirrors the server checks in
 * modules/docs_access.py, functions/*.py and the .bifrost table/file policies;
 * change those first, then this.
 */

export type RoleColumn = { id: string; audience: "Customer" | "Provider"; role: "Reader" | "Editor" | "Administrator" };

export const ROLE_COLUMNS: RoleColumn[] = [
  { id: "cr", audience: "Customer", role: "Reader" },
  { id: "ce", audience: "Customer", role: "Editor" },
  { id: "ca", audience: "Customer", role: "Administrator" },
  { id: "pr", audience: "Provider", role: "Reader" },
  { id: "pe", audience: "Provider", role: "Editor" },
  { id: "pa", audience: "Provider", role: "Administrator" },
];

/** true = allowed, false = not allowed, string = allowed with that limit. */
export type RoleCell = boolean | string;
export type RoleRow = { group: string; action: string; cells: [RoleCell, RoleCell, RoleCell, RoleCell, RoleCell, RoleCell] };

const ALL: RoleRow["cells"] = [true, true, true, true, true, true];
const EDITORS: RoleRow["cells"] = [false, true, true, false, true, true];
const ADMINS: RoleRow["cells"] = [false, false, true, false, false, true];
const PROVIDER_ADMIN: RoleRow["cells"] = [false, false, false, false, false, true];

export const ROLE_ROWS: RoleRow[] = [
  { group: "Records", action: "Browse and search records", cells: ALL },
  { group: "Records", action: "See restricted records", cells: ADMINS },
  { group: "Records", action: "Create and edit records, attachments and related items", cells: EDITORS },
  { group: "Records", action: "Edit restricted records", cells: ADMINS },
  { group: "Records", action: "Check a domain or certificate now", cells: EDITORS },
  { group: "Records", action: "View history (earlier versions)", cells: ALL },
  { group: "Records", action: "Restore an earlier version", cells: EDITORS },
  { group: "Passwords", action: "Reveal and copy passwords and one-time codes", cells: ALL },
  { group: "Passwords", action: "Change password values", cells: EDITORS },
  { group: "Documents", action: "Create and edit drafts", cells: EDITORS },
  { group: "Documents", action: "Delete documents", cells: EDITORS },
  { group: "Documents", action: "Publish drafts", cells: EDITORS },
  { group: "Documents", action: "Archive or restore documents in bulk", cells: EDITORS },
  { group: "Exports", action: "Print a runbook (no password values)", cells: ALL },
  { group: "Exports", action: "See other people's runbooks", cells: ADMINS },
  { group: "Exports", action: "Export data, including password values", cells: ADMINS },
  { group: "Administration", action: "Read the audit trail", cells: ADMINS },
  { group: "Administration", action: "Manage custom asset types", cells: PROVIDER_ADMIN },
  { group: "Administration", action: "Run site checks for every record", cells: [false, false, "Own organization", false, false, true] },
  { group: "Administration", action: "Grant customer record-type access", cells: PROVIDER_ADMIN },
  { group: "Administration", action: "Limit staff to record types or organizations", cells: PROVIDER_ADMIN },
  { group: "Administration", action: "Change settings and configuration types", cells: PROVIDER_ADMIN },
  { group: "Administration", action: "Publish dashboard tiles", cells: PROVIDER_ADMIN },
  { group: "Administration", action: "Run the IT Glue migration and OTP-seed import", cells: PROVIDER_ADMIN },
];

export const ROLE_NOTES = [
  "Customer users act only in their own organization and only on the record types granted to them in Settings → Access. Passwords need the Passwords grant.",
  "Provider users work across every organization and record type, unless an Administrator limits them in Settings → Staff access. Administrators are never limited.",
  "Restricted records, and their files, are visible only to Administrators; the same goes for editing or publishing them.",
  "Customer Administrators see only Exports, Runbooks and their organization's audit trail on the Administration page. Settings, access, taxonomy, custom asset types and migration are provider-only.",
  "Platform administrators can do everything.",
  "Reveals, edits, restores, password changes, exports and access changes are recorded in the audit trail. Password history never shows old values.",
];

function markdownCell(cell: RoleCell): string {
  return cell === true ? "✓" : cell === false ? "—" : cell;
}

/** The body of docs/ROLES.md. */
export function roleMatrixMarkdown(): string {
  const header = `| Action | ${ROLE_COLUMNS.map((column) => `${column.audience} ${column.role}`).join(" | ")} |`;
  const divider = `| --- | ${ROLE_COLUMNS.map(() => ":---:").join(" | ")} |`;
  const lines = ["# Roles and permissions", "", "Generated from `apps/bifrost-docs/src/lib/roleMatrix.ts`. The same table is in Settings → Access.", ""];
  const groups = [...new Set(ROLE_ROWS.map((row) => row.group))];
  for (const group of groups) {
    lines.push(`## ${group}`, "", header, divider);
    for (const row of ROLE_ROWS.filter((candidate) => candidate.group === group)) {
      lines.push(`| ${row.action} | ${row.cells.map(markdownCell).join(" | ")} |`);
    }
    lines.push("");
  }
  lines.push("## Notes", "", ...ROLE_NOTES.map((note) => `- ${note}`), "");
  return lines.join("\n");
}

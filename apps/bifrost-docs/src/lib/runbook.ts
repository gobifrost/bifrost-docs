/**
 * Data for the printable runbook.
 *
 * Every read goes through the caller's own table session (src/lib/data.ts), so
 * the table policies decide what each organization returns: provider vs.
 * customer scope, the docs_allowed_types grants, and restricted rows only for
 * Docs Administrators. Password rows are reduced to metadata here; no secret
 * column or reveal workflow is ever touched.
 */
import { queryAllPages, type TableDocument, type TableQuery } from "./table-query";
import { safeAssetFields, displayAssetValue, type AssetField } from "@/components/AssetFields";

export type RunbookSectionKind = "documents" | "configurations" | "locations" | "passwords" | "domains" | "ssl-certificates" | "flexible-assets";

export const RUNBOOK_SECTIONS: Array<{ kind: RunbookSectionKind; label: string; table: string; optional?: boolean; description: string }> = [
  { kind: "documents", label: "Documents", table: "docs-documents", description: "Full document bodies, including images, grouped by folder." },
  { kind: "configurations", label: "Configurations", table: "docs-configurations", description: "Devices with type, status, network, and warranty details." },
  { kind: "locations", label: "Locations", table: "docs-locations", description: "Addresses and phone numbers." },
  { kind: "passwords", label: "Passwords (metadata only)", table: "docs-passwords", description: "Names, usernames, and URLs. Values are always masked." },
  { kind: "domains", label: "Domains", table: "docs-domains", optional: true, description: "Registrars and expiry dates." },
  { kind: "ssl-certificates", label: "SSL certificates", table: "docs-ssl-certificates", optional: true, description: "Hosts, issuers, and validity." },
  { kind: "flexible-assets", label: "Custom assets", table: "docs-flexible-assets", description: "Custom asset records grouped by type." },
];

export const MASKED_SECRET = "••••••••";

export type RunbookField = { label: string; value: string; html?: boolean };
export type RunbookRecord = { id: string; name: string; fields: RunbookField[] };
export type RunbookDocument = { id: string; name: string; content: string; folderPath: string };
export type RunbookGroup = { title: string; records: RunbookRecord[] };
export type RunbookOrganization = {
  id: string;
  name: string;
  documents: RunbookDocument[];
  groups: Partial<Record<Exclude<RunbookSectionKind, "documents">, RunbookGroup[]>>;
  /** Sections the caller asked for but could not read (missing table, denied, or failed). */
  unavailable: Array<{ kind: RunbookSectionKind; reason: string }>;
};

export type RunbookSelection = {
  organizations: Array<{ id: string; name: string }>;
  sections: RunbookSectionKind[];
  /** `${organizationId}:${folderId}`; empty means every folder. `${organizationId}:` is unfiled. */
  folderKeys: string[];
  /** `${organizationId}:${assetTypeId}`; empty means every type. */
  assetTypeKeys: string[];
};

const text = (value: unknown) => typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
const data = (row: TableDocument) => row.data ?? {};
const byName = (left: { name: string }, right: { name: string }) => left.name.localeCompare(right.name, undefined, { sensitivity: "base", numeric: true });

function dateText(value: unknown) {
  const raw = text(value);
  if (!raw) return "";
  const date = new Date(raw);
  return Number.isNaN(date.valueOf()) ? raw : new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" }).format(date);
}

function fields(entries: Array<[string, unknown, ("date" | "html")?]>): RunbookField[] {
  return entries.flatMap(([label, value, kind]) => {
    const shown = kind === "date" ? dateText(value) : text(value);
    return shown ? [{ label, value: shown, ...(kind === "html" ? { html: true } : {}) }] : [];
  });
}

/** Password metadata only: the value is always the mask, whatever the row holds. */
export function passwordRecord(row: TableDocument): RunbookRecord {
  const value = data(row);
  return {
    id: row.id,
    name: text(value.name) || "Untitled password",
    fields: [
      ...fields([["Username", value.username], ["URL", value.url], ["Category", value.category_name]]),
      { label: "Password", value: value.has_password === false ? "Not set" : MASKED_SECRET },
      ...(value.has_totp === true ? [{ label: "One-time password", value: "Configured" }] : []),
    ],
  };
}

export function configurationRecord(row: TableDocument): RunbookRecord {
  const value = data(row);
  const ips = [...new Set([text(value.primary_ip), text(value.ip_address)].filter(Boolean))].join(", ");
  return {
    id: row.id,
    name: text(value.name) || "Untitled configuration",
    fields: fields([
      ["Hostname", value.hostname], ["Type", value.configuration_type_name], ["Status", value.configuration_status_name],
      ["Manufacturer", value.manufacturer_name], ["Model", value.model_name], ["Serial number", value.serial_number],
      ["Asset tag", value.asset_tag], ["IP address", ips], ["MAC address", value.mac_address],
      ["Installed", value.installed_at, "date"], ["Warranty expires", value.warranty_expires_at, "date"], ["Notes", value.notes, "html"],
    ]),
  };
}

export function locationRecord(row: TableDocument): RunbookRecord {
  const value = data(row);
  const address = [text(value.address_1), text(value.address_2), [text(value.city), text(value.region), text(value.postal_code)].filter(Boolean).join(", "), text(value.country)].filter(Boolean).join("\n");
  return { id: row.id, name: text(value.name) || "Untitled location", fields: fields([["Address", address], ["Phone", value.phone], ["Notes", value.notes, "html"]]) };
}

export function domainRecord(row: TableDocument): RunbookRecord {
  const value = data(row);
  return { id: row.id, name: text(value.name) || "Untitled domain", fields: fields([["Registrar", value.registrar_name], ["Expires", value.expires_on, "date"], ["Notes", value.notes, "html"]]) };
}

export function certificateRecord(row: TableDocument): RunbookRecord {
  const value = data(row);
  return {
    id: row.id,
    name: text(value.name) || "Untitled certificate",
    fields: fields([["Host", value.host], ["Issued by", value.issued_by || value.issuer_organization], ["Signature algorithm", value.signature_algorithm], ["Valid until", value.valid_until, "date"], ["Notes", value.notes, "html"]]),
  };
}

export function assetRecord(row: TableDocument, assetFields: AssetField[]): RunbookRecord {
  const value = data(row);
  const traits = value.traits && typeof value.traits === "object" ? value.traits as Record<string, unknown> : {};
  return {
    id: row.id,
    name: text(value.name) || "Untitled asset",
    fields: assetFields.filter((field) => field.type !== "header" && field.type !== "upload").flatMap((field) => {
      const raw = traits[field.key];
      const shown = field.type === "textbox" ? text(raw) : displayAssetValue(field, raw);
      return shown && shown !== "—" ? [{ label: field.name, value: shown, ...(field.type === "textbox" ? { html: true } : {}) }] : [];
    }),
  };
}

function folderPaths(folders: TableDocument[]) {
  const byId = new Map(folders.map((folder) => [folder.id, data(folder)]));
  const path = (id: string, depth = 0): string => {
    const folder = byId.get(id);
    if (!folder || depth > 32) return "";
    const parent = text(folder.parent_id);
    const name = text(folder.name) || "Untitled folder";
    return parent && parent !== id ? [path(parent, depth + 1), name].filter(Boolean).join(" / ") : name;
  };
  return new Map(folders.map((folder) => [folder.id, path(folder.id)]));
}

function reason(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /access denied|permission|forbidden|\b403\b/i.test(message) ? "Your access does not include this section." : /not found|\b404\b|does not exist/i.test(message) ? "This kind of record is not available in this installation." : message || "This section could not load.";
}

/** Folder and asset-type choices for the selected organizations. */
export async function loadRunbookChoices(query: TableQuery, organizations: Array<{ id: string; name: string }>) {
  const folders: Array<{ key: string; label: string }> = [];
  const assetTypes: Array<{ key: string; label: string }> = [];
  await Promise.all(organizations.map(async (organization) => {
    const prefix = organizations.length > 1 ? `${organization.name} · ` : "";
    const [folderRows, typeRows] = await Promise.all([
      queryAllPages(query, "docs-document-folders", { where: { organization_id: organization.id }, order_by: "name", order_dir: "asc" }).catch(() => []),
      queryAllPages(query, "docs-flexible-asset-types", { where: { organization_id: organization.id }, order_by: "name", order_dir: "asc" }).catch(() => []),
    ]);
    const paths = folderPaths(folderRows ?? []);
    folders.push({ key: `${organization.id}:`, label: `${prefix}Unfiled documents` });
    for (const [id, path] of paths) folders.push({ key: `${organization.id}:${id}`, label: `${prefix}${path}` });
    for (const row of typeRows ?? []) assetTypes.push({ key: `${organization.id}:${row.id}`, label: `${prefix}${text(data(row).name) || "Untitled type"}` });
  }));
  folders.sort((left, right) => left.label.localeCompare(right.label));
  assetTypes.sort((left, right) => left.label.localeCompare(right.label));
  return { folders, assetTypes };
}

async function loadOrganization(query: TableQuery, organization: { id: string; name: string }, selection: RunbookSelection, isCurrent: () => boolean): Promise<RunbookOrganization> {
  const result: RunbookOrganization = { id: organization.id, name: organization.name, documents: [], groups: {}, unavailable: [] };
  const where = (extra: Record<string, unknown> = {}) => ({ where: { organization_id: organization.id, ...extra }, order_by: "name", order_dir: "asc" });
  const all = async (table: string, extra?: Record<string, unknown>) => (await queryAllPages(query, table, where(extra), { isCurrent })) ?? [];
  const wantedFolders = selection.folderKeys.filter((key) => key.startsWith(`${organization.id}:`)).map((key) => key.slice(organization.id.length + 1));
  const folderFilterActive = selection.folderKeys.length > 0;
  const wantedTypes = selection.assetTypeKeys.filter((key) => key.startsWith(`${organization.id}:`)).map((key) => key.slice(organization.id.length + 1));
  const typeFilterActive = selection.assetTypeKeys.length > 0;

  for (const section of RUNBOOK_SECTIONS.filter((candidate) => selection.sections.includes(candidate.kind))) {
    try {
      if (section.kind === "documents") {
        if (folderFilterActive && !wantedFolders.length) continue;
        const [rows, folders] = await Promise.all([all(section.table, { archived: { ne: true } }), all("docs-document-folders").catch(() => [])]);
        const paths = folderPaths(folders);
        result.documents = rows
          .filter((row) => !folderFilterActive || wantedFolders.includes(text(data(row).folder_id)))
          .map((row) => ({ id: row.id, name: text(data(row).name) || "Untitled document", content: typeof data(row).content === "string" ? data(row).content as string : "", folderPath: paths.get(text(data(row).folder_id)) ?? "" }))
          .sort((left, right) => left.folderPath.localeCompare(right.folderPath) || byName(left, right));
      } else if (section.kind === "flexible-assets") {
        if (typeFilterActive && !wantedTypes.length) continue;
        const [types, rows] = await Promise.all([all("docs-flexible-asset-types"), all(section.table, { is_enabled: { ne: false } })]);
        result.groups["flexible-assets"] = types
          .filter((type) => !typeFilterActive || wantedTypes.includes(type.id))
          .map((type) => {
            const assetFields = safeAssetFields(data(type).fields);
            return { title: text(data(type).name) || "Untitled type", records: rows.filter((row) => text(data(row).flexible_asset_type_id) === type.id).map((row) => assetRecord(row, assetFields)).sort(byName) };
          })
          .filter((group) => group.records.length > 0);
      } else {
        const extra = section.kind === "configurations" || section.kind === "locations" ? { is_enabled: { ne: false } } : { archived: { ne: true } };
        const rows = await all(section.table, extra);
        const build = { configurations: configurationRecord, locations: locationRecord, passwords: passwordRecord, domains: domainRecord, "ssl-certificates": certificateRecord }[section.kind];
        result.groups[section.kind] = [{ title: section.label, records: rows.map(build).sort(byName) }];
      }
    } catch (error) {
      result.unavailable.push({ kind: section.kind, reason: reason(error) });
    }
  }
  return result;
}

/** Load the selected organizations in order; one organization's failure never hides another's data. */
export async function loadRunbook(query: TableQuery, selection: RunbookSelection, isCurrent: () => boolean = () => true): Promise<RunbookOrganization[]> {
  const loaded: RunbookOrganization[] = [];
  for (const organization of selection.organizations) {
    if (!isCurrent()) break;
    loaded.push(await loadOrganization(query, organization, selection, isCurrent));
  }
  return loaded;
}

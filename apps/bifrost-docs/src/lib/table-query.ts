export type TableDocument = { id: string; data?: Record<string, unknown> };
export type TableQueryResult = { documents?: TableDocument[]; total?: unknown; table_id?: string };
export type TableQuery = (table: string, options: Record<string, unknown>) => Promise<TableQueryResult>;

export type PageQueryOptions = {
  pageSize?: number;
  isCurrent?: () => boolean;
  onTableResolved?: (tableId: string) => void;
};

export type TableCountTarget = {
  key: string;
  table: string;
  where?: Record<string, unknown>;
};
export type TableCountsSnapshot = { counts: Record<string, number>; tableIds: string[] };

function current(options: PageQueryOptions) {
  return options.isCurrent?.() ?? true;
}

/** Fetch every ordered page while guarding stale effects and repeated records. */
export async function queryAllPages(
  query: TableQuery,
  table: string,
  queryOptions: Record<string, unknown>,
  options: PageQueryOptions = {},
): Promise<TableDocument[] | null> {
  const pageSize = options.pageSize ?? 200;
  const rows: TableDocument[] = [];
  const seen = new Set<string>();
  let offset = 0;
  while (current(options)) {
    const result = await query(table, { ...queryOptions, limit: pageSize, offset });
    if (!current(options)) return null;
    if (typeof result.table_id === "string") options.onTableResolved?.(result.table_id);
    const page = Array.isArray(result.documents) ? result.documents : [];
    let added = 0;
    for (const row of page) {
      if (!row || typeof row.id !== "string" || !row.id || seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
      added += 1;
    }
    if (page.length < pageSize) return rows;
    if (added === 0) throw new Error("The complete result set could not be loaded because a page repeated.");
    offset += page.length;
  }
  return null;
}

/** Load exact totals in parallel; callers must surface a failed count rather than inventing zero. */
export async function loadTableCounts(
  query: TableQuery,
  targets: TableCountTarget[],
  sharedWhere?: Record<string, unknown>,
): Promise<Record<string, number>> {
  const entries = await Promise.all(targets.map(async ({ key, table, where }) => {
    const mergedWhere = { ...(sharedWhere ?? {}), ...(where ?? {}) };
    const result = await query(table, {
      limit: 1,
      where: Object.keys(mergedWhere).length ? mergedWhere : undefined,
    });
    const total = Number(result.total);
    if (!Number.isFinite(total) || total < 0) {
      throw new Error(`The ${key} count is unavailable.`);
    }
    return [key, total] as const;
  }));
  return Object.fromEntries(entries);
}

export async function loadTableCountsSnapshot(
  query: TableQuery,
  targets: TableCountTarget[],
  sharedWhere?: Record<string, unknown>,
): Promise<TableCountsSnapshot> {
  const entries = await Promise.all(targets.map(async ({ key, table, where }) => {
    const mergedWhere = { ...(sharedWhere ?? {}), ...(where ?? {}) };
    const result = await query(table, { limit: 1, where: Object.keys(mergedWhere).length ? mergedWhere : undefined }) as TableQueryResult & { table_id?: unknown };
    const total = Number(result.total);
    if (!Number.isFinite(total) || total < 0) throw new Error(`The ${key} count is unavailable.`);
    return { key, total, tableId: typeof result.table_id === "string" ? result.table_id : null };
  }));
  return { counts: Object.fromEntries(entries.map(({ key, total }) => [key, total])), tableIds: entries.flatMap(({ tableId }) => tableId ? [tableId] : []) };
}

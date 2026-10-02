export type RecentRecord = { id: string; kind: string; name: string; organizationId?: string; visitedAt: number };

const STORAGE_KEY = "bifrost-docs-recent";
const MAX_ITEMS = 10;

function readStored(): RecentRecord[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentRecord =>
        !!item && typeof item === "object" &&
        typeof (item as RecentRecord).id === "string" &&
        typeof (item as RecentRecord).kind === "string",
    );
  } catch {
    return [];
  }
}

export function readRecentRecords(): RecentRecord[] {
  return readStored();
}

export function trackRecentRecord(record: Omit<RecentRecord, "visitedAt">) {
  try {
    const next = [
      { ...record, visitedAt: Date.now() },
      ...readStored().filter((item) => !(item.id === record.id && item.kind === record.kind)),
    ].slice(0, MAX_ITEMS);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* persistence is best-effort */
  }
}

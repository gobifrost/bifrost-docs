import { useEffect, useMemo, useState } from "react";
import { FileText, Folder, FolderOpen } from "lucide-react";
import { tables } from "bifrost";
import { cn } from "@/lib/ds-utils";

export type FolderNode = {
  id: string;
  name: string;
  parentId: string;
  children: FolderNode[];
};

function buildTree(rows: Array<{ id: string; name: string; parentId: string }>): FolderNode[] {
  const nodes = new Map<string, FolderNode>();
  for (const row of rows) {
    nodes.set(row.id, { id: row.id, name: row.name, parentId: row.parentId, children: [] });
  }
  const roots: FolderNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    if (parent && parent.id !== node.id) parent.children.push(node);
    else roots.push(node);
  }
  const sortAll = (list: FolderNode[]) => {
    list.sort((a, b) => a.name.localeCompare(b.name));
    for (const node of list) sortAll(node.children);
  };
  sortAll(roots);
  return roots;
}

function FolderItem({
  node,
  depth,
  selectedId,
  onSelect,
}: {
  node: FolderNode;
  depth: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(true);
  const active = selectedId === node.id;
  return (
    <li>
      <div className="flex items-center gap-1" style={{ paddingLeft: depth * 14 }}>
        {node.children.length > 0 && (
          <button
            type="button"
            aria-label={open ? `Collapse ${node.name}` : `Expand ${node.name}`}
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-xs text-muted-foreground hover:text-foreground"
          >
            {open ? "▾" : "▸"}
          </button>
        )}
        <button
          type="button"
          aria-current={active ? "true" : undefined}
          onClick={() => onSelect(node.id)}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors",
            active ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground" : "hover:bg-sidebar-accent",
          )}
        >
          {active || open ? (
            <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : (
            <Folder className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          <span className="truncate">{node.name}</span>
        </button>
      </div>
      {open && node.children.length > 0 && (
        <ul className="mt-0.5 space-y-0.5">
          {node.children.map((child) => (
            <FolderItem key={child.id} node={child} depth={depth + 1} selectedId={selectedId} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** Folder hierarchy for migrated documents. Hierarchy is source-owned; no rename/move here. */
export function DocumentSidebar({
  selectedFolderId,
  onSelect,
}: {
  selectedFolderId: string | null;
  onSelect: (folderId: string | null) => void;
}) {
  const [roots, setRoots] = useState<FolderNode[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    tables
      .query("docs-document-folders", { limit: 500, order_by: "name", order_dir: "asc" })
      .then((result) => {
        if (!active) return;
        const rows = (Array.isArray(result.documents) ? result.documents : []).map((doc) => ({
          id: doc.id,
          name: typeof doc.data?.name === "string" && doc.data.name ? doc.data.name : doc.id,
          parentId: typeof doc.data?.parent_id === "string" ? doc.data.parent_id : "",
        }));
        setRoots(buildTree(rows));
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const selectedName = useMemo(() => {
    if (!selectedFolderId) return null;
    const find = (list: FolderNode[]): string | null => {
      for (const node of list) {
        if (node.id === selectedFolderId) return node.name;
        const nested = find(node.children);
        if (nested) return nested;
      }
      return null;
    };
    return find(roots);
  }, [roots, selectedFolderId]);

  return (
    <aside aria-label="Document folders" className="rounded-[var(--bf-radius-surface)] border border-[var(--bf-line)] bg-[var(--bf-paper)] p-3">
      <button
        type="button"
        onClick={() => onSelect(null)}
        aria-current={!selectedFolderId ? "true" : undefined}
        className={cn(
          "mb-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors",
          !selectedFolderId ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground" : "hover:bg-sidebar-accent",
        )}
      >
        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="truncate">All documents</span>
      </button>
      {loading ? (
        <p className="px-2 py-1.5 text-sm text-muted-foreground">Loading folders…</p>
      ) : roots.length === 0 ? (
        <p className="px-2 py-1.5 text-sm text-muted-foreground">No folders were imported for this scope.</p>
      ) : (
        <ul className="space-y-0.5">
          {roots.map((node) => (
            <FolderItem key={node.id} node={node} depth={0} selectedId={selectedFolderId} onSelect={onSelect} />
          ))}
        </ul>
      )}
      {selectedName && (
        <p className="mt-2 truncate border-t border-[var(--bf-line)] px-2 pt-2 text-xs text-muted-foreground">
          Filtered to {selectedName}
        </p>
      )}
    </aside>
  );
}

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { tables, useWorkflowMutation } from "bifrost";
import { useTableInvalidations } from "@/lib/table-realtime";

export const DOCUMENT_INDEX_WORKFLOW = "functions/catalog.py::docs_document_index";

export type IndexedFolder = { id: string; name: string; parentId: string; sourceSystem?: string; restricted: boolean };
export type IndexedDocument = { id: string; name: string; folderId: string; sourceSystem?: string; status?: string; restricted: boolean; updatedAt?: string };
export type DocumentIndex = {
  organizationId: string;
  folders: IndexedFolder[];
  documents: IndexedDocument[];
  loading: boolean;
  error: string;
  loaded: boolean;
  reload: () => Promise<void>;
};

const text = (value: unknown) => typeof value === "string" ? value : "";
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export function normalizeIndex(response: unknown): { folders: IndexedFolder[]; documents: IndexedDocument[] } {
  const body = response && typeof response === "object" ? response as Record<string, unknown> : {};
  const folders = Array.isArray(body.folders) ? body.folders : [];
  const documents = Array.isArray(body.documents) ? body.documents : [];
  return {
    folders: folders.flatMap((item): IndexedFolder[] => {
      const row = item && typeof item === "object" ? item as Record<string, unknown> : {};
      const id = text(row.id);
      return id ? [{ id, name: text(row.name) || id, parentId: text(row.parent_id), sourceSystem: text(row.source_system) || undefined, restricted: row.restricted === true }] : [];
    }),
    documents: documents.flatMap((item): IndexedDocument[] => {
      const row = item && typeof item === "object" ? item as Record<string, unknown> : {};
      const id = text(row.id);
      return id ? [{ id, name: text(row.name) || "Untitled document", folderId: text(row.folder_id), sourceSystem: text(row.source_system) || undefined, status: text(row.status) || undefined, restricted: row.restricted === true, updatedAt: text(row.updated_at) || undefined }] : [];
    }),
  };
}

/** Load folder and document titles once per organization through the caller-scoped index workflow. */
export function useDocumentIndex(organizationId: string, viewerId?: string | null): DocumentIndex {
  const workflow = useWorkflowMutation(DOCUMENT_INDEX_WORKFLOW);
  const mutate = useRef(workflow.mutate);
  mutate.current = workflow.mutate;
  const generation = useRef(0);
  const scope = JSON.stringify([viewerId ?? null, organizationId]);
  const [state, setState] = useState<{ scope: string; folders: IndexedFolder[]; documents: IndexedDocument[]; loading: boolean; error: string; loaded: boolean }>(() => ({ scope, folders: [], documents: [], loading: Boolean(organizationId), error: "", loaded: false }));
  const [tables_, setTables] = useState<{ scope: string; ids: string[] }>({ scope: "", ids: [] });
  const [subscriptionAttempt, setSubscriptionAttempt] = useState(0);
  const resubscribe = useRef(false);

  const load = useCallback(async () => {
    const current = ++generation.current;
    if (!organizationId) { setState({ scope, folders: [], documents: [], loading: false, error: "", loaded: false }); return; }
    setState(previous => previous.scope === scope ? { ...previous, loading: true, error: "" } : { scope, folders: [], documents: [], loading: true, error: "", loaded: false });
    try {
      const response = await mutate.current({ organization_id: organizationId });
      if (current !== generation.current) return;
      const index = normalizeIndex(response);
      setState({ scope, ...index, loading: false, error: "", loaded: true });
      // Access was lost earlier and a later read succeeded: subscribe again.
      if (resubscribe.current) { resubscribe.current = false; setSubscriptionAttempt(value => value + 1); }
    } catch (failure) {
      if (current === generation.current) setState(previous => ({ ...previous, scope, loading: false, error: errorText(failure) }));
    }
  }, [organizationId, scope]);

  useEffect(() => { void load(); return () => { generation.current += 1; }; }, [load]);

  // Resolve the table identities once so live changes refresh the tree.
  useEffect(() => {
    if (!organizationId) return;
    let active = true;
    Promise.all(["docs-document-folders", "docs-documents"].map(table => tables.query(table, { where: { organization_id: organizationId }, limit: 1, offset: 0 })
      .then(result => typeof result?.table_id === "string" ? result.table_id : null).catch(() => null)))
      .then(ids => { if (active) setTables({ scope, ids: ids.filter((id): id is string => Boolean(id)) }); });
    return () => { active = false; };
  }, [organizationId, scope, subscriptionAttempt]);
  // Subscriptions belong to one caller/organization scope; never reuse a previous scope's tables.
  const tableIds = tables_.scope === scope ? tables_.ids : [];
  useTableInvalidations(tableIds, organizationId || null, () => { void load(); }, () => {
    generation.current += 1; // a refresh already in flight must not repopulate the tree
    resubscribe.current = true;
    setTables({ scope: "", ids: [] });
    setState({ scope, folders: [], documents: [], loading: false, error: "", loaded: false });
  });

  const current = state.scope === scope ? state : { folders: [], documents: [], loading: Boolean(organizationId), error: "", loaded: false };
  return useMemo(() => ({ organizationId, folders: current.folders, documents: current.documents, loading: current.loading, error: current.error, loaded: current.loaded, reload: load }), [organizationId, current.folders, current.documents, current.loading, current.error, current.loaded, load]);
}

const DocumentIndexContext = createContext<DocumentIndex | null>(null);
export function DocumentIndexProvider({ value, children }: { value: DocumentIndex; children: ReactNode }) {
  return <DocumentIndexContext.Provider value={value}>{children}</DocumentIndexContext.Provider>;
}
export function useDocumentIndexContext() { return useContext(DocumentIndexContext); }

/** Folder chain from the root to `folderId`, tolerant of cycles and missing parents. */
export function folderTrail(folders: IndexedFolder[], folderId: string | null | undefined): IndexedFolder[] {
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const trail: IndexedFolder[] = []; const seen = new Set<string>();
  let current = folderId ? byId.get(folderId) : undefined;
  while (current && !seen.has(current.id)) { seen.add(current.id); trail.unshift(current); current = current.parentId ? byId.get(current.parentId) : undefined; }
  return trail;
}

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { DocumentSidebar } from "./DocumentSidebar";
import { useDocsOrganizations } from "./layout/useDocsOrganizations";
import "./DocumentWorkspace.css";

const WIDTH_KEY = "bifrost-docs-document-pane-width";
const clampWidth = (width: number) => Math.min(480, Math.max(180, width));

export function DocumentWorkspace({ children, canWrite, enabled = true, selectedFolderId = null, onSelect }: {
  children: ReactNode;
  canWrite: boolean;
  enabled?: boolean;
  selectedFolderId?: string | null;
  onSelect?: (folderId: string | null) => void;
}) {
  const { organizationId } = useDocsOrganizations();
  const navigate = useNavigate();
  const [open, setOpen] = useState(() => typeof window !== "undefined" && window.innerWidth >= 1024);
  const [width, setWidth] = useState(() => {
    try { const stored = Number(localStorage.getItem(WIDTH_KEY)); return stored ? clampWidth(stored) : 256; }
    catch { return 256; }
  });
  const drag = useRef<{ start: number; width: number } | null>(null);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(min-width: 1024px)");
    const sync = () => setOpen(media.matches);
    sync(); media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  useEffect(() => { try { localStorage.setItem(WIDTH_KEY, String(width)); } catch { /* optional layout preference */ } }, [width]);

  const hasNavigation = enabled && Boolean(organizationId);
  const chooseFolder = onSelect ?? ((folderId: string | null) => navigate(`/org/${encodeURIComponent(organizationId)}/documents${folderId ? `?folder=${encodeURIComponent(folderId)}` : ""}`));
  return <div className={`document-workspace${hasNavigation ? " has-navigation" : ""}`} style={{ "--docs-document-pane-width": `${width}px` } as React.CSSProperties}>
    {hasNavigation && <details className="document-workspace__navigation" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Document folders</summary>
      <DocumentSidebar canWrite={canWrite} selectedFolderId={selectedFolderId} onSelect={chooseFolder} />
    </details>}
    {hasNavigation && <div className="document-workspace__resize" role="separator" aria-label="Resize document navigation" aria-orientation="vertical" aria-valuemin={180} aria-valuemax={480} aria-valuenow={width} tabIndex={0}
      onKeyDown={event => {
        const next = event.key === "ArrowLeft" ? width - 20 : event.key === "ArrowRight" ? width + 20 : event.key === "Home" ? 180 : event.key === "End" ? 480 : null;
        if (next !== null) { event.preventDefault(); setWidth(clampWidth(next)); }
      }}
      onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); drag.current = {start: event.clientX, width}; event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={event => { if (drag.current) setWidth(clampWidth(drag.current.width + event.clientX - drag.current.start)); }}
      onPointerUp={event => { drag.current = null; if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
      onLostPointerCapture={() => { drag.current = null; }}
    />}
    <div className="document-workspace__content">{children}</div>
  </div>;
}

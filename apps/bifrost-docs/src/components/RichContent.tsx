import { createPortal } from "react-dom";
import { RecordChip } from "./RecordChip";
import { recordSelector } from "@/lib/recordReferences";
import { memo, useEffect, useId, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { tables, useWorkflowMutation } from "@/lib/data";
import { normalizeDocumentHtml, type ReaderHeading } from "@/lib/document-html";
import { renderVideoEmbeds } from "@/lib/video-embed";
import { splitDocumentContent, type DocumentHeading } from "@/lib/document-content";
import { downloadSignedFile, fileDeliveryWorkflowRefs, signedFilesById, type SignedFileResponse } from "@/lib/file-delivery";

/*
 * The one rendering path for stored document HTML: sanitized with DOMPurify,
 * `bifrost-attachment:` image references resolved through the caller's own
 * permission-checked attachment-row read and managed-file download, then
 * cleaned by normalizeDocumentHtml. (Runbooks are rendered server-side; see
 * modules/runbook_html.py.)
 */
export function MermaidDiagram({ source }: { source: string }) {
  const diagramId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [svg, setSvg] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    setSvg(""); setError(false);
    Promise.all([import("mermaid"), import("dompurify")]).then(([mermaidModule, purifierModule]) => {
      const renderer = mermaidModule.default;
      const purifier = purifierModule.default;
      renderer.initialize({ startOnLoad: false, securityLevel: "strict" });
      return renderer.render(`bifrost-docs-${diagramId}`, source).then(({ svg: rendered }) => {
      if (!active) return;
      const sanitized = purifier.sanitize(rendered, {
        USE_PROFILES: { svg: true, svgFilters: true },
        FORBID_TAGS: ["script", "foreignObject"],
        RETURN_TRUSTED_TYPE: false,
      });
      if (!sanitized.includes("<svg")) { setError(true); return; }
      setSvg(sanitized);
      });
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [diagramId, source]);
  if (error) return <pre className="document-code-fallback" aria-label="Mermaid source (diagram could not render)"><code>{`\`\`\`mermaid\n${source}\n\`\`\``}</code></pre>;
  if (!svg) return <div className="diagram-loading" role="status"><Loader2 className="spin" size={16} />Rendering diagram…</div>;
  return <div className="mermaid-diagram" role="img" aria-label="Mermaid diagram" dangerouslySetInnerHTML={{ __html: svg }} />;
}
export function DocumentBody({ content }: { content: string }) {
  return <div className="document-body">{splitDocumentContent(content).map((block, index) => block.kind === "mermaid" ? <MermaidDiagram key={`${index}-${block.value}`} source={block.value} /> : <span key={`${index}-${block.value}`} className="document-text">{block.value}</span>)}</div>;
}
// Keep the sanitized DOM stable while portals render live record labels.
const HtmlBody = memo(function HtmlBody({ html, bodyRef }: { html: string; bodyRef: React.RefObject<HTMLDivElement> }) {
  return <div ref={bodyRef} className="document-body rich-content" dangerouslySetInnerHTML={{ __html: html }} />;
});

export function RichContent({ html, organizationId, title = "", onHeadings, authoredHtml = false }: { authoredHtml?: boolean; html: string; headings?: DocumentHeading[]; organizationId: string; title?: string; onHeadings?: (headings: ReaderHeading[]) => void }) {
  const headingsCallback = useRef(onHeadings);
  headingsCallback.current = onHeadings;
  const [state, setState] = useState<{ clean: string; ready: boolean }>({ clean: "", ready: false });
  const ref = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState<HTMLElement[]>([]);
  const downloadAttachments = useWorkflowMutation<SignedFileResponse>(fileDeliveryWorkflowRefs.downloads);
  useEffect(() => {
    let active = true;
    setState({ clean: "", ready: false });
    import("dompurify").then((purifierModule) => {
      if (!active) return;
      const clean = purifierModule.default.sanitize(html, { FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form", "link", "meta"], ALLOWED_URI_REGEXP: /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|bifrost-attachment):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i });
      const template = document.createElement("template");
      template.innerHTML = clean;
      // Only anchors inserted with the editor's explicit marker become a
      // player. Every other link remains a normal, safe link in the reader.
      renderVideoEmbeds(template.content);
      template.content.querySelectorAll("img").forEach((image) => {
        const source = [image.getAttribute("src"), image.getAttribute("data-src")].find((value) => value?.startsWith("bifrost-attachment:"));
        if (!source) return;
        image.setAttribute("data-bifrost-attachment", source.slice("bifrost-attachment:".length));
        image.removeAttribute("src");
        image.removeAttribute("data-src");
      });
      // Preserve sanitized table markup and merged cells. Only outer tables
      // receive a scroll region, so nested tables stay within their parent.
      const outerTables = Array.from(template.content.querySelectorAll("table"))
        .filter((table) => !table.parentElement?.closest("table"));
      outerTables.forEach((table, index) => {
        const scroller = document.createElement("div");
        scroller.className = "rich-table-scroll";
        scroller.setAttribute("role", "region");
        scroller.setAttribute("aria-label", table.querySelector(":scope > caption")?.textContent?.trim() || `Table ${index + 1}`);
        scroller.tabIndex = 0;
        table.replaceWith(scroller);
        scroller.append(table);
      });
      const outline = normalizeDocumentHtml(template.content, title, authoredHtml);
      headingsCallback.current?.(outline);
      setState({ clean: template.innerHTML, ready: true });
    }).catch(() => { if (active) setState({ clean: "", ready: true }); });
    return () => { active = false; };
  }, [html, title, authoredHtml]);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>(recordSelector));
    nodes.forEach(node => node.replaceChildren());
    setSlots(nodes);
    return () => setSlots([]);
  }, [state.clean, state.ready]);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let active = true;
    const images = root.querySelectorAll<HTMLImageElement>("img[data-bifrost-attachment]");
    const urls: string[] = [];
    const requested = Array.from(images).flatMap((image) => {
      const attachmentId = image.getAttribute("data-bifrost-attachment") ?? "";
      return attachmentId ? [{ image, attachmentId }] : [];
    });
    const unavailable = (image: HTMLImageElement) => {
      if (!active) return;
      image.removeAttribute("src");
      image.alt = image.alt ? `${image.alt} — image unavailable` : "Image unavailable";
    };
    void Promise.all(requested.map(async ({ image, attachmentId }) => {
      try {
        const row = await tables.get("docs-attachments", attachmentId);
        const data = row?.data ?? {};
        if (data.quarantined === true || data.organization_id !== organizationId) { unavailable(image); return null; }
        return { image, attachmentId };
      } catch {
        unavailable(image);
        return null;
      }
    })).then(async (resolved) => {
      const eligible = resolved.flatMap((value) => value ? [value] : []);
      if (!eligible.length || !active) return;
      const attachmentIds = [...new Set(eligible.map(({ attachmentId }) => attachmentId))];
      const signed = signedFilesById(attachmentIds, await downloadAttachments.mutate({ attachment_ids: attachmentIds }));
      await Promise.all(eligible.map(async ({ image, attachmentId }) => {
        const file = signed.get(attachmentId);
        if (!file) { unavailable(image); return; }
        try {
          const blob = await downloadSignedFile(file);
          if (!active || !root.isConnected) return;
          const url = URL.createObjectURL(blob);
          urls.push(url);
          image.src = url;
        } catch { unavailable(image); }
      }));
    }).catch(() => requested.forEach(({ image }) => unavailable(image)));
    return () => {
      active = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [state.clean, state.ready, organizationId]);
  if (!state.ready) return <div className="route-state" role="status"><Loader2 className="spin" />Preparing document…</div>;
  if (!state.clean) return <p className="muted">Document content could not be prepared.</p>;
  return <>
    <HtmlBody html={state.clean} bodyRef={ref} />
    {slots.map((slot, index) => createPortal(<RecordChip value={slot.dataset.docsRecord} organizationId={organizationId} />, slot, String(index)))}
  </>;
}

export type DocumentContentBlock =
  | { kind: "text"; value: string }
  | { kind: "mermaid"; value: string };

/**
 * Extract only complete, language-tagged Mermaid fences. All other content
 * remains literal text and is rendered by React without HTML interpretation.
 */
export function splitDocumentContent(content: string): DocumentContentBlock[] {
  const blocks: DocumentContentBlock[] = [];
  const matcher = /```mermaid[ \t]*\r?\n([\s\S]*?)\r?\n```/gi;
  let offset = 0;
  for (const match of content.matchAll(matcher)) {
    const start = match.index ?? 0;
    if (start > offset) blocks.push({ kind: "text", value: content.slice(offset, start) });
    blocks.push({ kind: "mermaid", value: match[1] });
    offset = start + match[0].length;
  }
  if (offset < content.length || !blocks.length) blocks.push({ kind: "text", value: content.slice(offset) });
  return blocks.filter((block) => block.value.length > 0);
}

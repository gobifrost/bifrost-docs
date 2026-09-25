import { describe, expect, it } from "vitest";
import { splitDocumentContent } from "./document-content";

describe("document content blocks", () => {
  it("isolates fenced mermaid while preserving surrounding text", () => {
    expect(splitDocumentContent("Before\n```mermaid\ngraph TD\n  A --> B\n```\nAfter")).toEqual([
      { kind: "text", value: "Before\n" },
      { kind: "mermaid", value: "graph TD\n  A --> B" },
      { kind: "text", value: "\nAfter" },
    ]);
  });

  it("leaves unclosed and non-mermaid fences as plain text", () => {
    expect(splitDocumentContent("```mermaid\ngraph TD\nA --> B")).toEqual([{ kind: "text", value: "```mermaid\ngraph TD\nA --> B" }]);
    expect(splitDocumentContent("```html\n<script>alert(1)</script>\n```")).toEqual([{ kind: "text", value: "```html\n<script>alert(1)</script>\n```" }]);
  });
});

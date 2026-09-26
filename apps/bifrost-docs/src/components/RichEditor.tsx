import { useEffect, useRef, useState } from "react";
import { Link as TiptapLink } from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import { Table } from "@tiptap/extension-table";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableRow } from "@tiptap/extension-table-row";
import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import Image from "@tiptap/extension-image";
import StarterKit from "@tiptap/starter-kit";
import {
  Bold,
  Code,
  Columns3,
  Heading1,
  Heading2,
  Heading3,
  ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Redo,
  Rows3,
  Strikethrough,
  Table as TableIcon,
  Trash2,
  Undo,
  Unlink,
} from "lucide-react";
import { cn } from "@/lib/ds-utils";

function ToolButton({
  editor,
  label,
  icon: Icon,
  active,
  disabled,
  onRun,
}: {
  editor: Editor;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  active?: boolean;
  disabled?: boolean;
  onRun: () => void;
}) {
  void editor;
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active ? "true" : undefined}
      disabled={disabled}
      onClick={onRun}
      className={cn("rich-toolbar-button", active && "is-active")}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

function Toolbar({ editor, onImageUpload, previewMap }: { editor: Editor; onImageUpload?: (file: File) => Promise<string>; previewMap: React.MutableRefObject<Map<string, string>> }) {
  const [imageError, setImageError] = useState("");
  const [imageBusy, setImageBusy] = useState(false);
  function pickImage() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = async () => {
      const file = (input.files ?? [])[0];
      if (!file || !onImageUpload) return;
      if (!file.type.startsWith("image/")) {
        setImageError("Only image files can be inserted.");
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        setImageError("Images must be smaller than 5 MB.");
        return;
      }
      setImageError("");
      setImageBusy(true);
      try {
        const src = await onImageUpload(file);
        // Show a session object URL while editing; the stored HTML keeps the
        // attachment reference, rewritten on every change below.
        const preview = URL.createObjectURL(file);
        previewMap.current.set(src, preview);
        editor.chain().focus().setImage({ src: preview }).run();
      } catch (uploadError) {
        setImageError(uploadError instanceof Error ? uploadError.message : String(uploadError));
      } finally {
        setImageBusy(false);
      }
    };
    input.click();
  }
  function setLink() {
    const previous = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt("Link URL", previous ?? "https://");
    if (url === null) return;
    if (url.trim() === "") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: url.trim() }).run();
  }

  return (
    <>
    <div className="rich-toolbar" role="toolbar" aria-label="Formatting">
      <ToolButton editor={editor} label="Undo" icon={Undo} disabled={!editor.can().undo()} onRun={() => editor.chain().focus().undo().run()} />
      <ToolButton editor={editor} label="Redo" icon={Redo} disabled={!editor.can().redo()} onRun={() => editor.chain().focus().redo().run()} />
      <span className="rich-toolbar-separator" aria-hidden="true" />
      <ToolButton editor={editor} label="Heading 1" icon={Heading1} active={editor.isActive("heading", { level: 1 })} onRun={() => editor.chain().focus().toggleHeading({ level: 1 }).run()} />
      <ToolButton editor={editor} label="Heading 2" icon={Heading2} active={editor.isActive("heading", { level: 2 })} onRun={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} />
      <ToolButton editor={editor} label="Heading 3" icon={Heading3} active={editor.isActive("heading", { level: 3 })} onRun={() => editor.chain().focus().toggleHeading({ level: 3 }).run()} />
      <span className="rich-toolbar-separator" aria-hidden="true" />
      <ToolButton editor={editor} label="Bold" icon={Bold} active={editor.isActive("bold")} onRun={() => editor.chain().focus().toggleBold().run()} />
      <ToolButton editor={editor} label="Italic" icon={Italic} active={editor.isActive("italic")} onRun={() => editor.chain().focus().toggleItalic().run()} />
      <ToolButton editor={editor} label="Strikethrough" icon={Strikethrough} active={editor.isActive("strike")} onRun={() => editor.chain().focus().toggleStrike().run()} />
      <ToolButton editor={editor} label="Inline code" icon={Code} active={editor.isActive("code")} onRun={() => editor.chain().focus().toggleCode().run()} />
      <span className="rich-toolbar-separator" aria-hidden="true" />
      <ToolButton editor={editor} label="Bulleted list" icon={List} active={editor.isActive("bulletList")} onRun={() => editor.chain().focus().toggleBulletList().run()} />
      <ToolButton editor={editor} label="Numbered list" icon={ListOrdered} active={editor.isActive("orderedList")} onRun={() => editor.chain().focus().toggleOrderedList().run()} />
      <ToolButton editor={editor} label="Quote" icon={Quote} active={editor.isActive("blockquote")} onRun={() => editor.chain().focus().toggleBlockquote().run()} />
      <span className="rich-toolbar-separator" aria-hidden="true" />
      <ToolButton editor={editor} label="Set link" icon={Link2} active={editor.isActive("link")} onRun={setLink} />
      <ToolButton editor={editor} label="Remove link" icon={Unlink} onRun={() => editor.chain().focus().unsetLink().run()} />
      <span className="rich-toolbar-separator" aria-hidden="true" />
      <ToolButton editor={editor} label="Insert table" icon={TableIcon} onRun={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} />
      <ToolButton editor={editor} label="Add row" icon={Rows3} onRun={() => editor.chain().focus().addRowAfter().run()} />
      <ToolButton editor={editor} label="Add column" icon={Columns3} onRun={() => editor.chain().focus().addColumnAfter().run()} />
      <ToolButton editor={editor} label="Delete table" icon={Trash2} onRun={() => editor.chain().focus().deleteTable().run()} />
      {onImageUpload && (
        <ToolButton editor={editor} label={imageBusy ? "Uploading image…" : "Insert image"} icon={ImageIcon} onRun={pickImage} />
      )}
    </div>
    {imageError && <p className="rich-image-error" role="alert">{imageError}</p>}
    </>
  );
}

export function RichEditor({
  label,
  value,
  onChange,
  placeholder = "Start writing...",
  onImageUpload,
}: {
  label: string;
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  onImageUpload?: (file: File) => Promise<string>;
}) {
  const previewMap = useRef(new Map<string, string>());
  const uploadRef = useRef(onImageUpload);
  uploadRef.current = onImageUpload;
  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
        TiptapLink.configure({ openOnClick: false }),
        Image.configure({ inline: false }),
        Table.configure({ resizable: true }),
        TableRow,
        TableHeader,
        TableCell,
        Placeholder.configure({ placeholder }),
      ],
      content: value,
      editable: true,
      immediatelyRender: false,
      onUpdate: ({ editor: updated }) => {
        let html = updated.getHTML();
        for (const [src, preview] of previewMap.current.entries()) {
          html = html.split(preview).join(src);
        }
        onChange(html);
      },
      editorProps: {
        attributes: { "aria-label": label },
        handlePaste: (view, event) => {
          const upload = uploadRef.current;
          if (!upload) return false;
          const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"));
          if (files.length === 0) return false;
          event.preventDefault();
          void (async () => {
            for (const file of files) {
              if (file.size > 5 * 1024 * 1024) continue;
              try {
                const src = await upload(file);
                const preview = URL.createObjectURL(file);
                previewMap.current.set(src, preview);
                view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.nodes.image.create({ src: preview })));
              } catch {
                /* per-file errors surface on the next toolbar upload; paste stays silent */
              }
            }
          })();
          return true;
        },
      },
    },
    [],
  );

  useEffect(() => {
    if (editor && editor.getHTML() !== value && !editor.isFocused) {
      editor.commands.setContent(value, false);
    }
  }, [editor, value]);

  useEffect(() => {
    const previews = previewMap.current;
    return () => {
      if (typeof URL.revokeObjectURL === "function") {
        previews.forEach((url) => URL.revokeObjectURL(url));
      }
      previews.clear();
    };
  }, []);

  if (!editor) return null;
  return (
    <div className="rich-editor">
      <span className="rich-editor-label" id="rich-editor-label">
        {label}
      </span>
      <Toolbar editor={editor} onImageUpload={onImageUpload} previewMap={previewMap} />
      <EditorContent editor={editor} aria-labelledby="rich-editor-label" />
    </div>
  );
}

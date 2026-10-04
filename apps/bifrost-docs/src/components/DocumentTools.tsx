import { useEffect, useRef, useState, type ReactNode } from "react";
import { Dialog, Popover } from "radix-ui";
import { X } from "lucide-react";
import { BfButton } from "./bifrost/BfButton";

export interface DocumentTool {
  id: string;
  title: string;
  icon: ReactNode;
  content: ReactNode;
}

/** Temporary document inspectors: a popover at a desk, a modal drawer on a phone. */
export function DocumentTools({ tools }: { tools: DocumentTool[] }) {
  const [active, setActive] = useState<string | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const [compact, setCompact] = useState(() => window.matchMedia?.("(max-width: 820px)").matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 820px)");
    if (!media) return;
    const update = () => { setCompact(media.matches); setActive(null); };
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  function handleEscape(event: KeyboardEvent) {
    // Native Bifrost confirmation dialogs are above the inspector. Route Escape
    // to their cancel handler rather than dismissing both layers at once.
    const confirmation = event.target instanceof Element ? event.target.closest("dialog[open]") : null;
    if (!confirmation) return;
    event.preventDefault();
    confirmation.dispatchEvent(new Event("cancel", { cancelable: true }));
  }

  return <div className="document-tools" role="group" aria-label="Document tools">
    {tools.map(tool => {
      const trigger = <button type="button" className="bds-button bds-button--ghost document-tools__trigger" aria-label={tool.title} title={tool.title}>
        <span className="bds-button__icon" aria-hidden="true">{tool.icon}</span>
      </button>;
      const body = <>
        <BfButton variant="ghost" className="document-tools__close" aria-label={`Close ${tool.title}`} title="Close panel" icon={<X size={15} />} onClick={() => setActive(null)} />
        <div className="document-tools__body" onClick={event => {
          if (event.target instanceof Element && event.target.closest('a[href^="#"]')) setActive(null);
        }}>{tool.content}</div>
      </>;
      const onOpenChange = (open: boolean) => setActive(current => open ? tool.id : current === tool.id ? null : current);
      return compact ? <Dialog.Root key={tool.id} open={active === tool.id} onOpenChange={onOpenChange}>
        <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="document-tools__backdrop" />
          <Dialog.Content className="document-tools__panel document-tools__drawer" aria-describedby={undefined} onEscapeKeyDown={handleEscape}>
            <Dialog.Title className="sr-only">{tool.title}</Dialog.Title>
            {body}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root> : <Popover.Root key={tool.id} open={active === tool.id} onOpenChange={onOpenChange}>
        <Popover.Trigger asChild>{trigger}</Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="document-tools__panel" aria-label={tool.title} align="end" sideOffset={8} collisionPadding={12} onEscapeKeyDown={handleEscape} onCloseAutoFocus={event => { if (activeRef.current !== null) event.preventDefault(); }}>
            {body}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>;
    })}
  </div>;
}

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector<HTMLElement>("[data-focus]")?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      className="m-auto max-h-[85dvh] w-[min(94vw,34rem)] rounded-2xl bg-card text-card-foreground shadow-2xl backdrop:bg-slate-950/45 backdrop:backdrop-blur-xs"
    >
      <div className="flex flex-col gap-4 p-5 text-sm">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{title}</h2>
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={close}>
            <X />
          </Button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

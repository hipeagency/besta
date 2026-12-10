import { useState } from "react";
import { useToast } from "@/components/ui";
import { cx } from "@/lib/format";

/* Botón que abre el selector de archivos y sube uno. «guardar» lo deja en el evento. */
export function UploadButton({ accept, label, onFile, done = "Subido. Dale a «guardar»." }: { accept: string; label: string; onFile: (f: File) => Promise<void>; done?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <label className={cx("h-11 px-4 rounded-full border-[1.5px] border-crema/25 text-sm grid place-items-center cursor-pointer shrink-0", busy && "opacity-60 pointer-events-none")}>
      {busy ? "subiendo…" : label}
      <input type="file" accept={accept} className="sr-only" onChange={async e => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        if (file.size > 15 * 1024 * 1024) { toast("Máximo 15 MB", "error"); return; }
        setBusy(true);
        try { await onFile(file); toast(done, "ok"); }
        catch (err) { toast((err as Error).message || "No se ha podido subir", "error"); }
        setBusy(false);
      }} />
    </label>
  );
}

/* Puente con el worker de revelado y lo que se guarda en este navegador. */
import type { Params } from "./engine";
import type { ExportRes, OpenRes, Req, ThumbRes } from "./worker";

type Res<R extends Req["t"]> = R extends "thumb" ? ThumbRes : R extends "open" ? OpenRes : R extends "small" ? OpenRes["base"] : R extends "zoom" ? ImageBitmap : ExportRes;

export class Revelador {
  private w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  private n = 0;
  private pend = new Map<number, { ok: (v: unknown) => void; ko: (e: Error) => void }>();
  constructor() {
    this.w.onmessage = (e: MessageEvent<{ id: number; ok?: unknown; error?: string }>) => {
      const p = this.pend.get(e.data.id); if (!p) return;
      this.pend.delete(e.data.id);
      if (e.data.error) p.ko(new Error(e.data.error)); else p.ok(e.data.ok);
    };
    this.w.onerror = e => { for (const p of this.pend.values()) p.ko(new Error(e.message || "el revelado se ha parado")); this.pend.clear(); };
  }
  call<R extends Req>(req: R): Promise<Res<R["t"]>> {
    const id = ++this.n;
    return new Promise((ok, ko) => { this.pend.set(id, { ok: ok as (v: unknown) => void, ko }); this.w.postMessage({ id, req }); });
  }
  dispose() { this.w.terminate(); for (const p of this.pend.values()) p.ko(new Error("cerrado")); this.pend.clear(); }
}

/* Ajustes de cada foto, en este navegador (por nombre y tamaño del archivo). */
const EDITS = "besta-fotos-ajustes";
export const fileKey = (f: File) => `${f.name}|${f.size}`;
export function loadEdits(): Record<string, Params> {
  try { return JSON.parse(localStorage.getItem(EDITS) || "{}"); } catch { return {}; }
}
export function saveEdit(key: string, p: Params) {
  try {
    const all = loadEdits(); all[key] = p;
    const keys = Object.keys(all); if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete all[k];
    localStorage.setItem(EDITS, JSON.stringify(all));
  } catch { /* sin espacio o bloqueado: se edita igual, sin recordar */ }
}

export function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}

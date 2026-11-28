/* Asistente de revelado: le pasa a la Edge Function «foto-asistente» una
   copia pequeña de la foto (JPG) y la conversación, y lee su propuesta.
   Solo con datos reales: en modo prueba no hay servidor al que preguntar. */
import { DATA_MODE } from "@/data/api";
import { sb } from "@/data/supabase";
import { DEF, cloneP, type Params } from "./engine";

export const ASSISTANT = DATA_MODE === "supabase";

export interface Turn { role: "user" | "assistant"; content: string }

/** El lienzo de la vista previa → JPG en base64 de ≤ 1200 px. */
export async function canvasJpeg(c: HTMLCanvasElement): Promise<string> {
  const s = Math.min(1, 1200 / Math.max(c.width, c.height)), o = document.createElement("canvas");
  o.width = Math.round(c.width * s); o.height = Math.round(c.height * s);
  const x = o.getContext("2d"); if (!x) throw new Error("sin lienzo 2D");
  x.imageSmoothingQuality = "high"; x.drawImage(c, 0, 0, o.width, o.height);
  const blob = await new Promise<Blob | null>(r => o.toBlob(r, "image/jpeg", 0.85));
  if (!blob) throw new Error("no se pudo preparar la foto");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function askClaude(messages: Turn[], image: string): Promise<string> {
  const { data, error } = await sb().functions.invoke("foto-asistente", { body: { messages, image } });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const msg = ctx ? await ctx.json().then(j => j?.error).catch(() => null) : null;
    throw new Error(msg || error.message);
  }
  return String((data as { text?: string })?.text ?? "");
}

/* La respuesta de Claude: JSON con «mensaje» y «ajustes» (tolera texto alrededor). */
export function parseReply(text: string): { mensaje: string; ajustes: Record<string, unknown> } {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  try {
    const o = JSON.parse(a >= 0 && b > a ? text.slice(a, b + 1) : text) as { mensaje?: unknown; ajustes?: unknown };
    return { mensaje: String(o.mensaje ?? ""), ajustes: o.ajustes && typeof o.ajustes === "object" ? o.ajustes as Record<string, unknown> : {} };
  } catch { return { mensaje: text, ajustes: {} }; }
}

const RANGE: Partial<Record<keyof Params, [number, number]>> = {
  ev: [-4, 4], rec: [0, 100], con: [-100, 100], hl: [-100, 100], sh: [-100, 100], wh: [-100, 100], bl: [-100, 100],
  temp: [-100, 100], tint: [-100, 100], vib: [-100, 100], sat: [-100, 100], hH: [0, 360], hA: [0, 100], sH: [0, 360], sA: [0, 100],
  mat: [0, 100], grain: [0, 100], vig: [-100, 100], shp: [0, 100], fR: [-50, 50], fG: [-50, 50], fB: [-50, 50], wR: [-50, 50], wG: [-50, 50], wB: [-50, 50],
};
/** Solo lo que se puede tocar, dentro de rango; el encuadre no. */
export function applyReply(p: Params, aj: Record<string, unknown>): { next: Params; changed: number } {
  const o: Partial<Params> = {}; let changed = 0;
  for (const [k, v] of Object.entries(aj)) {
    if (k === "hsl" && Array.isArray(v) && v.length === 24) { o.hsl = v.map(n => Math.max(-100, Math.min(100, Number(n) || 0))); changed++; }
    else if (k === "bw") { o.bw = v ? 1 : 0; changed++; }
    else { const r = RANGE[k as keyof Params]; const n = Number(v); if (r && Number.isFinite(n)) { (o as Record<string, number>)[k] = Math.max(r[0], Math.min(r[1], n)); changed++; } }
  }
  return { next: cloneP({ ...DEF, ...p, ...o }), changed };
}

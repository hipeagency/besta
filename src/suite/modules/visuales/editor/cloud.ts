/* Biblioteca compartida de la banda: lo que se sube en el editor va
   también al almacenamiento privado de la banda (el mismo de las
   maquetas), y cualquier otro ordenador lo baja la primera vez que abre
   el proyecto. En este ordenador sigue guardado en local, para no
   descargar cada vez. */
import { api } from "@/data/api";
import type { VideoProject } from "@/data/types";
import { media as library, type MediaItem } from "../lyric/local";

export const MAX_MB = 50;   // límite por archivo del plan gratuito

/* Qué archivos de la biblioteca local tienen ya copia en la nube (id → url). */
const KEY = "besta-editor-nube";
function urls(): Record<string, string> { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } }
export const cloudUrl = (id: string): string | undefined => urls()[id];
function remember(id: string, url: string) { try { localStorage.setItem(KEY, JSON.stringify({ ...urls(), [id]: url })); } catch { /* sin sitio: da igual */ } }

/* Subir un archivo: copia local + nube. Devuelve el item local y su url en la nube (o nada si falla). */
export async function addShared(file: File): Promise<{ item: MediaItem; url?: string; error?: string }> {
  const item = await library.add(file);
  if (file.size > MAX_MB * 1024 * 1024) return { item, error: `${file.name} pesa más de ${MAX_MB} MB: se queda solo en este ordenador.` };
  try {
    const url = await api.uploadFile("musica", file);
    if (url.startsWith("blob:")) return { item };
    remember(item.id, url);
    return { item, url };
  } catch (e) {
    return { item, error: `${file.name} no se ha podido subir a la nube (${(e as Error).message}). Se queda en este ordenador.` };
  }
}

/* Todo lo de la biblioteca que usa un proyecto y tiene copia en la nube. */
export function cloudRefs(p: VideoProject): { id: string; name: string; url: string }[] {
  const out = new Map<string, { id: string; name: string; url: string }>();
  for (const c of p.clips) if (c.src.kind === "media" && c.src.url) out.set(c.src.id, { id: c.src.id, name: c.src.name, url: c.src.url });
  for (const i of p.icons) if (i.src.kind === "media" && i.src.url) out.set(i.src.id, { id: i.src.id, name: i.src.name, url: i.src.url });
  return [...out.values()];
}

/* Bajar lo que falte en este ordenador. Devuelve los ids que ha bajado. */
export async function fetchMissing(p: VideoProject, onStep?: (name: string) => void): Promise<string[]> {
  const got: string[] = [];
  for (const r of cloudRefs(p)) {
    if (await library.get(r.id)) continue;
    try {
      onStep?.(r.name);
      const res = await fetch(await api.fileUrl(r.url));
      if (!res.ok) continue;
      const blob = await res.blob();
      await library.put({ id: r.id, name: r.name, type: blob.type || guessType(r.name), blob, createdAt: new Date().toISOString() });
      remember(r.id, r.url);
      got.push(r.id);
    } catch { /* sin conexión o sin permiso: se queda como «falta» */ }
  }
  return got;
}

/* La pista compartida, si este ordenador no la tiene. */
export async function fetchAudio(p: VideoProject): Promise<File | null> {
  if (!p.audio) return null;
  try {
    const res = await fetch(await api.fileUrl(p.audio.url));
    if (!res.ok) return null;
    const blob = await res.blob();
    return new File([blob], p.audio.name, { type: blob.type || guessType(p.audio.name) });
  } catch { return null; }
}

function guessType(name: string) {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
    mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aif: "audio/aiff", aiff: "audio/aiff" } as Record<string, string>)[ext] ?? "application/octet-stream";
}

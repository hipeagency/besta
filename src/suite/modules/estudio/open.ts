/* Llegar al estudio: desde una idea de composición, con una carpeta de
   stems soltada en la lista o con una maqueta vacía. */
import { api, uid } from "@/data/api";
import type { Idea, StudioSession } from "@/data/types";
import { barLen, guessBpm, guessKey, guessTitle, newSession } from "./model";

/* Archivos que esperan a que se abra el editor (no caben en la URL). */
export const pendingImports = new Map<string, { files: File[]; folder?: string; demoUrl?: string; demoName?: string }>();

/** Lo que se ha soltado: archivos sueltos o carpetas (con subcarpetas), y el nombre de la primera carpeta. */
export async function readDrop(dt: DataTransfer): Promise<{ files: File[]; folder?: string }> {
  const items = Array.from(dt.items ?? []).filter(i => i.kind === "file");
  const entries = items.map(i => (i as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.() ?? null);
  if (!entries.some(e => e?.isDirectory)) return { files: Array.from(dt.files) };
  const files: File[] = [];
  let folder: string | undefined;
  const walk = async (e: FileSystemEntry, depth: number): Promise<void> => {
    if (e.isFile) {
      files.push(await new Promise<File>((ok, ko) => (e as FileSystemFileEntry).file(ok, ko)));
    } else if (e.isDirectory && depth < 3) {
      folder ??= e.name;
      const reader = (e as FileSystemDirectoryEntry).createReader();
      // readEntries devuelve por tandas: hay que pedir hasta que venga vacío
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((ok, ko) => reader.readEntries(ok, ko));
        if (!batch.length) break;
        for (const x of batch) await walk(x, depth + 1);
      }
    }
  };
  for (const e of entries) if (e) await walk(e, 0);
  return { files: files.filter(f => !f.name.startsWith(".")), folder };
}

/** Nombre de la carpeta elegida con el selector de carpetas (webkitRelativePath: «Carpeta/archivo.wav»). */
export const folderOf = (files: File[]) => (files[0] as File & { webkitRelativePath?: string })?.webkitRelativePath?.split("/")[0] || undefined;

/** Maqueta nueva a partir de una carpeta de stems (título, tempo y tono del nombre). */
export async function sessionFromFolder(files: File[], folder: string | undefined, by: string): Promise<StudioSession> {
  const name = folder ?? files[0]?.name.replace(/\.[^.]+$/, "") ?? "maqueta";
  const s = newSession({ title: folder ? guessTitle(name) : "nueva maqueta", bpm: guessBpm(name), key: guessKey(name), by });
  await api.insert("studio", s);
  pendingImports.set(s.id, { files, folder });
  return s;
}

/** La maqueta de una idea: la que ya tenga o una nueva con su tempo, tono, secciones y la última demo. */
export async function sessionForIdea(idea: Idea, by: string, demoUrl?: string): Promise<StudioSession> {
  const all = await api.list("studio");
  const had = all.find(s => s.ideaId === idea.id);
  if (had) return had;
  const s = newSession({ title: idea.title, bpm: idea.bpm, key: idea.key, ideaId: idea.id, by });
  // las secciones de la idea como marcas, cada 8 compases para empezar: luego se arrastran a su sitio
  s.markers = idea.sections.map((sec, i) => ({ id: uid("k"), name: sec.name, at: i * 8 * barLen(s) }));
  await api.insert("studio", s);
  const last = [...idea.demos].sort((a, b) => b.version - a.version)[0];
  if (demoUrl && last) pendingImports.set(s.id, { files: [], demoUrl, demoName: `demo v${last.version}` });
  return s;
}

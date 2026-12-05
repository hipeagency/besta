/* Llegar al estudio: desde una idea de composición, con una carpeta de
   stems soltada en la lista o con una maqueta vacía. */
import { api, uid } from "@/data/api";
import type { Idea, Song, StudioSession } from "@/data/types";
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

/* ---------- vínculos ----------
   Una maqueta puede ir con una idea de composición, con una canción de
   ensayos o con las dos. Si la idea ya pasó a ensayos (idea.songId), la
   canción le llega sola aunque la maqueta no la tenga apuntada. */
export interface Links { idea?: Idea; song?: Song }
export function linksOf(s: Pick<StudioSession, "ideaId" | "songId">, ideas: Idea[], songs: Song[]): Links {
  const idea = s.ideaId ? ideas.find(i => i.id === s.ideaId) : undefined;
  const songId = s.songId ?? idea?.songId;
  const song = songId ? songs.find(x => x.id === songId) : undefined;
  return { idea, song: song ?? undefined };
}
/** La maqueta (la última tocada) que va con esta idea o canción. */
function findFor(all: StudioSession[], ideaId?: string, songId?: string, ideas: Idea[] = []) {
  const ideaOfSong = songId ? ideas.find(i => i.songId === songId)?.id : undefined;
  return all
    .filter(s => (ideaId && s.ideaId === ideaId) || (songId && s.songId === songId) || (ideaOfSong && s.ideaId === ideaOfSong))
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))[0];
}

/* Las secciones como marcas, cada 8 compases para empezar: luego se arrastran a su sitio. */
const markersFrom = (s: StudioSession, names: string[]) => names.map((name, i) => ({ id: uid("k"), name, at: i * 8 * barLen(s) }));

/** La maqueta de una idea: la que ya tenga o una nueva con su tempo, tono, secciones y la última demo. */
export async function sessionForIdea(idea: Idea, by: string, demoUrl?: string): Promise<StudioSession> {
  const had = findFor(await api.list("studio"), idea.id, idea.songId);
  if (had) {
    if (!had.ideaId) await api.update("studio", had.id, { ideaId: idea.id });
    return had;
  }
  const s = newSession({ title: idea.title, bpm: idea.bpm, key: idea.key, ideaId: idea.id, songId: idea.songId, by });
  s.markers = markersFrom(s, idea.sections.map(x => x.name));
  await api.insert("studio", s);
  const last = [...idea.demos].sort((a, b) => b.version - a.version)[0];
  if (demoUrl && last) pendingImports.set(s.id, { files: [], demoUrl, demoName: `demo v${last.version}` });
  return s;
}

/** El último audio de la canción en ensayos (el de la maqueta del estudio no: ese ya es esto). */
export function songAudioOf(song: Song): { name: string; url: string } | undefined {
  const x = song as Song & { audios?: { id: string; name: string; url: string }[] };
  const list = (x.audios ?? []).filter(a => !a.id.startsWith("estudio-") && !a.url.startsWith("blob:"));
  const last = list[list.length - 1];
  if (last) return { name: last.name || "audio", url: last.url };
  if (song.demoUrl && /\.(mp3|m4a|wav|ogg|aac|flac)(\?|$)/i.test(song.demoUrl)) return { name: "demo", url: song.demoUrl };
}

/** La maqueta de una canción de ensayos: la suya, la de su idea o una nueva con su tempo, tono, partes y último audio. */
export async function sessionForSong(song: Song, ideas: Idea[], by: string): Promise<StudioSession> {
  const had = findFor(await api.list("studio"), undefined, song.id, ideas);
  if (had) {
    if (!had.songId) await api.update("studio", had.id, { songId: song.id });
    return had;
  }
  const idea = ideas.find(i => i.songId === song.id);
  const s = newSession({ title: song.title, bpm: song.bpm, key: song.key || undefined, songId: song.id, ideaId: idea?.id, by });
  s.markers = markersFrom(s, song.sections.map(x => x.name));
  await api.insert("studio", s);
  const audio = songAudioOf(song);
  if (audio) pendingImports.set(s.id, { files: [], demoUrl: audio.url, demoName: audio.name });
  return s;
}

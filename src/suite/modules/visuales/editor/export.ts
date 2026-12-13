/* Exportar el proyecto a vídeo con su audio. El grabador del navegador va
   con el reloj, así que se graba a ritmo real: la pista suena desde el
   principio y cada fotograma se pinta en el instante que marca el audio.
   Tarda lo que dura la canción, pero sale sincronizado. */
import type { VideoProject } from "@/data/types";
import { renderProject, type Ctx } from "./engine";

const TYPES = [
  { ext: "mp4", types: ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4;codecs=avc1,mp4a", "video/mp4"] },
  { ext: "webm", types: ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"] },
];
export function pickType(): { mime: string; ext: string } | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const f of TYPES) for (const m of f.types) { try { if (MediaRecorder.isTypeSupported(m)) return { mime: m, ext: f.ext }; } catch { /* sigue */ } }
  return null;
}

export interface ExportOpts {
  project: VideoProject;
  ctx: Ctx;
  audioSrc?: string;               // la pista (object URL); sin ella, el vídeo sale mudo
  onProgress: (p: number, msg: string) => void;
  signal: { cancel: boolean };
}

export async function exportProject({ project: p, ctx, audioSrc, onProgress, signal }: ExportOpts): Promise<{ blob: Blob; ext: string } | null> {
  const type = pickType();
  if (!type) throw new Error("Este navegador no sabe grabar vídeo desde el lienzo. Prueba con Chrome.");
  const cv = document.createElement("canvas");
  cv.width = p.width; cv.height = p.height;
  const g = cv.getContext("2d")!;
  const stream = cv.captureStream(p.fps);
  let audio: HTMLAudioElement | null = null, actx: AudioContext | null = null;
  if (audioSrc) {
    audio = new Audio(audioSrc);
    audio.preload = "auto";
    await new Promise<void>((ok, ko) => { audio!.oncanplaythrough = () => ok(); audio!.onerror = () => ko(new Error("No se ha podido leer la pista.")); audio!.load(); });
    actx = new AudioContext();
    const dst = actx.createMediaStreamDestination();
    actx.createMediaElementSource(audio).connect(dst);
    for (const tr of dst.stream.getAudioTracks()) stream.addTrack(tr);
  }
  const rec = new MediaRecorder(stream, { mimeType: type.mime, videoBitsPerSecond: Math.round(p.width * p.height * p.fps * 0.25), audioBitsPerSecond: 256000 });
  const parts: Blob[] = [];
  rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
  const done = new Promise(r => { rec.onstop = r; });

  renderProject(g, p.width, p.height, 0, p, ctx);
  rec.start(1000);
  const t0 = performance.now();
  if (audio) { audio.currentTime = 0; await audio.play(); }
  await new Promise<void>(resolve => {
    const tick = () => {
      const t = audio ? audio.currentTime : (performance.now() - t0) / 1000;
      if (signal.cancel || t >= p.durationSec || (audio && audio.ended)) { resolve(); return; }
      renderProject(g, p.width, p.height, t, p, ctx);
      onProgress(t / p.durationSec, `grabando a ritmo real · quedan ${Math.ceil(p.durationSec - t)} s`);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  audio?.pause();
  rec.stop(); await done;
  void actx?.close();
  stream.getTracks().forEach(tr => tr.stop());
  if (signal.cancel) return null;
  return { blob: new Blob(parts, { type: type.mime }), ext: type.ext };
}

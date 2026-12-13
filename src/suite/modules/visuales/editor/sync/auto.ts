/* Sincronización automática al cargar una base:
   1. la pista se comprime (MP3) si pesa mucho, para poder subirla a la nube;
   2. se detecta el tempo y dónde cae el primer pulso;
   3. se escucha la voz (Whisper en el navegador) y se coloca encima la letra
      de ensayos, palabra a palabra.
   Todo pasa en el navegador: nada sale de besta salvo la pista a la nube
   de la banda (y la descarga del modelo de voz, la primera vez). */
import type { LyricLine, LyricSync, Song } from "@/data/types";
import { linesFromSong } from "../../lyric/sync";
import { alignLyrics, type AlignResult, type HeardWord } from "./align";
import { detectTempo, type Tempo } from "./tempo";

/* ---------- audio ---------- */
export async function decode(blob: Blob): Promise<AudioBuffer> {
  const Ctx = (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext);
  const ctx = new Ctx();
  try { return await ctx.decodeAudioData(await blob.arrayBuffer()); }
  finally { void ctx.close(); }
}

/* Mono a otra frecuencia; con «voz», filtrado a la banda de la voz. */
async function render(buf: AudioBuffer, sr: number, voice: boolean): Promise<Float32Array> {
  const off = new OfflineAudioContext(1, Math.ceil(buf.duration * sr), sr);
  const src = off.createBufferSource(); src.buffer = buf;
  let node: AudioNode = src;
  if (voice) {
    const hp = off.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 140;
    const lp = off.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 4800;
    const pk = off.createBiquadFilter(); pk.type = "peaking"; pk.frequency.value = 2500; pk.gain.value = 3; pk.Q.value = 0.8;
    node.connect(hp); hp.connect(pk); pk.connect(lp); node = lp;
  }
  node.connect(off.destination);
  src.start();
  const out = (await off.startRendering()).getChannelData(0);
  // normalizar
  let mx = 1e-6; for (let i = 0; i < out.length; i += 4) mx = Math.max(mx, Math.abs(out[i]));
  const g = 0.9 / mx; for (let i = 0; i < out.length; i++) out[i] *= g;
  return out;
}

export const UPLOAD_MB = 50;
/* Si la pista pesa más de lo que cabe en la nube (o es WAV/AIFF), MP3 a 192 kbps:
   una canción de 4 minutos queda en unos 6 MB. */
export function needsCompress(f: File) {
  return f.size > 20 * 1024 * 1024 || /\.(wav|aiff?|flac)$/i.test(f.name) || /wav|aiff|flac/.test(f.type);
}
export async function toMp3(buf: AudioBuffer, name: string, onProgress: (x: number) => void): Promise<File> {
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  const ch = Math.min(2, buf.numberOfChannels), sr = [32000, 44100, 48000].includes(buf.sampleRate) ? buf.sampleRate : 44100;
  const src = sr === buf.sampleRate ? buf : await resample(buf, sr);
  const enc = new Mp3Encoder(ch, sr, 192);
  const L = src.getChannelData(0), R = ch > 1 ? src.getChannelData(1) : L;
  const parts: Uint8Array[] = [];
  const block = 1152 * 64, l16 = new Int16Array(block), r16 = new Int16Array(block);
  for (let i = 0; i < L.length; i += block) {
    const n = Math.min(block, L.length - i);
    for (let k = 0; k < n; k++) {
      l16[k] = Math.max(-32768, Math.min(32767, L[i + k] * 32767));
      r16[k] = Math.max(-32768, Math.min(32767, R[i + k] * 32767));
    }
    const out = ch > 1 ? enc.encodeBuffer(l16.subarray(0, n), r16.subarray(0, n)) : enc.encodeBuffer(l16.subarray(0, n));
    if (out.length) parts.push(new Uint8Array(out));
    onProgress(i / L.length);
    await new Promise(r => setTimeout(r, 0));   // dejar respirar a la página
  }
  const last = enc.flush(); if (last.length) parts.push(new Uint8Array(last));
  return new File(parts as BlobPart[], name.replace(/\.[^.]+$/, "") + ".mp3", { type: "audio/mpeg" });
}
async function resample(buf: AudioBuffer, sr: number) {
  const off = new OfflineAudioContext(buf.numberOfChannels, Math.ceil(buf.duration * sr), sr);
  const s = off.createBufferSource(); s.buffer = buf; s.connect(off.destination); s.start();
  return off.startRendering();
}

/* ---------- tempo ---------- */
export async function tempoOf(buf: AudioBuffer, hint?: number): Promise<Tempo> {
  return detectTempo(await render(buf, 22050, false), 22050, hint);
}

/* ---------- voz ---------- */
export const MODELS = {
  rapido: { id: "onnx-community/whisper-base_timestamped", label: "rápido (≈100 MB la primera vez)" },
  preciso: { id: "onnx-community/whisper-small_timestamped", label: "más preciso y más lento (≈300 MB la primera vez)" },
};
let worker: Worker | null = null;
export function listen(buf: AudioBuffer, language: string | undefined, model: string, on: { load: (x: number) => void; progress: (x: number) => void }, signal?: { cancel: boolean }): Promise<HeardWord[]> {
  return (async () => {
    const audio = await render(buf, 16000, true);
    worker ??= new Worker(new URL("./asr.worker.ts", import.meta.url), { type: "module" });
    const w = worker;
    return new Promise<HeardWord[]>((ok, ko) => {
      const timer = setInterval(() => { if (signal?.cancel) { clearInterval(timer); w.terminate(); worker = null; ko(new Error("cancelado")); } }, 300);
      w.onmessage = (e: MessageEvent) => {
        const m = e.data;
        if (m.type === "load") on.load(m.progress);
        else if (m.type === "progress") on.progress(m.progress);
        else if (m.type === "words") { clearInterval(timer); ok(m.words); }
        else if (m.type === "error") { clearInterval(timer); ko(new Error(m.message)); }
      };
      w.onerror = e => { clearInterval(timer); ko(new Error(e.message || "el reconocimiento de voz ha fallado")); };
      w.postMessage({ audio, language, model }, [audio.buffer]);
    });
  })();
}

/* Idioma de la letra: catalán si lo parece, si no castellano. */
export function guessLanguage(lines: LyricLine[]): string {
  const txt = " " + lines.map(l => l.words.map(w => w.text).join(" ")).join(" ").toLowerCase() + " ";
  const ca = (txt.match(/ (amb|els|per|perquè|llum|nosaltres|tu ets|i|meu|teva|ara|molt|també) /g) || []).length;
  const es = (txt.match(/ (con|los|para|porque|luz|nosotros|y|mío|tuya|ahora|muy|también|que) /g) || []).length;
  return ca > es * 0.6 ? "catalan" : "spanish";
}

/* ---------- todo junto ---------- */
export interface AutoResult {
  tempo: Tempo;
  sync?: LyricSync;               // si la canción tiene letra y se ha oído voz
  align?: AlignResult;
  heard: number;                  // palabras oídas
}
export type Step = "comprimir" | "subir" | "tempo" | "modelo" | "escuchar" | "colocar" | "listo";

export async function autoSync(song: Song, buf: AudioBuffer, audioName: string, opts: {
  model: string; step: (s: Step, progress?: number) => void; signal?: { cancel: boolean };
}): Promise<AutoResult> {
  opts.step("tempo");
  const tempo = await tempoOf(buf, song.bpm);
  const lines = linesFromSong(song);
  if (!lines.length) return { tempo, heard: 0 };
  opts.step("modelo", 0);
  const heard = await listen(buf, guessLanguage(lines), opts.model, {
    load: x => opts.step("modelo", x),
    progress: x => opts.step("escuchar", x),
  }, opts.signal);
  opts.step("colocar");
  const align = alignLyrics(lines, heard, buf.duration);
  const sync: LyricSync = { audioName, durationSec: Math.round(buf.duration * 1000) / 1000, lines: align.lines, updatedAt: new Date().toISOString() };
  return { tempo, sync, align, heard: heard.length };
}

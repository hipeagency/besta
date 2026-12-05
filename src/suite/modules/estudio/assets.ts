/* El audio de las maquetas. Cada archivo se guarda en este navegador
   (IndexedDB) para abrir rápido y sin conexión; con datos reales,
   además, se sube al almacenamiento de la banda («musica») para que
   los demás lo tengan. Aquí también: formas de onda y WAV/MP3. */
import { api, DATA_MODE } from "@/data/api";
import type { StudioAsset } from "@/data/types";

// ---------- caché local ----------
const IDB = "besta-estudio-audio";
let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((ok, ko) => {
    const r = indexedDB.open(IDB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("f");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { dbp = null; ko(r.error); };
  });
  return dbp;
}
function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T> {
  return db().then(d => new Promise<T>((ok, ko) => {
    const t = d.transaction("f", mode);
    const req = fn(t.objectStore("f"));
    t.oncomplete = () => ok((req ? req.result : undefined) as T);
    t.onerror = () => ko(t.error);
    t.onabort = () => ko(t.error ?? new Error("No cabe en el navegador: libera espacio o borra maquetas viejas."));
  }));
}
export const cache = {
  get: (k: string) => tx<Blob | undefined>("readonly", s => s.get(k)).then(v => v ?? null).catch(() => null),
  put: (k: string, v: Blob) => tx<void>("readwrite", s => { s.put(v, k); }),
  del: (k: string) => tx<void>("readwrite", s => { s.delete(k); }).catch(() => {}),
};

/** Guarda el archivo aquí y, con datos reales, en el almacenamiento. Devuelve la url guardada (si hay). */
export async function storeAsset(id: string, blob: Blob, name: string): Promise<string | undefined> {
  await cache.put(id, blob);
  // Que el navegador no lo borre por falta de espacio (si deja).
  navigator.storage?.persist?.().catch(() => {});
  if (DATA_MODE !== "supabase") return undefined;
  const file = new File([blob], `estudio-${name}`.replace(/[^\w.-]+/g, "-").slice(0, 80) + extOf(blob), { type: blob.type || "audio/wav" });
  return api.uploadFile("musica", file);
}
const extOf = (b: Blob) => (/wav/.test(b.type) ? ".wav" : /mpeg|mp3/.test(b.type) ? ".mp3" : /ogg/.test(b.type) ? ".ogg" : /aiff/.test(b.type) ? ".aif" : /flac/.test(b.type) ? ".flac" : /mp4|m4a|aac/.test(b.type) ? ".m4a" : "");

/** El archivo de un asset: de la caché o, si no está, del almacenamiento (y se queda en caché). */
export async function fetchAsset(a: StudioAsset): Promise<Blob> {
  const hit = await cache.get(a.id);
  if (hit) return hit;
  if (!a.url) throw new Error(`«${a.name}» no está en este ordenador${DATA_MODE === "supabase" ? "" : " (en modo de prueba el audio solo vive en el navegador donde se subió)"}.`);
  const res = await fetch(await api.fileUrl(a.url));
  if (!res.ok) throw new Error(`No se pudo bajar «${a.name}».`);
  const blob = await res.blob();
  cache.put(a.id, blob).catch(() => {});
  return blob;
}

// ---------- decodificar ----------
/** Decodifica y, si es un «estéreo» con los dos lados iguales, lo deja en mono (la mitad de memoria). */
export async function decode(ctx: BaseAudioContext, blob: Blob): Promise<AudioBuffer> {
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  if (buf.numberOfChannels !== 2) return buf;
  const l = buf.getChannelData(0), r = buf.getChannelData(1);
  const step = Math.max(1, Math.floor(l.length / 20000));
  for (let i = 0; i < l.length; i += step) if (Math.abs(l[i] - r[i]) > 1e-4) return buf;
  const mono = ctx.createBuffer(1, buf.length, buf.sampleRate);
  mono.copyToChannel(l, 0);
  return mono;
}

const reversed = new WeakMap<AudioBuffer, AudioBuffer>();
/** El mismo audio al revés (para «reverse intro» y efectos de ese tipo). */
export function reverseOf(ctx: BaseAudioContext, b: AudioBuffer): AudioBuffer {
  let r = reversed.get(b);
  if (r) return r;
  r = ctx.createBuffer(b.numberOfChannels, b.length, b.sampleRate);
  for (let c = 0; c < b.numberOfChannels; c++) {
    const src = b.getChannelData(c), dst = r.getChannelData(c), n = src.length;
    for (let i = 0; i < n; i++) dst[i] = src[n - 1 - i];
  }
  reversed.set(b, r);
  return r;
}

// ---------- formas de onda ----------
/* Máximo por bloque de 256 muestras (todas las pistas juntas): con eso
   se dibuja cualquier zoom sin volver a recorrer el audio. */
export const PEAK_BIN = 256;
export interface Peaks { bin: number; sr: number; max: Float32Array }
export function computePeaks(b: AudioBuffer): Peaks {
  const n = Math.ceil(b.length / PEAK_BIN), max = new Float32Array(n);
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < n; i++) {
      let m = max[i];
      const end = Math.min(d.length, (i + 1) * PEAK_BIN);
      for (let j = i * PEAK_BIN; j < end; j++) { const v = d[j] < 0 ? -d[j] : d[j]; if (v > m) m = v; }
      max[i] = m;
    }
  }
  return { bin: PEAK_BIN, sr: b.sampleRate, max };
}
export function reversePeaks(p: Peaks): Peaks {
  const max = new Float32Array(p.max.length);
  for (let i = 0; i < max.length; i++) max[i] = p.max[max.length - 1 - i];
  return { ...p, max };
}
/** Pico de un tramo (para «normalizar» un clip). */
export function peakOf(b: AudioBuffer, from: number, to: number) {
  let m = 0;
  const a = Math.max(0, Math.floor(from * b.sampleRate)), z = Math.min(b.length, Math.ceil(to * b.sampleRate));
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = a; i < z; i++) { const v = Math.abs(d[i]); if (v > m) m = v; }
  }
  return m;
}

// ---------- WAV ----------
export function encodeWav(chans: Float32Array[], sr: number, bits: 16 | 24 = 24): Blob {
  const nCh = chans.length, n = chans[0]?.length ?? 0, bps = bits / 8;
  const data = n * nCh * bps;
  const ab = new ArrayBuffer(44 + data), v = new DataView(ab);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + data, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nCh, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * nCh * bps, true); v.setUint16(32, nCh * bps, true); v.setUint16(34, bits, true);
  str(36, "data"); v.setUint32(40, data, true);
  let o = 44;
  const max = bits === 16 ? 32767 : 8388607;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nCh; c++) {
      let s = chans[c][i];
      if (bits === 16) s += (Math.random() - Math.random()) / max;   // dither suave
      s = Math.max(-1, Math.min(1, s));
      const q = Math.round(s * max);
      if (bits === 16) { v.setInt16(o, q, true); o += 2; }
      else { v.setUint8(o, q & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setUint8(o + 2, (q >> 16) & 255); o += 3; }
    }
  }
  return new Blob([ab], { type: "audio/wav" });
}
export const bufferChannels = (b: AudioBuffer) => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));

// ---------- MP3 ----------
/** MP3 para las demos (pesa una décima parte que el WAV). El codificador solo se carga al exportar. */
export async function encodeMp3(b: AudioBuffer, kbps = 256, onProgress?: (f: number) => void): Promise<Blob> {
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  const nCh = Math.min(2, b.numberOfChannels);
  const enc = new Mp3Encoder(nCh, b.sampleRate, kbps);
  const toI16 = (f: Float32Array) => {
    const o = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i])); o[i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
    return o;
  };
  const L = toI16(b.getChannelData(0)), R = nCh > 1 ? toI16(b.getChannelData(1)) : undefined;
  const parts: BlobPart[] = [];
  const step = 1152 * 64;
  for (let i = 0; i < L.length; i += step) {
    const out = enc.encodeBuffer(L.subarray(i, i + step), R?.subarray(i, i + step));
    if (out.length) parts.push(new Uint8Array(out));
    onProgress?.(i / L.length);
    if ((i / step) % 8 === 0) await new Promise(r => setTimeout(r, 0));  // que no se congele la pantalla
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end));
  return new Blob(parts, { type: "audio/mpeg" });
}

/** Bytes → «12,4 MB» */
export const fmtSize = (n: number) => n > 1e9 ? `${(n / 1e9).toFixed(1).replace(".", ",")} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`;

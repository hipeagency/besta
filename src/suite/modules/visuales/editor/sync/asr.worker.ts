/* Reconocimiento de voz en el navegador (Whisper, de código abierto, con
   Transformers.js). Corre en un hilo aparte para que la página no se
   congele. El modelo se baja una vez (unos 100 MB) y el navegador lo
   guarda para las siguientes. Recibe audio a 16 kHz mono y devuelve las
   palabras con su tiempo. */
/* La librería se carga de un CDN público (no va dentro de la web: pesa
   mucho y solo se usa aquí). Versión fija para que no cambie sola. */
const LIB = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let lib: any = null;
async function transformers() {
  if (!lib) { lib = await import(/* @vite-ignore */ LIB); lib.env.allowLocalModels = false; }
  return lib;
}

type Msg = { audio: Float32Array; language?: string; model: string };
type Out =
  | { type: "load"; progress: number }
  | { type: "progress"; progress: number }
  | { type: "words"; words: { text: string; start: number; end: number }[] }
  | { type: "error"; message: string };
const post = (m: Out) => (self as unknown as Worker).postMessage(m);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let asr: any = null, loaded = "";
const files = new Map<string, { loaded: number; total: number }>();

async function load(model: string) {
  if (asr && loaded === model) return asr;
  const { pipeline } = await transformers();
  const onProgress = (p: { status: string; file?: string; loaded?: number; total?: number }) => {
    if (p.status === "progress" && p.file) {
      files.set(p.file, { loaded: p.loaded ?? 0, total: p.total ?? 0 });
      let a = 0, b = 0; for (const f of files.values()) { a += f.loaded; b += f.total; }
      if (b) post({ type: "load", progress: a / b });
    }
  };
  try {
    asr = await pipeline("automatic-speech-recognition", model, { device: "wasm", dtype: { encoder_model: "fp32", decoder_model_merged: "q8" }, progress_callback: onProgress });
  } catch {
    // si no hay esa variante del modelo, la de serie
    asr = await pipeline("automatic-speech-recognition", model, { device: "wasm", progress_callback: onProgress });
  }
  loaded = model;
  return asr;
}

self.onmessage = async (e: MessageEvent<Msg>) => {
  const { audio, language, model } = e.data;
  try {
    const run = await load(model);
    post({ type: "load", progress: 1 });
    /* Ventanas propias de 28 s que se solapan 3 s (Whisper escucha de 30 en
       30 y sus tiempos por palabra fallan si se le deja trocear a él). */
    const SR = 16000, WIN = 28, HOP = 25;
    const total = audio.length / SR;
    const words: { text: string; start: number; end: number }[] = [];
    for (let w0 = 0; w0 < total; w0 += HOP) {
      const slice = audio.subarray(Math.floor(w0 * SR), Math.min(audio.length, Math.floor((w0 + WIN) * SR)));
      // saltar los trozos casi en silencio
      let e2 = 0; for (let i = 0; i < slice.length; i += 8) e2 += slice[i] * slice[i];
      if (Math.sqrt(e2 / (slice.length / 8)) > 0.004) {
        const res = await run(slice, { return_timestamps: "word", language, task: "transcribe" });
        // de cada ventana, lo que cae en su tramo propio (sin el solape repetido)
        const from = w0 === 0 ? -1 : w0 + 1.5, to = w0 + HOP + 1.5 >= total ? Infinity : w0 + HOP + 1.5;
        for (const c of res.chunks ?? []) {
          const [s, en] = c.timestamp as [number, number | null];
          const start = w0 + (s ?? 0), end = w0 + (en ?? (s ?? 0) + 0.3);
          if (start >= from && start < to) words.push({ text: String(c.text).trim(), start, end });
        }
      }
      post({ type: "progress", progress: Math.min(1, (w0 + HOP) / total) });
    }
    post({ type: "words", words });
  } catch (err) {
    post({ type: "error", message: (err as Error).message || String(err) });
  }
};

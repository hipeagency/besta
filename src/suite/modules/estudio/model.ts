/* El estudio, sin audio: efectos, preajustes, familias de pista y la
   lectura de los stems que nos pasan («04 - bass arreglo.wav»,
   «XXX GUIT L.wav», «No fue por no amar Stems 95bpm»…). */
import { uid } from "@/data/api";
import type { StudioClip, StudioFamily, StudioFx, StudioFxType, StudioPreset, StudioSession, StudioTrack } from "@/data/types";

// ---------- números ----------
export const dbToGain = (db: number) => (db <= -60 ? 0 : Math.pow(10, db / 20));
export const gainToDb = (g: number) => (g <= 0.001 ? -60 : 20 * Math.log10(g));
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const beatLen = (s: Pick<StudioSession, "bpm">) => 60 / s.bpm;
export const barLen = (s: Pick<StudioSession, "bpm" | "beats">) => (60 / s.bpm) * s.beats;
export const clipEnd = (c: StudioClip) => c.start + c.length;

/** 75.3 s → «1:15.3» */
export function fmtClock(sec: number) {
  const neg = sec < 0; const s = Math.abs(sec);
  const m = Math.floor(s / 60), r = s - m * 60;
  return `${neg ? "-" : ""}${m}:${r < 10 ? "0" : ""}${r.toFixed(1)}`;
}
/** posición en compases: «015.3.2» (compás.pulso.semicorchea) */
export function fmtBars(sec: number, s: Pick<StudioSession, "bpm" | "beats">) {
  const beat = sec / beatLen(s);
  const bar = Math.floor(beat / s.beats) + 1;
  const b = Math.floor(((beat % s.beats) + s.beats) % s.beats) + 1;
  const six = Math.floor(((beat % 1) + 1) % 1 * 4) + 1;
  return `${String(bar).padStart(3, "0")}.${b}.${six}`;
}
export const fmtDb = (db: number) => (db <= -60 ? "−∞" : (db > 0 ? "+" : db < 0 ? "−" : "") + Math.abs(db).toFixed(1).replace(".", ","));

// ---------- familias ----------
export const FAMILIES: { id: StudioFamily; name: string; group?: string }[] = [
  { id: "bateria", name: "batería", group: "batería" },
  { id: "perc", name: "percusión", group: "batería" },
  { id: "bajo", name: "bajo" },
  { id: "guitarra", name: "guitarra", group: "guitarras" },
  { id: "teclas", name: "teclas", group: "teclas" },
  { id: "sinte", name: "sinte", group: "teclas" },
  { id: "voz", name: "voz", group: "voces" },
  { id: "coros", name: "coros", group: "voces" },
  { id: "otros", name: "otros" },
];
export const familyName = (f: StudioFamily) => FAMILIES.find(x => x.id === f)?.name ?? f;
const ORDER = FAMILIES.map(f => f.id);

/* Palabras de los nombres de archivo → familia. En el orden en que se
   prueban: «coro» antes que «voz» («voz coro»), «bass» antes que «drum»
   («bass drum» no aparece, «drum loop» sí). */
const WORDS: [StudioFamily, RegExp][] = [
  ["coros", /\b(coros?|backing|bvs?|apoyos?|choir|armon[ií]as?|dobles?)\b/i],
  ["voz", /\b(voz|veu|vox|vocals?|lead ?voc|acapella|acapela|cantante)\b/i],
  ["bajo", /\b(bass|bajo|baix|sub)\b/i],
  ["perc", /\b(perc(usi[oó]n)?|shaker|pandero|tamb|conga|bongo|clap|palmas)\b/i],
  ["bateria", /\b(drums?|bater[ií]a|kick|bombo|snare|caja|hi ?hat|hats?|crash(es)?|ride|toms?|overheads?|oh|room|beat|loop rmx)\b/i],
  ["guitarra", /\b(gtr|guit(ar|arra)?s?|guitars?|crunch|ac|acoustic|ac[uú]stica|arpg?|riff|solo)\b/i],
  ["teclas", /\b(keys?|keyboards?|teclas|piano|rhodes|organ|[oó]rgano|grand)\b/i],
  ["sinte", /\b(synth|sinte|sintetizador|pad|strings|cuerdas|lead motiv|arp|lejano)\b/i],
];

export function guessFamily(name: string): StudioFamily {
  const n = name.replace(/[_\-.]+/g, " ");
  for (const [f, re] of WORDS) if (re.test(n)) return f;
  return "otros";
}

/** «04 - bass arreglo.wav» → «bass arreglo» · «XXX GUIT L.wav» → «guit L» · «PERDIDO DRUMS.wav» (tema «PERDIDO») → «drums» */
export function cleanName(file: string, song?: string) {
  let n = file.replace(/\.[a-z0-9]{2,4}$/i, "");
  n = n.replace(/\.dup\d+$/i, " 2");
  n = n.replace(/^\s*\d{1,3}\s*[-_.)]?\s*/, "");            // número de pista delante
  n = n.replace(/^(xxx|stem|stems)\s+/i, "");
  if (song) {
    const first = song.trim().split(/\s+/)[0];
    if (first && first.length > 2) n = n.replace(new RegExp("^" + first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s+", "i"), "");
  }
  n = n.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  // MAYÚSCULAS → minúsculas, pero L y R sueltas se quedan
  if (n === n.toUpperCase()) n = n.toLowerCase().replace(/\b([lr])\b/g, m => m.toUpperCase());
  return n || file;
}

/** L/R al final del nombre: «voz L», «GUIT R», «ac l», «hi hat (R)» → paneo. */
export function guessPan(name: string): number {
  const n = name.replace(/\.[a-z0-9]{2,4}$/i, "").trim();
  if (/(^|[\s_(\-])(l|left|izq)\)?$/i.test(n)) return -0.7;
  if (/(^|[\s_(\-])(r|right|der)\)?$/i.test(n)) return 0.7;
  return 0;
}

/** «No fue por no amar Stems 95bpm» → 95 · «IBIZA (150bpm Em)» → 150 · «MAXIM_BEAT 137BPM E MAJOR» → 137 */
export function guessBpm(text: string): number | undefined {
  const m = text.match(/(\d{2,3}(?:[.,]\d+)?)\s*bpm/i);
  if (!m) return undefined;
  const v = Number(m[1].replace(",", "."));
  return v >= 40 && v <= 260 ? Math.round(v * 100) / 100 : undefined;
}

/** «150bpm Em» → «Mi m» · «E MAJOR» → «Mi» · «Am» → «La m». */
const NOTE: Record<string, string> = { c: "Do", d: "Re", e: "Mi", f: "Fa", g: "Sol", a: "La", b: "Si" };
export function guessKey(raw: string): string | undefined {
  const text = raw.replace(/\b(major|mayor)\b/gi, "maj").replace(/\b(minor|menor)\b/gi, "min");
  const m = text.match(/\b([A-G])([#b♯♭]?)\s*(m(?:in(?:or)?)?|maj(?:or)?|mayor|menor)?\b(?=[\s)_\-]|$)/);
  if (!m) return undefined;
  // una letra suelta sin modo («E» de un nombre) no basta, salvo junto a bpm
  if (!m[3] && !/bpm/i.test(text)) return undefined;
  const acc = m[2] === "#" || m[2] === "♯" ? "#" : m[2] === "b" || m[2] === "♭" ? "b" : "";
  const minor = !!m[3] && /^m(in|enor)?/i.test(m[3]) && !/^maj|mayor/i.test(m[3]);
  return `${NOTE[m[1].toLowerCase()]}${acc}${minor ? " m" : ""}`;
}

/** Título de la maqueta desde la carpeta: «No me sale olvidarte - Individuales OUT» → «No me sale olvidarte». */
export function guessTitle(folder: string) {
  return folder
    .replace(/\(.*?\)/g, " ")
    .replace(/\b\d{2,3}\s*bpm\b/gi, " ")
    .replace(/\bstems?\b/gi, " ")
    .replace(/\s+-\s+.*$/, "")
    .replace(/\s+/g, " ").trim() || folder;
}

/* Orden de las pistas al importar: batería, perc, bajo, guitarras,
   teclas, sinte, voces, coros, otros; dentro, como venían. */
export const familyRank = (f: StudioFamily) => ORDER.indexOf(f);

// ---------- efectos ----------
export interface FxParam {
  key: string; label: string; min: number; max: number; def: number;
  unit?: string; log?: boolean; step?: number; options?: string[]; advanced?: boolean;
}
export interface FxDef { type: StudioFxType; name: string; desc: string; params: FxParam[]; master?: boolean }

export const DIVISIONS = ["1/4", "1/8", "1/8 con puntillo", "1/16", "1/4 con puntillo", "1/2", "tresillo de 1/8"];
export const divisionBeats = [1, 0.5, 0.75, 0.25, 1.5, 2, 1 / 3];
export const SPACES = ["local", "sala", "placa", "iglesia"];

export const FX: FxDef[] = [
  { type: "eq", name: "EQ", desc: "Quita graves que sobran y da brillo o cuerpo.", params: [
    { key: "hpf", label: "corte", min: 20, max: 500, def: 20, unit: "Hz", log: true },
    { key: "low", label: "graves", min: -15, max: 15, def: 0, unit: "dB", step: 0.5 },
    { key: "mid", label: "medios", min: -15, max: 15, def: 0, unit: "dB", step: 0.5 },
    { key: "midF", label: "frec.", min: 200, max: 8000, def: 1000, unit: "Hz", log: true },
    { key: "high", label: "agudos", min: -15, max: 15, def: 0, unit: "dB", step: 0.5 },
    { key: "midQ", label: "ancho", min: 0.3, max: 6, def: 1, log: true, advanced: true },
    { key: "lowF", label: "frec. graves", min: 60, max: 400, def: 120, unit: "Hz", log: true, advanced: true },
    { key: "highF", label: "frec. agudos", min: 2000, max: 16000, def: 8000, unit: "Hz", log: true, advanced: true },
  ] },
  { type: "comp", name: "compresor", desc: "Iguala lo fuerte y lo flojo: voz y bajo siempre delante.", params: [
    { key: "threshold", label: "umbral", min: -60, max: 0, def: -20, unit: "dB", step: 0.5 },
    { key: "ratio", label: "ratio", min: 1, max: 20, def: 4, unit: ":1", step: 0.1, log: true },
    { key: "makeup", label: "ganancia", min: 0, max: 24, def: 3, unit: "dB", step: 0.5 },
    { key: "attack", label: "ataque", min: 1, max: 100, def: 10, unit: "ms", log: true, advanced: true },
    { key: "release", label: "relajación", min: 30, max: 1000, def: 150, unit: "ms", log: true, advanced: true },
  ] },
  { type: "tubo", name: "tubo", desc: "Saturación de válvula: calor en bajo, batería o máster.", params: [
    { key: "drive", label: "calor", min: 0, max: 100, def: 30, unit: "%" },
    { key: "tone", label: "tono", min: -100, max: 100, def: 0 },
    { key: "out", label: "salida", min: -18, max: 6, def: 0, unit: "dB", step: 0.5 },
    { key: "mix", label: "mezcla", min: 0, max: 100, def: 100, unit: "%", advanced: true },
  ] },
  { type: "puerta", name: "puerta", desc: "Calla el ruido entre frases y el zumbido del ampli.", params: [
    { key: "threshold", label: "umbral", min: -80, max: 0, def: -45, unit: "dB", step: 0.5 },
    { key: "release", label: "cierre", min: 10, max: 500, def: 80, unit: "ms", log: true },
    { key: "range", label: "cuánto", min: 0, max: 80, def: 40, unit: "dB" },
  ] },
  { type: "deesser", name: "de-esser", desc: "Suaviza las eses y las tes que pinchan en la voz.", params: [
    { key: "freq", label: "frec.", min: 3000, max: 10000, def: 6000, unit: "Hz", log: true },
    { key: "threshold", label: "umbral", min: -60, max: 0, def: -28, unit: "dB", step: 0.5 },
    { key: "amount", label: "cuánto", min: 0, max: 18, def: 8, unit: "dB", step: 0.5 },
  ] },
  { type: "doble", name: "doblador", desc: "Abre una voz o una guitarra a los lados, como si fueran dos tomas.", params: [
    { key: "width", label: "ancho", min: 0, max: 100, def: 60, unit: "%" },
    { key: "depth", label: "movimiento", min: 0, max: 100, def: 35, unit: "%" },
    { key: "mix", label: "mezcla", min: 0, max: 100, def: 50, unit: "%" },
  ] },
  { type: "delay", name: "delay", desc: "Eco a tempo de la canción. Ida y vuelta entre lados si quieres.", params: [
    { key: "division", label: "tiempo", min: 0, max: DIVISIONS.length - 1, def: 1, options: DIVISIONS },
    { key: "feedback", label: "repeticiones", min: 0, max: 90, def: 30, unit: "%" },
    { key: "mix", label: "mezcla", min: 0, max: 100, def: 20, unit: "%" },
    { key: "tone", label: "tono", min: 1000, max: 16000, def: 5000, unit: "Hz", log: true, advanced: true },
    { key: "pingpong", label: "lados", min: 0, max: 1, def: 1, options: ["centro", "ida y vuelta"], advanced: true },
  ] },
  { type: "reverb", name: "reverb", desc: "Espacios: el local, una sala, placa o una iglesia.", params: [
    { key: "space", label: "espacio", min: 0, max: SPACES.length - 1, def: 1, options: SPACES },
    { key: "decay", label: "cola", min: 0.3, max: 6, def: 1.8, unit: "s", step: 0.1, log: true },
    { key: "mix", label: "mezcla", min: 0, max: 100, def: 20, unit: "%" },
    { key: "predelay", label: "pre-retardo", min: 0, max: 120, def: 20, unit: "ms", advanced: true },
    { key: "tone", label: "brillo", min: 1500, max: 16000, def: 7000, unit: "Hz", log: true, advanced: true },
  ] },
  { type: "filtro", name: "filtro", desc: "Teléfono, radio o barrido para intros y puentes.", params: [
    { key: "mode", label: "tipo", min: 0, max: 2, def: 0, options: ["quita agudos", "quita graves", "teléfono"] },
    { key: "freq", label: "frec.", min: 80, max: 18000, def: 2500, unit: "Hz", log: true },
    { key: "reso", label: "resonancia", min: 0.5, max: 12, def: 1, log: true },
  ] },
  { type: "limitador", name: "limitador", desc: "En el máster: sube el volumen sin que nada pase de 0 dB.", master: true, params: [
    { key: "gain", label: "volumen", min: 0, max: 18, def: 4, unit: "dB", step: 0.5 },
    { key: "ceiling", label: "techo", min: -6, max: 0, def: -1, unit: "dB", step: 0.1 },
    { key: "release", label: "relajación", min: 20, max: 500, def: 80, unit: "ms", log: true, advanced: true },
  ] },
];
export const fxDef = (t: StudioFxType) => FX.find(f => f.type === t)!;

export function makeFx(type: StudioFxType, params: Record<string, number> = {}, on = true): StudioFx {
  const def = fxDef(type);
  return { id: uid("fx"), type, on, params: { ...Object.fromEntries(def.params.map(p => [p.key, p.def])), ...params } };
}

/** Texto corto para la ranura del mezclador. */
export function fxShort(f: StudioFx) {
  if (f.type === "reverb") return SPACES[f.params.space] ?? "reverb";
  if (f.type === "delay") return "delay " + (DIVISIONS[f.params.division] ?? "").split(" ")[0];
  return fxDef(f.type).name;
}

export function fmtParam(p: FxParam, v: number) {
  if (p.options) return p.options[Math.round(v)] ?? "";
  if (p.unit === "Hz") return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1).replace(".", ",")} k` : `${Math.round(v)}`;
  if (p.unit === "dB") return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(Math.abs(v) < 10 && p.step && p.step < 1 ? 1 : 0).replace(".", ",");
  if (p.unit === ":1") return v.toFixed(v < 10 ? 1 : 0).replace(".", ",") + ":1";
  if (p.unit === "s") return v.toFixed(1).replace(".", ",") + " s";
  if (p.key === "hpf" && v <= 20) return "no";
  if (p.key === "tone" && p.unit === undefined) return v === 0 ? "0" : (v > 0 ? "+" : "−") + Math.abs(Math.round(v));
  return `${Math.round(v)}${p.unit === "%" ? " %" : p.unit === "ms" ? " ms" : ""}`;
}

// ---------- preajustes de la casa ----------
/* Pensados para lo que hacemos: voz al frente con dobles y coros
   apilados, muchas guitarras (limpias, crunch, arpegios), loops de
   batería y sintes «lejanos», bajo redondo. */
type P = Omit<StudioPreset, "id">;
const fx = (type: StudioFxType, params: Record<string, number> = {}, on = true) => ({ type, on, params: makeFx(type, params).params });
export const HOUSE_PRESETS: P[] = [
  { name: "voz besta", family: "voz", fx: [fx("eq", { hpf: 90, low: -1.5, mid: 2, midF: 3200, high: 2.5 }), fx("comp", { threshold: -22, ratio: 4, makeup: 4, attack: 8, release: 120 }), fx("deesser", { threshold: -30, amount: 7 }), fx("delay", { division: 1, feedback: 18, mix: 9, tone: 4000 }), fx("reverb", { space: 2, decay: 1.6, mix: 16, predelay: 30 })] },
  { name: "voz doblada", family: "voz", fx: [fx("eq", { hpf: 110, mid: 1.5, midF: 3000, high: 3 }), fx("comp", { threshold: -24, ratio: 5, makeup: 5 }), fx("doble", { width: 70, depth: 40, mix: 45 }), fx("reverb", { space: 1, decay: 1.4, mix: 14 })] },
  { name: "coros", family: "coros", fx: [fx("eq", { hpf: 160, low: -3, mid: -2, midF: 500, high: 3 }), fx("comp", { threshold: -24, ratio: 3, makeup: 3 }), fx("deesser", { threshold: -32, amount: 9 }), fx("reverb", { space: 1, decay: 2.2, mix: 26 })] },
  { name: "guitarra limpia", family: "guitarra", fx: [fx("eq", { hpf: 90, mid: -2, midF: 400, high: 2 }), fx("comp", { threshold: -18, ratio: 2.5, makeup: 2 }), fx("reverb", { space: 1, decay: 1.5, mix: 12 })] },
  { name: "guitarra crunch", family: "guitarra", fx: [fx("eq", { hpf: 100, low: -2, mid: 2, midF: 1800 }), fx("tubo", { drive: 35, tone: 10 }), fx("reverb", { space: 0, decay: 0.8, mix: 10 })] },
  { name: "arpegio con eco", family: "guitarra", fx: [fx("eq", { hpf: 120, high: 2 }), fx("delay", { division: 2, feedback: 35, mix: 22, tone: 5000 }), fx("reverb", { space: 2, decay: 2.4, mix: 20 })] },
  { name: "bajo redondo", family: "bajo", fx: [fx("eq", { hpf: 35, low: 2, mid: -3, midF: 300, high: -2 }), fx("comp", { threshold: -24, ratio: 5, makeup: 4, attack: 15, release: 200 }), fx("tubo", { drive: 20, tone: -20 })] },
  { name: "batería pegada", family: "bateria", fx: [fx("eq", { hpf: 30, low: 2, mid: -2, midF: 450, high: 2.5 }), fx("comp", { threshold: -18, ratio: 4, makeup: 3, attack: 20, release: 120 }), fx("tubo", { drive: 18, mix: 60 })] },
  { name: "loop de batería", family: "bateria", fx: [fx("eq", { hpf: 40, mid: -2, midF: 500 }), fx("comp", { threshold: -16, ratio: 3, makeup: 2, attack: 25 })] },
  { name: "percusión", family: "perc", fx: [fx("eq", { hpf: 180, high: 2 }), fx("reverb", { space: 1, decay: 1.2, mix: 14 })] },
  { name: "teclas", family: "teclas", fx: [fx("eq", { hpf: 70, mid: -1.5, midF: 350 }), fx("comp", { threshold: -20, ratio: 2, makeup: 1.5 }), fx("reverb", { space: 2, decay: 2, mix: 16 })] },
  { name: "sinte lejano", family: "sinte", fx: [fx("eq", { hpf: 150, high: -3 }), fx("filtro", { mode: 0, freq: 4500, reso: 0.8 }), fx("delay", { division: 2, feedback: 40, mix: 25 }), fx("reverb", { space: 3, decay: 3.5, mix: 35 })] },
  { name: "teléfono", fx: [fx("filtro", { mode: 2, freq: 1400, reso: 1.2 }), fx("tubo", { drive: 45, tone: 20, out: -3 })] },
  { name: "máster maqueta", fx: [fx("eq", { hpf: 25, low: 0.5, high: 1 }), fx("comp", { threshold: -14, ratio: 2, makeup: 1.5, attack: 30, release: 250 }), fx("limitador", { gain: 4, ceiling: -1 })] },
];
const FAMILY_PRESET: Partial<Record<StudioFamily, string>> = {
  voz: "voz besta", coros: "coros", guitarra: "guitarra limpia", bajo: "bajo redondo", bateria: "batería pegada",
  perc: "percusión", teclas: "teclas", sinte: "teclas",
};
export function chainFor(family: StudioFamily, name = ""): StudioFx[] {
  let pick = FAMILY_PRESET[family];
  if (family === "bateria" && /loop/i.test(name)) pick = "loop de batería";
  if (family === "guitarra" && /crunch|dist|drive|fuzz/i.test(name)) pick = "guitarra crunch";
  if (family === "guitarra" && /arp/i.test(name)) pick = "arpegio con eco";
  if ((family === "sinte" || family === "teclas") && /lejan|pad|far/i.test(name)) pick = "sinte lejano";
  if (family === "voz" && /\b[lr]\b|doble|dbl/i.test(name)) pick = "voz doblada";
  const p = HOUSE_PRESETS.find(x => x.name === pick);
  return p ? p.fx.map(f => ({ ...f, id: uid("fx"), params: { ...f.params } })) : [];
}
export const masterChain = () => HOUSE_PRESETS.find(p => p.name === "máster maqueta")!.fx.map(f => ({ ...f, id: uid("fx"), params: { ...f.params } }));

// ---------- construir ----------
export function newTrack(name: string, family: StudioFamily, extra: Partial<StudioTrack> = {}): StudioTrack {
  return { id: uid("t"), name, kind: "audio", family, volume: family === "otros" ? -3 : -4, pan: 0, out: "master", fx: chainFor(family, name), clips: [], ...extra };
}
export function newBus(name: string, family: StudioFamily): StudioTrack {
  const fxs = family === "bateria" ? [makeFx("comp", { threshold: -12, ratio: 2, makeup: 1, attack: 30, release: 200 })]
    : family === "voz" ? [makeFx("comp", { threshold: -10, ratio: 1.8, makeup: 1, attack: 20, release: 200 })] : [];
  return { id: uid("b"), name, kind: "bus", family, volume: 0, pan: 0, out: "master", fx: fxs, clips: [] };
}

export function newSession(p: { title: string; bpm?: number; key?: string; ideaId?: string; songId?: string; by: string }): StudioSession {
  return {
    id: uid("m"), title: p.title, ideaId: p.ideaId, songId: p.songId, bpm: p.bpm ?? 100, beats: 4, key: p.key,
    tracks: [], master: { volume: 0, fx: masterChain() }, markers: [], assets: [],
    click: { on: true, countIn: true, volume: -8 }, createdBy: p.by, updatedBy: p.by, updatedAt: new Date().toISOString(),
  };
}

/* Grupos automáticos al importar: si hay 3 o más pistas de una misma
   familia de grupo (voces, guitarras, batería, teclas) van a su grupo. */
export function autoGroup(s: StudioSession): StudioSession {
  const groups = new Map<string, StudioTrack[]>();
  for (const t of s.tracks) {
    if (t.kind !== "audio" || t.out !== "master") continue;
    const g = FAMILIES.find(f => f.id === t.family)?.group;
    if (!g) continue;
    groups.set(g, [...(groups.get(g) ?? []), t]);
  }
  const tracks = [...s.tracks];
  for (const [g, list] of groups) {
    if (list.length < 3) continue;
    let bus = tracks.find(t => t.kind === "bus" && t.name === g);
    if (!bus) { bus = newBus(g, list[0].family === "coros" ? "voz" : list[0].family === "perc" ? "bateria" : list[0].family); tracks.push(bus); }
    for (const t of list) t.out = bus.id;
  }
  return { ...s, tracks };
}

export const audioTracks = (s: StudioSession) => s.tracks.filter(t => t.kind === "audio");
export const buses = (s: StudioSession) => s.tracks.filter(t => t.kind === "bus");
export function songEnd(s: StudioSession) {
  let e = 0;
  for (const t of s.tracks) for (const c of t.clips) e = Math.max(e, clipEnd(c));
  return e;
}

/* Tramos que suenan de cada clip: si dos se pisan en la misma pista,
   manda el de encima (el último de la lista), como al grabar tomas. */
export interface Segment { trackId: string; clip: StudioClip; from: number; to: number }
export function segments(t: StudioTrack): Segment[] {
  const out: Segment[] = [];
  t.clips.forEach((c, i) => {
    let parts: [number, number][] = [[c.start, clipEnd(c)]];
    for (let j = i + 1; j < t.clips.length && parts.length; j++) {
      const o = t.clips[j]; const a = o.start, b = clipEnd(o);
      parts = parts.flatMap(([x, y]) => {
        if (b <= x || a >= y) return [[x, y] as [number, number]];
        const r: [number, number][] = [];
        if (a > x) r.push([x, a]);
        if (b < y) r.push([b, y]);
        return r;
      });
    }
    for (const [from, to] of parts) if (to - from > 0.002) out.push({ trackId: t.id, clip: c, from, to });
  });
  return out;
}

/** Qué pistas suenan con los solos puestos (un grupo en solo deja sonar las suyas). */
export function audibleTracks(s: StudioSession): Set<string> {
  const anySolo = s.tracks.some(t => t.solo);
  const ok = new Set<string>();
  for (const t of s.tracks) {
    if (t.kind !== "audio") continue;
    if (!anySolo) { ok.add(t.id); continue; }
    const bus = s.tracks.find(b => b.id === t.out);
    if (t.solo || bus?.solo) ok.add(t.id);
  }
  return ok;
}

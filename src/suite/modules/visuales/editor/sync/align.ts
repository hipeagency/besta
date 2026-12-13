/* Colocar la letra de ensayos sobre lo que el reconocimiento de voz ha
   oído en la pista. El reconocimiento se equivoca en palabras sueltas
   (cantando y con la banda detrás), pero la letra la sabemos: basta con
   emparejar en orden las palabras que se parecen (alineamiento de
   secuencias, como el de los correctores) y repartir el resto. */
import type { LyricLine } from "@/data/types";

export interface HeardWord { text: string; start: number; end: number }

export const norm = (w: string) =>
  w.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9ñç]/g, "")
    .replace(/^h/, "").replace(/v/g, "b").replace(/ll/g, "y").replace(/c(?=[ei])/g, "s").replace(/z/g, "s").replace(/qu/g, "k").replace(/c/g, "k");

function lev(a: string, b: string) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, j) => j), cur = new Array<number>(n + 1);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}
/* 0..1: cuánto se parecen dos palabras ya normalizadas. */
export function similar(a: string, b: string) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (Math.min(a.length, b.length) <= 2) return 0;           // las muy cortas, o iguales o nada
  return 1 - lev(a, b) / Math.max(a.length, b.length);
}

export interface AlignResult { lines: LyricLine[]; matched: number; words: number; linesFound: number }

/* lines: la letra (sin tiempos); heard: lo oído, en orden; duration: de la pista. */
export function alignLyrics(lines: LyricLine[], heard: HeardWord[], duration: number): AlignResult {
  const L: { li: number; wi: number; n: string }[] = [];
  lines.forEach((l, li) => l.words.forEach((w, wi) => L.push({ li, wi, n: norm(w.text) })));
  const A = heard.map(h => ({ ...h, n: norm(h.text) })).filter(h => h.n);
  const N = L.length, M = A.length;
  const out = lines.map(l => ({ ...l, t: undefined as number | undefined, end: undefined as number | undefined, words: l.words.map(w => ({ ...w, t: undefined as number | undefined })) }));
  if (!N) return { lines: out, matched: 0, words: 0, linesFound: 0 };

  /* Needleman-Wunsch: emparejar cuesta según el parecido; saltarse una
     palabra de la letra (no se oyó) o una oída (ruido, coros) penaliza poco.
     Los saltos al principio y al final de lo oído son gratis. */
  const GAP_L = -0.35, GAP_A = -0.2, THR = 0.62;
  const W = M + 1;
  const S = new Float32Array((N + 1) * W), T = new Uint8Array((N + 1) * W);   // 1 diagonal, 2 arriba (salta letra), 3 izquierda (salta oído)
  for (let j = 1; j <= M; j++) { S[j] = 0; T[j] = 3; }
  for (let i = 1; i <= N; i++) { S[i * W] = S[(i - 1) * W] + GAP_L; T[i * W] = 2; }
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      const sim = similar(L[i - 1].n, A[j - 1].n);
      const d = S[(i - 1) * W + j - 1] + (sim >= THR ? 1 + sim : -1.2);
      const u = S[(i - 1) * W + j] + GAP_L;
      const l = S[i * W + j - 1] + (i === N ? 0 : GAP_A);
      if (d >= u && d >= l) { S[i * W + j] = d; T[i * W + j] = 1; }
      else if (u >= l) { S[i * W + j] = u; T[i * W + j] = 2; }
      else { S[i * W + j] = l; T[i * W + j] = 3; }
    }
  }
  const at: (number | undefined)[] = new Array(N), atEnd: (number | undefined)[] = new Array(N);
  let i = N, j = M, matched = 0;
  while (i > 0 || j > 0) {
    const k = T[i * W + j];
    if (i > 0 && j > 0 && k === 1) {
      if (similar(L[i - 1].n, A[j - 1].n) >= THR) { at[i - 1] = A[j - 1].start; atEnd[i - 1] = A[j - 1].end; matched++; }
      i--; j--;
    } else if (i > 0 && (k === 2 || j === 0)) i--;
    else j--;
  }

  /* Un emparejamiento suelto y lejos de sus vecinos suele ser un error
     (la misma palabra en otro estribillo): se descarta. */
  const idx = at.map((t, k) => (t == null ? -1 : k)).filter(k => k >= 0);
  for (let q = 0; q < idx.length; q++) {
    const k = idx[q], prev = idx[q - 1], next = idx[q + 1];
    const iso = (prev == null || k - prev > 4) && (next == null || next - k > 4);
    if (iso && L[k].n.length <= 4) { at[k] = undefined; atEnd[k] = undefined; matched--; }
  }

  /* Tiempos de cada línea: su primera palabra encontrada, echando hacia
     atrás lo que tardarían las anteriores (≈ 0,28 s por palabra). */
  const perWord = 0.28;
  const lineStart: (number | undefined)[] = out.map(() => undefined), lineLast: (number | undefined)[] = out.map(() => undefined);
  L.forEach((w, k) => {
    if (at[k] == null) return;
    out[w.li].words[w.wi].t = round(at[k]!);
    if (lineStart[w.li] == null) lineStart[w.li] = at[k]! - w.wi * perWord;
    lineLast[w.li] = Math.max(lineLast[w.li] ?? 0, atEnd[k]! + (out[w.li].words.length - 1 - w.wi) * perWord);
  });
  // que vayan siempre hacia delante
  let last = -1;
  lineStart.forEach((t, li) => { if (t == null) return; if (t <= last) lineStart[li] = undefined; else last = t; });
  // las líneas sin nada oído: repartidas entre sus vecinas según lo largas que son
  const len = out.map(l => l.words.reduce((a, w) => a + w.text.length + 2, 0));
  let a = -1;
  while (a < out.length) {
    let b = a + 1;
    while (b < out.length && lineStart[b] == null) b++;
    if (b > a + 1) {
      const tA = a >= 0 ? (lineLast[a] ?? lineStart[a]! + len[a] * 0.07) : Math.max(0, (lineStart[b] ?? duration) - len.slice(0, b).reduce((x, y) => x + y, 0) * 0.07);
      const tB = b < out.length ? lineStart[b]! : Math.min(duration, tA + len.slice(a + 1).reduce((x, y) => x + y, 0) * 0.08);
      const tot = len.slice(a + 1, b).reduce((x, y) => x + y, 0) || 1;
      let acc = 0;
      for (let k = a + 1; k < b; k++) { lineStart[k] = tA + ((tB - tA) * acc) / tot; acc += len[k]; }
    }
    a = b;
  }
  let found = 0;
  out.forEach((l, li) => {
    l.t = round(Math.max(0, lineStart[li]!));
    if (l.words.some(w => w.t != null)) found++;
    // si la primera palabra no se oyó, que no quede antes de la línea
    l.words.forEach(w => { if (w.t != null && w.t < l.t!) w.t = l.t; });
    if (l.words[0].t == null) l.words[0].t = l.t;
  });
  // final de cada línea: lo que dura cantándola (para que no se quede en pantalla en los instrumentales)
  out.forEach((l, li) => {
    const next = out[li + 1]?.t ?? duration;
    const sung = lineLast[li] != null ? lineLast[li]! + 0.5 : l.t! + len[li] * 0.08 + 0.8;
    l.end = round(Math.min(next, Math.max(l.t! + 0.8, sung)));
  });
  return { lines: out, matched, words: N, linesFound: found };
}

const round = (x: number) => Math.round(x * 1000) / 1000;

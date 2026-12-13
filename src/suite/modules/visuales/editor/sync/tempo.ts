/* Tempo y primer pulso de una pista, sin librerías: la curva de «ataques»
   (subidas de energía) y su autocorrelación. Sale el BPM y dónde cae el
   primer pulso; si la canción ya tenía BPM en ensayos, sirve de pista para
   no confundir el doble o la mitad. */

const FPS = 100;   // 10 ms por muestra de la curva

/* Curva de ataques: energía por bandas (graves, medios, agudos) en escala
   log, y solo lo que sube. Las bandas separan bombo, caja y platos. */
export function onsetCurve(mono: Float32Array, sr: number): { o: Float32Array; fps: number } {
  const hop = Math.round(sr / FPS), n = Math.floor(mono.length / hop);
  // filtros de un polo muy baratos para separar bandas
  const aL = Math.exp((-2 * Math.PI * 200) / sr), aH = Math.exp((-2 * Math.PI * 3000) / sr);
  let lp = 0, lp2 = 0;
  const eL = new Float32Array(n), eM = new Float32Array(n), eH = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let sL = 0, sM = 0, sH = 0;
    for (let i = f * hop, end = i + hop; i < end; i++) {
      const x = mono[i];
      lp = aL * lp + (1 - aL) * x;            // < 200 Hz
      lp2 = aH * lp2 + (1 - aH) * x;          // < 3 kHz
      const lo = lp, mid = lp2 - lp, hi = x - lp2;
      sL += lo * lo; sM += mid * mid; sH += hi * hi;
    }
    eL[f] = Math.log1p(1e3 * sL / hop); eM[f] = Math.log1p(1e3 * sM / hop); eH[f] = Math.log1p(1e3 * sH / hop);
  }
  const o = new Float32Array(n);
  for (let f = 1; f < n; f++) o[f] = Math.max(0, eL[f] - eL[f - 1]) * 1.2 + Math.max(0, eM[f] - eM[f - 1]) + Math.max(0, eH[f] - eH[f - 1]) * 0.8;
  // quitar la media local: que cuenten los ataques, no lo fuerte que suena la sección
  const out = new Float32Array(n), W = 50;
  let acc = 0;
  for (let f = 0; f < n; f++) {
    acc += o[f]; if (f >= W) acc -= o[f - W];
    out[f] = Math.max(0, o[f] - acc / Math.min(f + 1, W));
  }
  return { o: out, fps: sr / hop };   // fps exacto: el salto se redondea
}

function autocorr(o: Float32Array, lag: number) {
  const l0 = Math.floor(lag), fr = lag - l0;
  let s = 0;
  for (let i = 0; i + l0 + 1 < o.length; i++) s += o[i] * (o[i + l0] * (1 - fr) + o[i + l0 + 1] * fr);
  return s;
}

export interface Tempo { bpm: number; offset: number; confidence: number }

export function detectTempo(mono: Float32Array, sr: number, hint?: number): Tempo {
  const { o, fps: F } = onsetCurve(mono, sr);
  // puntuación de cada tempo entre 60 y 200, con preferencia suave por 90-140
  const score = (bpm: number) => {
    const lag = (60 * F) / bpm;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 115) / 0.9) ** 2);
    // sumar también los múltiplos: un tempo real se repite a 2 y 4 pulsos
    return (autocorr(o, lag) + 0.5 * autocorr(o, lag * 2) + 0.25 * autocorr(o, lag * 4)) * (0.6 + 0.4 * prior);
  };
  let best = 120, bestS = -1;
  for (let b = 60; b <= 200; b += 0.5) { const s = score(b); if (s > bestS) { bestS = s; best = b; } }
  // afinar a 0,05 BPM alrededor
  for (let b = best - 0.6; b <= best + 0.6; b += 0.05) { const s = score(b); if (s > bestS) { bestS = s; best = b; } }
  // la pista de ensayos manda entre el doble y la mitad
  if (hint && hint > 40) {
    for (const k of [0.5, 2, 2 / 3, 1.5]) {
      const alt = best * k;
      if (Math.abs(alt - hint) / hint < 0.06 && Math.abs(best - hint) / hint > 0.06 && score(alt) > bestS * 0.55) { best = alt; bestS = score(alt); }
    }
    if (Math.abs(best - hint) / hint < 0.03) {
      // muy cerca de lo que dice ensayos: afinar alrededor de ese valor
      for (let b = hint - 1; b <= hint + 1; b += 0.05) { const s = score(b); if (s > bestS) { bestS = s; best = b; } }
    }
  }
  // afinar con un «peine»: los pulsos tienen que caer en ataques a lo largo de
  // toda la canción, así que un error pequeño de tempo se nota mucho al final
  const comb = (lag: number) => {
    let bp = 0, bs = -1, tot = 0, cnt = 0;
    for (let ph = 0; ph < lag; ph += 0.5) {
      let s = 0;
      for (let k = ph; k < o.length - 1; k += lag) { const i = Math.round(k); s += (o[i] ?? 0) + 0.5 * ((o[i - 1] ?? 0) + (o[i + 1] ?? 0)); }
      tot += s; cnt++;
      if (s > bs) { bs = s; bp = ph; }
    }
    return { ph: bp, s: bs, mean: tot / Math.max(1, cnt) };
  };
  let lag = (60 * F) / best, c = comb(lag);
  for (let b = best * 0.97; b <= best * 1.03; b += 0.02) {
    const l = (60 * F) / b, r = comb(l);
    if (r.s > c.s) { c = r; lag = l; best = b; }
  }
  // las bases suelen ir a click con BPM entero: si el entero puntúa casi igual, ese
  for (const b of [Math.round(best), Math.round(best * 2) / 2]) {
    const r = comb((60 * F) / b);
    if (r.s >= c.s * 0.97) { c = r; best = b; break; }
  }
  const bestPh = c.ph, bestPS = c.s, mean = c.mean;
  return { bpm: Math.round(best * 10) / 10, offset: Math.round((bestPh / F) * 1000) / 1000, confidence: Math.min(1, Math.max(0, (bestPS / Math.max(1e-6, mean) - 1) / 1.5)) };
}

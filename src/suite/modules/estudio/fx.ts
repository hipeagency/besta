/* Los efectos de la casa, hechos con nodos de Web Audio. Cada uno es
   una caja con entrada y salida; set() cambia los ajustes sin cortar.
   Sirven igual para escuchar en vivo que para exportar. */
import type { StudioFx } from "@/data/types";
import { clamp, dbToGain, divisionBeats } from "./model";

export interface FxEnv { bpm: number; live: boolean }
export interface FxNode {
  input: AudioNode;
  output: AudioNode;
  set(p: Record<string, number>, env: FxEnv): void;
  dispose(): void;
  /** dB que está quitando ahora (compresor, de-esser, limitador). */
  reduction?(): number;
  /** Respuesta en frecuencia (dB) para dibujar la curva del EQ. */
  response?(freqs: Float32Array<ArrayBuffer>): Float32Array;
}

/* Al crear un efecto los valores se ponen de golpe; después, al girar
   un mando, se deslizan unos milisegundos para que no chasque. */
let instant = false;
const ramp = (p: AudioParam, v: number, ctx: BaseAudioContext, t = 0.02) => {
  if (!Number.isFinite(v)) return;
  if (instant || ctx instanceof OfflineAudioContext) { p.cancelScheduledValues(0); p.value = v; return; }
  p.setTargetAtTime(v, ctx.currentTime, t);
};
export function setFx(node: FxNode, p: Record<string, number>, env: FxEnv, first = false) {
  instant = first;
  try { node.set(p, env); } finally { instant = false; }
}

/** Mezcla seca/mojada: devuelve los dos caminos y la salida. */
function dryWet(ctx: BaseAudioContext) {
  const input = ctx.createGain(), output = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  input.connect(dry).connect(output);
  wet.connect(output);
  return {
    input, output, dry, wet,
    mix(m: number) { ramp(dry.gain, m > 0.5 ? (1 - m) * 2 : 1, ctx); ramp(wet.gain, m, ctx); },
    dispose() { [input, output, dry, wet].forEach(n => n.disconnect()); },
  };
}

// ---------- EQ ----------
function eq(ctx: BaseAudioContext): FxNode {
  const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.Q.value = 0.707;
  const lo = ctx.createBiquadFilter(); lo.type = "lowshelf";
  const mid = ctx.createBiquadFilter(); mid.type = "peaking";
  const hi = ctx.createBiquadFilter(); hi.type = "highshelf";
  hp.connect(lo).connect(mid).connect(hi);
  const all = [hp, lo, mid, hi];
  return {
    input: hp, output: hi,
    set(p) {
      ramp(hp.frequency, p.hpf <= 20 ? 10 : p.hpf, ctx);
      ramp(lo.frequency, p.lowF ?? 120, ctx); ramp(lo.gain, p.low, ctx);
      ramp(mid.frequency, p.midF, ctx); ramp(mid.gain, p.mid, ctx); ramp(mid.Q, p.midQ ?? 1, ctx);
      ramp(hi.frequency, p.highF ?? 8000, ctx); ramp(hi.gain, p.high, ctx);
    },
    response(freqs) {
      const out = new Float32Array(freqs.length);
      const mag = new Float32Array(freqs.length), ph = new Float32Array(freqs.length);
      for (const f of all) {
        f.getFrequencyResponse(freqs, mag, ph);
        for (let i = 0; i < out.length; i++) out[i] += 20 * Math.log10(Math.max(mag[i], 1e-6));
      }
      return out;
    },
    dispose() { all.forEach(n => n.disconnect()); },
  };
}

// ---------- compresor ----------
function comp(ctx: BaseAudioContext): FxNode {
  const c = ctx.createDynamicsCompressor(), mk = ctx.createGain();
  c.knee.value = 6;
  c.connect(mk);
  return {
    input: c, output: mk,
    set(p) {
      ramp(c.threshold, p.threshold, ctx); ramp(c.ratio, clamp(p.ratio, 1, 20), ctx);
      ramp(c.attack, (p.attack ?? 10) / 1000, ctx); ramp(c.release, (p.release ?? 150) / 1000, ctx);
      ramp(mk.gain, dbToGain(p.makeup), ctx);
    },
    reduction: () => -c.reduction,
    dispose() { c.disconnect(); mk.disconnect(); },
  };
}

// ---------- tubo ----------
function tubo(ctx: BaseAudioContext): FxNode {
  const dw = dryWet(ctx);
  const pre = ctx.createGain(), sh = ctx.createWaveShaper(), lp = ctx.createBiquadFilter(), shelf = ctx.createBiquadFilter(), out = ctx.createGain();
  sh.oversample = "4x"; lp.type = "lowpass"; lp.Q.value = 0.5; shelf.type = "highshelf"; shelf.frequency.value = 3000;
  dw.input.connect(pre).connect(sh).connect(lp).connect(shelf).connect(dw.wet);
  dw.output.connect(out);
  let lastK = -1;
  return {
    input: dw.input, output: out,
    set(p) {
      const k = 1 + (p.drive / 100) * 9;
      if (Math.abs(k - lastK) > 0.01) {
        lastK = k;
        const n = 2048, curve = new Float32Array(n), norm = Math.tanh(k);
        // un pelín asimétrica, como una válvula
        for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(k * (x + 0.04 * x * x)) / norm; }
        sh.curve = curve;
      }
      const tone = p.tone / 100;
      ramp(lp.frequency, tone < 0 ? 18000 * Math.pow(10, tone * 1.1) : 18000, ctx);
      ramp(shelf.gain, tone > 0 ? tone * 6 : 0, ctx);
      ramp(pre.gain, 1, ctx);
      ramp(out.gain, dbToGain(p.out), ctx);
      dw.mix((p.mix ?? 100) / 100);
    },
    dispose() { dw.dispose(); [pre, sh, lp, shelf, out].forEach(n => n.disconnect()); },
  };
}

// ---------- puerta y de-esser (procesadores propios) ----------
function worklet(ctx: BaseAudioContext, name: string, keys: string[]): FxNode {
  const node = new AudioWorkletNode(ctx, name, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
  let red = 0;
  if (name === "besta-deesser" && !(ctx instanceof OfflineAudioContext)) {
    node.port.onmessage = e => { red = e.data as number; };
  }
  return {
    input: node, output: node,
    set(p) { for (const k of keys) { const prm = node.parameters.get(k); if (prm) ramp(prm, p[k], ctx); } },
    reduction: name === "besta-deesser" ? () => { node.port.postMessage(0); return red; } : undefined,
    dispose() { node.disconnect(); node.port.onmessage = null; },
  };
}

// ---------- doblador ----------
function doble(ctx: BaseAudioContext): FxNode {
  const dw = dryWet(ctx);
  const merger = ctx.createChannelMerger(2);
  const mk = (base: number, rate: number, ch: number) => {
    const d = ctx.createDelay(0.1), lfo = ctx.createOscillator(), depth = ctx.createGain(), hp = ctx.createBiquadFilter();
    hp.type = "highpass"; hp.frequency.value = 150;
    d.delayTime.value = base; lfo.frequency.value = rate; lfo.connect(depth).connect(d.delayTime);
    dw.input.connect(hp).connect(d).connect(merger, 0, ch);
    lfo.start();
    return { d, lfo, depth, hp };
  };
  const L = mk(0.011, 0.41, 0), R = mk(0.017, 0.53, 1);
  const width = ctx.createGain();
  merger.connect(width).connect(dw.wet);
  return {
    input: dw.input, output: dw.output,
    set(p) {
      ramp(L.depth.gain, 0.0035 * (p.depth / 100), ctx); ramp(R.depth.gain, 0.0042 * (p.depth / 100), ctx);
      ramp(width.gain, 0.4 + (p.width / 100) * 0.8, ctx);
      dw.mix(p.mix / 100);
    },
    dispose() {
      for (const s of [L, R]) { try { s.lfo.stop(); } catch { /* */ } s.lfo.disconnect(); s.depth.disconnect(); s.d.disconnect(); s.hp.disconnect(); }
      merger.disconnect(); width.disconnect(); dw.dispose();
    },
  };
}

// ---------- delay ----------
function delay(ctx: BaseAudioContext): FxNode {
  const dw = dryWet(ctx);
  const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 180;
  const dl = ctx.createDelay(4), dr = ctx.createDelay(4);
  const fbL = ctx.createGain(), fbR = ctx.createGain(), toneL = ctx.createBiquadFilter(), toneR = ctx.createBiquadFilter();
  toneL.type = toneR.type = "lowpass";
  const merger = ctx.createChannelMerger(2), mono = ctx.createGain(), stereo = ctx.createGain();
  // entrada → izquierda; izquierda → derecha → izquierda… (ida y vuelta)
  dw.input.connect(hp).connect(dl);
  dl.connect(toneL).connect(fbL).connect(dr);
  dr.connect(toneR).connect(fbR).connect(dl);
  dl.connect(merger, 0, 0); dr.connect(merger, 0, 1);
  merger.connect(stereo).connect(dw.wet);
  // en el centro: solo la izquierda, realimentándose, a los dos lados
  const selfFb = ctx.createGain();
  toneL.connect(selfFb).connect(dl);
  dl.connect(mono).connect(dw.wet);
  return {
    input: dw.input, output: dw.output,
    set(p, env) {
      const t = clamp(divisionBeats[Math.round(p.division)] ?? 0.5, 0.05, 4) * (60 / env.bpm);
      ramp(dl.delayTime, Math.min(t, 3.9), ctx, 0.05); ramp(dr.delayTime, Math.min(t, 3.9), ctx, 0.05);
      const fb = clamp(p.feedback / 100, 0, 0.92);
      const pp = Math.round(p.pingpong ?? 1) === 1;
      ramp(fbL.gain, pp ? fb : 0, ctx); ramp(fbR.gain, pp ? fb : 0, ctx); ramp(selfFb.gain, pp ? 0 : fb, ctx);
      ramp(stereo.gain, pp ? 1 : 0, ctx); ramp(mono.gain, pp ? 0 : 1, ctx);
      ramp(toneL.frequency, p.tone ?? 5000, ctx); ramp(toneR.frequency, p.tone ?? 5000, ctx);
      dw.mix(p.mix / 100);
    },
    dispose() { [hp, dl, dr, fbL, fbR, toneL, toneR, merger, mono, stereo, selfFb].forEach(n => n.disconnect()); dw.dispose(); },
  };
}

// ---------- reverb ----------
/* Respuestas de sala hechas aquí: ruido que se apaga y se oscurece,
   con primeras reflexiones según el espacio. Se guardan para no
   repetir el cálculo. */
const IR_CACHE = new Map<string, AudioBuffer>();
const SPACE_SHAPE = [
  { er: [0.004, 0.03], erN: 14, erAmp: 0.7, build: 0.002, damp: 0.75 },  // local
  { er: [0.008, 0.06], erN: 10, erAmp: 0.5, build: 0.008, damp: 0.6 },   // sala
  { er: [0, 0], erN: 0, erAmp: 0, build: 0.001, damp: 0.25 },            // placa
  { er: [0.02, 0.12], erN: 8, erAmp: 0.45, build: 0.03, damp: 0.7 },     // iglesia
];
function impulse(ctx: BaseAudioContext, space: number, decay: number, tone: number): AudioBuffer {
  const key = `${space}|${decay.toFixed(1)}|${Math.round(tone / 250)}|${ctx.sampleRate}`;
  const hit = IR_CACHE.get(key);
  if (hit) return hit;
  const sr = ctx.sampleRate, sh = SPACE_SHAPE[space] ?? SPACE_SHAPE[1];
  const len = Math.ceil(sr * Math.min(decay * 1.1 + 0.1, 7));
  const buf = ctx.createBuffer(2, len, sr);
  let seed = 1234567 + space * 999;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff * 2 - 1; };
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let y = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-6.9 * t / decay) * (1 - Math.exp(-t / sh.build));
      // se oscurece con el tiempo: el filtro cierra a medida que cae
      const fc = tone * (1 - sh.damp * Math.min(1, t / decay));
      const a = Math.exp(-2 * Math.PI * Math.max(fc, 300) / sr);
      y = a * y + (1 - a) * rnd();
      d[i] = y * env;
    }
    for (let k = 0; k < sh.erN; k++) {
      const t = sh.er[0] + (sh.er[1] - sh.er[0]) * Math.abs(rnd());
      const i = Math.floor(t * sr);
      if (i < len) d[i] += sh.erAmp * (1 - k / sh.erN) * (rnd() > 0 ? 1 : -1);
    }
    // igualar energía
    let e = 0; for (let i = 0; i < len; i++) e += d[i] * d[i];
    const g = 0.6 / Math.sqrt(e / sr + 1e-9) / Math.sqrt(decay);
    for (let i = 0; i < len; i++) d[i] *= g;
  }
  if (IR_CACHE.size > 24) IR_CACHE.delete(IR_CACHE.keys().next().value!);
  IR_CACHE.set(key, buf);
  return buf;
}

function reverb(ctx: BaseAudioContext): FxNode {
  const dw = dryWet(ctx);
  const pre = ctx.createDelay(0.5), hp = ctx.createBiquadFilter(), conv = ctx.createConvolver();
  hp.type = "highpass"; hp.frequency.value = 160;
  dw.input.connect(pre).connect(hp).connect(conv).connect(dw.wet);
  let irKey = "", timer: ReturnType<typeof setTimeout> | undefined;
  return {
    input: dw.input, output: dw.output,
    set(p, env) {
      ramp(pre.delayTime, (p.predelay ?? 20) / 1000, ctx);
      dw.mix(p.mix / 100);
      const k = `${Math.round(p.space)}|${p.decay.toFixed(1)}|${Math.round((p.tone ?? 7000) / 250)}`;
      if (k === irKey) return;
      irKey = k;
      const apply = () => { conv.buffer = impulse(ctx, Math.round(p.space), p.decay, p.tone ?? 7000); };
      clearTimeout(timer);
      // en vivo, mientras se gira el mando, se espera un poco antes de recalcular
      if (env.live && conv.buffer) timer = setTimeout(apply, 140); else apply();
    },
    dispose() { clearTimeout(timer); [pre, hp, conv].forEach(n => n.disconnect()); dw.dispose(); },
  };
}

// ---------- filtro ----------
function filtro(ctx: BaseAudioContext): FxNode {
  const f = ctx.createBiquadFilter(), f2 = ctx.createBiquadFilter(), mk = ctx.createGain();
  f.connect(f2).connect(mk);
  return {
    input: f, output: mk,
    set(p) {
      const mode = Math.round(p.mode);
      f.type = mode === 1 ? "highpass" : mode === 2 ? "bandpass" : "lowpass";
      // teléfono: banda estrecha y un segundo paso para que se note «radio»
      f2.type = mode === 2 ? "highpass" : "allpass";
      ramp(f.frequency, p.freq, ctx); ramp(f.Q, p.reso, ctx);
      ramp(f2.frequency, mode === 2 ? Math.max(200, p.freq / 3) : 1000, ctx);
      ramp(mk.gain, mode === 2 ? 2.2 : 1, ctx);
    },
    dispose() { f.disconnect(); f2.disconnect(); mk.disconnect(); },
  };
}

// ---------- limitador ----------
function limitador(ctx: BaseAudioContext): FxNode {
  const g = ctx.createGain(), c = ctx.createDynamicsCompressor(), clip = ctx.createWaveShaper();
  c.knee.value = 0; c.ratio.value = 20; c.attack.value = 0.001;
  clip.oversample = "4x";
  g.connect(c).connect(clip);
  let lastC = NaN;
  return {
    input: g, output: clip,
    set(p) {
      ramp(g.gain, dbToGain(p.gain), ctx);
      ramp(c.threshold, p.ceiling - 1.5, ctx);
      ramp(c.release, (p.release ?? 80) / 1000, ctx);
      if (p.ceiling !== lastC) {
        lastC = p.ceiling;
        const lim = dbToGain(p.ceiling), n = 4096, curve = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x);
          // recta hasta el 90 % del techo y luego curva suave hasta el techo
          const knee = lim * 0.9;
          curve[i] = Math.sign(x) * (a <= knee ? a : knee + (lim - knee) * Math.tanh((a - knee) / (lim - knee)));
        }
        clip.curve = curve;
      }
    },
    reduction: () => -c.reduction,
    dispose() { [g, c, clip].forEach(n => n.disconnect()); },
  };
}

export function createFx(ctx: BaseAudioContext, f: StudioFx): FxNode {
  switch (f.type) {
    case "eq": return eq(ctx);
    case "comp": return comp(ctx);
    case "tubo": return tubo(ctx);
    case "puerta": return worklet(ctx, "besta-puerta", ["threshold", "release", "range"]);
    case "deesser": return worklet(ctx, "besta-deesser", ["freq", "threshold", "amount"]);
    case "doble": return doble(ctx);
    case "delay": return delay(ctx);
    case "reverb": return reverb(ctx);
    case "filtro": return filtro(ctx);
    case "limitador": return limitador(ctx);
  }
}

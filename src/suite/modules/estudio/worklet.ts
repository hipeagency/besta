/* Procesadores que el navegador no trae: puerta de ruido, de-esser y la
   grabadora (que sabe en qué muestra exacta empieza cada trozo, para
   cuadrar la toma con la canción). Corren en el hilo de audio. */

const SOURCE = /* js */ `
const db2g = d => Math.pow(10, d / 20);

class Puerta extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "threshold", defaultValue: -45, minValue: -100, maxValue: 0, automationRate: "k-rate" },
      { name: "release", defaultValue: 80, minValue: 5, maxValue: 2000, automationRate: "k-rate" },
      { name: "range", defaultValue: 40, minValue: 0, maxValue: 100, automationRate: "k-rate" },
    ];
  }
  constructor() { super(); this.env = 0; this.g = 1; this.hold = 0; }
  process(inputs, outputs, p) {
    const inp = inputs[0], out = outputs[0];
    if (!inp.length) return true;
    const thr = db2g(p.threshold[0]), floor = db2g(-p.range[0]);
    const relC = Math.exp(-1 / (sampleRate * p.release[0] / 1000));
    const envC = Math.exp(-1 / (sampleRate * 0.01));
    const atkC = Math.exp(-1 / (sampleRate * 0.0008));
    const holdN = sampleRate * 0.03;
    const n = inp[0].length;
    for (let i = 0; i < n; i++) {
      let a = 0;
      for (let c = 0; c < inp.length; c++) a = Math.max(a, Math.abs(inp[c][i]));
      this.env = a > this.env ? a : this.env * envC + a * (1 - envC);
      let target;
      if (this.env > thr) { target = 1; this.hold = holdN; }
      else if (this.hold > 0) { target = 1; this.hold--; }
      else target = floor;
      const c = target > this.g ? atkC : relC;
      this.g = target + (this.g - target) * c;
      for (let ch = 0; ch < out.length; ch++) out[ch][i] = (inp[ch] || inp[0])[i] * this.g;
    }
    return true;
  }
}
registerProcessor("besta-puerta", Puerta);

class DeEsser extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "freq", defaultValue: 6000, minValue: 1000, maxValue: 16000, automationRate: "k-rate" },
      { name: "threshold", defaultValue: -28, minValue: -80, maxValue: 0, automationRate: "k-rate" },
      { name: "amount", defaultValue: 8, minValue: 0, maxValue: 30, automationRate: "k-rate" },
    ];
  }
  constructor() { super(); this.st = []; this.hs = new Float32Array(8); this.env = 0; this.g = 1; this.reduction = 0; this.n = 0;
    this.port.onmessage = () => this.port.postMessage(this.reduction); }
  process(inputs, outputs, p) {
    const inp = inputs[0], out = outputs[0];
    if (!inp.length) return true;
    const f = p.freq[0];
    // paso alto de 1er orden para separar (lo de abajo + lo de arriba = la señal)
    const k = Math.exp(-2 * Math.PI * f / sampleRate);
    const thr = Math.pow(10, p.threshold[0] / 20), maxRed = p.amount[0];
    const envC = Math.exp(-1 / (sampleRate * 0.004));
    const relC = Math.exp(-1 / (sampleRate * 0.06));
    const atkC = Math.exp(-1 / (sampleRate * 0.0015));
    while (this.st.length < inp.length) this.st.push({ x: 0, y: 0 });
    const n = inp[0].length;
    for (let i = 0; i < n; i++) {
      let det = 0;
      const hs = this.hs;
      for (let c = 0; c < inp.length; c++) {
        const s = this.st[c], x = inp[c][i];
        const y = k * (s.y + x - s.x);    // paso alto
        s.x = x; s.y = y; hs[c] = y;
        det = Math.max(det, Math.abs(y));
      }
      this.env = det > this.env ? det : this.env * envC + det * (1 - envC);
      let targetDb = 0;
      if (this.env > thr) targetDb = Math.min(maxRed, 20 * Math.log10(this.env / thr) * 0.8);
      const target = Math.pow(10, -targetDb / 20);
      this.g = target + (this.g - target) * (target < this.g ? atkC : relC);
      for (let ch = 0; ch < out.length; ch++) {
        const c = Math.min(ch, inp.length - 1);
        const x = inp[c][i], h = hs[c];
        out[ch][i] = (x - h) + h * this.g;
      }
    }
    this.reduction = -20 * Math.log10(Math.max(this.g, 1e-4));
    return true;
  }
}
registerProcessor("besta-deesser", DeEsser);

/* Grabadora: mientras graba manda trozos con la muestra en que empiezan. */
class Grabadora extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false; this.buf = null; this.fill = 0; this.start = 0; this.chans = 1;
    this.port.onmessage = e => {
      if (e.data.cmd === "start") { this.on = true; this.chans = e.data.channels || 1; this.alloc(); }
      if (e.data.cmd === "stop") { this.flush(); this.on = false; this.port.postMessage({ done: true }); }
    };
  }
  alloc() { this.buf = []; for (let c = 0; c < this.chans; c++) this.buf.push(new Float32Array(128 * 64)); this.fill = 0; }
  flush() {
    if (!this.buf || !this.fill) return;
    const data = this.buf.map(b => b.slice(0, this.fill));
    this.port.postMessage({ frame: this.start, data }, data.map(d => d.buffer));
    this.alloc();
  }
  process(inputs) {
    const inp = inputs[0];
    if (!this.on || !inp || !inp.length) return true;
    const n = inp[0].length;
    if (this.fill === 0) this.start = currentFrame;
    for (let c = 0; c < this.chans; c++) this.buf[c].set(inp[Math.min(c, inp.length - 1)], this.fill);
    this.fill += n;
    if (this.fill + 128 > this.buf[0].length) this.flush();
    return true;
  }
}
registerProcessor("besta-grabadora", Grabadora);
`;

let url: string | null = null;
const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

/** Carga los procesadores en un contexto (una vez por contexto). */
export function loadWorklets(ctx: BaseAudioContext): Promise<void> {
  let p = loaded.get(ctx);
  if (!p) {
    url ??= URL.createObjectURL(new Blob([SOURCE], { type: "application/javascript" }));
    p = ctx.audioWorklet.addModule(url);
    loaded.set(ctx, p);
  }
  return p;
}

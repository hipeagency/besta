/* El motor del estudio. Sin React: la pantalla le pasa la maqueta
   (setDoc) y él monta la mesa, programa el audio por delante del
   reloj (así el bucle y la claqueta no se mueven), graba cuadrando la
   toma con la canción y exporta con la misma mesa que se escucha. */
import type { StudioClip, StudioSession, StudioTrack } from "@/data/types";
import { audibleTracks, barLen, beatLen, clamp, dbToGain, segments, songEnd, type Segment } from "./model";
import { createFx, setFx, type FxNode } from "./fx";
import { loadWorklets } from "./worklet";
import { computePeaks, decode, fetchAsset, reverseOf, type Peaks } from "./assets";

// ---------- la mesa ----------
interface Slot { id: string; type: string; node: FxNode }
class Channel {
  input: GainNode; pan: StereoPannerNode; fader: GainNode; mute: GainNode;
  split: ChannelSplitterNode; meters: AnalyserNode[];
  slots: Slot[] = []; chainKey = ""; outKey = "";
  constructor(public ctx: BaseAudioContext, live: boolean) {
    this.input = ctx.createGain();
    this.pan = ctx.createStereoPanner();
    this.fader = ctx.createGain();
    this.mute = ctx.createGain();
    this.pan.connect(this.fader).connect(this.mute);
    this.split = ctx.createChannelSplitter(2);
    this.meters = [];
    if (live) {
      this.mute.connect(this.split);
      for (let c = 0; c < 2; c++) {
        const a = ctx.createAnalyser(); a.fftSize = 1024; a.smoothingTimeConstant = 0;
        this.split.connect(a, c); this.meters.push(a);
      }
    }
    this.input.connect(this.pan);
  }
  rebuild(t: { fx: StudioTrack["fx"] }, bpm: number, live: boolean) {
    const key = t.fx.filter(f => f.on).map(f => f.id + f.type).join("|");
    if (key === this.chainKey) return false;
    this.chainKey = key;
    this.input.disconnect();
    const keep = new Map(this.slots.map(s => [s.id, s]));
    const next: Slot[] = [];
    for (const f of t.fx) {
      if (!f.on) continue;
      let s = keep.get(f.id);
      if (s && s.type === f.type) keep.delete(f.id);
      else { s = { id: f.id, type: f.type, node: createFx(this.ctx, f) }; setFx(s.node, f.params, { bpm, live }, true); }
      s.node.output.disconnect();
      next.push(s);
    }
    for (const s of keep.values()) s.node.dispose();
    let cur: AudioNode = this.input;
    for (const s of next) { cur.connect(s.node.input); cur = s.node.output; }
    cur.connect(this.pan);
    this.slots = next;
    return true;
  }
  connectOut(dest: AudioNode, key: string) {
    if (key === this.outKey) return;
    this.outKey = key;
    this.mute.disconnect();
    if (this.meters.length) this.mute.connect(this.split);
    this.mute.connect(dest);
  }
  dispose() {
    for (const s of this.slots) s.node.dispose();
    [this.input, this.pan, this.fader, this.mute, this.split, ...this.meters].forEach(n => n.disconnect());
  }
}

const set = (ctx: BaseAudioContext, p: AudioParam, v: number) => {
  if (ctx instanceof OfflineAudioContext) p.value = v;
  else if (Math.abs(p.value - v) > 1e-5) p.setTargetAtTime(v, ctx.currentTime, 0.015);
};

/** La mesa entera: una tira por pista y grupo, más el máster. */
export class Graph {
  master: Channel;
  channels = new Map<string, Channel>();
  constructor(public ctx: BaseAudioContext, public live: boolean) {
    this.master = new Channel(ctx, live);
    this.master.connectOut(ctx.destination, "dest");
  }
  sync(doc: StudioSession) {
    const { ctx, live } = this;
    const env = { bpm: doc.bpm, live };
    const ids = new Set(doc.tracks.map(t => t.id));
    for (const [id, ch] of this.channels) if (!ids.has(id)) { ch.dispose(); this.channels.delete(id); }
    const audible = audibleTracks(doc);
    for (const t of doc.tracks) {
      let ch = this.channels.get(t.id);
      if (!ch) { ch = new Channel(ctx, live); this.channels.set(t.id, ch); }
      ch.rebuild(t, doc.bpm, live);
      for (const f of t.fx) { const s = ch.slots.find(x => x.id === f.id); if (s) setFx(s.node, f.params, env); }
      set(ctx, ch.pan.pan, clamp(t.pan, -1, 1));
      set(ctx, ch.fader.gain, dbToGain(t.volume));
      const silent = t.mute || (t.kind === "audio" && !audible.has(t.id));
      set(ctx, ch.mute.gain, silent ? 0 : 1);
    }
    // salidas, después de crear todas (un grupo puede ir después de sus pistas)
    for (const t of doc.tracks) {
      const ch = this.channels.get(t.id)!;
      const bus = t.out !== "master" ? doc.tracks.find(b => b.id === t.out && b.kind === "bus" && b.id !== t.id) : undefined;
      const dest = bus ? this.channels.get(bus.id)!.input : this.master.input;
      ch.connectOut(dest, bus ? bus.id : "master");
    }
    this.master.rebuild(doc.master, doc.bpm, live);
    for (const f of doc.master.fx) { const s = this.master.slots.find(x => x.id === f.id); if (s) setFx(s.node, f.params, env); }
    set(ctx, this.master.fader.gain, dbToGain(doc.master.volume));
  }
  dispose() { for (const ch of this.channels.values()) ch.dispose(); this.master.dispose(); }
}

// ---------- tocar un trozo de clip ----------
const MICRO = 0.004;
function envelope(c: StudioClip, seg: Segment, t: number) {
  const end = c.start + c.length;
  let v = 1;
  if (c.fadeIn > 0 && t < c.start + c.fadeIn) v = Math.min(v, Math.sin(clamp((t - c.start) / c.fadeIn, 0, 1) * Math.PI / 2));
  if (c.fadeOut > 0 && t > end - c.fadeOut) v = Math.min(v, Math.sin(clamp((end - t) / c.fadeOut, 0, 1) * Math.PI / 2));
  if (seg.from > c.start + 1e-6 && t < seg.from + MICRO) v = Math.min(v, clamp((t - seg.from) / MICRO, 0, 1));
  if (seg.to < end - 1e-6 && t > seg.to - MICRO) v = Math.min(v, clamp((seg.to - t) / MICRO, 0, 1));
  return v;
}
export function playPiece(
  ctx: BaseAudioContext, dest: AudioNode, buf: AudioBuffer, seg: Segment,
  s0: number, s1: number, when: number, alive?: Set<AudioBufferSourceNode>,
) {
  const c = seg.clip;
  const into = s0 - c.start;
  const bufOff = c.reverse ? buf.duration - (c.offset + c.length) + into : c.offset + into;
  const dur = s1 - s0;
  if (dur <= 0.0005 || bufOff >= buf.duration || bufOff < -0.001) return;
  const src = ctx.createBufferSource();
  src.buffer = c.reverse ? reverseOf(ctx, buf) : buf;
  const g = ctx.createGain();
  src.connect(g).connect(dest);
  const base = dbToGain(c.gain);
  // puntos de la envolvente dentro del tramo: los fundidos con 12 pasos
  const pts = new Set<number>([s0, s1]);
  const add = (a: number, b: number, n: number) => { for (let i = 0; i <= n; i++) { const t = a + (b - a) * (i / n); if (t > s0 && t < s1) pts.add(t); } };
  if (c.fadeIn > 0) add(c.start, c.start + c.fadeIn, 12);
  if (c.fadeOut > 0) add(c.start + c.length - c.fadeOut, c.start + c.length, 12);
  add(seg.from, seg.from + MICRO, 1); add(seg.to - MICRO, seg.to, 1);
  const list = [...pts].sort((a, b) => a - b);
  g.gain.setValueAtTime(base * envelope(c, seg, s0), when);
  for (const t of list) if (t > s0) g.gain.linearRampToValueAtTime(base * envelope(c, seg, t), when + (t - s0));
  src.start(when, Math.max(0, bufOff), dur);
  if (alive) {
    alive.add(src);
    src.onended = () => { alive.delete(src); g.disconnect(); };
  }
}

// ---------- claqueta ----------
function clickBuffer(ctx: BaseAudioContext, freq: number) {
  const sr = ctx.sampleRate, n = Math.floor(sr * 0.05), b = ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) { const t = i / sr; d[i] = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 90) * 0.9; }
  return b;
}

// ---------- el motor ----------
export interface Take { trackId: string; start: number; data: Float32Array[]; sampleRate: number }
type LoadState = { state: "cargando" | "listo" | "error"; error?: string };

const LAT_KEY = "besta:estudio:latencia";
const INPUT_KEY = "besta:estudio:entrada";

export class Engine {
  ctx: AudioContext;
  graph: Graph;
  doc: StudioSession | null = null;
  buffers = new Map<string, AudioBuffer>();
  peaks = new Map<string, Peaks>();
  loads = new Map<string, LoadState>();
  ready: Promise<void>;

  playing = false;
  recording = false;
  countIn = 0;              // compases de entrada que faltan
  position = 0;             // donde está el cursor parado
  armed: string | null = null;
  monitor = false;
  inputs: MediaDeviceInfo[] = [];
  inputId: string = (() => { try { return localStorage.getItem(INPUT_KEY) ?? ""; } catch { return ""; } })();
  inputStereo = false;
  latencyMs: number = (() => { try { return Number(localStorage.getItem(LAT_KEY) ?? 0) || 0; } catch { return 0; } })();
  onTake: ((t: Take) => void) | null = null;
  onError: ((msg: string) => void) | null = null;

  private listeners = new Set<() => void>();
  private ver = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private alive = new Set<AudioBufferSourceNode>();
  private clicks = new Set<AudioBufferSourceNode>();
  private sched = { song: 0, ctx: 0, fresh: true };
  private anchors: { ctx: number; song: number }[] = [];
  private segs: Segment[] = [];
  private segKey = "";
  private clickHi: AudioBuffer; private clickLo: AudioBuffer; private clickGain: GainNode;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private recNode: AudioWorkletNode | null = null;
  private monGain: GainNode | null = null;
  private inMeter: AnalyserNode | null = null;
  private chunks: { frame: number; data: Float32Array[] }[] = [];
  private rec = { ctxStart: 0, song: 0, track: "" };

  constructor() {
    this.ctx = new AudioContext({ latencyHint: "interactive" });
    this.graph = new Graph(this.ctx, true);
    this.clickHi = clickBuffer(this.ctx, 1760);
    this.clickLo = clickBuffer(this.ctx, 1180);
    this.clickGain = this.ctx.createGain();
    this.clickGain.connect(this.ctx.destination);
    this.ready = loadWorklets(this.ctx);
  }

  // ---------- para React ----------
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  version = () => this.ver;
  private emit() { this.ver++; this.listeners.forEach(l => l()); }

  // ---------- la maqueta ----------
  async setDoc(doc: StudioSession) {
    await this.ready;
    const prev = this.doc;
    this.doc = doc;
    this.graph.sync(doc);
    this.clickGain.gain.value = doc.click.on ? dbToGain(doc.click.volume) : 0;
    const key = JSON.stringify([doc.tracks.map(t => [t.id, t.clips]), doc.loop, doc.bpm, doc.beats, doc.click.half]);
    if (key !== this.segKey) {
      this.segKey = key;
      this.segs = doc.tracks.filter(t => t.kind === "audio").flatMap(segments);
      if (this.playing && prev && !this.recording) this.restart();
    }
    // audio que falte
    for (const a of doc.assets) if (!this.loads.has(a.id)) void this.load(a.id);
  }

  private async load(id: string) {
    const a = this.doc?.assets.find(x => x.id === id);
    if (!a) return;
    this.loads.set(id, { state: "cargando" });
    this.emit();
    try {
      const buf = await decode(this.ctx, await fetchAsset(a));
      this.buffers.set(id, buf);
      this.peaks.set(id, computePeaks(buf));
      this.loads.set(id, { state: "listo" });
      if (this.playing && !this.recording) this.restart();
    } catch (e) {
      this.loads.set(id, { state: "error", error: (e as Error).message });
    }
    this.emit();
  }
  /** Mete un audio que ya tenemos decodificado (importado o grabado ahora). */
  addBuffer(id: string, buf: AudioBuffer) {
    this.buffers.set(id, buf);
    this.peaks.set(id, computePeaks(buf));
    this.loads.set(id, { state: "listo" });
    this.emit();
  }
  retry(id: string) { this.loads.delete(id); void this.load(id); }

  // ---------- transporte ----------
  /** Posición de la canción ahora mismo (s). */
  now(): number {
    if (!this.playing) return this.position;
    const t = this.ctx.currentTime;
    let a = this.anchors[0];
    for (const x of this.anchors) if (x.ctx <= t) a = x;
    if (!a) return this.position;
    return a.song + Math.max(0, t - a.ctx);
  }

  async play(from = this.position) {
    if (!this.doc) return;
    await this.ready;
    if (this.ctx.state !== "running") await this.ctx.resume();
    this.stopSources();
    const t0 = this.ctx.currentTime + 0.06;
    this.sched = { song: from, ctx: t0, fresh: true };
    this.anchors = [{ ctx: t0, song: from }];
    this.playing = true;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 25);
    this.tick();
    this.emit();
  }
  pause() {
    if (this.recording) { void this.stopRecording(); return; }
    if (!this.playing) return;
    this.position = Math.max(0, this.now());
    this.halt();
  }
  toggle() { if (this.playing) this.pause(); else void this.play(); }
  seek(t: number) {
    const v = Math.max(0, t);
    if (this.playing && !this.recording) { this.position = v; void this.play(v); }
    else if (!this.playing) { this.position = v; this.emit(); }
  }
  private restart() { const p = this.now(); this.position = p; void this.play(p); }
  private halt() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.stopSources();
    this.playing = false;
    this.countIn = 0;
    this.emit();
  }
  private stopSources() {
    for (const s of this.alive) { try { s.stop(); } catch { /* */ } }
    for (const s of this.clicks) { try { s.stop(); } catch { /* */ } }
    this.alive.clear(); this.clicks.clear();
  }

  private tick() {
    const doc = this.doc;
    if (!doc || !this.playing) return;
    const horizon = this.ctx.currentTime + 0.2;
    const loop = doc.loop && doc.loop.on && !this.recording && doc.loop.to - doc.loop.from > 0.05 ? doc.loop : null;
    let guard = 0;
    while (this.sched.ctx < horizon && guard++ < 64) {
      const s0 = this.sched.song;
      let len = horizon - this.sched.ctx, wrap = false;
      if (loop && s0 < loop.to && s0 + len >= loop.to) { len = loop.to - s0; wrap = true; }
      if (len > 0) this.scheduleRange(s0, s0 + len, this.sched.ctx, this.sched.fresh, loop && s0 < loop.to ? loop.to : Infinity);
      this.sched.fresh = false;
      this.sched.ctx += Math.max(0, len);
      this.sched.song += Math.max(0, len);
      if (wrap) {
        this.sched.song = loop!.from; this.sched.fresh = true;
        this.anchors.push({ ctx: this.sched.ctx, song: loop!.from });
        if (this.anchors.length > 8) this.anchors.shift();
      }
    }
    // cuenta atrás de la entrada
    const pos = this.now();
    const ci = this.recording && pos < this.rec.song ? Math.ceil((this.rec.song - pos) / barLen(doc)) : 0;
    if (ci !== this.countIn) { this.countIn = ci; this.emit(); }
    // final de la canción
    const end = songEnd(doc);
    if (!loop && !this.recording && end > 0 && pos > end + 1.5) { this.position = 0; this.halt(); }
  }

  private scheduleRange(s0: number, s1: number, at: number, fresh: boolean, cut: number) {
    const doc = this.doc!;
    for (const seg of this.segs) {
      const inside = seg.from >= s0 && seg.from < s1;
      const covering = fresh && seg.from < s0 && seg.to > s0;
      if (!inside && !covering) continue;
      const buf = this.buffers.get(seg.clip.asset);
      const ch = this.graph.channels.get(seg.trackId);
      if (!buf || !ch) continue;
      const start = inside ? seg.from : s0;
      playPiece(this.ctx, ch.input, buf, seg, start, Math.min(seg.to, cut), at + (start - s0), this.alive);
    }
    // claqueta (también en negativo: la entrada antes de grabar)
    if (doc.click.on || (this.recording && doc.click.countIn)) {
      const beat = beatLen(doc) * (doc.click.half ? 2 : 1);
      const perBar = doc.click.half ? Math.max(1, Math.round(doc.beats / 2)) : doc.beats;
      let k = Math.ceil(s0 / beat - 1e-9);
      for (let t = k * beat; t < s1; k++, t = k * beat) {
        // con la claqueta apagada solo suena la entrada
        if (!doc.click.on && t >= this.rec.song) break;
        const src = this.ctx.createBufferSource();
        src.buffer = ((k % perBar) + perBar) % perBar === 0 ? this.clickHi : this.clickLo;
        src.connect(this.clickGain);
        if (!doc.click.on) { const g = this.ctx.createGain(); g.gain.value = dbToGain(doc.click.volume); src.disconnect(); src.connect(g).connect(this.ctx.destination); }
        src.start(at + (t - s0));
        this.clicks.add(src);
        src.onended = () => this.clicks.delete(src);
      }
    }
  }

  // ---------- grabar ----------
  async listInputs() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      this.inputs = all.filter(d => d.kind === "audioinput");
      this.emit();
    } catch { /* sin permiso todavía */ }
  }
  async openInput(): Promise<void> {
    if (this.stream) return;
    await this.ready;
    const want: MediaTrackConstraints = {
      echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      channelCount: this.inputStereo ? 2 : 1,
      ...(this.inputId ? { deviceId: { exact: this.inputId } } : {}),
    };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: want });
    } catch (e) {
      if (this.inputId) { this.inputId = ""; return this.openInput(); }
      throw new Error((e as Error).name === "NotAllowedError" ? "Hay que dejar usar el micro al navegador (el candado de la barra de direcciones)." : "No se pudo abrir la entrada de audio.");
    }
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.recNode = new AudioWorkletNode(this.ctx, "besta-grabadora", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    const sink = this.ctx.createGain(); sink.gain.value = 0;
    this.source.connect(this.recNode).connect(sink).connect(this.ctx.destination);
    this.inMeter = this.ctx.createAnalyser(); this.inMeter.fftSize = 1024;
    this.source.connect(this.inMeter);
    this.monGain = this.ctx.createGain(); this.monGain.gain.value = 0;
    this.source.connect(this.monGain);
    this.recNode.port.onmessage = e => {
      const m = e.data as { frame?: number; data?: Float32Array[]; done?: boolean };
      if (m.data) this.chunks.push({ frame: m.frame!, data: m.data });
      if (m.done) this.finishTake();
    };
    this.routeMonitor();
    await this.listInputs();
  }
  closeInput() {
    this.stream?.getTracks().forEach(t => t.stop());
    [this.source, this.recNode, this.monGain, this.inMeter].forEach(n => n?.disconnect());
    this.stream = null; this.source = null; this.recNode = null; this.monGain = null; this.inMeter = null;
  }
  async setInput(id: string, stereo = this.inputStereo) {
    this.inputId = id; this.inputStereo = stereo;
    try { localStorage.setItem(INPUT_KEY, id); } catch { /* */ }
    const had = !!this.stream;
    this.closeInput();
    if (had) await this.openInput();
    this.emit();
  }
  setLatency(ms: number) { this.latencyMs = ms; try { localStorage.setItem(LAT_KEY, String(ms)); } catch { /* */ } this.emit(); }
  async arm(trackId: string | null) {
    this.armed = trackId;
    if (trackId) {
      try { await this.openInput(); } catch (e) { this.armed = null; this.onError?.((e as Error).message); }
    }
    this.routeMonitor();
    this.emit();
  }
  setMonitor(on: boolean) { this.monitor = on; this.routeMonitor(); this.emit(); }
  private routeMonitor() {
    if (!this.monGain) return;
    this.monGain.disconnect();
    const ch = this.armed ? this.graph.channels.get(this.armed) : undefined;
    if (ch && this.monitor) { this.monGain.connect(ch.input); this.monGain.gain.value = 1; }
    else this.monGain.gain.value = 0;
  }
  inputLevel() {
    if (!this.inMeter) return 0;
    return peak(this.inMeter);
  }
  /** Retraso total de ida y vuelta (s): lo que tarda en sonar + lo que tarda en entrar + el ajuste a mano. */
  roundTrip() {
    const out = (this.ctx as AudioContext & { outputLatency?: number }).outputLatency || this.ctx.baseLatency || 0.01;
    const inLat = (this.stream?.getAudioTracks()[0]?.getSettings() as MediaTrackSettings & { latency?: number })?.latency ?? 0.01;
    return out + inLat + this.latencyMs / 1000;
  }

  async record() {
    const doc = this.doc;
    if (!doc || this.recording) return;
    if (!this.armed) { this.onError?.("Arma una pista para grabar (el botón ● de la pista)."); return; }
    try { await this.openInput(); } catch (e) { this.onError?.((e as Error).message); return; }
    if (this.playing) this.halt();
    const from = this.position;
    const pre = doc.click.countIn ? barLen(doc) : 0;
    this.chunks = [];
    this.recording = true;
    this.rec = { ctxStart: 0, song: from, track: this.armed };
    this.recNode!.port.postMessage({ cmd: "start", channels: this.inputStereo ? 2 : 1 });
    await this.play(from - pre);
    this.rec.ctxStart = this.anchors[0].ctx + pre;
    this.emit();
  }
  async stopRecording() {
    if (!this.recording) return;
    const stopAt = this.ctx.currentTime;
    // el cursor vuelve a donde empezó la toma, para escucharla
    this.position = this.rec.song;
    this.recStop = stopAt;
    this.recNode?.port.postMessage({ cmd: "stop" });
    this.halt();
  }
  private recStop = 0;
  private finishTake() {
    this.recording = false;
    const sr = this.ctx.sampleRate;
    const startF = Math.round((this.rec.ctxStart + this.roundTrip()) * sr);
    const endF = Math.round((this.recStop + this.roundTrip()) * sr);
    const n = Math.max(0, endF - startF);
    const chans = this.chunks[0]?.data.length ?? 1;
    const out = Array.from({ length: chans }, () => new Float32Array(n));
    for (const ch of this.chunks) {
      const len = ch.data[0].length;
      const a = Math.max(startF, ch.frame), z = Math.min(endF, ch.frame + len);
      if (z <= a) continue;
      for (let c = 0; c < chans; c++) out[c].set(ch.data[c].subarray(a - ch.frame, z - ch.frame), a - startF);
    }
    this.chunks = [];
    this.emit();
    if (n < sr * 0.2) return;   // menos de un suspiro: no es una toma
    this.onTake?.({ trackId: this.rec.track, start: this.rec.song, data: out, sampleRate: sr });
  }

  // ---------- medidores ----------
  level(id: string | "master"): [number, number] {
    const ch = id === "master" ? this.graph.master : this.graph.channels.get(id);
    if (!ch || ch.meters.length < 2) return [0, 0];
    return [peak(ch.meters[0]), peak(ch.meters[1])];
  }
  /** Lo que está apretando un efecto ahora (dB). */
  reduction(channelId: string | "master", fxId: string) {
    const ch = channelId === "master" ? this.graph.master : this.graph.channels.get(channelId);
    return ch?.slots.find(s => s.id === fxId)?.node.reduction?.() ?? 0;
  }
  eqResponse(channelId: string | "master", fxId: string, freqs: Float32Array<ArrayBuffer>) {
    const ch = channelId === "master" ? this.graph.master : this.graph.channels.get(channelId);
    return ch?.slots.find(s => s.id === fxId)?.node.response?.(freqs) ?? null;
  }

  // ---------- exportar ----------
  /** La mezcla entera (o un tramo) a un AudioBuffer, igual que suena. */
  async render(doc: StudioSession, range?: { from: number; to: number }, onProgress?: (f: number) => void): Promise<AudioBuffer> {
    await this.ready;
    const missing = doc.assets.filter(a => doc.tracks.some(t => t.clips.some(c => c.asset === a.id)) && !this.buffers.has(a.id));
    if (missing.length) throw new Error(`Falta cargar el audio de: ${missing.map(m => m.name).join(", ")}.`);
    const from = range?.from ?? 0;
    const tail = Math.max(1.5, ...doc.tracks.flatMap(t => t.fx).filter(f => f.on && f.type === "reverb").map(f => f.params.decay * 0.9));
    const to = range?.to ?? songEnd(doc) + tail;
    const sr = this.ctx.sampleRate;
    const off = new OfflineAudioContext(2, Math.max(1, Math.ceil((to - from) * sr)), sr);
    await loadWorklets(off);
    const g = new Graph(off, false);
    g.sync(doc);
    for (const t of doc.tracks) {
      if (t.kind !== "audio") continue;
      const ch = g.channels.get(t.id)!;
      for (const seg of segments(t)) {
        if (seg.to <= from || seg.from >= to) continue;
        const buf = this.buffers.get(seg.clip.asset);
        if (!buf) continue;
        const s0 = Math.max(seg.from, from);
        playPiece(off, ch.input, buf, seg, s0, Math.min(seg.to, to), s0 - from);
      }
    }
    // progreso: el contexto se para un momento en cada décima parte para avisar
    const dur = to - from;
    if (onProgress) {
      for (let i = 1; i < 10; i++) {
        const at = (dur * i) / 10;
        try { off.suspend(Math.floor(at * sr / 128) * 128 / sr).then(() => { onProgress(i / 10); void off.resume(); }).catch(() => {}); } catch { /* sin avisos de progreso */ }
      }
    }
    const out = await off.startRendering();
    g.dispose();
    onProgress?.(1);
    return out;
  }

  dispose() {
    this.halt();
    this.closeInput();
    this.graph.dispose();
    void this.ctx.close();
  }
}

const tmp = new Float32Array(1024);
function peak(a: AnalyserNode) {
  a.getFloatTimeDomainData(tmp);
  let m = 0;
  for (let i = 0; i < tmp.length; i++) { const v = tmp[i] < 0 ? -tmp[i] : tmp[i]; if (v > m) m = v; }
  return m;
}

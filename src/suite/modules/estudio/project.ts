/* La maqueta abierta: el documento, deshacer/rehacer, lo elegido y el
   guardado automático. Cada cambio pasa por edit(), que avisa al motor. */
import { api, uid } from "@/data/api";
import type { StudioAsset, StudioClip, StudioFamily, StudioSession, StudioTrack } from "@/data/types";
import { type Engine, type Take } from "./engine";
import { autoGroup, cleanName, clipEnd, familyRank, guessBpm, guessFamily, guessKey, guessPan, guessTitle, newTrack } from "./model";
import { decode, encodeWav, peakOf, storeAsset } from "./assets";

export type SaveState = "guardado" | "pendiente" | "guardando" | "error";
export interface Selection { track: string | null; clips: string[] }

export class Project {
  doc: StudioSession;
  sel: Selection = { track: null, clips: [] };
  save: SaveState = "guardado";
  saveError = "";
  busy: string | null = null;   // «importando 3 de 25…»
  private past: StudioSession[] = [];
  private future: StudioSession[] = [];
  private lastKey = ""; private lastAt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<() => void>();
  private ver = 0;

  constructor(doc: StudioSession, public engine: Engine, public me: string) {
    this.doc = normalize(doc);
    void engine.setDoc(this.doc);
    engine.onTake = t => void this.addTake(t);
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  version = () => this.ver;
  private emit() { this.ver++; this.listeners.forEach(l => l()); }

  // ---------- cambios ----------
  /** Cambia la maqueta. `key`: los cambios seguidos con la misma clave (mover un fader) son un solo «deshacer». */
  edit(fn: (d: StudioSession) => void, key?: string) {
    const next = structuredClone(this.doc);
    fn(next);
    const t = Date.now();
    const merge = key && key === this.lastKey && t - this.lastAt < 1500;
    if (!merge) { this.past.push(this.doc); if (this.past.length > 120) this.past.shift(); }
    this.future = [];
    this.lastKey = key ?? ""; this.lastAt = t;
    this.set(next);
  }
  /** Cambio que no se deshace (la url de un audio que acaba de subirse). */
  quiet(fn: (d: StudioSession) => void) {
    const next = structuredClone(this.doc);
    fn(next);
    this.set(next);
  }
  undo() { const p = this.past.pop(); if (!p) return; this.future.push(this.doc); this.lastKey = ""; this.set(p); }
  redo() { const n = this.future.pop(); if (!n) return; this.past.push(this.doc); this.lastKey = ""; this.set(n); }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }

  private set(next: StudioSession) {
    this.doc = next;
    // lo elegido que ya no exista, fuera
    const clipIds = new Set(next.tracks.flatMap(t => t.clips.map(c => c.id)));
    this.sel = { track: next.tracks.some(t => t.id === this.sel.track) ? this.sel.track : null, clips: this.sel.clips.filter(c => clipIds.has(c)) };
    void this.engine.setDoc(next);
    this.schedule();
    this.emit();
  }

  select(p: Partial<Selection>) { this.sel = { ...this.sel, ...p }; this.emit(); }

  // ---------- guardar ----------
  private schedule() {
    this.save = "pendiente";
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 1200);
  }
  async flush() {
    clearTimeout(this.timer);
    if (this.save !== "pendiente" && this.save !== "error") return;
    this.save = "guardando"; this.emit();
    const { id, ...rest } = this.doc;
    try {
      await api.update("studio", id, { ...rest, updatedAt: new Date().toISOString(), updatedBy: this.me });
      if (this.save === "guardando") this.save = "guardado";
    } catch (e) {
      this.save = "error"; this.saveError = (e as Error).message;
    }
    this.emit();
  }
  dispose() { void this.flush(); this.engine.onTake = null; }

  // ---------- consultas ----------
  track(id: string | null) { return this.doc.tracks.find(t => t.id === id); }
  findClip(id: string): [StudioTrack, StudioClip] | null {
    for (const t of this.doc.tracks) { const c = t.clips.find(x => x.id === id); if (c) return [t, c]; }
    return null;
  }
  asset(id: string) { return this.doc.assets.find(a => a.id === id); }

  // ---------- pistas ----------
  addTrack(family: StudioFamily, name?: string, after?: string) {
    const n = name ?? `${family === "otros" ? "pista" : family} ${this.doc.tracks.filter(t => t.family === family && t.kind === "audio").length + 1}`;
    const t = newTrack(n, family);
    this.edit(d => {
      const i = after ? d.tracks.findIndex(x => x.id === after) : -1;
      if (i >= 0) d.tracks.splice(i + 1, 0, t); else d.tracks.splice(d.tracks.filter(x => x.kind === "audio").length, 0, t);
    });
    this.select({ track: t.id, clips: [] });
    return t;
  }

  // ---------- importar ----------
  /* Arrastrar una carpeta de stems: cada archivo, una pista con nombre
     limpio, su familia, paneo si es L/R y la cadena de efectos que le
     toca. Si la maqueta está vacía, el tempo y el tono salen del nombre
     de la carpeta («… Stems (95BPM)», «IBIZA (150bpm Em)»). */
  async importFiles(files: File[], opts: { folder?: string; trackId?: string; at?: number } = {}) {
    const audio = files.filter(f => f.type.startsWith("audio") || /\.(wav|aiff?|mp3|m4a|aac|flac|ogg|opus|caf)$/i.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
    if (!audio.length) throw new Error("No hay archivos de audio (wav, aiff, mp3, m4a, flac…).");
    const empty = this.doc.tracks.every(t => !t.clips.length);
    const folder = opts.folder ?? "";
    const song = folder ? guessTitle(folder) : "";
    const ctx = this.engine.ctx;
    const made: { asset: StudioAsset; track?: StudioTrack; pan: number; family: StudioFamily; name: string }[] = [];
    const failed: string[] = [];
    for (let i = 0; i < audio.length; i++) {
      const f = audio[i];
      this.busy = audio.length > 1 ? `importando ${i + 1} de ${audio.length}: ${f.name}` : `importando ${f.name}`; this.emit();
      try {
        const buf = await decode(ctx, f);
        const id = uid("a");
        const name = cleanName(f.name, song);
        const asset: StudioAsset = { id, name, duration: buf.duration, channels: buf.numberOfChannels, sampleRate: buf.sampleRate, size: f.size, by: this.me };
        this.engine.addBuffer(id, buf);
        made.push({ asset, pan: guessPan(f.name), family: guessFamily(name + " " + f.name), name });
        // guardar en segundo plano: caché ya, almacenamiento cuando suba
        storeAsset(id, f, name).then(url => { if (url) this.quiet(d => { const a = d.assets.find(x => x.id === id); if (a) a.url = url; }); })
          .catch(e => { this.saveError = `«${name}»: ${(e as Error).message}`; this.save = "error"; this.emit(); });
      } catch {
        failed.push(f.name);
      }
    }
    this.busy = null;
    if (!made.length) { this.emit(); throw new Error(`No se pudo leer ${failed.join(", ")}.`); }
    const at = opts.at ?? 0;
    const target = opts.trackId ? this.track(opts.trackId) : undefined;
    this.edit(d => {
      d.assets.push(...made.map(m => m.asset));
      if (empty && folder) {
        const bpm = guessBpm(folder), key = guessKey(folder);
        if (bpm) d.bpm = bpm;
        if (key) d.key = key;
        if (song && /^(maqueta|nueva maqueta|sin título)/i.test(d.title)) d.title = song;
      }
      const clip = (a: StudioAsset, start: number): StudioClip => ({ id: uid("c"), asset: a.id, start, offset: 0, length: a.duration, gain: 0, fadeIn: 0, fadeOut: 0.01 });
      if (target && made.length === 1) {
        const t = d.tracks.find(x => x.id === target.id)!;
        t.clips.push(clip(made[0].asset, at));
        return;
      }
      const sorted = [...made].sort((a, b) => familyRank(a.family) - familyRank(b.family));
      const newOnes = sorted.map(m => newTrack(m.name, m.family, { pan: m.pan, clips: [clip(m.asset, at)] }));
      const firstBus = d.tracks.findIndex(t => t.kind === "bus");
      d.tracks.splice(firstBus < 0 ? d.tracks.length : firstBus, 0, ...newOnes);
      if (made.length >= 3) Object.assign(d, autoGroup(d));
    });
    if (failed.length) this.saveError = `No se pudo leer: ${failed.join(", ")}`;
    return { count: made.length, failed };
  }

  // ---------- tomas grabadas ----------
  private async addTake(t: Take) {
    const id = uid("a");
    const track = this.track(t.trackId);
    if (!track) return;
    const n = this.doc.assets.filter(a => a.recorded && track.clips.some(c => c.asset === a.id)).length + 1;
    const name = `${track.name} · toma ${n}`;
    const ctx = this.engine.ctx;
    const buf = ctx.createBuffer(t.data.length, t.data[0].length, t.sampleRate);
    t.data.forEach((d, c) => buf.copyToChannel(d as Float32Array<ArrayBuffer>, c));
    this.engine.addBuffer(id, buf);
    const asset: StudioAsset = { id, name, duration: buf.duration, channels: buf.numberOfChannels, sampleRate: t.sampleRate, recorded: true, by: this.me };
    const clip: StudioClip = { id: uid("c"), asset: id, start: t.start, offset: 0, length: buf.duration, gain: 0, fadeIn: 0.005, fadeOut: 0.01, name: `toma ${n}` };
    this.edit(d => {
      d.assets.push(asset);
      d.tracks.find(x => x.id === t.trackId)?.clips.push(clip);
    });
    this.select({ track: t.trackId, clips: [clip.id] });
    const wav = encodeWav(t.data, t.sampleRate, 24);
    this.quiet(d => { const a = d.assets.find(x => x.id === id); if (a) a.size = wav.size; });
    storeAsset(id, wav, name).then(url => { if (url) this.quiet(d => { const a = d.assets.find(x => x.id === id); if (a) a.url = url; }); })
      .catch(e => { this.saveError = `La toma no se guardó: ${(e as Error).message}`; this.save = "error"; this.emit(); });
  }

  // ---------- clips ----------
  splitAt(time: number) {
    const ids = this.sel.clips.length ? this.sel.clips
      : (this.track(this.sel.track)?.clips.filter(c => c.start < time && clipEnd(c) > time).map(c => c.id) ?? []);
    const made: string[] = [];
    this.edit(d => {
      for (const t of d.tracks) {
        for (let i = 0; i < t.clips.length; i++) {
          const c = t.clips[i];
          if (!ids.includes(c.id) || time <= c.start + 0.01 || time >= clipEnd(c) - 0.01) continue;
          const left = time - c.start;
          const right: StudioClip = { ...c, id: uid("c"), start: time, length: c.length - left, fadeIn: 0.004 };
          if (c.reverse) { right.offset = c.offset; c.offset = c.offset + (c.length - left); }
          else right.offset = c.offset + left;
          c.length = left; c.fadeOut = 0.004;
          // la parte derecha justo detrás, para que las tomas sigan en su orden
          t.clips.splice(i + 1, 0, right); i++;
          made.push(right.id);
        }
      }
    });
    return made;
  }
  duplicate(ids = this.sel.clips) {
    if (!ids.length) return;
    const fresh: string[] = [];
    this.edit(d => {
      // en bloque: lo elegido se copia justo detrás de lo elegido
      const all = d.tracks.flatMap(t => t.clips.filter(c => ids.includes(c.id)));
      const from = Math.min(...all.map(c => c.start)), to = Math.max(...all.map(clipEnd));
      for (const t of d.tracks) for (const c of t.clips.filter(x => ids.includes(x.id))) {
        const n = { ...c, id: uid("c"), start: c.start + (to - from) };
        t.clips.push(n); fresh.push(n.id);
      }
    });
    this.select({ clips: fresh });
  }
  removeClips(ids = this.sel.clips) {
    if (!ids.length) return;
    this.edit(d => { for (const t of d.tracks) t.clips = t.clips.filter(c => !ids.includes(c.id)); });
  }
  patchClip(id: string, p: Partial<StudioClip>, key?: string) {
    this.edit(d => { for (const t of d.tracks) { const c = t.clips.find(x => x.id === id); if (c) Object.assign(c, p); } }, key);
  }
  /** Sube el clip para que su pico quede a −1 dB. */
  normalize(id: string) {
    const hit = this.findClip(id); if (!hit) return;
    const [, c] = hit;
    const buf = this.engine.buffers.get(c.asset); if (!buf) return;
    const from = c.reverse ? buf.duration - (c.offset + c.length) : c.offset;
    const p = peakOf(buf, from, from + c.length);
    if (p <= 0) return;
    this.patchClip(id, { gain: Math.round((-1 - 20 * Math.log10(p)) * 10) / 10 });
  }
  /** Tomas: el clip elegido pasa a sonar por encima de los que pisa. */
  toFront(id: string) {
    this.edit(d => { for (const t of d.tracks) { const i = t.clips.findIndex(x => x.id === id); if (i >= 0) t.clips.push(...t.clips.splice(i, 1)); } });
  }
  /** Clips de la misma pista que se pisan con este (las otras tomas). */
  overlapping(id: string) {
    const hit = this.findClip(id); if (!hit) return [];
    const [t, c] = hit;
    return t.clips.filter(o => o.id !== id && o.start < clipEnd(c) && clipEnd(o) > c.start);
  }
}

/** Maquetas guardadas antes de que existiera algún campo. */
function normalize(d: StudioSession): StudioSession {
  return {
    ...d,
    beats: d.beats || 4,
    tracks: (d.tracks ?? []).map(t => ({ ...t, fx: t.fx ?? [], clips: t.clips ?? [], out: t.out ?? "master" })),
    master: d.master ?? { volume: 0, fx: [] },
    markers: d.markers ?? [],
    assets: d.assets ?? [],
    click: d.click ?? { on: true, countIn: true, volume: -8 },
  };
}

/* Cuando llega la pista de verdad, el proyecto (diseñado por compases con
   el tempo de ensayos) se recoloca sobre ella: fondos, dibujos y momentos
   se estiran para que cada línea caiga donde se canta de verdad, y se
   ajustan al tempo y la duración reales. La letra se vuelve a generar. */
import type { LyricSync, Song, VideoProject } from "@/data/types";
import { barLines } from "../model";

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/* Función tiempo-viejo → tiempo-nuevo, por tramos rectos entre puntos conocidos. */
function warpFn(pairs: [number, number][], oldBeat: number, newBeat: number) {
  const ps = pairs.filter(([a, b], i, xs) => i === 0 || (a > xs[i - 1][0] && b > xs[i - 1][1]));
  const ratio = newBeat / oldBeat;
  if (!ps.length) return (t: number) => t * ratio;
  return (t: number) => {
    if (t <= ps[0][0]) return ps[0][1] - (ps[0][0] - t) * ratio;
    for (let i = 1; i < ps.length; i++) {
      const [a0, b0] = ps[i - 1], [a1, b1] = ps[i];
      if (t <= a1) return b0 + ((t - a0) * (b1 - b0)) / (a1 - a0);
    }
    const [a, b] = ps[ps.length - 1];
    return b + (t - a) * ratio;
  };
}

export function retime(p: VideoProject, song: Song, opts: { bpm: number; offset: number; duration: number; sync?: LyricSync; prev?: LyricSync }): VideoProject {
  const oldBeat = 60 / (p.bpm || 120), newBeat = 60 / opts.bpm;
  const pairs: [number, number][] = [[p.offsetSec, opts.offset]];
  if (opts.sync) {
    // mismas líneas, mismo orden: el reparto por compases de antes y los tiempos reales
    // si ya estaba sincronizado con otra pista, se parte de esos tiempos; si no, del reparto por compases
    const old = opts.prev ? opts.prev.lines.map(l => l.t) : barLines(song, p).map(l => l.times[0]);
    opts.sync.lines.forEach((l, i) => { const o = old[i]; if (l.t != null && o != null) pairs.push([o, l.t]); });
  }
  const f = warpFn(pairs, oldBeat, newBeat);
  const D = opts.duration;
  const clampT = (x: number) => Math.max(0, Math.min(D, r3(x)));
  // fondos: recolocados, sin huecos ni solapes, y el último hasta el final
  const clips = [...p.clips].sort((a, b) => a.start - b.start).map(c => ({ ...c, start: clampT(f(c.start)), end: clampT(f(c.end)) }))
    .filter(c => c.end - c.start > 0.05);
  for (let i = 1; i < clips.length; i++) if (Math.abs(clips[i].start - clips[i - 1].end) < 1.5) clips[i].start = clips[i - 1].end;
  if (clips.length) { clips[0].start = 0; clips[clips.length - 1].end = D; }
  return {
    ...p,
    bpm: opts.bpm, offsetSec: r3(opts.offset), durationSec: r3(D),
    clips,
    icons: p.icons.map(i => ({ ...i, start: clampT(f(i.start)), end: clampT(f(i.end)) })).filter(i => i.end - i.start > 0.05),
    marks: p.marks.map(m => ({ ...m, t: clampT(f(m.t)) })).filter(m => m.t < D),
    texts: p.texts.map(x => ({ ...x, start: clampT(f(x.start)), end: clampT(f(x.end)), wt: x.wt?.map(t => clampT(f(t))) })).filter(x => x.end - x.start > 0.05),
  };
}

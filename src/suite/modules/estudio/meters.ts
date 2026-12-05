/* Un solo bucle de dibujo para todos los medidores (pistas, mesa y
   máster): lee el nivel de cada tira una vez por fotograma, lo deja
   caer suave y avisa a quien lo pinta. Sin pasar por React. */
import type { Engine } from "./engine";

type Fn = (l: number, r: number, clip: boolean) => void;

export class Meters {
  private subs = new Map<string, Set<Fn>>();
  private disp = new Map<string, { l: number; r: number; clipUntil: number }>();
  private raf = 0;
  constructor(private engine: Engine) {}
  sub(id: string, fn: Fn) {
    let s = this.subs.get(id);
    if (!s) { s = new Set(); this.subs.set(id, s); }
    s.add(fn);
    if (!this.raf) this.loop();
    return () => { s!.delete(fn); if (!s!.size) this.subs.delete(id); };
  }
  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const idle = !this.engine.playing && !this.engine.armed;
    for (const [id, fns] of this.subs) {
      const [pl, pr] = idle ? [0, 0] : this.engine.level(id);
      const d = this.disp.get(id) ?? { l: 0, r: 0, clipUntil: 0 };
      d.l = Math.max(pl, d.l * 0.88); d.r = Math.max(pr, d.r * 0.88);
      if (pl >= 0.999 || pr >= 0.999) d.clipUntil = now + 1500;
      this.disp.set(id, d);
      const clip = d.clipUntil > now;
      for (const f of fns) f(d.l, d.r, clip);
    }
  };
  dispose() { cancelAnimationFrame(this.raf); this.raf = 0; this.subs.clear(); }
}

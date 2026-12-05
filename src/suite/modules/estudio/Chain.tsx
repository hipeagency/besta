/* La cadena de efectos de la pista elegida (o del máster): cada efecto
   es una tarjeta con sus mandos. Preajustes de la casa y de la banda. */
import { useEffect, useMemo, useRef, useState } from "react";
import { api, uid } from "@/data/api";
import { useCollection } from "@/data/hooks";
import type { StudioFamily, StudioFx, StudioFxType, StudioPreset, StudioSession, StudioTrack } from "@/data/types";
import { Icon } from "@/components/ui/icons";
import { useToast } from "@/components/ui";
import { cx } from "@/lib/format";
import type { Engine } from "./engine";
import type { Project } from "./project";
import { Choice, Knob } from "./controls";
import { FAMILIES, FX, HOUSE_PRESETS, fmtParam, fxDef, makeFx, newBus } from "./model";

let clipboard: StudioFx[] | null = null;

export function Chain({ p, e, doc, focus, me }: { p: Project; e: Engine; doc: StudioSession; focus: string; me: string }) {
  const toast = useToast();
  const isMaster = focus === "master";
  const t = isMaster ? undefined : doc.tracks.find(x => x.id === focus);
  const fx = isMaster ? doc.master.fx : t?.fx ?? [];
  const { data: settings } = useCollection("settings");
  const band = (settings.find(s => s.id === "estudio")?.chains ?? []) as StudioPreset[];
  const [adding, setAdding] = useState(false);
  const [presetOpen, setPresetOpen] = useState(false);

  if (!isMaster && !t) return <div className="h-full grid place-items-center text-sm text-crema/55 p-6 text-center">Elige una pista (o el máster) para ver sus efectos.</div>;

  const setChain = (fn: (list: StudioFx[]) => StudioFx[], key?: string) => p.edit(d => {
    if (isMaster) d.master.fx = fn(d.master.fx);
    else { const x = d.tracks.find(k => k.id === focus); if (x) x.fx = fn(x.fx); }
  }, key);
  const setTrack = (fn: (x: StudioTrack) => void) => p.edit(d => { const x = d.tracks.find(k => k.id === focus); if (x) fn(x); });

  const applyPreset = (pr: Omit<StudioPreset, "id">) => {
    setChain(() => pr.fx.map(f => ({ ...f, id: uid("fx"), params: { ...f.params } })));
    toast(`Cadena «${pr.name}» puesta`, "ok");
    setPresetOpen(false);
  };
  async function savePreset() {
    const name = prompt("Nombre del preajuste (lo verá toda la banda):", t ? `${t.name}` : "máster");
    if (!name?.trim()) return;
    const pr: StudioPreset = { id: uid("pr"), name: name.trim(), family: t?.family, fx: fx.map(({ id: _i, ...f }) => ({ ...f, params: { ...f.params } })), by: me };
    const doc0 = settings.find(s => s.id === "estudio");
    try {
      if (doc0) await api.update("settings", "estudio", { chains: [...band.filter(b => b.name !== pr.name), pr] });
      else await api.insert("settings", { id: "estudio", chains: [pr] });
      toast(`Guardado «${pr.name}» para la banda`, "ok");
    } catch (err) { toast((err as Error).message, "error"); }
  }

  const buses = doc.tracks.filter(x => x.kind === "bus" && x.id !== focus);
  return (
    <div className="h-full flex flex-col min-w-0">
      {/* cabecera */}
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3 pb-2">
        <span className="font-mono text-[10px] tracking-[.2em] text-crema/55">EFECTOS</span>
        <span className="text-[15px] font-bold truncate max-w-[180px]">{isMaster ? "máster" : t!.name}</span>
        {t && t.kind === "audio" && (
          <select aria-label="Tipo de pista" value={t.family} onChange={ev => setTrack(x => { x.family = ev.target.value as StudioFamily; })}
            className="h-7 px-1.5 rounded-md bg-noche border border-crema/15 text-[12px]">
            {FAMILIES.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        )}
        {t && (
          <select aria-label="Salida" value={t.out} className="h-7 px-1.5 rounded-md bg-noche border border-crema/15 text-[12px]"
            onChange={ev => {
              const v = ev.target.value;
              if (v === "+") {
                const name = prompt("Nombre del grupo:", t.family === "coros" || t.family === "voz" ? "voces" : t.family === "guitarra" ? "guitarras" : "grupo");
                if (!name?.trim()) return;
                const b = newBus(name.trim(), t.family);
                p.edit(d => { d.tracks.push(b); const x = d.tracks.find(k => k.id === focus); if (x) x.out = b.id; });
              } else setTrack(x => { x.out = v; });
            }}>
            <option value="master">→ máster</option>
            {buses.map(b => <option key={b.id} value={b.id}>→ {b.name}</option>)}
            {t.kind === "audio" && <option value="+">→ nuevo grupo…</option>}
          </select>
        )}
        <span className="flex-1" />
        <div className="relative">
          <button type="button" onClick={() => setPresetOpen(o => !o)} aria-expanded={presetOpen} className="h-7 px-2.5 rounded-md border border-crema/15 text-[12px] hover:border-crema/35">preajustes</button>
          {presetOpen && (
            <PresetMenu family={t?.family} isMaster={isMaster} band={band} onPick={applyPreset} onClose={() => setPresetOpen(false)}
              onSave={() => { setPresetOpen(false); void savePreset(); }}
              onCopy={() => { clipboard = structuredClone(fx); toast("Cadena copiada", "ok"); setPresetOpen(false); }}
              onPaste={clipboard ? () => { const c = clipboard!; setChain(() => c.map(f => ({ ...f, id: uid("fx"), params: { ...f.params } }))); setPresetOpen(false); } : undefined} />
          )}
        </div>
        <div className="relative">
          <button type="button" onClick={() => setAdding(a => !a)} aria-expanded={adding} className="h-7 px-2.5 rounded-md border border-dashed border-crema/30 text-[12px] hover:border-crema/60">+ efecto</button>
          {adding && (
            <Popover onClose={() => setAdding(false)} className="right-0 w-[320px]">
              {FX.map(f => (
                <button key={f.type} type="button" role="menuitem" onClick={() => { setChain(list => [...list, makeFx(f.type as StudioFxType)]); setAdding(false); }}
                  className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-crema/10 flex flex-col">
                  <span className="text-[13px] font-semibold">{f.name}</span>
                  <span className="text-[11.5px] text-crema/60 leading-snug">{f.desc}</span>
                </button>
              ))}
            </Popover>
          )}
        </div>
        {t?.kind === "bus" && (
          <button type="button" className="h-7 px-2 rounded-md text-[12px] text-crema/60 hover:text-error"
            onClick={() => { if (confirm(`¿Quitar el grupo «${t.name}»? Sus pistas irán directas al máster.`)) p.edit(d => { d.tracks = d.tracks.filter(x => x.id !== t.id); d.tracks.forEach(x => { if (x.out === t.id) x.out = "master"; }); }); }}>
            quitar grupo
          </button>
        )}
      </div>

      {/* tarjetas */}
      <div className="flex-1 min-h-0 flex gap-2.5 overflow-x-auto px-4 pb-3">
        {!fx.length && (
          <div className="flex-1 grid place-items-center text-sm text-crema/55 text-center rounded-xl border border-dashed border-crema/12 min-w-[260px]">
            <span>Sin efectos. Prueba un preajuste{t ? ` de ${t.kind === "bus" ? "grupo" : "esta pista"}` : ""} o añade uno.</span>
          </div>
        )}
        {fx.map((f, i) => (
          <FxCard key={f.id} f={f} channel={focus} e={e} first={i === 0} last={i === fx.length - 1}
            onParam={(k, v) => setChain(list => list.map(x => x.id === f.id ? { ...x, params: { ...x.params, [k]: v } } : x), `fx-${f.id}-${k}`)}
            onToggle={() => setChain(list => list.map(x => x.id === f.id ? { ...x, on: !x.on } : x))}
            onMove={dir => setChain(list => { const a = [...list]; const j = i + dir; [a[i], a[j]] = [a[j], a[i]]; return a; })}
            onRemove={() => setChain(list => list.filter(x => x.id !== f.id))} />
        ))}
      </div>
    </div>
  );
}

function Popover({ children, onClose, className }: { children: React.ReactNode; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (ev: PointerEvent) => { if (!ref.current?.contains(ev.target as Node)) onClose(); };
    window.addEventListener("pointerdown", h, true);
    return () => window.removeEventListener("pointerdown", h, true);
  }, [onClose]);
  return <div ref={ref} role="menu" className={cx("absolute z-[70] bottom-9 p-1.5 rounded-xl bg-tubo border border-crema/12 shadow-2xl max-h-[60vh] overflow-y-auto anim-fade", className)}>{children}</div>;
}

function PresetMenu({ family, isMaster, band, onPick, onClose, onSave, onCopy, onPaste }: {
  family?: StudioFamily; isMaster: boolean; band: StudioPreset[]; onPick: (p: Omit<StudioPreset, "id">) => void; onClose: () => void;
  onSave: () => void; onCopy: () => void; onPaste?: () => void;
}) {
  const house = useMemo(() => {
    const mine = HOUSE_PRESETS.filter(p => (isMaster ? p.name.startsWith("máster") : p.family === family));
    const rest = HOUSE_PRESETS.filter(p => !mine.includes(p));
    return { mine, rest };
  }, [family, isMaster]);
  const Row = ({ p, by }: { p: Omit<StudioPreset, "id">; by?: string }) => (
    <button type="button" role="menuitem" onClick={() => onPick(p)} className="w-full h-8 px-2.5 rounded-md text-left text-[13px] hover:bg-crema/10 flex items-center justify-between gap-2">
      <span className="truncate">{p.name}</span><span className="font-mono text-[10px] text-crema/45 shrink-0">{by ?? p.fx.length + " ef."}</span>
    </button>
  );
  return (
    <Popover onClose={onClose} className="right-0 w-[280px]">
      {house.mine.length > 0 && <p className="px-2.5 pt-1 pb-1 font-mono text-[10px] tracking-[.18em] text-senal">PARA ESTA PISTA</p>}
      {house.mine.map(p => <Row key={p.name} p={p} />)}
      {band.length > 0 && <p className="px-2.5 pt-2 pb-1 font-mono text-[10px] tracking-[.18em] text-crema/55">DE LA BANDA</p>}
      {band.map(p => <Row key={p.id} p={p} by={p.by} />)}
      <p className="px-2.5 pt-2 pb-1 font-mono text-[10px] tracking-[.18em] text-crema/55">DE LA CASA</p>
      {house.rest.map(p => <Row key={p.name} p={p} />)}
      <div className="mt-1.5 pt-1.5 border-t border-crema/10 flex flex-col">
        <button type="button" onClick={onSave} className="h-8 px-2.5 rounded-md text-left text-[13px] hover:bg-crema/10">guardar esta cadena para la banda…</button>
        <button type="button" onClick={onCopy} className="h-8 px-2.5 rounded-md text-left text-[13px] hover:bg-crema/10">copiar cadena</button>
        {onPaste && <button type="button" onClick={onPaste} className="h-8 px-2.5 rounded-md text-left text-[13px] hover:bg-crema/10">pegar cadena aquí</button>}
      </div>
    </Popover>
  );
}

function FxCard({ f, channel, e, first, last, onParam, onToggle, onMove, onRemove }: {
  f: StudioFx; channel: string; e: Engine; first: boolean; last: boolean;
  onParam: (k: string, v: number) => void; onToggle: () => void; onMove: (dir: -1 | 1) => void; onRemove: () => void;
}) {
  const def = fxDef(f.type);
  const [more, setMore] = useState(false);
  const params = def.params.filter(x => more || !x.advanced);
  const hasMore = def.params.some(x => x.advanced);
  const knobs = params.filter(x => !x.options), choices = params.filter(x => x.options);
  return (
    <section className={cx("shrink-0 rounded-xl border bg-noche flex flex-col gap-2 p-2.5 transition", f.on ? "border-crema/12" : "border-crema/[.06] opacity-55")}
      style={{ width: f.type === "eq" ? 330 : Math.max(236, knobs.length * 60 + 24) }} aria-label={def.name}>
      <header className="flex items-center gap-1.5">
        <button type="button" role="switch" aria-checked={f.on} aria-label={f.on ? `Apagar ${def.name}` : `Encender ${def.name}`} onClick={onToggle}
          className={cx("w-7 h-4 rounded-full relative shrink-0", f.on ? "bg-senal" : "bg-crema/20")}>
          <span className={cx("absolute top-0.5 size-3 rounded-full bg-noche transition-all", f.on ? "left-[14px]" : "left-0.5")} />
        </button>
        <span className="text-[13px] font-bold flex-1 truncate" title={def.desc}>{def.name}</span>
        {hasMore && <button type="button" onClick={() => setMore(m => !m)} aria-pressed={more} className={cx("h-6 px-1.5 rounded text-[10.5px] font-mono", more ? "text-senal" : "text-crema/50 hover:text-crema")}>más</button>}
        <button type="button" disabled={first} onClick={() => onMove(-1)} aria-label="Mover antes" title="Antes en la cadena" className="size-6 grid place-items-center rounded text-crema/55 hover:text-crema disabled:opacity-25"><Icon name="atras" size={12} /></button>
        <button type="button" disabled={last} onClick={() => onMove(1)} aria-label="Mover después" title="Después en la cadena" className="size-6 grid place-items-center rounded text-crema/55 hover:text-crema disabled:opacity-25"><Icon name="flecha" size={12} /></button>
        <button type="button" onClick={onRemove} aria-label={`Quitar ${def.name}`} title="Quitar" className="size-6 grid place-items-center rounded text-crema/55 hover:text-error"><Icon name="x" size={12} /></button>
      </header>
      {f.type === "eq" && <EqCurve f={f} e={e} />}
      {(f.type === "comp" || f.type === "deesser" || f.type === "limitador") && <Reduction e={e} channel={channel} fx={f} />}
      {choices.map(x => <Choice key={x.key} label={x.label} options={x.options!} value={f.params[x.key] ?? x.def} onChange={v => onParam(x.key, v)} />)}
      <div className="flex flex-wrap gap-y-1 justify-start">
        {knobs.map(x => (
          <Knob key={x.key} label={x.label} min={x.min} max={x.max} log={x.log} step={x.step} def={x.def}
            center={x.min < 0 && x.max > 0} value={f.params[x.key] ?? x.def} display={fmtParam(x, f.params[x.key] ?? x.def)}
            onChange={v => onParam(x.key, v)} />
        ))}
      </div>
    </section>
  );
}

/* La curva del EQ, calculada con filtros iguales a los de verdad pero sueltos (sin el deslizamiento de los mandos). */
const FREQS = (() => { const n = 160, a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = 20 * Math.pow(1000, i / (n - 1)); return a; })();
function EqCurve({ f, e }: { f: StudioFx; e: Engine }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const filters = useMemo(() => {
    const mk = (type: BiquadFilterType) => { const b = e.ctx.createBiquadFilter(); b.type = type; return b; };
    return { hp: mk("highpass"), lo: mk("lowshelf"), mid: mk("peaking"), hi: mk("highshelf") };
  }, [e]);
  useEffect(() => {
    const p = f.params;
    filters.hp.frequency.value = p.hpf <= 20 ? 10 : p.hpf; filters.hp.Q.value = 0.707;
    filters.lo.frequency.value = p.lowF ?? 120; filters.lo.gain.value = p.low;
    filters.mid.frequency.value = p.midF; filters.mid.gain.value = p.mid; filters.mid.Q.value = p.midQ ?? 1;
    filters.hi.frequency.value = p.highF ?? 8000; filters.hi.gain.value = p.high;
    const total = new Float32Array(FREQS.length), mag = new Float32Array(FREQS.length), ph = new Float32Array(FREQS.length);
    for (const b of Object.values(filters)) {
      b.getFrequencyResponse(FREQS, mag, ph);
      for (let i = 0; i < total.length; i++) total[i] += 20 * Math.log10(Math.max(mag[i], 1e-6));
    }
    const cv = ref.current!, w = cv.clientWidth, h = cv.clientHeight, dpr = devicePixelRatio || 1;
    cv.width = w * dpr; cv.height = h * dpr;
    const g = cv.getContext("2d")!; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const s = getComputedStyle(document.documentElement);
    const crema = s.getPropertyValue("--color-crema").trim() || "#F6E6CC", senal = s.getPropertyValue("--color-senal").trim() || "#E8662C";
    g.clearRect(0, 0, w, h);
    g.strokeStyle = crema; g.globalAlpha = 0.08; g.lineWidth = 1;
    for (const hz of [100, 1000, 10000]) { const x = Math.log(hz / 20) / Math.log(1000) * w; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
    g.globalAlpha = 1; g.strokeStyle = senal; g.lineWidth = 2; g.beginPath();
    total.forEach((db, i) => { const x = (i / (total.length - 1)) * w, y = h / 2 - Math.max(-18, Math.min(18, db)) / 18 * (h / 2 - 3); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.stroke();
    g.globalAlpha = 0.5; g.fillStyle = crema; g.font = "9px 'DM Mono', monospace";
    g.fillText("100", Math.log(5) / Math.log(1000) * w + 3, h - 3); g.fillText("1k", Math.log(50) / Math.log(1000) * w + 3, h - 3); g.fillText("10k", Math.log(500) / Math.log(1000) * w + 3, h - 3);
  }, [f.params, filters]);
  return <canvas ref={ref} className="w-full h-[64px] rounded-md bg-tubo/60" aria-hidden="true" />;
}

function Reduction({ e, channel, fx }: { e: Engine; channel: string; fx: StudioFx }) {
  const bar = useRef<HTMLDivElement>(null), txt = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0, shown = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const r = e.playing ? Math.max(0, e.reduction(channel, fx.id)) : 0;
      shown = Math.max(r, shown * 0.9);
      if (bar.current) bar.current.style.width = `${Math.min(100, shown / 18 * 100)}%`;
      if (txt.current) txt.current.textContent = shown > 0.1 ? `−${shown.toFixed(1).replace(".", ",")} dB` : "0 dB";
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [e, channel, fx.id]);
  return (
    <div className="flex items-center gap-2" title="Cuánto está bajando ahora">
      <span className="font-mono text-[10px] text-crema/55 shrink-0">aprieta</span>
      <div className="flex-1 h-1.5 rounded-full bg-crema/10 overflow-hidden flex justify-end"><div ref={bar} className="h-full bg-senal rounded-full" style={{ width: 0 }} /></div>
      <span ref={txt} className="font-mono text-[10.5px] w-[54px] text-right shrink-0">0 dB</span>
    </div>
  );
}

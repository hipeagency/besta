/* La mesa: una tira por pista, luego los grupos y el máster a la
   derecha, siempre a la vista. Clic en una tira = sus efectos al lado. */
import { useEffect, useRef } from "react";
import type { StudioSession, StudioTrack } from "@/data/types";
import { cx } from "@/lib/format";
import type { Project } from "./project";
import type { Meters } from "./meters";
import { Fader, Knob, Meter, meterPos } from "./controls";
import { fmtDb, fxShort } from "./model";

export function Mixer({ p, doc, meters, focus, setFocus, height }: {
  p: Project; doc: StudioSession; meters: Meters; focus: string; setFocus: (id: string) => void; height: number;
}) {
  const audio = doc.tracks.filter(t => t.kind === "audio");
  const bus = doc.tracks.filter(t => t.kind === "bus");
  const fh = Math.max(56, height - 214);
  return (
    <div className="flex min-w-0 h-full">
      <div className="flex gap-1.5 overflow-x-auto overflow-y-hidden px-3 py-3 min-w-0">
        {audio.map(t => <Strip key={t.id} t={t} doc={doc} p={p} meters={meters} on={focus === t.id} onFocus={() => setFocus(t.id)} fh={fh} />)}
        {bus.length > 0 && <span className="w-px shrink-0 bg-crema/10 mx-1" aria-hidden="true" />}
        {bus.map(t => <Strip key={t.id} t={t} doc={doc} p={p} meters={meters} on={focus === t.id} onFocus={() => setFocus(t.id)} fh={fh} />)}
      </div>
      <div className="shrink-0 px-3 py-3 border-l border-crema/10">
        <MasterStrip doc={doc} p={p} meters={meters} on={focus === "master"} onFocus={() => setFocus("master")} fh={fh} />
      </div>
    </div>
  );
}

function useStripMeter(meters: Meters, id: string, fh: number) {
  const L = useRef<HTMLDivElement | null>(null), R = useRef<HTMLDivElement | null>(null), C = useRef<HTMLSpanElement | null>(null);
  useEffect(() => meters.sub(id, (l, r, clip) => {
    if (L.current) L.current.style.height = `${meterPos(l) * fh}px`;
    if (R.current) R.current.style.height = `${meterPos(r) * fh}px`;
    if (C.current) C.current.style.background = clip ? "var(--color-error)" : "";
  }), [meters, id, fh]);
  return { refL: (el: HTMLDivElement | null) => { L.current = el; }, refR: (el: HTMLDivElement | null) => { R.current = el; }, refClip: (el: HTMLSpanElement | null) => { C.current = el; } };
}

function Strip({ t, doc, p, meters, on, onFocus, fh }: { t: StudioTrack; doc: StudioSession; p: Project; meters: Meters; on: boolean; onFocus: () => void; fh: number }) {
  const m = useStripMeter(meters, t.id, fh);
  const upd = (fn: (x: StudioTrack) => void, key?: string) => p.edit(d => { const x = d.tracks.find(k => k.id === t.id); if (x) fn(x); }, key);
  const bus = doc.tracks.find(b => b.id === t.out);
  return (
    <div className={cx("w-[92px] shrink-0 rounded-xl border flex flex-col items-center gap-1.5 px-1.5 pt-2 pb-1.5",
      t.kind === "bus" ? "bg-marco/60" : "bg-tubo", on ? "border-senal/60" : "border-crema/[.07]")}
      onPointerDown={onFocus}>
      <button type="button" onClick={onFocus} className={cx("w-full text-[12px] font-semibold truncate text-center leading-tight", on && "text-senal-suave")} title={bus ? `${t.name} → ${bus.name}` : t.name}>
        {t.kind === "bus" && <span className="font-mono text-[9px] text-crema/50 mr-1">GRUPO</span>}{t.name}
      </button>
      <button type="button" onClick={onFocus} className="w-full flex flex-col gap-[3px]" aria-label={`Efectos de ${t.name}`}>
        {[0, 1, 2].map(i => {
          const f = t.fx[i];
          return <span key={i} className={cx("h-[17px] rounded-[4px] px-1.5 text-[10px] truncate text-left leading-[17px]", f ? (f.on ? "bg-senal/15 text-senal-suave" : "bg-crema/5 text-crema/40 line-through") : "bg-crema/[.03] text-crema/25")}>
            {f ? fxShort(f) : "—"}{i === 2 && t.fx.length > 3 ? ` +${t.fx.length - 3}` : ""}
          </span>;
        })}
      </button>
      <Knob label="pan" hideLabel size={28} center min={-1} max={1} step={0.01} def={0} value={t.pan}
        display={t.pan === 0 ? "C" : `${t.pan < 0 ? "I" : "D"} ${Math.round(Math.abs(t.pan) * 100)}`}
        onChange={v => upd(x => { x.pan = Math.abs(v) < 0.03 ? 0 : v; }, "pan-" + t.id)} />
      <div className="flex items-end gap-2 mt-1">
        <Fader label={`Volumen de ${t.name}`} value={t.volume} height={fh} onChange={v => upd(x => { x.volume = v; }, "vol-" + t.id)} />
        <Meter {...m} height={fh} />
      </div>
      <div className="w-full flex items-center gap-1">
        <span className="flex-1 font-mono text-[10.5px] text-center" title={bus ? `sale por ${bus.name}` : "sale al máster"}>{fmtDb(t.volume)}</span>
        <button type="button" aria-pressed={!!t.mute} onClick={() => upd(x => { x.mute = !x.mute; })} aria-label="Silenciar" title="Silenciar"
          className={cx("w-6 h-6 rounded-md font-mono text-[10px] border", t.mute ? "bg-senal text-noche border-senal" : "border-crema/15 text-crema/60")}>M</button>
        <button type="button" aria-pressed={!!t.solo} onClick={() => upd(x => { x.solo = !x.solo; })} aria-label="Solo" title="Solo"
          className={cx("w-6 h-6 rounded-md font-mono text-[10px] border", t.solo ? "bg-crema text-noche border-crema" : "border-crema/15 text-crema/60")}>S</button>
      </div>
    </div>
  );
}

function MasterStrip({ doc, p, meters, on, onFocus, fh }: { doc: StudioSession; p: Project; meters: Meters; on: boolean; onFocus: () => void; fh: number }) {
  const m = useStripMeter(meters, "master", fh);
  return (
    <div className={cx("w-[104px] h-full rounded-xl border bg-marco flex flex-col items-center gap-1.5 px-2 pt-2 pb-1.5", on ? "border-senal/60" : "border-crema/15")} onPointerDown={onFocus}>
      <button type="button" onClick={onFocus} className={cx("text-[12px] font-bold tracking-wide", on && "text-senal-suave")}>MÁSTER</button>
      <button type="button" onClick={onFocus} className="w-full flex flex-col gap-[3px]" aria-label="Efectos del máster">
        {[0, 1, 2].map(i => {
          const f = doc.master.fx[i];
          return <span key={i} className={cx("h-[17px] rounded-[4px] px-1.5 text-[10px] truncate text-left leading-[17px]", f ? (f.on ? "bg-senal/15 text-senal-suave" : "bg-crema/5 text-crema/40 line-through") : "bg-crema/[.03] text-crema/25")}>{f ? fxShort(f) : "—"}</span>;
        })}
      </button>
      <div className="h-[44px]" />
      <div className="flex items-end gap-2 mt-1">
        <Fader label="Volumen del máster" value={doc.master.volume} height={fh} onChange={v => p.edit(d => { d.master.volume = v; }, "vol-master")} />
        <Meter {...m} height={fh} />
      </div>
      <span className="h-6 leading-6 font-mono text-[10.5px]">{fmtDb(doc.master.volume)}</span>
    </div>
  );
}

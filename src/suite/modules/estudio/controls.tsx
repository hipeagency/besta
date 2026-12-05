/* Mandos del estudio: potenciómetro, fader y pastillas de opciones.
   Se arrastran en vertical (con ⇧, fino), doble clic vuelve al valor
   de fábrica y con el teclado van con las flechas. */
import { useRef, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { cx } from "@/lib/format";
import { clamp, fmtDb } from "./model";

interface Range { min: number; max: number; log?: boolean; step?: number }
const norm = (v: number, r: Range) => r.log ? Math.log(v / r.min) / Math.log(r.max / r.min) : (v - r.min) / (r.max - r.min);
const denorm = (n: number, r: Range) => {
  const v = r.log ? r.min * Math.pow(r.max / r.min, n) : r.min + n * (r.max - r.min);
  if (r.step) return Math.round(v / r.step) * r.step;
  return r.log || r.max - r.min <= 20 ? Math.round(v * 100) / 100 : Math.round(v);
};

/** Arrastre vertical compartido: devuelve el manejador de pointerdown. */
function useDrag(get: () => number, set: (n: number) => void, px = 180) {
  const st = useRef<{ y: number; n: number } | null>(null);
  return (e: RPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).focus();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    st.current = { y: e.clientY, n: get() };
    const move = (ev: PointerEvent) => {
      if (!st.current) return;
      const dy = (st.current.y - ev.clientY) / (ev.shiftKey ? px * 6 : px);
      set(clamp(st.current.n + dy, 0, 1));
    };
    const up = () => { st.current = null; window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
}

function keys(e: KeyboardEvent, n: number, set: (n: number) => void, reset: () => void) {
  const d = e.shiftKey ? 0.1 : 0.01;
  if (e.key === "ArrowUp" || e.key === "ArrowRight") set(clamp(n + d, 0, 1));
  else if (e.key === "ArrowDown" || e.key === "ArrowLeft") set(clamp(n - d, 0, 1));
  else if (e.key === "Home") set(0);
  else if (e.key === "End") set(1);
  else if (e.key === "Delete" || e.key === "Backspace") reset();
  else return;
  e.preventDefault(); e.stopPropagation();
}

export function Knob({ label, value, def, display, onChange, size = 38, center, hideLabel, ...r }: Range & {
  label: string; value: number; def: number; display: string; onChange: (v: number) => void; size?: number; center?: boolean; hideLabel?: boolean;
}) {
  const n = clamp(norm(value, r), 0, 1);
  const set = (x: number) => onChange(denorm(x, r));
  const down = useDrag(() => n, set);
  // arco de 270°: de -135° a +135°
  const R = size / 2 - 3, C = size / 2;
  const ang = (t: number) => (-135 + t * 270) * Math.PI / 180;
  const pt = (t: number) => [C + R * Math.sin(ang(t)), C - R * Math.cos(ang(t))];
  const arc = (a: number, b: number) => {
    const [x1, y1] = pt(a), [x2, y2] = pt(b);
    return `M${x1} ${y1}A${R} ${R} 0 ${(b - a) * 270 > 180 ? 1 : 0} 1 ${x2} ${y2}`;
  };
  const from = center ? 0.5 : 0;
  const [hx, hy] = pt(n);
  return (
    <div className={cx("flex flex-col items-center gap-0.5 select-none", hideLabel ? "w-auto" : "w-[58px]")}>
      <button type="button" role="slider" aria-label={label} aria-valuemin={r.min} aria-valuemax={r.max} aria-valuenow={value} aria-valuetext={display}
        onPointerDown={down} onDoubleClick={() => onChange(def)} onKeyDown={e => keys(e, n, set, () => onChange(def))}
        title={`${label}: ${display} · doble clic: valor de fábrica`}
        className="rounded-full touch-none cursor-ns-resize focus-visible:outline-offset-1" style={{ width: size, height: size }}>
        <svg width={size} height={size} aria-hidden="true">
          <path d={arc(0, 1)} fill="none" stroke="currentColor" strokeOpacity=".14" strokeWidth="3" strokeLinecap="round" />
          {Math.abs(n - from) > 0.003 && <path d={arc(Math.min(from, n), Math.max(from, n))} fill="none" stroke="var(--color-senal)" strokeWidth="3" strokeLinecap="round" />}
          <circle cx={C} cy={C} r={R - 5} fill="var(--color-tubo-alto)" />
          <line x1={C} y1={C} x2={hx + (C - hx) * 0.35} y2={hy + (C - hy) * 0.35} stroke="var(--color-crema)" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      {!hideLabel && <span className="font-mono text-[10px] text-crema/60 leading-tight truncate max-w-full">{label}</span>}
      <span className="font-mono text-[10.5px] leading-tight text-crema">{display}</span>
    </div>
  );
}

/** Pastillas para ajustes con nombre (espacio de la reverb, tiempo del delay…). */
export function Choice({ label, value, options, onChange }: { label: string; value: number; options: string[]; onChange: (v: number) => void }) {
  return (
    <div className="flex flex-col gap-1 min-w-0" role="radiogroup" aria-label={label}>
      <span className="font-mono text-[10px] text-crema/60">{label}</span>
      <div className="flex flex-wrap gap-1">
        {options.map((o, i) => (
          <button key={o} type="button" role="radio" aria-checked={Math.round(value) === i} onClick={() => onChange(i)}
            className={cx("h-7 px-2 rounded-md text-[11.5px] whitespace-nowrap", Math.round(value) === i ? "bg-senal text-noche font-semibold" : "border border-crema/15 text-crema/80 hover:text-crema hover:border-crema/30")}>
            {o}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- fader ----------
/* La escala del fader no es lineal: más recorrido cerca de 0 dB. */
const F_EXP = 1.6;
export const dbToPos = (db: number) => db <= -60 ? 0 : Math.pow(clamp((db + 60) / 66, 0, 1), F_EXP);
export const posToDb = (p: number) => p <= 0.002 ? -60 : Math.round((66 * Math.pow(p, 1 / F_EXP) - 60) * 10) / 10;

export function Fader({ value, onChange, label, height = 150 }: { value: number; onChange: (db: number) => void; label: string; height?: number }) {
  const p = dbToPos(value);
  const down = useDrag(() => p, x => onChange(posToDb(x)), height);
  return (
    <button type="button" role="slider" aria-label={label} aria-valuemin={-60} aria-valuemax={6} aria-valuenow={value} aria-valuetext={`${fmtDb(value)} dB`}
      onPointerDown={down} onDoubleClick={() => onChange(0)} onKeyDown={e => keys(e, p, x => onChange(posToDb(x)), () => onChange(0))}
      title={`${label} · doble clic: 0 dB`}
      className="relative w-7 touch-none cursor-ns-resize grid justify-items-center" style={{ height }}>
      <span className="absolute top-0 bottom-0 w-1 rounded-full bg-crema/15" />
      {/* marca de 0 dB */}
      <span className="absolute left-0.5 right-0.5 h-px bg-crema/30" style={{ bottom: `calc(${dbToPos(0) * 100}% - 0px)` }} />
      <span className="absolute w-6 h-3.5 rounded-[4px] bg-crema shadow-[0_2px_6px_rgba(0,0,0,.5)] border-t border-white/60"
        style={{ bottom: `calc(${p * 100}% - 7px)` }}>
        <span className="block mx-auto mt-[6px] w-4 h-px bg-noche/50" />
      </span>
    </button>
  );
}

/** Medidor de dos barras: lo rellena el bucle de dibujo con ref (sin pasar por React). */
export function Meter({ refL, refR, refClip, height = 150 }: {
  refL: (el: HTMLDivElement | null) => void; refR: (el: HTMLDivElement | null) => void; refClip?: (el: HTMLSpanElement | null) => void; height?: number;
}) {
  return (
    <div className="relative flex gap-[2px]" style={{ height }} aria-hidden="true">
      {refClip && <span ref={refClip} className="absolute -top-2.5 left-0 right-0 h-1.5 rounded-sm bg-crema/10" />}
      {[refL, refR].map((r, i) => (
        <div key={i} className="w-[5px] h-full rounded-[2px] bg-crema/[.07] overflow-hidden relative">
          <div ref={r} className="absolute inset-x-0 bottom-0 h-0 origin-bottom"
            style={{ background: "linear-gradient(to top, var(--color-senal) 0%, var(--color-senal) 78%, var(--color-senal-suave) 88%, var(--color-crema) 100%)", backgroundSize: `100% ${height}px`, backgroundPosition: "bottom" }} />
        </div>
      ))}
    </div>
  );
}

/** dBFS → altura del medidor (0…1), con −54 dB abajo. */
export const meterPos = (lin: number) => lin <= 0.002 ? 0 : clamp((20 * Math.log10(lin) + 54) / 54, 0, 1);

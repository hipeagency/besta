/* La línea de tiempo: regla (secciones y bucle), cabeceras de pista y
   carriles con los clips. Las ondas se pintan en un lienzo por pista
   (solo lo que se ve); los clips son cajas encima para tocarlas. */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as RPointerEvent } from "react";
import { uid } from "@/data/api";
import type { StudioClip, StudioFamily, StudioMarker, StudioSession, StudioTrack } from "@/data/types";
import { Icon } from "@/components/ui/icons";
import { cx } from "@/lib/format";
import type { Engine } from "./engine";
import type { Project } from "./project";
import type { Meters } from "./meters";
import { FAMILIES, barLen, beatLen, clamp, clipEnd, dbToGain, familyName, songEnd } from "./model";
import { readDrop } from "./open";
import type { Peaks } from "./assets";
import { meterPos } from "./controls";

export const HW = 236;      // ancho de las cabeceras
const RH = 48;              // alto de la regla: marcas (20) + compases (28)
export type Snap = "compas" | "pulso" | "libre";

const ABBR: Record<StudioFamily, string> = { voz: "VOZ", coros: "COR", guitarra: "GTR", bajo: "BAJ", bateria: "BAT", perc: "PER", teclas: "TEC", sinte: "SIN", otros: "···" };
const SECTION_NAMES = ["intro", "estrofa", "pre", "estribillo", "estrofa 2", "pre", "estribillo", "puente", "estribillo", "final"];

type DragState =
  | { mode: "move"; ids: string[]; delta: number; dTrack: number; copy: boolean }
  | { mode: "trimL" | "trimR" | "fadeIn" | "fadeOut"; id: string; patch: Partial<StudioClip> };

interface Props {
  p: Project; e: Engine; meters: Meters;
  doc: StudioSession; pps: number; setPps: (v: number) => void; snap: Snap; th: number;
  onImport: (files: File[], folder?: string, opts?: { trackId?: string; at?: number }) => void;
  onPickFiles: () => void;
  onPickFolder: () => void;
  sel: { track: string | null; clips: string[] };
}

export function Timeline({ p, e, meters, doc, pps, setPps, snap, th, onImport, onPickFiles, onPickFolder, sel }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ left: 0, w: 1200 });
  const [drag, setDrag] = useState<DragState | null>(null);
  const [loopDraft, setLoopDraft] = useState<{ from: number; to: number } | null>(null);
  const [markDraft, setMarkDraft] = useState<{ id: string; at: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; clip?: string; track?: string } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState(false);
  const tracks = useMemo(() => doc.tracks.filter(t => t.kind === "audio"), [doc.tracks]);

  const end = songEnd(doc);
  const contentW = Math.max((end + 45) * pps, view.w - HW + 200);

  // ---------- rejilla ----------
  const grid = snap === "compas" ? barLen(doc) : beatLen(doc);
  const snapT = (t: number, free = false) => (free || snap === "libre" ? t : Math.round(t / grid) * grid);

  // ---------- desplazamiento y zoom ----------
  useLayoutEffect(() => {
    const el = scroller.current!;
    let raf = 0;
    const read = () => { raf = 0; setView(v => (v.left === el.scrollLeft && v.w === el.clientWidth ? v : { left: el.scrollLeft, w: el.clientWidth })); };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(read); };
    read();
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(read); ro.observe(el);
    return () => { el.removeEventListener("scroll", onScroll); ro.disconnect(); cancelAnimationFrame(raf); };
  }, []);
  // ⌘ + rueda (o pellizco en el trackpad): zoom alrededor del ratón
  const ppsRef = useRef(pps); ppsRef.current = pps;
  useEffect(() => {
    const el = scroller.current!;
    const onWheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      const rect = el.getBoundingClientRect();
      const x = ev.clientX - rect.left - HW;
      const t = (el.scrollLeft + x) / ppsRef.current;
      const next = clamp(ppsRef.current * Math.exp(-ev.deltaY * 0.01), 4, 800);
      setPps(next);
      requestAnimationFrame(() => { el.scrollLeft = Math.max(0, t * next - x); });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [setPps]);

  // ---------- cursor de reproducción ----------
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const el = scroller.current, ph = playhead.current;
      if (!el || !ph) return;
      const t = e.now();
      const x = Math.max(0, t) * ppsRef.current;
      ph.style.transform = `translateX(${HW + x}px)`;
      // seguir al cursor mientras suena
      if (e.playing) {
        const vis = el.clientWidth - HW;
        if (x > el.scrollLeft + vis - 30 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - vis * 0.1);
      }
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [e]);

  // ---------- clips arrastrados (vista previa) ----------
  const audioIdx = new Map(tracks.map((t, i) => [t.id, i]));
  const laneClips: { clip: StudioClip; ghost?: boolean }[][] = tracks.map(() => []);
  tracks.forEach((t, i) => {
    for (const c of t.clips) {
      if (drag?.mode === "move" && drag.ids.includes(c.id)) {
        const j = clamp(i + drag.dTrack, 0, tracks.length - 1);
        if (drag.copy) laneClips[i].push({ clip: c });
        laneClips[j].push({ clip: { ...c, start: c.start + drag.delta }, ghost: true });
      } else if (drag && drag.mode !== "move" && drag.id === c.id) {
        laneClips[i].push({ clip: { ...c, ...drag.patch } });
      } else laneClips[i].push({ clip: c });
    }
  });

  // ---------- coger un clip ----------
  function grabClip(ev: RPointerEvent, t: StudioTrack, c: StudioClip, mode: "move" | "trimL" | "trimR" | "fadeIn" | "fadeOut") {
    if (ev.button !== 0) return;
    ev.stopPropagation(); ev.preventDefault();
    setMenu(null);
    let ids: string[];
    if (ev.shiftKey && mode === "move") {
      ids = sel.clips.includes(c.id) ? sel.clips.filter(x => x !== c.id) : [...sel.clips, c.id];
      p.select({ clips: ids, track: t.id });
      return;
    }
    ids = sel.clips.includes(c.id) && mode === "move" ? sel.clips : [c.id];
    p.select({ clips: ids, track: t.id });
    const x0 = ev.clientX, y0 = ev.clientY;
    const lane = (ev.currentTarget as HTMLElement).closest("[data-lane]") as HTMLElement | null;
    const asset = p.asset(c.asset);
    const dur = asset?.duration ?? c.offset + c.length;
    const firstStart = Math.min(...ids.map(id => p.findClip(id)?.[1].start ?? c.start));
    let moved = false, last: DragState | null = null;
    const onMove = (pe: PointerEvent) => {
      const dxPx = pe.clientX - x0, dy = pe.clientY - y0;
      if (!moved && Math.abs(dxPx) < 3 && Math.abs(dy) < 3) return;
      moved = true;
      const dx = dxPx / ppsRef.current, free = pe.altKey && mode !== "move" || pe.metaKey;
      let next: DragState;
      if (mode === "move") {
        let delta = snapT(c.start + dx, free) - c.start;
        if (firstStart + delta < 0) delta = -firstStart;
        const ti = audioIdx.get(t.id) ?? 0;
        const dTrack = clamp(Math.round(dy / th), -ti, tracks.length - 1 - ti);
        next = { mode, ids, delta, dTrack, copy: pe.altKey };
      } else if (mode === "trimL") {
        let ns = snapT(c.start + dx, free);
        const minD = c.reverse ? c.length - (dur - c.offset) : -c.offset;   // hasta el principio del archivo
        let d = clamp(ns - c.start, minD, c.length - 0.02);
        if (c.start + d < 0) d = -c.start;
        ns = c.start + d;
        next = { mode, id: c.id, patch: { start: ns, length: c.length - d, offset: c.reverse ? c.offset : c.offset + d, fadeIn: Math.min(c.fadeIn, c.length - d) } };
      } else if (mode === "trimR") {
        const ne = snapT(clipEnd(c) + dx, free);
        const maxD = c.reverse ? c.offset : dur - (c.offset + c.length);
        const d = clamp(ne - clipEnd(c), -(c.length - 0.02), maxD);
        next = { mode, id: c.id, patch: { length: c.length + d, offset: c.reverse ? c.offset - d : c.offset, fadeOut: Math.min(c.fadeOut, c.length + d) } };
      } else if (mode === "fadeIn") {
        next = { mode, id: c.id, patch: { fadeIn: clamp(c.fadeIn + dx, 0, c.length - c.fadeOut) } };
      } else {
        next = { mode, id: c.id, patch: { fadeOut: clamp(c.fadeOut - dx, 0, c.length - c.fadeIn) } };
      }
      last = next; setDrag(next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp);
      setDrag(null);
      const d = last as DragState | null;
      // un clic sin arrastrar: el cursor va ahí (para dividir justo donde se pincha)
      if (!moved && mode === "move" && lane) { e.seek(snapT((x0 - lane.getBoundingClientRect().left) / ppsRef.current, ev.altKey)); return; }
      if (!moved || !d) return;
      if (d.mode === "move") {
        if (!d.delta && !d.dTrack && !d.copy) return;
        const fresh: string[] = [];
        p.edit(doc => {
          const audio = doc.tracks.filter(x => x.kind === "audio");
          for (const id of d.ids) {
            const from = audio.find(x => x.clips.some(k => k.id === id));
            if (!from) continue;
            const i = audio.indexOf(from);
            const k = from.clips.find(x => x.id === id)!;
            const to = audio[clamp(i + d.dTrack, 0, audio.length - 1)];
            const nk = d.copy ? { ...k, id: uid("c") } : k;
            if (!d.copy) from.clips = from.clips.filter(x => x.id !== id);
            nk.start = Math.max(0, k.start + d.delta);
            to.clips.push(nk);   // lo movido queda encima (si pisa otra toma, suena esta)
            fresh.push(nk.id);
          }
        });
        p.select({ clips: fresh });
      } else p.patchClip(d.id, d.patch);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  // ---------- clic en un carril vacío: cursor ----------
  function laneDown(ev: RPointerEvent<HTMLDivElement>, t: StudioTrack) {
    if (ev.button !== 0) return;
    setMenu(null);
    const rect = ev.currentTarget.getBoundingClientRect();
    const time = (ev.clientX - rect.left) / pps;
    p.select({ track: t.id, clips: [] });
    e.seek(snapT(time, ev.altKey));
  }

  // ---------- regla: clic = cursor, arrastrar = bucle ----------
  function rulerDown(ev: RPointerEvent<HTMLDivElement>) {
    if (ev.button !== 0) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    const t0 = (ev.clientX - rect.left) / pps;
    let moved = false, cur: { from: number; to: number } | null = null;
    const onMove = (pe: PointerEvent) => {
      if (!moved && Math.abs(pe.clientX - ev.clientX) < 4) return;
      moved = true;
      const t1 = (pe.clientX - rect.left) / ppsRef.current;
      const a = snapT(Math.min(t0, t1)), b = snapT(Math.max(t0, t1));
      cur = { from: Math.max(0, a), to: Math.max(b, a + grid) };
      setLoopDraft(cur);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp);
      setLoopDraft(null);
      if (moved && cur) { const l = cur; p.edit(d => { d.loop = { ...l, on: true }; }); }
      else e.seek(snapT(t0, ev.altKey));
    };
    window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp);
  }

  // ---------- marcas (secciones) ----------
  function markDown(ev: RPointerEvent, m: StudioMarker) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    const x0 = ev.clientX; let moved = false, at = m.at;
    const onMove = (pe: PointerEvent) => {
      if (!moved && Math.abs(pe.clientX - x0) < 3) return;
      moved = true;
      at = Math.max(0, snapT(m.at + (pe.clientX - x0) / ppsRef.current, pe.altKey));
      setMarkDraft({ id: m.id, at });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp);
      setMarkDraft(null);
      if (moved) p.edit(d => { const k = d.markers.find(x => x.id === m.id); if (k) k.at = at; d.markers.sort((a, b) => a.at - b.at); });
      else e.seek(m.at);
    };
    window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp);
  }
  function addMarkerAt(t: number) {
    const at = Math.max(0, snap === "libre" ? t : Math.round(t / barLen(doc)) * barLen(doc));
    const before = doc.markers.filter(m => m.at < at).length;
    const id = uid("k");
    p.edit(d => { d.markers.push({ id, name: SECTION_NAMES[before] ?? "sección", at }); d.markers.sort((a, b) => a.at - b.at); });
    setRenaming("m:" + id);
  }

  // ---------- soltar archivos ----------
  async function onDrop(ev: DragEvent<HTMLDivElement>) {
    ev.preventDefault(); setDropHint(false);
    const { files, folder } = await readDrop(ev.dataTransfer);
    if (!files.length) return;
    const el = scroller.current!;
    const rect = el.getBoundingClientRect();
    const y = ev.clientY - rect.top + el.scrollTop - RH;
    const i = Math.floor(y / th);
    const t = tracks[i];
    const at = Math.max(0, snapT((ev.clientX - rect.left - HW + el.scrollLeft) / pps));
    if (t && files.length === 1 && !folder && ev.clientX - rect.left > HW) onImport(files, undefined, { trackId: t.id, at });
    else onImport(files, folder, { at: files.length === 1 && ev.clientX - rect.left > HW ? at : 0 });
  }

  const x0 = Math.max(0, view.left / pps);
  const visW = Math.max(100, view.w - HW);
  const loopShown = loopDraft ?? (doc.loop ? { from: doc.loop.from, to: doc.loop.to } : null);
  const markers = doc.markers.map(m => (markDraft?.id === m.id ? { ...m, at: markDraft.at } : m));

  return (
    <div ref={scroller} className="relative flex-1 min-h-0 overflow-auto bg-noche select-none"
      onDragOver={ev => { ev.preventDefault(); if (!dropHint) setDropHint(true); }}
      onDragLeave={ev => { if (ev.currentTarget === ev.target) setDropHint(false); }}
      onDrop={onDrop}
      onContextMenu={ev => ev.preventDefault()}>
      <div className="relative" style={{ width: HW + contentW, minHeight: "100%" }}>

        {/* regla */}
        <div className="sticky top-0 z-30 flex" style={{ height: RH }}>
          <div className="sticky left-0 z-40 shrink-0 bg-lateral border-r border-b border-crema/10 flex items-center justify-between px-3" style={{ width: HW }}>
            <span className="font-mono text-[10px] tracking-[.2em] text-crema/55">PISTAS · {tracks.length}</span>
            <span className="flex gap-1">
              <button type="button" onClick={() => setPps(clamp(pps / 1.5, 4, 800))} aria-label="Alejar" title="Alejar (−)" className="size-7 rounded-md grid place-items-center text-crema/70 hover:text-crema hover:bg-crema/10 font-mono">−</button>
              <button type="button" onClick={() => setPps(clamp(pps * 1.5, 4, 800))} aria-label="Acercar" title="Acercar (+)" className="size-7 rounded-md grid place-items-center text-crema/70 hover:text-crema hover:bg-crema/10 font-mono">+</button>
            </span>
          </div>
          <div className="relative bg-lateral border-b border-crema/10" style={{ width: contentW }}>
            <RulerCanvas doc={doc} x0={x0} pps={pps} w={visW} />
            {/* marcas */}
            <div className="absolute inset-x-0 top-0 h-5" onDoubleClick={ev => { const r = ev.currentTarget.getBoundingClientRect(); addMarkerAt((ev.clientX - r.left) / pps); }}
              title="Doble clic: nueva marca de sección">
              {markers.map(m => renaming === "m:" + m.id ? (
                <input key={m.id} autoFocus defaultValue={m.name} aria-label="Nombre de la sección"
                  className="absolute top-0 h-5 w-28 px-1.5 rounded bg-noche border border-senal text-[11px] font-semibold text-crema outline-none"
                  style={{ left: m.at * pps + 2 }}
                  onKeyDown={ev => { if (ev.key === "Enter") ev.currentTarget.blur(); if (ev.key === "Escape") setRenaming(null); }}
                  onBlur={ev => { const v = ev.target.value.trim(); setRenaming(null); if (v && v !== m.name) p.edit(d => { const k = d.markers.find(x => x.id === m.id); if (k) k.name = v; }); }} />
              ) : (
                <span key={m.id} className="group absolute top-0 h-5 flex items-center" style={{ left: m.at * pps }}>
                  <button type="button" onPointerDown={ev => markDown(ev, m)} onDoubleClick={ev => { ev.stopPropagation(); setRenaming("m:" + m.id); }}
                    className="h-5 pl-1.5 pr-2 border-l-2 border-senal text-[11px] font-semibold text-senal-suave hover:text-crema whitespace-nowrap cursor-grab bg-lateral/80 rounded-r">
                    {m.name}
                  </button>
                  <button type="button" aria-label={`Quitar la marca ${m.name}`} onClick={() => p.edit(d => { d.markers = d.markers.filter(x => x.id !== m.id); })}
                    className="hidden group-hover:grid size-4 place-items-center rounded text-crema/60 hover:text-crema hover:bg-crema/10"><Icon name="x" size={10} /></button>
                </span>
              ))}
            </div>
            {/* compases y bucle */}
            <div className="absolute inset-x-0 bottom-0 h-7 cursor-text" onPointerDown={rulerDown} title="Clic: mover el cursor · arrastrar: zona de bucle">
              {loopShown && (
                <div className={cx("absolute top-0 h-1.5 rounded-sm", doc.loop?.on || loopDraft ? "bg-senal" : "bg-crema/25")}
                  style={{ left: loopShown.from * pps, width: Math.max(2, (loopShown.to - loopShown.from) * pps) }} />
              )}
            </div>
          </div>
        </div>

        {/* pistas */}
        {tracks.map((t, i) => (
          <div key={t.id} className="flex" style={{ height: th }}>
            <TrackHeader t={t} doc={doc} p={p} e={e} meters={meters} th={th} selected={sel.track === t.id}
              renaming={renaming === "t:" + t.id} setRenaming={v => setRenaming(v ? "t:" + t.id : null)}
              onMenu={(x, y) => setMenu({ x, y, track: t.id })} />
            <div data-lane="" className={cx("relative border-b border-crema/[.06]", sel.track === t.id && "bg-senal/[.035]")} style={{ width: contentW, height: th }}
              onPointerDown={ev => laneDown(ev, t)}>
              <LaneCanvas t={t} clips={laneClips[i]} doc={doc} x0={x0} pps={pps} w={visW} h={th} sel={sel.clips} peaks={e.peaks} loopShown={loopShown} markers={markers} />
              {laneClips[i].map(({ clip: c, ghost }) => {
                const w = c.length * pps;
                const a = p.asset(c.asset);
                const st = e.loads.get(c.asset);
                const on = sel.clips.includes(c.id);
                if (c.start * pps > view.left + visW + 50 || (c.start + c.length) * pps < view.left - 50) return null;
                return (
                  <div key={c.id + (ghost ? "g" : "")} className={cx("group/clip absolute top-[3px] bottom-[3px] rounded-[7px] border",
                    on ? "border-senal" : "border-crema/15 hover:border-crema/35", ghost && "opacity-80", t.mute && "opacity-60")}
                    style={{ left: c.start * pps, width: Math.max(3, w) }}
                    onPointerDown={ev => grabClip(ev, t, c, "move")}
                    onContextMenu={ev => { ev.preventDefault(); if (!sel.clips.includes(c.id)) p.select({ clips: [c.id], track: t.id }); setMenu({ x: ev.clientX, y: ev.clientY, clip: c.id }); }}>
                    {w > 34 && (
                      <span className={cx("absolute left-3 top-px right-3 h-[13px] leading-[13px] px-0.5 font-mono text-[10px] truncate pointer-events-none rounded-sm",
                        on ? "text-noche font-medium bg-senal" : "text-crema/75 bg-[color-mix(in_srgb,var(--color-crema)_7%,var(--color-noche))]")}>
                        {c.reverse ? "↺ " : ""}{c.name ?? a?.name ?? "audio"}{c.gain ? ` · ${c.gain > 0 ? "+" : ""}${c.gain.toFixed(1)} dB` : ""}
                      </span>
                    )}
                    {st?.state !== "listo" && w > 60 && (
                      <span className="absolute inset-x-2 bottom-1.5 text-[11px] text-crema/70 truncate pointer-events-none">{st?.state === "error" ? "falta el audio en este ordenador" : "cargando audio…"}</span>
                    )}
                    {/* fundidos */}
                    {w > 24 && <FadeShape w={w} h={th - 6} fin={c.fadeIn * pps} fout={c.fadeOut * pps} on={on} />}
                    {w > 24 && <>
                      <span onPointerDown={ev => grabClip(ev, t, c, "trimL")} className="absolute left-0 top-3 bottom-0 w-2 cursor-ew-resize" title="Recortar el principio" />
                      <span onPointerDown={ev => grabClip(ev, t, c, "trimR")} className="absolute right-0 top-3 bottom-0 w-2 cursor-ew-resize" title="Recortar el final" />
                      <span onPointerDown={ev => grabClip(ev, t, c, "fadeIn")} title="Fundido de entrada"
                        className={cx("absolute top-0.5 size-2.5 -ml-[5px] rounded-full cursor-ew-resize transition-opacity", on ? "bg-noche opacity-100" : "bg-crema opacity-0 group-hover/clip:opacity-80", c.fadeIn > 0.02 && "opacity-80")} style={{ left: Math.min(c.fadeIn * pps, w - 6) + 3 }} />
                      <span onPointerDown={ev => grabClip(ev, t, c, "fadeOut")} title="Fundido de salida"
                        className={cx("absolute top-0.5 size-2.5 -mr-[5px] rounded-full cursor-ew-resize transition-opacity", on ? "bg-noche opacity-100" : "bg-crema opacity-0 group-hover/clip:opacity-80", c.fadeOut > 0.02 && "opacity-80")} style={{ right: Math.min(c.fadeOut * pps, w - 6) + 3 }} />
                    </>}
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        {/* hueco para soltar más */}
        <div className="flex" style={{ minHeight: tracks.length ? 120 : 360 }}>
          <div className="sticky left-0 z-20 shrink-0 bg-lateral border-r border-crema/10 p-3 flex flex-col gap-1.5" style={{ width: HW }}>
            <AddTrack p={p} />
          </div>
          <div className={cx("flex-1 m-3 rounded-2xl border-2 border-dashed grid place-items-center text-center transition", dropHint ? "border-senal bg-senal/5" : "border-crema/10")}
            style={{ maxWidth: visW - 24, position: "sticky", left: HW + 12 }}>
            <div className="flex flex-col items-center gap-2 p-6">
              {!tracks.length && <span className="font-mono text-[11px] tracking-[.18em] text-senal">EMPIEZA AQUÍ</span>}
              <p className={cx("font-semibold", tracks.length ? "text-sm text-crema/70" : "text-xl text-crema")}>
                Suelta audio o la carpeta de stems{tracks.length ? "" : " y se monta sola"}
              </p>
              {!tracks.length && <p className="text-sm text-crema/65 max-w-[460px]">Cada archivo sale como una pista con su nombre, sus efectos y su lado si es L o R; las guitarras, voces y batería se agrupan. El tempo y el tono salen del nombre de la carpeta («Stems 95BPM», «150bpm Em»).</p>}
              <span className="mt-1 flex gap-2">
                <button type="button" onClick={onPickFolder} className="h-9 px-3.5 rounded-full border-[1.5px] border-crema/25 text-sm hover:border-crema/60">elegir carpeta de stems…</button>
                <button type="button" onClick={onPickFiles} className="h-9 px-3.5 rounded-full border-[1.5px] border-crema/25 text-sm hover:border-crema/60">elegir archivos…</button>
              </span>
            </div>
          </div>
        </div>

        {/* cursor de reproducción */}
        <div ref={playhead} className="absolute top-0 bottom-0 z-[25] w-0 pointer-events-none" style={{ left: 0 }}>
          <div className="absolute top-0 bottom-0 -left-px w-[2px] bg-senal" />
          <div className="absolute -left-[6px] top-[20px] w-3 h-3 rotate-45 bg-senal rounded-[2px]" />
        </div>
      </div>

      {menu && <ContextMenu menu={menu} p={p} e={e} close={() => setMenu(null)} onRename={id => setRenaming("t:" + id)} />}
    </div>
  );
}

// ---------- regla ----------
function useColors() {
  const [c, setC] = useState(() => readColors());
  useEffect(() => {
    const mo = new MutationObserver(() => setC(readColors()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  return c;
}
function readColors() {
  const s = getComputedStyle(document.documentElement);
  const v = (k: string, d: string) => s.getPropertyValue(k).trim() || d;
  return { senal: v("--color-senal", "#E8662C"), crema: v("--color-crema", "#F6E6CC"), noche: v("--color-noche", "#0F0B08") };
}
function setupCanvas(cv: HTMLCanvasElement, w: number, h: number) {
  const dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext("2d")!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return g;
}

const RulerCanvas = memo(function RulerCanvas({ doc, x0, pps, w }: { doc: StudioSession; x0: number; pps: number; w: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const col = useColors();
  useEffect(() => {
    const g = setupCanvas(ref.current!, w, RH);
    const bar = barLen(doc), beat = beatLen(doc);
    // de cuántos en cuántos compases numerar, según el zoom
    const every = [1, 2, 4, 8, 16, 32].find(n => n * bar * pps >= 44) ?? 64;
    g.font = "10px 'DM Mono', monospace";
    const first = Math.floor(x0 / bar), last = Math.ceil((x0 + w / pps) / bar);
    for (let b = first; b <= last; b++) {
      const x = (b * bar - x0) * pps;
      g.fillStyle = col.crema;
      if (b % every === 0) {
        g.globalAlpha = 0.45; g.fillRect(x, RH - 14, 1, 14);
        g.globalAlpha = 0.7; g.fillText(String(b + 1), x + 3, RH - 5);
      } else if (bar * pps > 10) { g.globalAlpha = 0.2; g.fillRect(x, RH - 7, 1, 7); }
      if (beat * pps > 12) {
        g.globalAlpha = 0.14;
        for (let k = 1; k < doc.beats; k++) g.fillRect(x + k * beat * pps, RH - 4, 1, 4);
      }
    }
    g.globalAlpha = 1;
  }, [doc.bpm, doc.beats, x0, pps, w, col]);
  return <canvas ref={ref} className="sticky block pointer-events-none" style={{ left: HW, width: w, height: RH }} />;
});

// ---------- carril: ondas ----------
const LaneCanvas = memo(function LaneCanvas({ t, clips, doc, x0, pps, w, h, sel, peaks, loopShown, markers }: {
  t: StudioTrack; clips: { clip: StudioClip; ghost?: boolean }[]; doc: StudioSession; x0: number; pps: number; w: number; h: number;
  sel: string[]; peaks: Map<string, Peaks>; loopShown: { from: number; to: number } | null; markers: StudioMarker[];
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const col = useColors();
  const [, force] = useState(0);
  // cuando acaba de cargar el audio de una pista, repintar
  useEffect(() => {
    const missing = clips.some(({ clip }) => !peaks.has(clip.asset));
    if (!missing) return;
    const id = setInterval(() => { if (clips.every(({ clip }) => peaks.has(clip.asset))) { force(n => n + 1); clearInterval(id); } }, 300);
    return () => clearInterval(id);
  }, [clips, peaks]);
  useEffect(() => {
    const g = setupCanvas(ref.current!, w, h);
    const x1 = x0 + w / pps;
    const X = (s: number) => (s - x0) * pps;
    // bucle
    if (loopShown && loopShown.to > x0 && loopShown.from < x1) {
      g.fillStyle = col.senal; g.globalAlpha = 0.06;
      g.fillRect(X(loopShown.from), 0, (loopShown.to - loopShown.from) * pps, h);
    }
    // rejilla
    const bar = barLen(doc), beat = beatLen(doc);
    g.fillStyle = col.crema;
    for (let b = Math.floor(x0 / bar); b * bar <= x1; b++) {
      g.globalAlpha = 0.07; g.fillRect(X(b * bar), 0, 1, h);
      if (beat * pps > 14) { g.globalAlpha = 0.025; for (let k = 1; k < doc.beats; k++) g.fillRect(X(b * bar + k * beat), 0, 1, h); }
    }
    // secciones
    g.fillStyle = col.senal; g.globalAlpha = 0.3;
    for (const m of markers) if (m.at >= x0 && m.at <= x1) g.fillRect(X(m.at), 0, 1, h);
    // clips, en orden: el de encima tapa al de debajo
    for (const { clip: c } of clips) {
      const a = Math.max(c.start, x0), z = Math.min(c.start + c.length, x1);
      if (z <= a) continue;
      const on = sel.includes(c.id);
      g.globalAlpha = t.mute ? 0.5 : 1;
      g.fillStyle = on ? col.senal : col.noche;
      roundRect(g, X(c.start), 3, c.length * pps, h - 6, 7);
      g.fill();
      if (!on) { g.fillStyle = col.crema; g.globalAlpha = (t.mute ? 0.5 : 1) * 0.07; roundRect(g, X(c.start), 3, c.length * pps, h - 6, 7); g.fill(); }
      const pk = peaks.get(c.asset);
      if (!pk) continue;
      g.fillStyle = on ? col.noche : col.crema;
      g.globalAlpha = (t.mute ? 0.5 : 1) * (on ? 0.7 : 0.55);
      const top = 15, mid = top + (h - 6 - top) / 2 + 1, amp = (h - 6 - top) / 2 - 1;
      const gain = dbToGain(c.gain);
      const step = pps < 30 ? 1 : 1;
      const binSec = pk.bin / pk.sr;
      for (let px = Math.floor(X(a)); px < X(z); px += step) {
        const s0 = x0 + px / pps, s1 = s0 + step / pps;
        const r0 = s0 - c.start, r1 = s1 - c.start;
        let f0: number, f1: number;
        if (c.reverse) { f0 = c.offset + c.length - r1; f1 = c.offset + c.length - r0; } else { f0 = c.offset + r0; f1 = c.offset + r1; }
        const i0 = Math.max(0, Math.floor(f0 / binSec)), i1 = Math.min(pk.max.length, Math.max(i0 + 1, Math.ceil(f1 / binSec)));
        let m = 0;
        for (let i = i0; i < i1; i++) if (pk.max[i] > m) m = pk.max[i];
        // fundidos en el dibujo
        let env = 1;
        if (c.fadeIn > 0 && r0 < c.fadeIn) env = Math.min(env, Math.max(0, r0 / c.fadeIn));
        if (c.fadeOut > 0 && r0 > c.length - c.fadeOut) env = Math.min(env, Math.max(0, (c.length - r0) / c.fadeOut));
        const v = Math.min(1, Math.sqrt(m * gain * env)) * amp;   // raíz: se ven mejor las partes flojas
        if (v > 0.4) g.fillRect(px, mid - v, step, v * 2);
      }
    }
    g.globalAlpha = 1;
  }, [t.mute, clips, doc.bpm, doc.beats, x0, pps, w, h, sel, peaks, loopShown, markers, col, peaks.size]);
  return <canvas ref={ref} className="sticky top-0 block pointer-events-none" style={{ left: HW, width: w, height: h }} />;
});
function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y); g.arcTo(x + w, y, x + w, y + h, rr); g.arcTo(x + w, y + h, x, y + h, rr); g.arcTo(x, y + h, x, y, rr); g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

function FadeShape({ w, h, fin, fout, on }: { w: number; h: number; fin: number; fout: number; on: boolean }) {
  if (fin < 2 && fout < 2) return null;
  const c = on ? "var(--color-noche)" : "var(--color-crema)";
  return (
    <svg className="absolute inset-0 pointer-events-none" width={w} height={h} aria-hidden="true">
      {fin >= 2 && <path d={`M0 ${h} Q${fin * 0.1} ${h * 0.05} ${fin} 1`} fill="none" stroke={c} strokeOpacity=".7" strokeWidth="1.2" />}
      {fout >= 2 && <path d={`M${w - fout} 1 Q${w - fout * 0.1} ${h * 0.05} ${w} ${h}`} fill="none" stroke={c} strokeOpacity=".7" strokeWidth="1.2" />}
    </svg>
  );
}

// ---------- cabecera de pista ----------
function TrackHeader({ t, doc, p, e, meters, th, selected, renaming, setRenaming, onMenu }: {
  t: StudioTrack; doc: StudioSession; p: Project; e: Engine; meters: Meters; th: number; selected: boolean;
  renaming: boolean; setRenaming: (v: boolean) => void; onMenu: (x: number, y: number) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => meters.sub(t.id, (l, r) => { if (bar.current) bar.current.style.height = `${Math.max(meterPos(l), meterPos(r)) * 100}%`; }), [meters, t.id]);
  const armed = e.armed === t.id;
  const bus = doc.tracks.find(b => b.id === t.out);
  const compact = th < 56;
  return (
    <div className={cx("sticky left-0 z-20 shrink-0 flex items-center gap-2 pl-3 pr-2 border-r border-b border-crema/[.08] bg-lateral relative",
      selected && "bg-[color-mix(in_srgb,var(--color-senal)_10%,var(--color-lateral))] shadow-[inset_3px_0_0_var(--color-senal)]")}
      style={{ width: HW, height: th }}
      onPointerDown={() => p.select({ track: t.id })}
      onContextMenu={ev => { ev.preventDefault(); p.select({ track: t.id }); onMenu(ev.clientX, ev.clientY); }}>
      <span className={cx("shrink-0 w-9 h-6 rounded-md grid place-items-center font-mono text-[10px] tracking-wider", selected ? "bg-senal text-noche font-medium" : "bg-crema/[.07] text-crema/70")}>{ABBR[t.family]}</span>
      <div className="min-w-0 flex-1 flex flex-col">
        {renaming ? (
          <input autoFocus defaultValue={t.name} aria-label="Nombre de la pista" className="h-6 px-1 -mx-1 rounded bg-noche border border-senal text-sm font-semibold outline-none"
            onKeyDown={ev => { ev.stopPropagation(); if (ev.key === "Enter") ev.currentTarget.blur(); if (ev.key === "Escape") setRenaming(false); }}
            onBlur={ev => { const v = ev.target.value.trim(); setRenaming(false); if (v && v !== t.name) p.edit(d => { const x = d.tracks.find(k => k.id === t.id); if (x) x.name = v; }); }} />
        ) : (
          <span className="text-[13.5px] font-semibold truncate cursor-text" onDoubleClick={() => setRenaming(true)} title="Doble clic para cambiar el nombre">{t.name}</span>
        )}
        {!compact && <span className="font-mono text-[10px] text-crema/50 truncate">{bus ? `→ ${bus.name}` : familyName(t.family)}{t.pan ? ` · ${t.pan < 0 ? "I" : "D"} ${Math.round(Math.abs(t.pan) * 100)}` : ""}</span>}
      </div>
      <div className="flex gap-1 shrink-0">
        <TBtn on={!!t.mute} label="Silenciar (M)" text="M" onClick={() => p.edit(d => { const x = d.tracks.find(k => k.id === t.id)!; x.mute = !x.mute; })} />
        <TBtn on={!!t.solo} label="Solo" text="S" onClick={ev => p.edit(d => { const x = d.tracks.find(k => k.id === t.id)!; const v = !x.solo; if (ev.altKey || ev.metaKey) d.tracks.forEach(k => { k.solo = false; }); x.solo = v; })} />
        <button type="button" aria-label={armed ? "Desarmar" : "Armar para grabar"} title={armed ? "Desarmar" : "Armar para grabar en esta pista"} aria-pressed={armed}
          onPointerDown={ev => ev.stopPropagation()} onClick={() => void e.arm(armed ? null : t.id)}
          className={cx("size-6 rounded-md grid place-items-center border", armed ? "bg-error/20 border-error text-error" : "border-crema/15 text-crema/50 hover:text-crema")}>
          <span className={cx("size-2.5 rounded-full", armed ? "bg-error animate-pulse" : "bg-current")} />
        </button>
      </div>
      <div className="absolute right-0 top-1 bottom-1 w-[3px] rounded-full bg-crema/[.06] overflow-hidden" aria-hidden="true">
        <div ref={bar} className="absolute bottom-0 inset-x-0 bg-senal h-0" />
      </div>
    </div>
  );
}
function TBtn({ on, label, text, onClick }: { on: boolean; label: string; text: string; onClick: (ev: React.MouseEvent) => void }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={on} onPointerDown={ev => ev.stopPropagation()} onClick={onClick}
      className={cx("size-6 rounded-md font-mono text-[10.5px] border", on ? (text === "S" ? "bg-crema text-noche border-crema font-medium" : "bg-senal text-noche border-senal font-medium") : "border-crema/15 text-crema/60 hover:text-crema")}>
      {text}
    </button>
  );
}

function AddTrack({ p }: { p: Project }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="w-full h-9 rounded-lg border border-dashed border-crema/25 text-sm text-crema/80 hover:text-crema hover:border-crema/50">+ pista</button>
      {open && (
        <div className="absolute z-50 left-0 top-10 w-full p-1.5 rounded-xl bg-tubo border border-crema/12 shadow-2xl grid grid-cols-2 gap-1" role="menu">
          {FAMILIES.map(f => (
            <button key={f.id} type="button" role="menuitem" onClick={() => { p.addTrack(f.id, undefined, p.sel.track ?? undefined); setOpen(false); }}
              className="h-8 px-2 rounded-md text-left text-[13px] hover:bg-crema/10 flex items-center gap-2">
              <span className="font-mono text-[9.5px] text-crema/55 w-7">{ABBR[f.id]}</span>{f.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- menú del botón derecho ----------
function ContextMenu({ menu, p, e, close, onRename }: { menu: { x: number; y: number; clip?: string; track?: string }; p: Project; e: Engine; close: () => void; onRename: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (ev: PointerEvent) => { if (!ref.current?.contains(ev.target as Node)) close(); };
    const k = (ev: KeyboardEvent) => { if (ev.key === "Escape") close(); };
    window.addEventListener("pointerdown", h, true); window.addEventListener("keydown", k);
    return () => { window.removeEventListener("pointerdown", h, true); window.removeEventListener("keydown", k); };
  }, [close]);
  const items: { label: string; kbd?: string; run: () => void; danger?: boolean; off?: boolean }[] = [];
  if (menu.clip) {
    const hit = p.findClip(menu.clip);
    const c = hit?.[1];
    const takes = p.overlapping(menu.clip);
    const pos = e.now();
    items.push(
      { label: "dividir en el cursor", kbd: "S", off: !c || pos <= c.start || pos >= clipEnd(c), run: () => p.splitAt(pos) },
      { label: "duplicar detrás", kbd: "⌘D", run: () => p.duplicate() },
      { label: c?.reverse ? "quitar «al revés»" : "al revés", run: () => p.patchClip(menu.clip!, { reverse: !c?.reverse }) },
      { label: "normalizar a −1 dB", run: () => p.normalize(menu.clip!) },
      { label: "volumen del clip: 0 dB", off: !c?.gain, run: () => p.patchClip(menu.clip!, { gain: 0 }) },
      { label: "quitar fundidos", off: !c?.fadeIn && !c?.fadeOut, run: () => p.patchClip(menu.clip!, { fadeIn: 0, fadeOut: 0 }) },
    );
    if (takes.length) items.push({ label: `poner esta toma encima (${takes.length + 1} tomas aquí)`, run: () => p.toFront(menu.clip!) });
    items.push({ label: "borrar", kbd: "⌫", danger: true, run: () => p.removeClips() });
  } else if (menu.track) {
    const id = menu.track;
    const t = p.track(id);
    const audio = p.doc.tracks.filter(x => x.kind === "audio");
    const i = audio.findIndex(x => x.id === id);
    const move = (dir: -1 | 1) => p.edit(d => {
      const a = d.tracks.filter(x => x.kind === "audio");
      const other = a[i + dir]; if (!other) return;
      const ia = d.tracks.findIndex(x => x.id === id), ib = d.tracks.findIndex(x => x.id === other.id);
      [d.tracks[ia], d.tracks[ib]] = [d.tracks[ib], d.tracks[ia]];
    });
    items.push(
      { label: "cambiar el nombre", run: () => onRename(id) },
      { label: "subir", off: i <= 0, run: () => move(-1) },
      { label: "bajar", off: i >= audio.length - 1, run: () => move(1) },
      { label: "duplicar pista (vacía, mismos efectos)", run: () => {
        const nt = p.addTrack(t!.family, `${t!.name} 2`, id);
        p.edit(d => { const x = d.tracks.find(k => k.id === nt.id)!; x.fx = structuredClone(t!.fx).map(f => ({ ...f, id: uid("fx") })); x.out = t!.out; x.pan = t!.pan; x.volume = t!.volume; }, "dup-" + nt.id);
      } },
      { label: "borrar pista", danger: true, run: () => { if (!t?.clips.length || confirm(`¿Borrar «${t.name}» con sus ${t.clips.length} clips?`)) { if (e.armed === id) void e.arm(null); p.edit(d => { d.tracks = d.tracks.filter(x => x.id !== id); }); } } },
    );
  }
  const x = Math.min(menu.x, window.innerWidth - 270), y = Math.min(menu.y, window.innerHeight - items.length * 34 - 16);
  return (
    <div ref={ref} role="menu" className="fixed z-[80] w-[260px] p-1.5 rounded-xl bg-tubo border border-crema/12 shadow-2xl anim-fade" style={{ left: x, top: y }}>
      {items.map(it => (
        <button key={it.label} type="button" role="menuitem" disabled={it.off} onClick={() => { it.run(); close(); }}
          className={cx("w-full h-8 px-2.5 rounded-md flex items-center justify-between text-[13px] text-left hover:bg-crema/10 disabled:opacity-35 disabled:hover:bg-transparent", it.danger && "text-error")}>
          <span className="truncate">{it.label}</span>{it.kbd && <kbd className="font-mono text-[10px] text-crema/50">{it.kbd}</kbd>}
        </button>
      ))}
    </div>
  );
}

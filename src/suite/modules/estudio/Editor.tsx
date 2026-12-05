/* El estudio abierto: transporte arriba, pistas en medio y la mesa con
   los efectos abajo. Todo a pantalla completa, fuera del marco de la suite. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { api, DATA_MODE, uid } from "@/data/api";
import { useCollection } from "@/data/hooks";
import type { Idea, IdeaDemo, Song, StudioSession } from "@/data/types";
import { Button, Modal, useToast } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import { cx } from "@/lib/format";
import { useMe } from "@/suite/session";
import { rememberDemoUrl } from "../composicion/audio";
import { sx, updateSong } from "../ensayos/extra";
import { Engine } from "./engine";
import { Project } from "./project";
import { Meters } from "./meters";
import { Timeline, type Snap } from "./Timeline";
import { Mixer } from "./Mixer";
import { Chain } from "./Chain";
import { barLen, clamp, fmtBars, fmtClock, songEnd } from "./model";
import { bufferChannels, encodeMp3, encodeWav, fmtSize } from "./assets";
import { folderOf, linksOf, pendingImports, type Links } from "./open";
import { meterPos } from "./controls";

const LS = (k: string) => `besta:estudio:${k}`;
const getLS = (k: string, d: string) => { try { return localStorage.getItem(LS(k)) ?? d; } catch { return d; } };
const setLS = (k: string, v: string) => { try { localStorage.setItem(LS(k), v); } catch { /* */ } };

export function Editor({ initial }: { initial: StudioSession }) {
  const { me } = useMe();
  const toast = useToast();
  const nav = useNavigate();
  const [engine] = useState(() => new Engine());
  const [project] = useState(() => new Project(initial, engine, me.name));
  const [meters] = useState(() => new Meters(engine));
  useSyncExternalStore(project.subscribe, project.version);
  useSyncExternalStore(engine.subscribe, engine.version);
  const doc = project.doc;
  const p = project, e = engine;

  const [pps, setPpsRaw] = useState(() => Number(getLS("zoom", "24")) || 24);
  const setPps = useCallback((v: number) => { setPpsRaw(v); setLS("zoom", String(Math.round(v * 100) / 100)); }, []);
  const [snap, setSnapRaw] = useState<Snap>(() => getLS("rejilla", "pulso") as Snap);
  const setSnap = (v: Snap) => { setSnapRaw(v); setLS("rejilla", v); };
  const [compact, setCompact] = useState(() => getLS("compacto", "") === "1");
  const [panelH, setPanelH] = useState(() => Number(getLS("mesa", "360")) || 360);
  const [panelOpen, setPanelOpen] = useState(() => getLS("mesa-oculta", "") !== "1");
  const [focusMaster, setFocusMaster] = useState(false);
  const [exporting, setExporting] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);

  const focus = focusMaster ? "master" : p.sel.track ?? doc.tracks.find(t => t.kind === "audio")?.id ?? "master";
  const setFocus = (id: string) => { if (id === "master") setFocusMaster(true); else { setFocusMaster(false); p.select({ track: id }); } };
  useEffect(() => { if (p.sel.track) setFocusMaster(false); }, [p.sel.track]);

  // ---------- arrancar y salir ----------
  useEffect(() => {
    e.onError = msg => toast(msg, "error");
    // archivos que venían de la lista o de una idea
    const pend = pendingImports.get(doc.id);
    if (pend) {
      pendingImports.delete(doc.id);
      void (async () => {
        try {
          const list = [...pend.files];
          if (pend.demoUrl) {
            const res = await fetch(await api.fileUrl(pend.demoUrl));
            if (res.ok) { const b = await res.blob(); list.push(new File([b], `${pend.demoName ?? "demo"}.${/mpeg/.test(b.type) ? "mp3" : "wav"}`, { type: b.type })); }
          }
          if (list.length) await importFiles(list, pend.folder);
        } catch (err) { toast((err as Error).message, "error"); }
      })();
    }
    const flush = () => { void p.flush(); };
    window.addEventListener("beforeunload", flush);
    return () => { window.removeEventListener("beforeunload", flush); p.dispose(); meters.dispose(); e.dispose(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function importFiles(list: File[], folderName?: string, opts?: { trackId?: string; at?: number }) {
    try {
      const r = await p.importFiles(list, { folder: folderName, ...opts });
      toast(`${r.count} ${r.count === 1 ? "audio importado" : "pistas importadas"}${r.failed.length ? ` · no se pudo leer: ${r.failed.join(", ")}` : ""}`, r.failed.length ? "info" : "ok");
      if (list.length > 1) {
        // que quepa la canción entera
        const el = document.querySelector("[data-estudio-pistas]") as HTMLElement | null;
        const end = songEnd(p.doc);
        if (el && end > 0) setPps(clamp((el.clientWidth - 280) / (end + 4), 4, 200));
      }
    } catch (err) { toast((err as Error).message, "error"); }
  }

  // ---------- teclado ----------
  const exportingRef = useRef(exporting); exportingRef.current = exporting;
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (exportingRef.current) return;
      const el = ev.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable=true]")) return;
      const mod = ev.metaKey || ev.ctrlKey;
      const k = ev.key.toLowerCase();
      const stop = () => { ev.preventDefault(); ev.stopPropagation(); };
      if (ev.code === "Space") { stop(); e.toggle(); }
      else if (mod && k === "z") { stop(); if (ev.shiftKey) p.redo(); else p.undo(); }
      else if (mod && k === "y") { stop(); p.redo(); }
      else if (mod && k === "d") { stop(); p.duplicate(); }
      else if (mod && k === "s") { stop(); void p.flush(); }
      else if (mod && k === "e") { stop(); setExporting(true); }
      else if (mod && k === "a") { stop(); const t = p.track(p.sel.track); p.select({ clips: (t ?? doc.tracks.find(x => x.kind === "audio"))?.clips.map(c => c.id) ?? [] }); }
      else if (mod) return;
      else if (k === "r") { stop(); if (e.recording) void e.stopRecording(); else void e.record(); }
      else if (k === "s") { stop(); p.splitAt(e.now()); }
      else if (k === "l") { stop(); p.edit(d => { if (d.loop) d.loop.on = !d.loop.on; else { const b = barLen(d); const at = Math.floor(e.now() / b) * b; d.loop = { from: at, to: at + 4 * b, on: true }; } }); }
      else if (k === "c") { stop(); p.edit(d => { d.click.on = !d.click.on; }); }
      else if (k === "m") { const t = p.track(p.sel.track); if (t) { stop(); p.edit(d => { const x = d.tracks.find(y => y.id === t.id)!; x.mute = !x.mute; }); } }
      else if (k === "x") { stop(); setPanelOpen(o => { setLS("mesa-oculta", o ? "1" : ""); return !o; }); }
      else if (ev.key === "Backspace" || ev.key === "Delete") { if (p.sel.clips.length) { stop(); p.removeClips(); } }
      else if (ev.key === "Enter" || ev.key === "Home") { stop(); e.seek(0); }
      else if (ev.key === "Escape") { p.select({ clips: [] }); }
      else if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
        stop();
        const b = barLen(doc), dir = ev.key === "ArrowLeft" ? -1 : 1;
        const cur = e.now(), base = dir < 0 ? Math.ceil(cur / b - 0.01) : Math.floor(cur / b + 0.01);
        e.seek(Math.max(0, (base + dir) * b));
      }
      else if (ev.key === "+" || ev.key === "=") { stop(); setPps(clamp(pps * 1.4, 4, 800)); }
      else if (ev.key === "-") { stop(); setPps(clamp(pps / 1.4, 4, 800)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p, e, doc, pps, setPps]);

  // ---------- tirador de la mesa ----------
  function resizePanel(ev: React.PointerEvent) {
    const y0 = ev.clientY, h0 = panelH;
    const move = (pe: PointerEvent) => setPanelH(clamp(h0 + (y0 - pe.clientY), 220, window.innerHeight - 260));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); setPanelH(h => { setLS("mesa", String(Math.round(h))); return h; }); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  }

  const hasLoop = !!doc.loop;
  return (
    <div className="h-dvh flex flex-col bg-noche text-crema overflow-hidden">
      <Transport p={p} e={e} doc={doc} snap={snap} setSnap={setSnap} compact={compact} setCompact={v => { setCompact(v); setLS("compacto", v ? "1" : ""); }}
        onBack={to => { void p.flush(); nav(to ?? "/estudio"); }} onExport={() => setExporting(true)} />

      {p.busy && (
        <div className="px-5 py-2 bg-senal/12 border-b border-senal/30 text-sm flex items-center gap-3" role="status">
          <span className="size-2 rounded-full bg-senal animate-pulse" />{p.busy}
        </div>
      )}
      {p.save === "error" && p.saveError && (
        <div className="px-5 py-2 bg-error/12 border-b border-error/30 text-sm flex items-center gap-3" role="alert">
          <span className="flex-1">{p.saveError}</span>
          <button type="button" className="font-mono text-xs underline" onClick={() => void p.flush()}>reintentar</button>
        </div>
      )}

      <div className="flex-1 min-h-0 flex flex-col" data-estudio-pistas="">
        <Timeline p={p} e={e} meters={meters} doc={doc} pps={pps} setPps={setPps} snap={snap} th={compact ? 46 : 66}
          sel={p.sel} onImport={(f, folderName, opts) => void importFiles(f, folderName, opts)} onPickFiles={() => files.current?.click()} onPickFolder={() => folder.current?.click()} />
      </div>

      {/* mesa + efectos */}
      <div className="shrink-0 border-t border-crema/10 bg-lateral relative" style={{ height: panelOpen ? panelH : 34 }}>
        {panelOpen && <div onPointerDown={resizePanel} className="absolute -top-1.5 inset-x-0 h-3 cursor-ns-resize z-10" title="Arrastra para hacer la mesa más alta o más baja" />}
        <div className="h-[34px] flex items-center gap-3 px-4 border-b border-crema/[.06]">
          <button type="button" onClick={() => setPanelOpen(o => { setLS("mesa-oculta", o ? "1" : ""); return !o; })} aria-expanded={panelOpen}
            className="font-mono text-[10px] tracking-[.2em] text-crema/60 hover:text-crema flex items-center gap-1.5">
            <Icon name={panelOpen ? "abajo" : "arriba"} size={12} /> MESA {!panelOpen && "· X"}
          </button>
          <span className="flex-1" />
          {hasLoop && <span className="font-mono text-[10.5px] text-crema/50">bucle {fmtBars(doc.loop!.from, doc).slice(0, 3)}–{fmtBars(doc.loop!.to, doc).slice(0, 3)}</span>}
          <span className="font-mono text-[10.5px] text-crema/50">{fmtClock(songEnd(doc))} · {doc.tracks.filter(t => t.kind === "audio").length} pistas</span>
        </div>
        {panelOpen && (
          <div className="flex h-[calc(100%-34px)] min-h-0">
            <div className="min-w-0 flex-[1_1_55%] border-r border-crema/10"><Mixer p={p} doc={doc} meters={meters} focus={focus} setFocus={setFocus} height={panelH - 34} /></div>
            <div className="min-w-0 flex-[1_1_45%]"><Chain p={p} e={e} doc={doc} focus={focus} me={me.name} /></div>
          </div>
        )}
      </div>

      <input ref={files} type="file" multiple accept="audio/*,.wav,.aif,.aiff,.mp3,.m4a,.flac,.ogg" className="sr-only" tabIndex={-1} aria-hidden="true"
        onChange={ev => { const l = Array.from(ev.target.files ?? []); ev.target.value = ""; if (l.length) void importFiles(l); }} />
      <input ref={folder} type="file" multiple className="sr-only" tabIndex={-1} aria-hidden="true"
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={ev => { const l = Array.from(ev.target.files ?? []); ev.target.value = ""; if (l.length) void importFiles(l, folderOf(l)); }} />

      {exporting && <ExportDialog p={p} e={e} doc={doc} me={me.name} onClose={() => setExporting(false)} />}
    </div>
  );
}

// ---------- transporte ----------
function Transport({ p, e, doc, snap, setSnap, compact, setCompact, onBack, onExport }: {
  p: Project; e: Engine; doc: StudioSession; snap: Snap; setSnap: (s: Snap) => void; compact: boolean; setCompact: (v: boolean) => void;
  onBack: (to?: string) => void; onExport: () => void;
}) {
  const bars = useRef<HTMLSpanElement>(null), clock = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = e.now();
      if (bars.current) bars.current.textContent = e.countIn > 0 ? `entra en ${e.countIn}` : fmtBars(Math.max(0, t), doc);
      if (clock.current) clock.current.textContent = fmtClock(Math.max(0, t));
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [e, doc]);
  const { data: ideas } = useCollection("ideas");
  const { data: songs } = useCollection("songs");
  const links = linksOf(doc, ideas, songs);
  const [pop, setPop] = useState<"claqueta" | "entrada" | "atajos" | "vinculo" | null>(null);
  const saved = { guardado: "guardado", pendiente: "sin guardar", guardando: "guardando…", error: "no se guardó" }[p.save];

  return (
    <header className="shrink-0 h-[64px] flex items-center gap-3 px-4 border-b border-crema/10 bg-lateral">
      <div className="relative flex flex-col min-w-0 w-[180px] 2xl:w-[240px] shrink-0">
        <span className="flex items-center gap-1 min-w-0 font-mono text-[11px]">
          <button type="button" onClick={() => onBack()} className="shrink-0 text-senal-suave hover:text-crema inline-flex items-center gap-1"><Icon name="atras" size={12} />estudio</button>
          <span className="text-crema/30">·</span>
          <button type="button" onClick={() => setPop(pop === "vinculo" ? null : "vinculo")} aria-expanded={pop === "vinculo"}
            title={[links.idea && `idea: ${links.idea.title}`, links.song && `ensayos: ${links.song.title}`].filter(Boolean).join(" · ") || "Vincular con una idea o una canción de ensayos"}
            className={cx("min-w-0 truncate inline-flex items-center gap-1 hover:text-crema", links.idea || links.song ? "text-crema/70" : "text-crema/45")}>
            <Icon name="enlace" size={11} className="shrink-0" />
            <span className="truncate">{links.idea && links.song ? "idea + ensayos" : links.idea ? "idea" : links.song ? "ensayos" : "vincular"}</span>
          </button>
        </span>
        {pop === "vinculo" && <LinkPop p={p} doc={doc} ideas={ideas} songs={songs} links={links} go={to => onBack(to)} close={() => setPop(null)} />}
        <input key={doc.id} defaultValue={doc.title} aria-label="Título de la maqueta"
          onKeyDown={ev => { if (ev.key === "Enter") ev.currentTarget.blur(); }}
          onBlur={ev => { const v = ev.target.value.trim(); if (v && v !== doc.title) p.edit(d => { d.title = v; }); else ev.target.value = doc.title; }}
          className="bg-transparent text-[18px] font-extrabold tracking-[-.02em] leading-tight truncate rounded -mx-1 px-1 focus:outline-none focus:bg-noche" />
      </div>

      <div className="flex items-center gap-1.5">
        <TBtn label="Al principio (Intro)" onClick={() => e.seek(0)}><Icon name="inicio_cancion" size={16} /></TBtn>
        <button type="button" onClick={() => e.toggle()} aria-label={e.playing ? "Pausa (espacio)" : "Reproducir (espacio)"} title={e.playing ? "Pausa (espacio)" : "Reproducir (espacio)"}
          className="w-12 h-10 rounded-[10px] bg-senal text-noche grid place-items-center hover:brightness-110">
          <Icon name={e.playing && !e.recording ? "pause" : "play"} size={18} />
        </button>
        <button type="button" onClick={() => (e.recording ? void e.stopRecording() : void e.record())} aria-pressed={e.recording}
          aria-label={e.recording ? "Parar de grabar (R)" : "Grabar en la pista armada (R)"} title={e.armed ? (e.recording ? "Parar (R)" : "Grabar (R)") : "Arma una pista (●) para grabar"}
          className={cx("size-10 rounded-[10px] grid place-items-center border", e.recording ? "bg-error border-error" : "border-crema/15 hover:border-crema/35")}>
          <span className={cx("size-3.5 rounded-full", e.recording ? "bg-noche" : e.armed ? "bg-error" : "bg-error/50")} />
        </button>
        <TBtn label="Bucle (L)" on={!!doc.loop?.on} onClick={() => p.edit(d => { if (d.loop) d.loop.on = !d.loop.on; else { const b = barLen(d); const at = Math.floor(e.now() / b) * b; d.loop = { from: at, to: at + 4 * b, on: true }; } })}><Icon name="bucle" size={17} /></TBtn>
        <div className="relative">
          <TBtn label="Claqueta (C) · clic derecho: ajustes" on={doc.click.on} onClick={() => p.edit(d => { d.click.on = !d.click.on; })} onContext={() => setPop(pop === "claqueta" ? null : "claqueta")}><Icon name="metronomo" size={17} /></TBtn>
          <button type="button" onClick={() => setPop(pop === "claqueta" ? null : "claqueta")} aria-label="Ajustes de la claqueta" className="absolute -right-1 -bottom-1 size-4 rounded-full bg-tubo border border-crema/20 grid place-items-center"><Icon name="desplegar" size={9} /></button>
          {pop === "claqueta" && <ClickPop p={p} doc={doc} close={() => setPop(null)} />}
        </div>
      </div>

      <div className="flex items-baseline gap-3 h-10 px-3.5 rounded-[10px] bg-noche border border-crema/10 font-mono">
        <span ref={bars} className={cx("text-[21px] leading-[40px] w-[104px]", e.countIn ? "text-error" : "text-senal-suave")}>001.1.1</span>
        <span ref={clock} className="text-[12.5px] text-crema/70 w-[52px]">0:00.0</span>
      </div>

      <div className="flex items-center gap-1.5 font-mono text-[12px]">
        <label className="flex items-center h-9 rounded-lg border border-crema/12 overflow-hidden" title="Tempo">
          <input type="number" min={30} max={300} step={0.5} key={"bpm" + doc.bpm} defaultValue={doc.bpm} aria-label="Tempo (BPM)"
            onKeyDown={ev => { if (ev.key === "Enter") ev.currentTarget.blur(); }}
            onBlur={ev => { const v = Number(ev.target.value); if (v >= 30 && v <= 300 && v !== doc.bpm) p.edit(d => { d.bpm = v; }); else ev.target.value = String(doc.bpm); }}
            className="w-[52px] h-full bg-transparent text-right px-1 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
          <span className="pr-2 pl-1 text-crema/55">BPM</span>
        </label>
        <select aria-label="Compás" value={doc.beats} onChange={ev => p.edit(d => { d.beats = Number(ev.target.value); })} className="h-9 px-1.5 rounded-lg bg-transparent border border-crema/12">
          {[2, 3, 4, 5, 6, 7].map(n => <option key={n} value={n} className="bg-tubo">{n}/4</option>)}
        </select>
        <input key={"key" + doc.key} defaultValue={doc.key ?? ""} placeholder="tono" aria-label="Tono"
          onKeyDown={ev => { if (ev.key === "Enter") ev.currentTarget.blur(); }}
          onBlur={ev => { const v = ev.target.value.trim() || undefined; if (v !== doc.key) p.edit(d => { d.key = v; }); }}
          className="w-[58px] h-9 px-2 rounded-lg bg-transparent border border-crema/12 outline-none focus:border-senal" />
      </div>

      <div className="relative">
        <button type="button" onClick={() => setPop(pop === "entrada" ? null : "entrada")} aria-expanded={pop === "entrada"}
          className={cx("h-9 px-2.5 rounded-lg border text-[12.5px] flex items-center gap-1.5", e.armed ? "border-error/60 text-crema" : "border-crema/12 text-crema/70 hover:text-crema")}>
          <Icon name="microfono" size={14} />entrada
        </button>
        {pop === "entrada" && <InputPop e={e} close={() => setPop(null)} />}
      </div>

      <span className="flex-1" />

      <label className="flex items-center gap-1.5 h-9 pl-2 rounded-lg border border-crema/12 text-[12px] text-crema/60" title="A qué se ajustan los clips al moverlos (⌘ al arrastrar: libre)">
        rejilla
        <select aria-label="Rejilla" value={snap} onChange={ev => setSnap(ev.target.value as Snap)} className="h-full pr-1 bg-transparent text-crema outline-none">
          <option value="compas" className="bg-tubo">compás</option>
          <option value="pulso" className="bg-tubo">pulso</option>
          <option value="libre" className="bg-tubo">libre</option>
        </select>
      </label>
      <TBtn label={compact ? "Pistas normales" : "Pistas compactas"} on={compact} onClick={() => setCompact(!compact)}><Icon name="bloques" size={15} /></TBtn>
      <TBtn label="Deshacer (⌘Z)" onClick={() => p.undo()} disabled={!p.canUndo}><Icon name="deshacer" size={15} /></TBtn>
      <TBtn label="Rehacer (⇧⌘Z)" onClick={() => p.redo()} disabled={!p.canRedo}><Icon name="deshacer" size={15} className="-scale-x-100" /></TBtn>
      <div className="relative">
        <TBtn label="Atajos de teclado" onClick={() => setPop(pop === "atajos" ? null : "atajos")}><span className="font-mono text-[13px]">?</span></TBtn>
        {pop === "atajos" && <ShortcutsPop close={() => setPop(null)} />}
      </div>
      <span className={cx("font-mono text-[10.5px] w-[84px] text-right whitespace-nowrap", p.save === "error" ? "text-error" : "text-crema/50")} aria-live="polite">{saved}</span>
      <button type="button" onClick={onExport} className="h-10 px-4 rounded-[10px] bg-senal text-noche font-bold text-[14px] hover:brightness-110 whitespace-nowrap">
        exportar{links.idea ? " como demo" : links.song ? " a ensayos" : ""}
      </button>
    </header>
  );
}

function TBtn({ label, on, onClick, onContext, disabled, children }: { label: string; on?: boolean; onClick: () => void; onContext?: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={on} disabled={disabled} onClick={onClick}
      onContextMenu={onContext ? ev => { ev.preventDefault(); onContext(); } : undefined}
      className={cx("size-10 rounded-[10px] grid place-items-center border transition", on ? "border-senal/60 bg-senal/15 text-senal-suave" : "border-crema/12 text-crema/80 hover:text-crema hover:border-crema/30")}>
      {children}
    </button>
  );
}

/* Con qué va la maqueta: una idea de composición, una canción de ensayos o
   las dos. Exportar la deja en el sitio de cada una (demo vN / audio). */
function LinkPop({ p, doc, ideas, songs, links, go, close }: {
  p: Project; doc: StudioSession; ideas: Idea[]; songs: Song[]; links: Links; go: (to: string) => void; close: () => void;
}) {
  const viaIdea = !doc.songId && !!links.song;   // la canción le llega por la idea
  const own = [...songs].filter(s => s.own).sort((a, b) => a.title.localeCompare(b.title));
  const rest = [...songs].filter(s => !s.own).sort((a, b) => a.title.localeCompare(b.title));
  const setIdea = (id: string) => p.edit(d => {
    d.ideaId = id || undefined;
    const i = ideas.find(x => x.id === id);
    if (i?.songId && !d.songId) d.songId = i.songId;   // si la idea ya está en ensayos, la canción también
  });
  const setSong = (id: string) => p.edit(d => { d.songId = id || undefined; });
  return (
    <Pop close={close} className="left-0 w-[360px]">
      <p className="font-mono text-[10px] tracking-[.2em] text-senal">VA CON</p>
      <label className="flex flex-col gap-1.5 text-[13px]">idea de composición
        <span className="flex gap-1.5">
          <select value={doc.ideaId ?? ""} onChange={ev => setIdea(ev.target.value)} className="flex-1 min-w-0 h-9 px-2 rounded-lg bg-noche border border-crema/12 text-[13px]">
            <option value="">ninguna</option>
            {[...ideas].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "")).map(i => <option key={i.id} value={i.id}>{i.title}</option>)}
          </select>
          {links.idea && <button type="button" onClick={() => go(`/composicion?idea=${links.idea!.id}`)} className="h-9 px-3 rounded-lg border border-crema/12 text-[12px] hover:border-crema/35 whitespace-nowrap">abrir</button>}
        </span>
      </label>
      <label className="flex flex-col gap-1.5 text-[13px]">canción de ensayos
        <span className="flex gap-1.5">
          <select value={doc.songId ?? (viaIdea ? links.song!.id : "")} onChange={ev => setSong(ev.target.value)} className="flex-1 min-w-0 h-9 px-2 rounded-lg bg-noche border border-crema/12 text-[13px]">
            <option value="">ninguna</option>
            {own.length > 0 && <optgroup label="nuestras">{own.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}</optgroup>}
            {rest.length > 0 && <optgroup label="versiones">{rest.map(s => <option key={s.id} value={s.id}>{s.title}{s.artist ? ` · ${s.artist}` : ""}</option>)}</optgroup>}
          </select>
          {links.song && <button type="button" onClick={() => go(`/ensayos/${links.song!.id}`)} className="h-9 px-3 rounded-lg border border-crema/12 text-[12px] hover:border-crema/35 whitespace-nowrap">abrir</button>}
        </span>
        {viaIdea && <span className="text-[12px] text-crema/55">Viene de la idea, que ya pasó a ensayos.</span>}
      </label>
      <p className="text-[12px] text-crema/60 leading-snug">
        Al exportar, la mezcla puede ir como nueva demo de la idea (con sus comentarios por minuto) y como audio «maqueta» de la canción en ensayos, para ensayarla.
      </p>
    </Pop>
  );
}

function Pop({ children, close, className }: { children: ReactNode; close: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (ev: PointerEvent) => { if (!ref.current?.contains(ev.target as Node) && !(ev.target as HTMLElement).closest("[aria-expanded]")) close(); };
    const k = (ev: KeyboardEvent) => { if (ev.key === "Escape") close(); };
    window.addEventListener("pointerdown", h, true); window.addEventListener("keydown", k);
    return () => { window.removeEventListener("pointerdown", h, true); window.removeEventListener("keydown", k); };
  }, [close]);
  return <div ref={ref} className={cx("absolute z-[70] top-12 p-4 rounded-2xl bg-tubo border border-crema/12 shadow-2xl anim-fade flex flex-col gap-3", className)}>{children}</div>;
}

function Switch({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex items-start gap-3 text-left">
      <span className={cx("relative mt-0.5 w-9 h-5 shrink-0 rounded-full transition", on ? "bg-senal" : "bg-crema/20")}>
        <span className={cx("absolute top-0.5 size-4 rounded-full bg-noche transition-all", on ? "left-[18px]" : "left-0.5")} />
      </span>
      <span className="flex flex-col"><span className="text-sm font-semibold">{label}</span>{hint && <span className="text-[12px] text-crema/60 leading-snug">{hint}</span>}</span>
    </button>
  );
}

function ClickPop({ p, doc, close }: { p: Project; doc: StudioSession; close: () => void }) {
  return (
    <Pop close={close} className="left-0 w-[300px]">
      <p className="font-mono text-[10px] tracking-[.2em] text-senal">CLAQUETA</p>
      <Switch on={doc.click.on} onChange={v => p.edit(d => { d.click.on = v; })} label="sonar mientras toca" />
      <Switch on={doc.click.countIn} onChange={v => p.edit(d => { d.click.countIn = v; })} label="un compás de entrada al grabar" hint="Aunque la claqueta esté apagada." />
      <Switch on={!!doc.click.half} onChange={v => p.edit(d => { d.click.half = v; })} label="a la mitad" hint={`Un golpe cada dos pulsos: para los temas rápidos (${Math.round(doc.bpm)} BPM → ${Math.round(doc.bpm / 2)}).`} />
      <label className="flex flex-col gap-1 text-sm">volumen <input type="range" min={-30} max={0} step={1} value={doc.click.volume}
        onChange={ev => p.edit(d => { d.click.volume = Number(ev.target.value); }, "click-vol")} className="accent-[var(--color-senal)]" /></label>
    </Pop>
  );
}

function InputPop({ e, close }: { e: Engine; close: () => void }) {
  const lvl = useRef<HTMLDivElement>(null);
  useEffect(() => { void e.listInputs(); }, [e]);
  useEffect(() => {
    let raf = 0;
    const loop = () => { raf = requestAnimationFrame(loop); if (lvl.current) lvl.current.style.width = `${meterPos(e.inputLevel()) * 100}%`; };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [e]);
  const rt = Math.round(e.roundTrip() * 1000);
  return (
    <Pop close={close} className="left-0 w-[340px]">
      <p className="font-mono text-[10px] tracking-[.2em] text-senal">ENTRADA PARA GRABAR</p>
      <label className="flex flex-col gap-1 text-sm">micro o tarjeta
        <select value={e.inputId} onChange={ev => void e.setInput(ev.target.value)} className="h-9 px-2 rounded-lg bg-noche border border-crema/15 text-[13px]">
          <option value="">la del sistema</option>
          {e.inputs.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || "entrada sin nombre"}</option>)}
        </select>
      </label>
      {!e.inputs.some(d => d.label) && <p className="text-[12px] text-crema/60">Los nombres salen cuando el navegador tiene permiso: arma una pista (●) una vez.</p>}
      <div className="flex flex-col gap-1">
        <span className="text-sm">nivel {e.armed ? "" : <span className="text-crema/55 text-[12px]">(arma una pista para verlo)</span>}</span>
        <div className="h-2 rounded-full bg-crema/10 overflow-hidden"><div ref={lvl} className="h-full bg-senal" style={{ width: 0 }} /></div>
      </div>
      <Switch on={e.inputStereo} onChange={v => void e.setInput(e.inputId, v)} label="estéreo" hint="Para teclados o una pareja de micros. La voz y la guitarra, en mono." />
      <Switch on={e.monitor} onChange={v => e.setMonitor(v)} label="escucharme con los efectos" hint="Solo con cascos: por los altavoces se acopla." />
      <label className="flex flex-col gap-1 text-sm">
        <span className="flex justify-between">ajuste de retraso <span className="font-mono text-[12px] text-crema/70">{e.latencyMs > 0 ? "+" : ""}{e.latencyMs} ms · total {rt} ms</span></span>
        <input type="range" min={-60} max={200} step={1} value={e.latencyMs} onChange={ev => e.setLatency(Number(ev.target.value))} className="accent-[var(--color-senal)]" />
        <span className="text-[12px] text-crema/60 leading-snug">Si las tomas quedan un pelín tarde, súbelo; si quedan antes, bájalo. Con tarjeta de sonido suele bastar 0.</span>
      </label>
    </Pop>
  );
}

function ShortcutsPop({ close }: { close: () => void }) {
  const rows: [string, string][] = [
    ["espacio", "tocar / parar"], ["R", "grabar"], ["L", "bucle"], ["C", "claqueta"], ["S", "dividir en el cursor"],
    ["⌘D", "duplicar detrás"], ["⌫", "borrar clips"], ["⌘Z · ⇧⌘Z", "deshacer · rehacer"], ["M", "silenciar la pista"],
    ["← →", "compás anterior / siguiente"], ["Intro", "al principio"], ["+ −", "zoom (o ⌘ + rueda)"], ["X", "mostrar / ocultar la mesa"], ["⌘E", "exportar"],
    ["⌥ arrastrar", "copiar el clip"], ["⌘ arrastrar", "sin rejilla"], ["doble clic en la regla", "nueva sección"], ["arrastrar en la regla", "zona de bucle"],
  ];
  return (
    <Pop close={close} className="right-0 w-[340px]">
      <p className="font-mono text-[10px] tracking-[.2em] text-senal">ATAJOS</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
        {rows.map(([k, v]) => <div key={k} className="contents"><dt className="font-mono text-[11.5px] text-crema/70 whitespace-nowrap">{k}</dt><dd>{v}</dd></div>)}
      </dl>
    </Pop>
  );
}

// ---------- exportar ----------
type Fmt = "mp3" | "wav24" | "wav16";
function ExportDialog({ p, e, doc, me, onClose }: { p: Project; e: Engine; doc: StudioSession; me: string; onClose: () => void }) {
  const toast = useToast();
  const { data: ideas } = useCollection("ideas");
  const { data: songs } = useCollection("songs");
  const { idea, song } = linksOf(doc, ideas, songs);
  const [fmt, setFmt] = useState<Fmt>(idea || song ? "mp3" : "wav24");
  const [range, setRange] = useState<"todo" | "bucle">("todo");
  const [toIdea, setToIdea] = useState(!!idea);
  const [toSong, setToSong] = useState(!!song);
  const [download, setDownload] = useState(!idea && !song);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<{ peakDb: number; size: number; version?: number; song?: string } | null>(null);
  const next = idea ? Math.max(0, ...idea.demos.map(d => d.version)) + 1 : 0;
  const end = songEnd(doc);
  const empty = end <= 0;

  async function run() {
    if (e.playing) e.pause();
    setProgress(0);
    try {
      const r = range === "bucle" && doc.loop ? { from: doc.loop.from, to: doc.loop.to } : undefined;
      const buf = await e.render(doc, r, f => setProgress(f * 0.7));
      let peak = 0;
      for (const ch of bufferChannels(buf)) for (let i = 0; i < ch.length; i++) { const v = Math.abs(ch[i]); if (v > peak) peak = v; }
      const blob = fmt === "mp3" ? await encodeMp3(buf, 256, f => setProgress(0.7 + f * 0.25)) : encodeWav(bufferChannels(buf), buf.sampleRate, fmt === "wav24" ? 24 : 16);
      setProgress(0.96);
      const name = `${doc.title}${r ? " (bucle)" : ""} · maqueta.${fmt === "mp3" ? "mp3" : "wav"}`;
      let version: number | undefined, toSongTitle: string | undefined;
      const wantIdea = toIdea && !!idea, wantSong = toSong && !!song && !r;
      const url = wantIdea || wantSong ? await api.uploadFile("musica", new File([blob], name, { type: blob.type })) : "";
      if (wantSong && song) {
        // un solo audio «maqueta» por maqueta: se reemplaza en cada exportación
        const audios = (sx(song).audios ?? []).filter(a => a.id !== `estudio-${doc.id}`);
        const today = new Date().toLocaleDateString("es-ES", { day: "numeric", month: "short" });
        await updateSong(song.id, { audios: [...audios, { id: `estudio-${doc.id}`, name: `maqueta del estudio · ${today}`, url }] });
        toSongTitle = song.title;
      }
      if (wantIdea && idea) {
        const d: IdeaDemo = { id: uid("d"), version: next, by: me, date: new Date().toISOString().slice(0, 10) };
        if (DATA_MODE === "supabase") d.url = url; else rememberDemoUrl(d.id, url);
        await api.update("ideas", idea.id, { demos: [...idea.demos, d], updatedAt: new Date().toISOString() });
        version = next;
      }
      if (download) {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob); a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      }
      setProgress(1);
      setResult({ peakDb: 20 * Math.log10(Math.max(peak, 1e-6)), size: blob.size, version, song: toSongTitle });
      const where = [version ? `demo v${version} en «${idea!.title}»` : "", toSongTitle ? `maqueta en ensayos («${toSongTitle}»)` : ""].filter(Boolean).join(" y ");
      if (where) toast(`Guardada como ${where}${DATA_MODE === "supabase" ? "" : " (modo de prueba: solo en esta pestaña)"}`, "ok");
    } catch (err) {
      setProgress(null);
      toast((err as Error).message, "error");
    }
  }

  const busy = progress !== null && !result;
  return (
    <Modal open onClose={busy ? () => {} : onClose} title="exportar">
      {result ? (
        <div className="flex flex-col gap-4">
          <p className="text-[15px]">
            Listo: {fmtSize(result.size)}{result.version ? <>, guardada como <b>demo v{result.version}</b> en «{idea?.title}»</> : ""}{result.song ? <>{result.version ? " y" : ","} como <b>maqueta</b> de «{result.song}» en ensayos</> : ""}{download ? ", y descargada" : ""}.
          </p>
          <p className={cx("text-sm", result.peakDb > -0.1 ? "text-error" : "text-crema/70")}>
            Pico más alto: {result.peakDb.toFixed(1).replace(".", ",")} dB.{result.peakDb > -0.1 ? " Satura: baja el máster o pon el limitador." : result.peakDb < -6 ? " Queda floja: sube el limitador del máster." : ""}
          </p>
          <Button variant="primary" onClick={onClose} className="self-start">vale</Button>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {empty && <p className="text-sm text-error">No hay nada que exportar todavía: importa o graba algo.</p>}
          <Group label="qué">
            <Opt on={range === "todo"} onClick={() => setRange("todo")} title="la canción entera" sub={`${fmtClock(end)} y la cola de las reverbs`} />
            <Opt on={range === "bucle"} disabled={!doc.loop} onClick={() => setRange("bucle")} title="solo la zona del bucle" sub={doc.loop ? `${fmtClock(doc.loop.to - doc.loop.from)}` : "no hay zona de bucle"} />
          </Group>
          <Group label="formato">
            <Opt on={fmt === "mp3"} onClick={() => setFmt("mp3")} title="MP3" sub="para demos: pesa poco y suena bien (256 kbps)" />
            <Opt on={fmt === "wav24"} onClick={() => setFmt("wav24")} title="WAV 24 bits" sub="para mandar a mezclar o masterizar" />
            <Opt on={fmt === "wav16"} onClick={() => setFmt("wav16")} title="WAV 16 bits" sub="calidad CD" />
          </Group>
          <div className="flex flex-col gap-3">
            {idea && <Switch on={toIdea} onChange={setToIdea} label={`guardar como demo v${next} en «${idea.title}»`} hint="Aparece en composición, con sus comentarios por minuto." />}
            {song && <Switch on={toSong && range === "todo"} onChange={setToSong} label={`poner como maqueta de «${song.title}» en ensayos`}
              hint={range === "bucle" ? "Solo con la canción entera." : "Sale en su material para ensayarla; cada exportación reemplaza la anterior."} />}
            <Switch on={download} onChange={setDownload} label="descargar el archivo" />
          </div>
          {progress !== null && (
            <div className="flex flex-col gap-1.5" role="status">
              <div className="h-2 rounded-full bg-crema/10 overflow-hidden"><div className="h-full bg-senal transition-[width]" style={{ width: `${progress * 100}%` }} /></div>
              <span className="font-mono text-[11px] text-crema/60">{progress < 0.7 ? "mezclando…" : progress < 0.96 ? "codificando…" : "guardando…"}</span>
            </div>
          )}
          <Button variant="primary" disabled={busy || empty || (!(toIdea && idea) && !(toSong && song && range === "todo") && !download)} onClick={() => void run()} className="self-start">
            {busy ? "exportando…" : "exportar"}
          </Button>
        </div>
      )}
    </Modal>
  );
}
function Group({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex flex-col gap-2" role="radiogroup" aria-label={label}><span className="font-mono text-[11px] tracking-[.18em] text-crema/60 uppercase">{label}</span><div className="grid gap-2 sm:grid-cols-2">{children}</div></div>;
}
function Opt({ on, onClick, title, sub, disabled }: { on: boolean; onClick: () => void; title: string; sub: string; disabled?: boolean }) {
  return (
    <button type="button" role="radio" aria-checked={on} disabled={disabled} onClick={onClick}
      className={cx("text-left p-3 rounded-2xl border transition", on ? "border-senal bg-senal/10" : "border-crema/12 hover:border-crema/30")}>
      <span className="block text-[15px] font-semibold">{title}</span><span className="block text-[12.5px] text-crema/65">{sub}</span>
    </button>
  );
}


/* Editor de vídeo de la banda: un proyecto por canción, guardado en la
   suite. Vista previa con el mismo motor que la exportación, línea de
   tiempo con pistas (fondos, letra, iconos, momentos) y un panel para
   retocar lo que esté seleccionado. Lo pesado (pista, fotos, vídeos)
   vive en la biblioteca de este ordenador. */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import "@fontsource/shadows-into-light/400.css";
import "@fontsource/permanent-marker/400.css";
import "@fontsource/caveat-brush/400.css";
import "@fontsource/jost/800-italic.css";
import { api } from "@/data/api";
import { useCollection } from "@/data/hooks";
import type { Song, VPClip, VPFont, VPIcon, VPKaraoke, VPLyricStyle, VPMark, VPText, VideoProject } from "@/data/types";
import { Button, Toggle, useToast } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import { cx } from "@/lib/format";
import { Page } from "@/suite/Shell";
import { clock } from "../lyric/sync";
import { useTrack } from "../lyric/track";
import { media as library, type MediaItem } from "../lyric/local";
import { MediaPool } from "../lyric/engine/media";
import { GENERATED } from "../lyric/engine/backgrounds";
import { BUILTIN_ICONS, beatLen, generateIcons, generateTexts, newClip, newIcon, newMark, newProject, newText, normalize, snap, sourceLines, uid } from "./model";
import { FONTS, FONT_LOADS, placeOf, renderProject, type Ctx } from "./engine";
import { MODELS, UPLOAD_MB, autoSync, decode, needsCompress, toMp3, type Step } from "./sync/auto";
import { retime } from "./sync/warp";
import { image, preload, whenImagesLoad } from "./assets";
import { LOOPS, LOOP_FAMILIES, SERIES_VIDEOS, drawLoop, loopImages, type LoopFamily } from "./loops";
import { PAL } from "../lyric/engine/text";
import { exportProject, pickType } from "./export";
import { MAX_MB, addShared, cloudUrl, fetchAudio, fetchMissing } from "./cloud";

/* ---------- lista de canciones ---------- */
export function EditorList() {
  const { data: songs, loading } = useCollection("songs");
  const sorted = useMemo(() => [...songs].sort((a, b) => Number(b.own) - Number(a.own) || a.title.localeCompare(b.title)), [songs]);
  return (
    <Page title="editor de vídeo" kicker="MEDIA · DIRECTO">
      <p className="text-crema/70 max-w-[640px] -mt-2 mb-4">Un proyecto por canción: fondos, letra dinámica, dibujos y momentos sobre la pista. Se guarda solo y lo puede abrir cualquiera de la banda.</p>
      {loading ? <p className="text-crema/60">cargando…</p> : (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {sorted.map(s => (
            <Link key={s.id} to={`/media/editor/${s.id}`} className="rounded-[16px] bg-tubo hover:bg-tubo-alto p-4 flex items-center gap-3">
              <span className={cx("size-10 rounded-xl grid place-items-center shrink-0", s.videoProject ? "bg-senal text-noche" : "bg-senal/15 text-senal")}><Icon name="visuales" size={18} /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold truncate">{s.title}</span>
                <span className="block text-xs text-crema/60 truncate">{s.own ? "propia" : s.artist || "versión"}{s.videoProject ? ` · ${s.videoProject.texts.length} textos · ${s.videoProject.clips.length} fondos` : " · sin empezar"}</span>
              </span>
              <Icon name="flecha" size={14} />
            </Link>
          ))}
        </div>
      )}
    </Page>
  );
}

/* ---------- página del editor ---------- */
export default function EditorPage() {
  const { songId } = useParams();
  const { data: songs, loading } = useCollection("songs");
  if (loading) return <div className="fixed inset-0 bg-noche grid place-items-center text-crema/60">cargando…</div>;
  const song = songs.find(s => s.id === songId);
  if (!song) return <div className="fixed inset-0 bg-noche text-crema grid place-items-center"><Link to="/media/editor" className="underline">Esta canción no existe. Volver.</Link></div>;
  return <Editor key={song.id} song={song} />;
}

type Item = { kind: "clip" | "text" | "icon" | "mark"; id: string };
type Sel = Item | null;
type Lane = "clip" | "text" | "icon" | "mark";
const LANES: { id: Lane; label: string }[] = [
  { id: "clip", label: "FONDOS" }, { id: "text", label: "LETRA" }, { id: "icon", label: "DIBUJOS" }, { id: "mark", label: "MOMENTOS" },
];
const ROW = 26;

function Editor({ song }: { song: Song }) {
  const toast = useToast();
  const nav = useNavigate();
  const track = useTrack(song.id);
  const [p, setP] = useState<VideoProject>(() => normalize(song.videoProject ?? newProject(song)));
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState(song.videoProject ? "guardado" : "proyecto nuevo");
  // selección: uno o varios elementos; los paneles de edición salen solo con uno
  const [sels, setSels] = useState<Item[]>([]);
  const sel: Sel = sels.length === 1 ? sels[0] : null;
  const setSel = useCallback((s: Sel) => setSels(s ? [s] : []), []);
  const history = useRef<VideoProject[]>([]);
  const future = useRef<VideoProject[]>([]);
  const lastKey = useRef<string | undefined>(undefined);

  /* cambiar el proyecto (con deshacer) */
  const change = useCallback((fn: (v: VideoProject) => VideoProject, mergeKey?: string) => {
    setP(v => {
      const last = lastKey.current;
      if (!mergeKey || mergeKey !== last) { history.current.push(v); if (history.current.length > 80) history.current.shift(); future.current = []; }
      lastKey.current = mergeKey;
      return { ...fn(v), updatedAt: new Date().toISOString() };
    });
    setDirty(true);
  }, []);
  const undo = () => { const v = history.current.pop(); if (!v) return; future.current.push(p); lastKey.current = undefined; setP(v); setDirty(true); };
  const redo = () => { const v = future.current.pop(); if (!v) return; history.current.push(p); lastKey.current = undefined; setP(v); setDirty(true); };

  // guardar solo
  useEffect(() => {
    if (!dirty) return;
    const id = setTimeout(async () => {
      setStatus("guardando…");
      try { await api.update("songs", song.id, { videoProject: p }); setDirty(false); setStatus("guardado"); }
      catch (e) { setStatus("sin guardar"); toast((e as Error).message, "error"); }
    }, 1000);
    return () => clearTimeout(id);
  }, [p, dirty, song.id, toast]);

  // si llega la pista y el proyecto no tenía duración real, ajustarla
  useEffect(() => {
    if (track.duration && Math.abs(track.duration - p.durationSec) > 0.05 && !song.videoProject) {
      change(v => ({ ...v, durationSec: track.duration, clips: v.clips.map(c => (c.end >= v.durationSec - 0.01 ? { ...c, end: track.duration } : c)) }));
    }
  }, [track.duration]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- reloj ---------- */
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const nowRef = useRef(0); nowRef.current = now;
  const clockStart = useRef<{ wall: number; t: number } | null>(null);   // sin pista: reloj propio
  const seek = (t: number) => {
    const v = Math.max(0, Math.min(t, p.durationSec));
    const a = audioRef.current; if (a) a.currentTime = v;
    if (clockStart.current) clockStart.current = { wall: performance.now(), t: v };
    setNow(v);
  };
  const toggle = () => {
    const a = audioRef.current;
    if (a) { if (a.paused) void a.play(); else a.pause(); return; }
    if (clockStart.current) { clockStart.current = null; setPlaying(false); }
    else { clockStart.current = { wall: performance.now(), t: nowRef.current }; setPlaying(true); }
  };

  /* ---------- vista previa ---------- */
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 800, h: 450 });
  useEffect(() => {
    const el = boxRef.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width - 16, h: e.contentRect.height - 16 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fit = useMemo(() => {
    const s = Math.min(box.w / p.width, box.h / p.height);
    return { w: Math.max(80, Math.floor(p.width * s)), h: Math.max(45, Math.floor(p.height * s)) };
  }, [box, p.width, p.height]);
  const [, bump] = useState(0);
  const pool = useMemo(() => new MediaPool(() => bump(x => x + 1)), []);
  useEffect(() => () => pool.dispose(), [pool]);
  useEffect(() => { whenImagesLoad(() => bump(x => x + 1)); return () => whenImagesLoad(null); }, []);
  const ctx: Ctx = useMemo(() => ({ media: pool, feat: track.feat, image }), [pool, track.feat]);

  /* biblioteca compartida: bajar lo que falte en este ordenador */
  const [cloudMsg, setCloudMsg] = useState("");
  useEffect(() => {
    let alive = true;
    fetchMissing(p, name => alive && setCloudMsg(`bajando ${name} de la nube…`)).then(ids => {
      if (!alive) return;
      ids.forEach(id => pool.retry(id));
      setCloudMsg(ids.length ? `${ids.length} archivo${ids.length > 1 ? "s" : ""} bajado${ids.length > 1 ? "s" : ""} de la nube` : "");
      bump(x => x + 1);
    });
    return () => { alive = false; };
  }, [p.clips, p.icons, pool]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (track.loading || track.src || !p.audio) return;
    let alive = true;
    setCloudMsg(`bajando la pista ${p.audio.name}…`);
    fetchAudio(p).then(f => { if (alive && f) void track.load(f).then(() => setCloudMsg("")); else if (alive) setCloudMsg(""); });
    return () => { alive = false; };
  }, [track.loading, track.src, p.audio?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  /* cargar pista: en este ordenador y, si cabe, en la nube de la banda */
  /* ---------- cargar la pista y sincronizar solo ---------- */
  const [syncing, setSyncing] = useState<{ step: Step; progress: number } | null>(null);
  const [model, setModel] = useState<keyof typeof MODELS>("rapido");
  const cancelSync = useRef({ cancel: false });
  const runSync = async (f: File, upload: boolean) => {
    cancelSync.current = { cancel: false };
    const step = (st: Step, progress = 0) => setSyncing({ step: st, progress });
    step("tempo");
    try {
      const buf = await decode(f);
      if (upload) {
        let up = f;
        if (needsCompress(f)) { step("comprimir"); up = await toMp3(buf, f.name, x => step("comprimir", x)); }
        if (up.size <= UPLOAD_MB * 1024 * 1024) {
          step("subir");
          try {
            const url = await api.uploadFile("musica", up);
            if (!url.startsWith("blob:")) change(v => ({ ...v, audio: { name: up.name, url } }));
          } catch (e) { toast(`La pista no se ha podido subir (${(e as Error).message}). Se queda en este ordenador.`, "error"); }
        } else toast(`Incluso comprimida, la pista pesa más de ${UPLOAD_MB} MB: se queda en este ordenador.`, "error");
      }
      const hadSync = song.lyricSync?.lines.some(l => l.t != null) ? song.lyricSync : undefined;
      let res: Awaited<ReturnType<typeof autoSync>>;
      let voiceError = "";
      try { res = await autoSync(song, buf, f.name, { model: MODELS[model].id, step, signal: cancelSync.current }); }
      catch (e) {
        if (cancelSync.current.cancel) throw e;
        voiceError = (e as Error).message;
        const { tempoOf } = await import("./sync/auto");
        res = { tempo: await tempoOf(buf, song.bpm), heard: 0 };
      }
      const ratio = res.align ? res.align.matched / Math.max(1, res.align.words) : 0;
      const good = !!res.sync && ratio >= 0.15;
      if (good) await api.update("songs", song.id, { lyricSync: res.sync });
      const songNow: Song = good ? { ...song, lyricSync: res.sync } : song;
      const hasLyrics = sourceLines(song, p).lines.length > 0;
      change(v => {
        const moved = retime(v, song, { bpm: res.tempo.bpm, offset: res.tempo.offset, duration: buf.duration, sync: good ? res.sync : undefined, prev: hadSync });
        return {
          ...moved,
          texts: hasLyrics ? generateTexts(songNow, moved, moved.seed) : moved.texts,
          autoSync: { at: new Date().toISOString(), bpm: res.tempo.bpm, found: res.align?.matched ?? 0, words: res.align?.words ?? 0 },
        };
      });
      step("listo");
      const pct = Math.round(ratio * 100);
      toast(!hasLyrics ? `Pista colocada: ${res.tempo.bpm} BPM. Esta canción no tiene letra en ensayos.`
        : good ? `Sincronizado: ${res.tempo.bpm} BPM y el ${pct} % de la letra oída en la pista. Lo que no se oyó se ha repartido entre lo que sí.`
        : voiceError ? `Tempo listo (${res.tempo.bpm} BPM), pero no se ha podido escuchar la voz (${voiceError}). La letra va por compases.`
        : `Tempo listo (${res.tempo.bpm} BPM), pero en esta pista casi no se oye la voz: la letra va por compases. Márcala en el estudio con la barra espaciadora.`, good || !hasLyrics ? undefined : "error");
    } catch (e) {
      if (!cancelSync.current.cancel) toast(`No se ha podido sincronizar: ${(e as Error).message}`, "error");
    } finally { setSyncing(null); }
  };
  const loadTrack = async (f: File) => {
    try { await track.load(f); } catch { toast("No se ha podido leer el audio.", "error"); return; }
    await runSync(f, true);
  };
  const resync = async () => {
    if (!track.src) { toast("Carga primero la pista.", "error"); return; }
    const blob = await fetch(track.src).then(r => r.blob());
    await runSync(new File([blob], track.name || "pista", { type: blob.type }), false);
  };
  const live = useRef({ p, ctx }); live.current = { p, ctx };
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const c = canvasRef.current, a = audioRef.current;
      if (c) {
        const { p: v, ctx: cx2 } = live.current;
        const W = Math.min(1280, v.width), H = Math.round((W * v.height) / v.width);
        if (c.width !== W) c.width = W;
        if (c.height !== H) c.height = H;
        let t = nowRef.current;
        if (a && !a.paused) t = a.currentTime;
        else if (clockStart.current) {
          t = clockStart.current.t + (performance.now() - clockStart.current.wall) / 1000;
          if (t >= v.durationSec) { clockStart.current = null; setPlaying(false); t = v.durationSec; }
        }
        pool.playing = (!!a && !a.paused) || !!clockStart.current;
        renderProject(c.getContext("2d")!, W, H, t, v, cx2);
        if (t !== nowRef.current) setNow(t);
      }
      raf = requestAnimationFrame(loop);
    };
    void Promise.all(FONT_LOADS.map(f => document.fonts.load(f)))
      .finally(() => { raf = requestAnimationFrame(loop); });
    return () => cancelAnimationFrame(raf);
  }, [pool]);

  /* ---------- seleccionar y editar ---------- */
  const selected = useMemo(() => {
    if (!sel) return null;
    const list = sel.kind === "clip" ? p.clips : sel.kind === "text" ? p.texts : sel.kind === "icon" ? p.icons : p.marks;
    return (list as { id: string }[]).find(x => x.id === sel.id) ?? null;
  }, [sel, p]);
  const patch = useCallback(<T extends { id: string }>(kind: Lane, id: string, fn: (x: T) => T, key?: string) => {
    const k = kind === "clip" ? "clips" : kind === "text" ? "texts" : kind === "icon" ? "icons" : "marks";
    change(v => ({ ...v, [k]: (v[k] as unknown as T[]).map(x => (x.id === id ? fn(x) : x)) }), key);
  }, [change]);
  const remove = () => {
    if (!sels.length) return;
    const ids = new Set(sels.map(x => x.id));
    change(v => ({ ...v, clips: v.clips.filter(x => !ids.has(x.id)), texts: v.texts.filter(x => !ids.has(x.id)), icons: v.icons.filter(x => !ids.has(x.id)), marks: v.marks.filter(x => !ids.has(x.id)) }));
    setSels([]);
  };
  const duplicate = () => {
    if (!sels.length) return;
    const ids = new Set(sels.map(x => x.id));
    const all = [...p.clips, ...p.texts, ...p.icons].filter(x => ids.has(x.id));
    const ms = p.marks.filter(x => ids.has(x.id));
    // un solo elemento: la copia va justo detrás; varios: el grupo entero se repite detrás del grupo
    const t0 = Math.min(...all.map(x => x.start), ...ms.map(m => m.t));
    const t1 = Math.max(...all.map(x => x.end), ...ms.map(m => m.t + Math.max(m.dur, beatLen(p))));
    const shift = t1 - t0;
    const out: Item[] = [];
    const cp = <T extends { id: string }>(xs: T[], kind: Lane, f: (x: T) => T) => xs.filter(x => ids.has(x.id)).map(x => { const c = { ...f(x), id: uid() }; out.push({ kind, id: c.id }); return c; });
    const mv = <T extends { start: number; end: number }>(x: T) => ({ ...x, start: Math.min(p.durationSec - 0.1, x.start + shift), end: Math.min(p.durationSec, x.end + shift) });
    change(v => ({
      ...v,
      clips: [...v.clips, ...cp(v.clips, "clip", mv)], texts: [...v.texts, ...cp(v.texts, "text", mv)], icons: [...v.icons, ...cp(v.icons, "icon", mv)],
      marks: [...v.marks, ...cp(v.marks, "mark", m => ({ ...m, t: Math.min(p.durationSec, m.t + shift) }))],
    }));
    setSels(out);
  };
  const add = (kind: Lane) => {
    const t = snap(p, nowRef.current);
    const item = kind === "clip" ? newClip(t, p) : kind === "text" ? newText(t, p) : kind === "icon" ? newIcon(t, p) : newMark(t);
    const k = kind === "clip" ? "clips" : kind === "text" ? "texts" : kind === "icon" ? "icons" : "marks";
    change(v => ({ ...v, [k]: [...(v[k] as unknown[]), item] }));
    setSel({ kind, id: item.id });
    // ponerse un poco dentro, para verlo ya entrado en la vista previa
    seek(("start" in item ? item.start : item.t) + 0.3);
  };
  const generate = () => {
    const { lines, synced } = sourceLines(song, p);
    if (!lines.length) { toast("Esta canción no tiene letra en ensayos todavía.", "error"); return; }
    if (p.texts.length && !confirm(`Esto cambia los ${p.texts.length} textos de la pista de letra por una letra nueva. ¿Seguro? (se puede deshacer)`)) return;
    const seed = Math.floor(Math.random() * 1e9);
    change(v => ({ ...v, seed, texts: generateTexts(song, { ...v, seed }, seed) }));
    toast(synced ? "Letra dinámica generada con los tiempos de la letra sincronizada." : "Letra dinámica generada por compases. Cuando sincronices la letra con la pista, vuelve a generarla para que caiga en su sitio.");
  };

  // teclado
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const mod = e.metaKey || e.ctrlKey;
      if (e.code === "Space") { e.preventDefault(); toggle(); }
      else if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); duplicate(); }
      else if (mod && e.key.toLowerCase() === "a") { e.preventDefault(); setSels([...p.clips.map(x => ({ kind: "clip" as const, id: x.id })), ...p.texts.map(x => ({ kind: "text" as const, id: x.id })), ...p.icons.map(x => ({ kind: "icon" as const, id: x.id })), ...p.marks.map(x => ({ kind: "mark" as const, id: x.id }))]); }
      else if (e.key === "Backspace" || e.key === "Delete") { if (sels.length) { e.preventDefault(); remove(); } }
      else if (e.key === "Escape") setSels([]);
      else if (e.key === "ArrowLeft") seek(nowRef.current - (e.shiftKey ? beatLen(p) : beatLen(p) * 4));
      else if (e.key === "ArrowRight") seek(nowRef.current + (e.shiftKey ? beatLen(p) : beatLen(p) * 4));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /* arrastrar textos y dibujos sobre la vista previa */
  const dragPrev = useRef<{ kind: "text" | "icon"; id: string; dx: number; dy: number } | null>(null);
  const onPreviewDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height, t = nowRef.current;
    const g2 = e.currentTarget.getContext("2d")!, cw = e.currentTarget.width, ch = e.currentTarget.height;
    const hitT = [...p.texts].reverse().find(tx => {
      if (!(tx.start <= t && t < tx.end)) return false;
      const pl = placeOf(g2, p, cw, ch, tx.id);
      return Math.abs(pl.x - x) < Math.max(0.06, pl.w / 2) && Math.abs(pl.y - y) < Math.max(0.05, pl.h / 2);
    });
    const hitI = !hitT && [...p.icons].reverse().find(ic => ic.start <= t && t < ic.end && Math.abs(ic.x - x) < ic.size * 0.5 * (p.height / p.width) && Math.abs(ic.y - y) < ic.size * 0.5);
    const hit = hitT ? { kind: "text" as const, it: hitT } : hitI ? { kind: "icon" as const, it: hitI } : null;
    if (!hit) return;
    setSel({ kind: hit.kind, id: hit.it.id });
    // al arrastrar un texto se parte de donde se ve (puede estar apartado para no pisar a otro)
    const at = hit.kind === "text" ? placeOf(e.currentTarget.getContext("2d")!, p, e.currentTarget.width, e.currentTarget.height, hit.it.id) : hit.it;
    dragPrev.current = { kind: hit.kind, id: hit.it.id, dx: at.x - x, dy: at.y - y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPreviewMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = dragPrev.current; if (!d) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width + d.dx)), y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height + d.dy));
    patch<VPText | VPIcon>(d.kind, d.id, it => ({ ...it, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 }), `drag-${d.id}`);
  };

  /* ---------- exportar ---------- */
  const [exporting, setExporting] = useState<{ p: number; msg: string } | null>(null);
  const cancelRef = useRef({ cancel: false });
  const doExport = async () => {
    if (!pickType()) { toast("Este navegador no sabe grabar vídeo. Prueba con Chrome.", "error"); return; }
    if (!track.src && !confirm("No hay pista cargada: el vídeo saldrá sin audio y durará lo que marca el proyecto. ¿Seguir?")) return;
    audioRef.current?.pause(); clockStart.current = null; setPlaying(false);
    cancelRef.current = { cancel: false };
    setExporting({ p: 0, msg: "preparando" });
    try {
      // que estén cargadas las fotos y dibujos que usan los loops
      await preload(p.clips.flatMap(c => (c.src.kind === "gen" ? loopImages(c.src.id, c.src.opt) : [])));
      const out = await exportProject({ project: p, ctx, audioSrc: track.src, signal: cancelRef.current, onProgress: (x, msg) => setExporting({ p: x, msg }) });
      if (out) {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(out.blob); a.download = `besta-${song.title.toLowerCase().replace(/[^a-z0-9áéíóúñü]+/gi, "-")}.${out.ext}`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }
    } catch (e) { toast((e as Error).message, "error"); }
    finally { setExporting(null); }
  };

  return (
    <div className="h-dvh bg-noche text-crema flex flex-col">
      <header className="px-5 py-3 flex items-center gap-3 border-b border-crema/10">
        <button type="button" onClick={() => nav("/media/editor")} className="font-mono text-xs text-crema/70 hover:text-crema inline-flex items-center gap-1.5"><Icon name="atras" size={14} />canciones</button>
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[11px] text-senal tracking-wider">EDITOR DE VÍDEO</p>
          <h1 className="text-2xl font-extrabold tracking-[-.02em] leading-tight truncate">{song.title}</h1>
        </div>
        {cloudMsg && <span className="font-mono text-xs text-senal-suave">{cloudMsg}</span>}
        <span className="font-mono text-xs text-crema/60" aria-live="polite">{dirty ? "cambios…" : status}</span>
        <IconBtn label="Deshacer (⌘Z)" onClick={undo} disabled={!history.current.length}><Icon name="deshacer" size={16} /></IconBtn>
        <label className={cx("inline-flex items-center gap-2 h-10 px-4 rounded-full font-semibold text-sm cursor-pointer", track.src ? "border-[1.5px] border-crema/25" : "bg-crema text-noche")}>
          <Icon name="subir" size={15} />{track.src ? "cambiar pista" : "cargar pista"}
          <input type="file" accept="audio/*,.wav,.aif,.aiff,.mp3,.m4a" className="sr-only"
            onChange={e => { const f = e.target.files?.[0]; if (f) void loadTrack(f); e.target.value = ""; }} />
        </label>
        <Button variant="primary" onClick={doExport} disabled={!!exporting}><Icon name="descargar" size={15} /> exportar vídeo</Button>
      </header>

      <div className="flex-1 min-h-0 grid grid-cols-[minmax(0,1fr)_380px]">
        <section className="min-h-0 flex flex-col">
          <div className="flex-1 min-h-0 p-4 flex flex-col gap-3">
            <div ref={boxRef} className="flex-1 min-h-0 rounded-[18px] bg-marco grid place-items-center overflow-hidden">
              <canvas ref={canvasRef} onPointerDown={onPreviewDown} onPointerMove={onPreviewMove} onPointerUp={() => { dragPrev.current = null; lastKey.current = undefined; }}
                className="rounded-[10px] bg-black block cursor-crosshair touch-none" style={{ width: fit.w, height: fit.h }} />
            </div>
            <div className="flex items-center gap-3">
              <button type="button" onClick={toggle} aria-label={playing ? "Pausa" : "Reproducir"} className="size-11 shrink-0 rounded-full bg-crema text-noche grid place-items-center">
                <Icon name={playing ? "pause" : "play"} size={18} />
              </button>
              <span className="font-mono tabular-nums text-sm w-[170px] shrink-0 whitespace-nowrap">{clock(now)} / {clock(p.durationSec)}</span>
              <span className="font-mono text-xs text-crema/60">compás {Math.max(1, Math.floor((now - p.offsetSec) / (beatLen(p) * 4)) + 1)}</span>
              {!track.src && !track.loading && <span className="text-xs text-crema/60 truncate">Sin pista: el reloj va por tempo ({p.bpm} BPM). Carga la pista para oírla y sincronizar.</span>}
              {track.src && <audio ref={audioRef} src={track.src} preload="auto" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />}
            </div>
          </div>
          <Timeline p={p} now={now} seek={seek} sels={sels} setSels={setSels} change={change} patch={patch} add={add} generate={generate} />
        </section>

        <aside className="min-h-0 border-l border-crema/10 overflow-y-auto p-4 flex flex-col gap-5">
          {sels.length > 1 && <MultiPanel sels={sels} onRemove={remove} onDuplicate={duplicate} onClear={() => setSels([])} />}
          {!sels.length && <ProjectPanel p={p} change={change} song={song} generate={generate} resync={resync} hasTrack={!!track.src} model={model} setModel={setModel} />}
          {selected && sel?.kind === "text" && <TextPanel it={selected as VPText} set={(fn, k) => patch<VPText>("text", sel.id, fn, k)} />}
          {selected && sel?.kind === "clip" && <ClipPanel p={p} it={selected as VPClip} set={(fn, k) => patch<VPClip>("clip", sel.id, fn, k)} />}
          {selected && sel?.kind === "icon" && <IconPanel it={selected as VPIcon} set={(fn, k) => patch<VPIcon>("icon", sel.id, fn, k)} />}
          {selected && sel?.kind === "mark" && <MarkPanel it={selected as VPMark} set={(fn, k) => patch<VPMark>("mark", sel.id, fn, k)} />}
          {selected && (
            <div className="flex gap-2 pt-2 border-t border-crema/10">
              <Button size="sm" variant="ghost" onClick={duplicate}><Icon name="copiar" size={14} /> duplicar</Button>
              <Button size="sm" variant="ghost" onClick={remove}><Icon name="basura" size={14} /> borrar</Button>
              <span className="flex-1" />
              <Button size="sm" variant="ghost" onClick={() => setSel(null)}>listo</Button>
            </div>
          )}
        </aside>
      </div>

      {syncing && <SyncModal s={syncing} onCancel={() => { cancelSync.current.cancel = true; }} />}
      {exporting && (
        <div className="fixed inset-0 bg-noche/90 grid place-items-center z-50">
          <div className="w-[min(460px,90vw)] rounded-[20px] bg-tubo p-6 flex flex-col gap-3">
            <p className="text-lg font-bold">Exportando {song.title}</p>
            <div className="h-2 rounded-full bg-crema/10 overflow-hidden"><div className="h-full bg-senal" style={{ width: `${Math.round(exporting.p * 100)}%` }} /></div>
            <p className="text-sm text-crema/70">{exporting.msg}. No cambies de pestaña mientras graba.</p>
            <Button variant="ghost" onClick={() => { cancelRef.current.cancel = true; }}>cancelar</Button>
          </div>
        </div>
      )}
    </div>
  );
}

function IconBtn({ label, children, ...rest }: { label: string; children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return <button type="button" aria-label={label} title={label} className="size-10 rounded-full border-[1.5px] border-crema/20 grid place-items-center hover:border-crema/50 disabled:opacity-30" {...rest}>{children}</button>;
}

/* ---------- línea de tiempo ---------- */
type Patch = <T extends { id: string }>(kind: Lane, id: string, fn: (x: T) => T, key?: string) => void;

interface Block { id: string; start: number; end: number; label: string; row: number }
function rows<T extends { id: string; start: number; end: number }>(xs: T[], label: (x: T) => string): Block[] {
  const ends: number[] = [];
  return [...xs].sort((a, b) => a.start - b.start).map(x => {
    let r = ends.findIndex(e => e <= x.start + 1e-3);
    if (r < 0) { r = ends.length; ends.push(0); }
    ends[r] = x.end;
    return { id: x.id, start: x.start, end: x.end, label: label(x), row: r };
  });
}

function Timeline({ p, now, seek, sels, setSels, change, patch, add, generate }: {
  p: VideoProject; now: number; seek: (t: number) => void; sels: Item[]; setSels: (s: Item[]) => void;
  change: (fn: (v: VideoProject) => VideoProject, key?: string) => void; patch: Patch; add: (k: Lane) => void; generate: () => void;
}) {
  const selIds = useMemo(() => new Set(sels.map(x => x.id)), [sels]);
  const [zoom, setZoom] = useState(28);           // px por segundo
  const [snapOn, setSnapOn] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);
  const W = Math.max(600, p.durationSec * zoom);
  const bar = beatLen(p) * 4;
  const lanes = useMemo(() => ({
    clip: rows(p.clips, c => (c.src.kind === "gen" ? c.src.id : c.src.kind === "media" ? c.src.name : "color")),
    text: rows(p.texts, t => t.text),
    icon: rows(p.icons, i => (i.src.kind === "builtin" ? BUILTIN_ICONS.find(b => b.id === (i.src as { id: string }).id)?.name ?? "dibujo" : i.src.name)),
    mark: rows(p.marks.map(m => ({ ...m, start: m.t, end: m.t + Math.max(m.dur, 0.25) })), m => m.kind),
  }), [p]);

  // que el cursor no se escape al reproducir
  useEffect(() => {
    const s = scroller.current; if (!s) return;
    const x = now * zoom;
    if (x < s.scrollLeft || x > s.scrollLeft + s.clientWidth - 80) s.scrollLeft = Math.max(0, x - 120);
  }, [now, zoom]);

  const drag = useRef<{ kind: Lane; id: string; mode: "move" | "end"; x0: number; s0: number; e0: number; group?: Item[]; lo: number; hi: number; moved?: boolean } | null>(null);
  const onDown = (e: RPointerEvent, kind: Lane, b: Block, mode: "move" | "end") => {
    e.stopPropagation();
    // mayúsculas o ⌘/ctrl: añadir o quitar de la selección, sin mover
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      setSels(selIds.has(b.id) ? sels.filter(x => x.id !== b.id) : [...sels, { kind, id: b.id }]);
      return;
    }
    const inGroup = mode === "move" && selIds.has(b.id) && sels.length > 1;
    if (!inGroup) setSels([{ kind, id: b.id }]);
    // si el cursor está fuera del bloque, ir a él para verlo en la vista previa
    if (!inGroup && (now < b.start || now >= b.end)) seek(Math.min(b.end - 0.01, b.start + 0.3));
    // cuánto se puede mover el grupo sin salirse de la canción
    let lo = -b.start, hi = p.durationSec - b.end;
    if (inGroup) {
      for (const x of [...p.clips, ...p.texts, ...p.icons]) if (selIds.has(x.id)) { lo = Math.max(lo, -x.start); hi = Math.min(hi, p.durationSec - x.end); }
      for (const m of p.marks) if (selIds.has(m.id)) { lo = Math.max(lo, -m.t); hi = Math.min(hi, p.durationSec - m.t); }
    }
    drag.current = { kind, id: b.id, mode, x0: e.clientX, s0: b.start, e0: b.end, group: inGroup ? sels : undefined, lo, hi };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: RPointerEvent) => {
    if (box.current) { moveBox(e); return; }
    const d = drag.current; if (!d) return;
    const dt = (e.clientX - d.x0) / zoom;
    if (Math.abs(e.clientX - d.x0) > 3) d.moved = true;
    const sn = (t: number) => (snapOn && !e.altKey ? snap(p, t, 2) : Math.round(t * 1000) / 1000);
    if (d.group) {
      if (!d.moved) return;
      // mover todo el grupo lo mismo que el bloque agarrado (que es el que se ajusta al pulso)
      const k = Math.max(d.lo, Math.min(d.hi, sn(d.s0 + dt) - d.s0)), ids = new Set(d.group.map(x => x.id));
      const r = (x: number) => Math.round(x * 1000) / 1000;
      change(() => {
        const v = base.current!;
        const mv = <T extends { id: string; start: number; end: number }>(x: T) => (ids.has(x.id) ? { ...x, start: r(x.start + k), end: r(x.end + k) } : x);
        return { ...v, clips: v.clips.map(mv), texts: v.texts.map(mv), icons: v.icons.map(mv), marks: v.marks.map(m => (ids.has(m.id) ? { ...m, t: r(m.t + k) } : m)) };
      }, `tl-group-${d.x0}`);
      return;
    }
    if (d.kind === "mark") {
      patch<VPMark>("mark", d.id, m => (d.mode === "move" ? { ...m, t: Math.max(0, sn(d.s0 + dt)) } : { ...m, dur: Math.max(0.05, sn(d.e0 + dt) - m.t) }), `tl-${d.id}`);
      return;
    }
    patch<VPClip | VPText | VPIcon>(d.kind, d.id, x => {
      if (d.mode === "end") return { ...x, end: Math.max(x.start + 0.1, Math.min(p.durationSec, sn(d.e0 + dt))) };
      const len = d.e0 - d.s0, s = Math.max(0, Math.min(p.durationSec - len, sn(d.s0 + dt)));
      return { ...x, start: s, end: s + len };
    }, `tl-${d.id}`);
  };
  // el grupo se mueve siempre desde cómo estaba al empezar a arrastrar
  const base = useRef<VideoProject | null>(null);
  useEffect(() => { if (!drag.current?.group) base.current = p; }, [p]);

  /* recuadro para seleccionar varios arrastrando en una zona vacía */
  const inner = useRef<HTMLDivElement>(null);
  const box = useRef<{ x0: number; y0: number; add: boolean } | null>(null);
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const tops = useMemo(() => {
    let y = 24; const o = {} as Record<Lane, number>;
    for (const l of LANES) { o[l.id] = y; y += laneH(lanes[l.id]); }
    return o;
  }, [lanes]);
  const at = (e: { clientX: number; clientY: number }) => { const r = inner.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const startBox = (e: RPointerEvent) => {
    const { x, y } = at(e);
    box.current = { x0: x, y0: y, add: e.shiftKey || e.metaKey || e.ctrlKey };
    setRect({ x, y, w: 0, h: 0 });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const moveBox = (e: RPointerEvent) => {
    const b = box.current!; const { x, y } = at(e);
    setRect({ x: Math.min(b.x0, x), y: Math.min(b.y0, y), w: Math.abs(x - b.x0), h: Math.abs(y - b.y0) });
  };
  const endBox = () => {
    const b = box.current; box.current = null;
    const r = rect; setRect(null);
    if (!b || !r) return;
    if (r.w < 4 && r.h < 4) { if (!b.add) setSels([]); return; }   // un clic en vacío: quitar la selección
    const hit: Item[] = [];
    for (const l of LANES) for (const bl of lanes[l.id]) {
      const x0 = bl.start * zoom, x1 = Math.max(x0 + 8, bl.end * zoom), y0 = tops[l.id] + 2 + bl.row * ROW, y1 = y0 + ROW - 4;
      if (x1 > r.x && x0 < r.x + r.w && y1 > r.y && y0 < r.y + r.h) hit.push({ kind: l.id, id: bl.id });
    }
    if (!b.add) { setSels(hit); return; }
    const have = new Set(sels.map(x => x.id));
    setSels([...sels, ...hit.filter(x => !have.has(x.id))]);
  };
  const onUp = () => {
    if (box.current) { endBox(); return; }
    const d = drag.current; drag.current = null; base.current = p;
    // clic sin arrastrar sobre uno del grupo: quedarse solo con ese
    if (d?.group && !d.moved) { setSels([{ kind: d.kind, id: d.id }]); if (now < d.s0 || now >= d.e0) seek(Math.min(d.e0 - 0.01, d.s0 + 0.3)); }
  };
  // clic en el nombre de la pista: seleccionarla entera (con mayúsculas, se suma)
  const pickLane = (e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, k: Lane) => {
    const all = lanes[k].map(b => ({ kind: k, id: b.id }));
    if (!(e.shiftKey || e.metaKey || e.ctrlKey)) { setSels(all); return; }
    const have = new Set(sels.map(x => x.id));
    setSels([...sels, ...all.filter(x => !have.has(x.id))]);
  };

  const bars: number[] = [];
  for (let t = p.offsetSec, i = 0; t < p.durationSec; t += bar, i++) bars.push(t);

  return (
    <div className="border-t border-crema/10 bg-tubo/40 flex flex-col" style={{ height: 300 }}>
      <div className="px-4 py-2 flex items-center gap-2 border-b border-crema/10 flex-wrap">
        <Button size="sm" variant="ghost" onClick={() => add("clip")}>+ fondo</Button>
        <Button size="sm" variant="ghost" onClick={() => add("text")}>+ texto</Button>
        <Button size="sm" variant="ghost" onClick={() => add("icon")}>+ dibujo</Button>
        <Button size="sm" variant="ghost" onClick={() => add("mark")}>+ momento</Button>
        <Button size="sm" variant="primary" onClick={generate}>generar la letra</Button>
        <span className="flex-1" />
        <label className="inline-flex items-center gap-2 text-xs text-crema/70"><input type="checkbox" checked={snapOn} onChange={e => setSnapOn(e.target.checked)} className="accent-[var(--color-senal)]" />ajustar al pulso</label>
        <label className="inline-flex items-center gap-2 text-xs text-crema/70">zoom<input type="range" min={6} max={140} value={zoom} onChange={e => setZoom(Number(e.target.value))} className="w-28 accent-[var(--color-senal)]" /></label>
      </div>
      <div className="flex-1 min-h-0 flex">
        <div className="w-[92px] shrink-0 border-r border-crema/10 pt-6">
          {LANES.map(l => (
            <button key={l.id} type="button" onClick={e => pickLane(e, l.id)} title={`Seleccionar todo en ${l.label.toLowerCase()} (con mayúsculas, se suma)`}
              className="w-full text-left font-mono text-[10px] tracking-wider text-crema/55 hover:text-crema px-3 flex items-start pt-1.5" style={{ height: laneH(lanes[l.id]) }}>{l.label}</button>
          ))}
        </div>
        <div ref={scroller} className="flex-1 min-w-0 overflow-auto relative" onPointerMove={onMove} onPointerUp={onUp}>
          <div ref={inner} className="relative" style={{ width: W }}>
            {/* regla */}
            <div className="h-6 sticky top-0 z-10 bg-tubo border-b border-crema/10 cursor-pointer" onPointerDown={e => { const r = e.currentTarget.getBoundingClientRect(); seek((e.clientX - r.left) / zoom); }}>
              {bars.map((t, i) => (zoom * bar > 24 || i % 4 === 0) && (
                <span key={i} className="absolute top-0 h-full border-l border-crema/15 font-mono text-[9px] text-crema/50 pl-1" style={{ left: t * zoom }}>{i + 1}</span>
              ))}
            </div>
            {LANES.map(l => (
              <div key={l.id} className="relative border-b border-crema/5" style={{ height: laneH(lanes[l.id]) }} onPointerDown={startBox}>
                {bars.map((t, i) => <span key={i} className={cx("absolute top-0 bottom-0 border-l", i % 4 === 0 ? "border-crema/10" : "border-crema/[.04]")} style={{ left: t * zoom }} />)}
                {lanes[l.id].map(b => {
                  const on = selIds.has(b.id);
                  return (
                    <div key={b.id} onPointerDown={e => onDown(e, l.id, b, "move")}
                      className={cx("absolute rounded-md text-[11px] leading-[22px] px-1.5 truncate cursor-grab select-none",
                        l.id === "clip" ? "bg-crema/15 text-crema" : l.id === "text" ? "bg-senal/80 text-noche font-semibold" : l.id === "icon" ? "bg-[#8FB8DE]/70 text-noche" : "bg-crema text-noche",
                        on && "ring-2 ring-crema")}
                      style={{ left: b.start * zoom, width: Math.max(8, (b.end - b.start) * zoom), top: 2 + b.row * ROW, height: ROW - 4 }}
                      title={b.label}>
                      {b.label}
                      {l.id !== "mark" && <span onPointerDown={e => onDown(e, l.id, b, "end")} className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize bg-noche/20" />}
                    </div>
                  );
                })}
              </div>
            ))}
            <div className="absolute top-0 bottom-0 w-px bg-crema pointer-events-none z-20" style={{ left: now * zoom }} />
            {rect && <div className="absolute border border-crema/70 bg-crema/10 pointer-events-none z-30 rounded-sm" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />}
          </div>
        </div>
      </div>
    </div>
  );
}
const laneH = (bs: Block[]) => Math.max(1, ...bs.map(b => b.row + 1)) * ROW + 4;

/* ---------- paneles ---------- */
function MultiPanel({ sels, onRemove, onDuplicate, onClear }: { sels: Item[]; onRemove: () => void; onDuplicate: () => void; onClear: () => void }) {
  const n = (k: Lane) => sels.filter(x => x.kind === k).length;
  const parts = ([["clip", "fondo", "fondos"], ["text", "texto", "textos"], ["icon", "dibujo", "dibujos"], ["mark", "momento", "momentos"]] as const)
    .map(([k, one, many]) => [n(k), one, many] as const).filter(([c]) => c).map(([c, one, many]) => `${c} ${c === 1 ? one : many}`);
  return (
    <div className="flex flex-col gap-4">
      <Group title={`${sels.length} seleccionados`} hint="Arrastra cualquiera de ellos en la línea de tiempo para mover todo el grupo. Mayúsculas + clic suma o quita uno; arrastrar en una zona vacía hace un recuadro; clic en el nombre de una pista la coge entera; ⌘A, todo.">
        <p className="text-sm">{parts.join(" · ")}</p>
      </Group>
      <div className="flex gap-2 pt-2 border-t border-crema/10">
        <Button size="sm" variant="ghost" onClick={onDuplicate}><Icon name="copiar" size={14} /> duplicar</Button>
        <Button size="sm" variant="ghost" onClick={onRemove}><Icon name="basura" size={14} /> borrar {sels.length}</Button>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={onClear}>listo</Button>
      </div>
    </div>
  );
}

function Group({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="font-mono text-[11px] text-crema/55 tracking-wider">{title.toUpperCase()}</p>
      {children}
      {hint && <p className="text-xs text-crema/55">{hint}</p>}
    </div>
  );
}
function Chips<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(o => (
        <button key={o.id} type="button" onClick={() => onChange(o.id)} aria-pressed={value === o.id}
          className={cx("h-8 px-3 rounded-full text-sm transition", value === o.id ? "bg-crema text-noche font-semibold" : "border-[1.5px] border-crema/20 hover:border-crema/50")}>{o.label}</button>
      ))}
    </div>
  );
}
function Slider({ label, value, min, max, step = 0.01, onChange, fmt }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; fmt?: (v: number) => string }) {
  return (
    <label className="flex items-center gap-3 text-sm">
      <span className="w-20 shrink-0 text-crema/70">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(Number(e.target.value))} className="flex-1 accent-[var(--color-senal)]" />
      <span className="w-12 text-right font-mono text-xs tabular-nums">{fmt ? fmt(value) : value}</span>
    </label>
  );
}
function Times({ start, end, set }: { start: number; end: number; set: (s: number, e: number) => void }) {
  const num = "w-24 h-9 rounded-lg bg-tubo border border-crema/20 px-2 font-mono text-sm";
  return (
    <div className="flex items-center gap-2 text-sm">
      <input type="number" step={0.05} value={start} onChange={e => set(Number(e.target.value), end)} className={num} aria-label="empieza (s)" />
      <span className="text-crema/50">→</span>
      <input type="number" step={0.05} value={end} onChange={e => set(start, Number(e.target.value))} className={num} aria-label="acaba (s)" />
      <span className="text-crema/50 text-xs">segundos</span>
    </div>
  );
}
type SetFn<T> = (fn: (x: T) => T, key?: string) => void;

function TextPanel({ it, set }: { it: VPText; set: SetFn<VPText> }) {
  const k = (name: string) => `${it.id}-${name}`;
  return (
    <>
      <Group title="texto">
        <textarea value={it.text} onChange={e => set(x => ({ ...x, text: e.target.value }), k("text"))} rows={2} className="rounded-xl bg-tubo border-[1.5px] border-crema/20 p-3 text-lg" />
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => set(x => ({ ...x, text: x.text.toLocaleUpperCase("es") }))}>MAYÚSCULAS</Button>
          <Button size="sm" variant="ghost" onClick={() => set(x => ({ ...x, text: x.text.toLocaleLowerCase("es") }))}>minúsculas</Button>
        </div>
      </Group>
      <Group title="cuándo"><Times start={it.start} end={it.end} set={(s, e) => set(x => ({ ...x, start: s, end: Math.max(s + 0.05, e) }), k("t"))} /></Group>
      <Group title="tipografía"><Chips value={it.font} options={(Object.keys(FONTS) as VPText["font"][]).map(f => ({ id: f, label: FONTS[f].label }))} onChange={font => set(x => ({ ...x, font }))} /></Group>
      <Group title="tamaño y sitio" hint="También puedes arrastrarlo sobre la vista previa.">
        <Slider label="tamaño" value={it.size} min={0.05} max={0.6} onChange={v => set(x => ({ ...x, size: v }), k("size"))} fmt={v => `${Math.round(v * 100)}%`} />
        <Slider label="horizontal" value={it.x} min={0} max={1} onChange={v => set(x => ({ ...x, x: v }), k("x"))} fmt={v => `${Math.round(v * 100)}`} />
        <Slider label="vertical" value={it.y} min={0} max={1} onChange={v => set(x => ({ ...x, y: v }), k("y"))} fmt={v => `${Math.round(v * 100)}`} />
        <Slider label="giro" value={it.rot} min={-30} max={30} step={1} onChange={v => set(x => ({ ...x, rot: v }), k("rot"))} fmt={v => `${v}°`} />
      </Group>
      <Group title="color" hint="Sobre fondos claros o naranjas, mejor crema con sombra o con franja.">
        <Chips value={it.color} options={[{ id: "crema", label: "crema" }, { id: "senal", label: "naranja" }, { id: "noche", label: "oscuro" }]} onChange={color => set(x => ({ ...x, color }))} />
        <Chips value={it.band} options={[{ id: "no", label: "sin franja" }, { id: "senal", label: "franja naranja" }, { id: "crema", label: "franja crema" }]} onChange={band => set(x => ({ ...x, band }))} />
      </Group>
      <Group title="entrada"><Chips value={it.in} options={[{ id: "golpe", label: "golpe" }, { id: "caida", label: "cae de golpe" }, { id: "desliza", label: "desliza" }, { id: "desenfoque", label: "desenfoque" }, { id: "maquina", label: "máquina" }, { id: "corte", label: "corte" }]} onChange={v => set(x => ({ ...x, in: v }))} /></Group>
      <Group title="salida"><Chips value={it.out} options={[{ id: "fundido", label: "fundido" }, { id: "sube", label: "sube" }, { id: "rompe", label: "estalla" }, { id: "corte", label: "corte" }]} onChange={v => set(x => ({ ...x, out: v }))} /></Group>
      <Group title="karaoke" hint="Qué pasa con cada palabra cuando se canta (con la letra sincronizada, cae en su sitio).">
        <Chips<VPKaraoke> value={it.karaoke ?? "no"} options={[{ id: "no", label: "no" }, { id: "relleno", label: "se llena" }, { id: "borra", label: "se borra" }, { id: "aparece", label: "aparece" }, { id: "salta", label: "salta" }, { id: "subraya", label: "subraya" }]} onChange={v => set(x => ({ ...x, karaoke: v }))} />
      </Group>
      <Toggle checked={it.pulse} onChange={v => set(x => ({ ...x, pulse: v }))} label="late con el pulso" />
    </>
  );
}

function useLibrary() {
  const [items, setItems] = useState<MediaItem[]>([]);
  const refresh = useCallback(() => { library.list().then(setItems).catch(() => setItems([])); }, []);
  useEffect(refresh, [refresh]);
  return { items, refresh };
}
function UploadBtn({ onAdded, accept = "image/*,video/*,.gif" }: { onAdded: (it: MediaItem, url?: string) => void; accept?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState("");
  return (
    <label className={cx("inline-flex items-center justify-center gap-2 h-10 px-4 rounded-full border-[1.5px] border-dashed border-crema/40 cursor-pointer hover:border-crema text-sm", busy && "opacity-60 pointer-events-none")}>
      <Icon name="subir" size={15} />{busy || "subir a la biblioteca"}
      <input type="file" multiple accept={accept} className="sr-only" onChange={async e => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = "";
        for (const f of files) {
          setBusy(`subiendo ${f.name}…`);
          try { const r = await addShared(f); if (r.error) toast(r.error); onAdded(r.item, r.url); }
          catch { toast(`No se ha podido guardar ${f.name}.`, "error"); }
        }
        setBusy("");
      }} />
    </label>
  );
}
function Thumb({ item }: { item: MediaItem }) {
  const url = useMemo(() => URL.createObjectURL(item.blob), [item.blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return item.type.startsWith("video/") ? <video src={url} muted preload="metadata" className="block w-full aspect-video object-cover" /> : <img src={url} alt="" className="block w-full aspect-video object-cover" />;
}

/* Miniatura viva de un loop: quieta, y se mueve al pasar el ratón por encima. */
function LoopThumb({ id, p, tint, opt }: { id: string; p: VideoProject; tint: "senal" | "crema"; opt?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState(false);
  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const g = cv.getContext("2d")!;
    const t0 = performance.now();
    let raf = 0, tries = 0;
    const draw = (t: number) => drawLoop(g, cv.width, cv.height, t, id, { p, tint: tint === "crema" ? PAL.crema : PAL.senal, opt, image, clip: { id: "", start: 0, end: 4, src: { kind: "color", color: "" }, move: "fijo", dim: 0 } });
    if (hover) { const loop = () => { draw(1.2 + (performance.now() - t0) / 1000); raf = requestAnimationFrame(loop); }; loop(); }
    else { const still = () => { draw(1.9); if (++tries < 8) raf = window.setTimeout(still, 400) as unknown as number; }; still(); }
    return () => { cancelAnimationFrame(raf); clearTimeout(raf); };
  }, [id, p.bpm, tint, opt, hover]); // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={ref} width={192} height={108} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} className="block w-full aspect-video" />;
}

function LoopPicker({ it, set, p }: { it: VPClip; set: SetFn<VPClip>; p: VideoProject }) {
  const cur = it.src.kind === "gen" && it.src.id in LOOPS ? it.src.id : null;
  const [fam, setFam] = useState<LoopFamily>(cur ? LOOPS[cur].family : "tele");
  const tint = it.src.kind === "gen" ? it.src.tint : "senal";
  const opt = it.src.kind === "gen" ? it.src.opt : undefined;
  const loop = cur ? LOOPS[cur] : null;
  return (
    <Group title="loops de besta" hint={loop ? loop.hint : "Van al tempo de la canción (BPM del proyecto), haya pista o no. Pasa el ratón por encima para verlos moverse."}>
      <Chips value={fam} options={LOOP_FAMILIES} onChange={setFam} />
      <div className="grid grid-cols-2 gap-1.5">
        {Object.entries(LOOPS).filter(([, l]) => l.family === fam).map(([id, l]) => (
          <button key={id} type="button" onClick={() => set(x => ({ ...x, src: { kind: "gen", id, tint, ...(id === cur ? { opt } : {}) } }))}
            className={cx("rounded-lg overflow-hidden bg-tubo text-left", cur === id && "ring-2 ring-senal")}>
            <LoopThumb id={id} p={p} tint={tint} opt={id === cur ? opt : undefined} />
            <span className="block px-1.5 py-1 text-[11px] truncate">{l.name}</span>
          </button>
        ))}
      </div>
      {loop?.opt === "dibujo" && (
        <div className="grid grid-cols-6 gap-1">
          {BUILTIN_ICONS.map(b => (
            <button key={b.id} type="button" title={b.name} onClick={() => set(x => (x.src.kind === "gen" ? { ...x, src: { ...x.src, opt: b.id } } : x))}
              className={cx("aspect-square rounded-md bg-crema/90 p-1 grid place-items-center", (opt || "corazon-roto") === b.id && "ring-2 ring-senal")}>
              <img src={b.url} alt={b.name} className="max-w-full max-h-full object-contain" />
            </button>
          ))}
        </div>
      )}
      {loop?.opt === "texto" && (
        <input value={opt ?? ""} placeholder="BESTA" maxLength={40} onChange={e => set(x => (x.src.kind === "gen" ? { ...x, src: { ...x.src, opt: e.target.value } } : x), `${it.id}-opt`)}
          className="h-10 rounded-lg bg-tubo px-3 text-sm outline-none focus:ring-2 ring-senal" />
      )}
      {cur && <Chips value={tint} options={[{ id: "senal", label: "naranja" }, { id: "crema", label: "crema" }]} onChange={t => set(x => (x.src.kind === "gen" ? { ...x, src: { ...x.src, tint: t } } : x))} />}
    </Group>
  );
}

function ClipPanel({ it, set, p }: { it: VPClip; set: SetFn<VPClip>; p: VideoProject }) {
  const { items, refresh } = useLibrary();
  const tint = it.src.kind === "gen" ? it.src.tint : "senal";
  return (
    <>
      <Group title="cuándo"><Times start={it.start} end={it.end} set={(s, e) => set(x => ({ ...x, start: s, end: Math.max(s + 0.1, e) }), `${it.id}-t`)} /></Group>
      <Group title="movimiento de cámara">
        <Chips value={it.move} options={[{ id: "fijo", label: "fijo" }, { id: "acercar", label: "acercar" }, { id: "alejar", label: "alejar" }, { id: "deriva", label: "deriva" }, { id: "latido", label: "late al pulso" }]} onChange={move => set(x => ({ ...x, move }))} />
        <Slider label="oscurecer" value={it.dim} min={0} max={0.9} onChange={v => set(x => ({ ...x, dim: v }), `${it.id}-dim`)} fmt={v => `${Math.round(v * 100)}%`} />
      </Group>
      <LoopPicker it={it} set={set} p={p} />
      <Group title="vídeos de serie" hint="Bucles de 8 segundos hechos para besta.">
        <div className="grid grid-cols-2 gap-1.5">
          {SERIES_VIDEOS.map(v => {
            const id = `editor-${v.name}`;
            return (
              <button key={v.name} type="button" onClick={() => set(x => ({ ...x, src: { kind: "media", id, name: v.label, fit: "cover", url: `/video/editor/${v.name}.mp4` } }))}
                className={cx("rounded-lg overflow-hidden bg-tubo text-left", it.src.kind === "media" && it.src.id === id && "ring-2 ring-senal")}>
                <video src={`/video/editor/${v.name}.mp4`} muted loop playsInline preload="metadata" onPointerEnter={e => void e.currentTarget.play().catch(() => {})} onPointerLeave={e => e.currentTarget.pause()} className="block w-full aspect-video object-cover" />
                <span className="block px-1.5 py-1 text-[11px] truncate">{v.label}</span>
              </button>
            );
          })}
        </div>
      </Group>
      <Group title="fondos sencillos" hint="♪ = reaccionan a la pista.">
        <div className="grid grid-cols-3 gap-1.5">
          {GENERATED.filter(g => !(g.id in LOOPS)).map(g => (
            <button key={g.id} type="button" onClick={() => set(x => ({ ...x, src: { kind: "gen", id: g.id, tint } }))}
              className={cx("h-9 rounded-lg text-xs px-2", it.src.kind === "gen" && it.src.id === g.id ? "bg-crema text-noche font-semibold" : "bg-tubo hover:bg-tubo-alto")}>{g.name}{g.reacts ? " ♪" : ""}</button>
          ))}
        </div>
        {it.src.kind === "gen" && !(it.src.id in LOOPS) && <Chips value={tint} options={[{ id: "senal", label: "naranja" }, { id: "crema", label: "crema" }]} onChange={t => set(x => (x.src.kind === "gen" ? { ...x, src: { ...x.src, tint: t } } : x))} />}
      </Group>
      <Group title="muro CRT" hint="Lo que exportas en vídeo desde el muro aparece solo en «fotos, vídeos y GIF», aquí abajo, listo para usar de fondo.">
        <Link to="/media/muro" className="text-sm underline text-crema/70">abrir el muro CRT</Link>
      </Group>
      <Group title="color liso">
        <div className="flex gap-2">
          {["#0F0B08", "#F6E6CC", "#DB7E4E", "#FFFFFF"].map(c => (
            <button key={c} type="button" aria-label={c} onClick={() => set(x => ({ ...x, src: { kind: "color", color: c } }))} className={cx("size-9 rounded-lg border border-crema/30", it.src.kind === "color" && it.src.color === c && "ring-2 ring-senal")} style={{ background: c }} />
          ))}
        </div>
      </Group>
      <Group title="fotos, vídeos y GIF" hint={`Al subirlos se guardan en este ordenador y en la nube de la banda (hasta ${MAX_MB} MB por archivo): en otro ordenador se bajan solos.`}>
        <UploadBtn onAdded={(m, url) => { refresh(); set(x => ({ ...x, src: { kind: "media", id: m.id, name: m.name, fit: "cover", url } })); }} />
        <div className="grid grid-cols-3 gap-1.5">
          {items.map(m => (
            <button key={m.id} type="button" onClick={() => set(x => ({ ...x, src: { kind: "media", id: m.id, name: m.name, fit: "cover", url: cloudUrl(m.id) } }))}
              className={cx("rounded-lg overflow-hidden bg-tubo text-left", it.src.kind === "media" && it.src.id === m.id && "ring-2 ring-senal")}>
              <Thumb item={m} /><span className="block px-1.5 py-1 text-[11px] truncate">{m.name}</span>
            </button>
          ))}
        </div>
        {it.src.kind === "media" && <Chips value={it.src.fit} options={[{ id: "cover", label: "llenar" }, { id: "contain", label: "entero" }]} onChange={fit => set(x => (x.src.kind === "media" ? { ...x, src: { ...x.src, fit } } : x))} />}
      </Group>
    </>
  );
}

function IconPanel({ it, set }: { it: VPIcon; set: SetFn<VPIcon> }) {
  const { items, refresh } = useLibrary();
  const k = (n: string) => `${it.id}-${n}`;
  const groups = [...new Set(BUILTIN_ICONS.map(b => b.group))];
  return (
    <>
      <Group title="cuándo"><Times start={it.start} end={it.end} set={(s, e) => set(x => ({ ...x, start: s, end: Math.max(s + 0.1, e) }), k("t"))} /></Group>
      <Group title="animación"><Chips value={it.anim} options={[{ id: "aparece", label: "aparece" }, { id: "late", label: "late" }, { id: "rompe", label: "se rompe al final" }, { id: "gira", label: "gira" }]} onChange={anim => set(x => ({ ...x, anim }))} /></Group>
      <Group title="tamaño y sitio" hint="También puedes arrastrarlo sobre la vista previa.">
        <Slider label="tamaño" value={it.size} min={0.05} max={1} onChange={v => set(x => ({ ...x, size: v }), k("size"))} fmt={v => `${Math.round(v * 100)}%`} />
        <Slider label="horizontal" value={it.x} min={0} max={1} onChange={v => set(x => ({ ...x, x: v }), k("x"))} fmt={v => `${Math.round(v * 100)}`} />
        <Slider label="vertical" value={it.y} min={0} max={1} onChange={v => set(x => ({ ...x, y: v }), k("y"))} fmt={v => `${Math.round(v * 100)}`} />
        <Slider label="giro" value={it.rot} min={-45} max={45} step={1} onChange={v => set(x => ({ ...x, rot: v }), k("rot"))} fmt={v => `${v}°`} />
      </Group>
      {groups.map(gr => (
        <Group key={gr} title={`dibujos · ${gr}`}>
          <div className="grid grid-cols-4 gap-1.5">
            {BUILTIN_ICONS.filter(b => b.group === gr).map(b => (
              <button key={b.id} type="button" title={b.name} onClick={() => set(x => ({ ...x, src: { kind: "builtin", id: b.id } }))}
                className={cx("aspect-square rounded-lg bg-crema/90 p-1.5 grid place-items-center", it.src.kind === "builtin" && it.src.id === b.id && "ring-2 ring-senal")}>
                <img src={b.url} alt={b.name} className="max-w-full max-h-full object-contain" />
              </button>
            ))}
          </div>
        </Group>
      ))}
      <Group title="tus dibujos (PNG con fondo transparente)">
        <UploadBtn accept="image/*" onAdded={(m, url) => { refresh(); set(x => ({ ...x, src: { kind: "media", id: m.id, name: m.name, url } })); }} />
        <div className="grid grid-cols-4 gap-1.5">
          {items.filter(m => m.type.startsWith("image/")).map(m => (
            <button key={m.id} type="button" title={m.name} onClick={() => set(x => ({ ...x, src: { kind: "media", id: m.id, name: m.name, url: cloudUrl(m.id) } }))}
              className={cx("rounded-lg overflow-hidden bg-crema/90", it.src.kind === "media" && it.src.id === m.id && "ring-2 ring-senal")}><Thumb item={m} /></button>
          ))}
        </div>
      </Group>
    </>
  );
}

function MarkPanel({ it, set }: { it: VPMark; set: SetFn<VPMark> }) {
  return (
    <>
      <Group title="momento" hint="Negro: la pantalla se apaga (los textos y dibujos siguen encima). Flash: destello. Temblor: tiembla todo.">
        <Chips value={it.kind} options={[{ id: "negro", label: "a negro" }, { id: "flash", label: "flash" }, { id: "temblor", label: "temblor" }]} onChange={kind => set(x => ({ ...x, kind }))} />
      </Group>
      <Group title="cuándo y cuánto">
        <Slider label="empieza" value={it.t} min={0} max={Math.max(it.t + 10, 1)} step={0.01} onChange={v => set(x => ({ ...x, t: v }), `${it.id}-t`)} fmt={clock} />
        <Slider label="dura" value={it.dur} min={0.05} max={16} step={0.05} onChange={v => set(x => ({ ...x, dur: v }), `${it.id}-d`)} fmt={v => `${v.toFixed(2)} s`} />
      </Group>
    </>
  );
}

const FORMATS = [
  { w: 1920, h: 1080, label: "1920×1080 · 16:9" }, { w: 3840, h: 2160, label: "4K" }, { w: 1280, h: 720, label: "1280×720" },
  { w: 1920, h: 960, label: "1920×960 · 2:1 (pantalla 8×4 m)" }, { w: 1080, h: 1920, label: "vertical" },
];

const STEPS: { id: Step; label: string }[] = [
  { id: "comprimir", label: "comprimiendo la pista" }, { id: "subir", label: "subiéndola a la nube de la banda" }, { id: "tempo", label: "sacando el tempo" },
  { id: "modelo", label: "preparando el oído (la primera vez baja el modelo de voz)" }, { id: "escuchar", label: "escuchando la voz" }, { id: "colocar", label: "colocando la letra y el vídeo" },
];
function SyncModal({ s, onCancel }: { s: { step: Step; progress: number }; onCancel: () => void }) {
  const at = STEPS.findIndex(x => x.id === s.step);
  return (
    <div className="fixed inset-0 bg-noche/90 grid place-items-center z-50">
      <div className="w-[min(500px,92vw)] rounded-[20px] bg-tubo p-6 flex flex-col gap-3">
        <p className="text-lg font-bold">Sincronizando con la pista</p>
        <ol className="flex flex-col gap-1.5">
          {STEPS.map((x, i) => (
            <li key={x.id} className={cx("text-sm flex items-center gap-2", i < at ? "text-crema/50" : i === at ? "text-crema font-semibold" : "text-crema/35")}>
              <span className="w-4 font-mono">{i < at ? "✓" : i === at ? "›" : "·"}</span>{x.label}
              {i === at && s.progress > 0 && s.progress < 1 && <span className="font-mono text-xs text-senal-suave">{Math.round(s.progress * 100)} %</span>}
            </li>
          ))}
        </ol>
        <div className="h-2 rounded-full bg-crema/10 overflow-hidden"><div className="h-full bg-senal transition-all" style={{ width: `${Math.round(((Math.max(0, at) + s.progress) / STEPS.length) * 100)}%` }} /></div>
        <p className="text-xs text-crema/60">Puede tardar un par de minutos (lo que más, escuchar la voz). No cierres la pestaña.</p>
        <Button variant="ghost" onClick={onCancel}>cancelar</Button>
      </div>
    </div>
  );
}

const LYRIC_STYLES: { id: VPLyricStyle; label: string }[] = [
  { id: "dinamica", label: "dinámica" }, { id: "relleno", label: "karaoke: se llena" }, { id: "borra", label: "karaoke: se borra" },
  { id: "aparece", label: "karaoke: aparece" }, { id: "salta", label: "karaoke: salta" }, { id: "subraya", label: "karaoke: subraya" },
];
function ProjectPanel({ p, change, song, generate, resync, hasTrack, model, setModel }: {
  p: VideoProject; change: (fn: (v: VideoProject) => VideoProject, key?: string) => void; song: Song; generate: () => void;
  resync: () => void; hasTrack: boolean; model: keyof typeof MODELS; setModel: (m: keyof typeof MODELS) => void;
}) {
  const synced = !!song.lyricSync?.lines.some(l => l.t != null);
  const a = p.autoSync;
  return (
    <>
      <div className="rounded-[16px] bg-tubo p-4 flex flex-col gap-2">
        <p className="font-semibold">Cómo funciona</p>
        <p className="text-sm text-crema/70">Pulsa un bloque de la línea de tiempo para retocarlo aquí. Arrástralo para moverlo y tira del borde derecho para alargarlo. Los textos y dibujos también se arrastran sobre la vista previa.</p>
        <p className="text-xs text-crema/55">Espacio: reproducir · ⌘Z: deshacer · ⌘D: duplicar · ←/→: compás · Supr: borrar</p>
      </div>
      <Group title="sincronización automática" hint="Al cargar la pista se hace solo: se comprime y se sube a la nube, se saca el tempo, se escucha la voz (Whisper, de código abierto, dentro del navegador: nada sale de aquí) y se coloca la letra de ensayos palabra a palabra. Luego se recoloca todo el vídeo y se rehace la letra (⌘Z lo deshace).">
        {a && <p className="text-sm">Última: <b>{a.bpm} BPM</b>{a.words ? <> · <b>{Math.round((a.found / a.words) * 100)} %</b> de la letra oída</> : null} · {new Date(a.at).toLocaleDateString("es")}</p>}
        <Chips value={model} options={(Object.keys(MODELS) as (keyof typeof MODELS)[]).map(k => ({ id: k, label: k === "rapido" ? "oído rápido" : "oído preciso" }))} onChange={setModel} />
        <p className="text-xs text-crema/55">{MODELS[model].label}</p>
        <Button variant="ghost" onClick={resync} disabled={!hasTrack}>{hasTrack ? "sincronizar otra vez con la pista" : "carga la pista arriba para sincronizar"}</Button>
        <Link to={`/media/letra/${song.id}`} className="text-sm underline text-crema/70">corregir a mano alguna línea (estudio de sincronía)</Link>
      </Group>
      <Group title="letra" hint={synced ? "La letra está sincronizada: cae donde se canta." : "La letra aún no está sincronizada: se reparte por compases según el tempo."}>
        <p className="text-xs text-crema/55">Estilo</p>
        <Chips value={p.lyricStyle ?? "dinamica"} options={LYRIC_STYLES} onChange={v => change(x => ({ ...x, lyricStyle: v }))} />
        <p className="text-xs text-crema/55">Tipografía</p>
        <Chips value={p.lyricFont ?? "mezcla"} options={[{ id: "mezcla" as const, label: "mezcla" }, ...(Object.keys(FONTS) as VPFont[]).map(f => ({ id: f, label: FONTS[f].label }))]} onChange={v => change(x => ({ ...x, lyricFont: v }))} />
        <Button variant="primary" onClick={generate}>generar la letra</Button>
        <p className="text-xs text-crema/55">Los textos se apartan solos para no pisarse: si dos coinciden, el segundo se mueve o se encoge.</p>
      </Group>
      <Sprinkle p={p} change={change} song={song} />
      <ImportExport p={p} change={change} song={song} />
      <Group title="tempo" hint="Marca los compases de la línea de tiempo y hace latir lo que tenga «late con el pulso».">
        <Slider label="BPM" value={p.bpm} min={60} max={200} step={1} onChange={v => change(x => ({ ...x, bpm: v }), "bpm")} fmt={v => `${v}`} />
        <Slider label="primer pulso" value={p.offsetSec} min={0} max={4} step={0.01} onChange={v => change(x => ({ ...x, offsetSec: v }), "off")} fmt={v => `${v.toFixed(2)} s`} />
        <Slider label="duración" value={p.durationSec} min={10} max={600} step={1} onChange={v => change(x => ({ ...x, durationSec: v }), "dur")} fmt={clock} />
      </Group>
      <Group title="textura de época">
        <Toggle checked={p.overlay.grain} onChange={v => change(x => ({ ...x, overlay: { ...x.overlay, grain: v } }))} label="grano" />
        <Toggle checked={p.overlay.scan} onChange={v => change(x => ({ ...x, overlay: { ...x.overlay, scan: v } }))} label="líneas de tele" />
        <Toggle checked={p.overlay.vignette} onChange={v => change(x => ({ ...x, overlay: { ...x.overlay, vignette: v } }))} label="bordes oscuros" />
      </Group>
      <Group title="tamaño del vídeo" hint="Pide al técnico de cada sala la resolución exacta de la pantalla.">
        <div className="flex flex-col gap-1.5">
          {FORMATS.map(f => (
            <button key={f.label} type="button" onClick={() => change(x => ({ ...x, width: f.w, height: f.h }))}
              className={cx("h-9 px-3 rounded-xl text-left text-sm", p.width === f.w && p.height === f.h ? "bg-crema text-noche font-semibold" : "bg-tubo hover:bg-tubo-alto")}>{f.label}</button>
          ))}
        </div>
        <Chips value={String(p.fps)} options={["25", "30", "50", "60"].map(x => ({ id: x, label: `${x} fps` }))} onChange={x => change(v => ({ ...v, fps: Number(x) }))} />
      </Group>
    </>
  );
}

/* Salpicar dibujos de serie por los estribillos. */
function Sprinkle({ p, change, song }: { p: VideoProject; change: (fn: (v: VideoProject) => VideoProject, key?: string) => void; song: Song }) {
  const toast = useToast();
  const [pick, setPick] = useState<string[]>(["corazon-roto", "estrella-1", "estrella-2", "estrella-3"]);
  const small = BUILTIN_ICONS.filter(b => !b.id.startsWith("nmso-") && b.id !== "qbm-madrid");
  return (
    <Group title="salpicar dibujos" hint="Pone uno en una esquina o abajo en cada línea de los estribillos, latiendo. Sustituye los dibujos de serie que hubiera; los tuyos no se tocan.">
      <div className="grid grid-cols-4 gap-1.5">
        {small.map(b => {
          const on = pick.includes(b.id);
          return (
            <button key={b.id} type="button" title={b.name} aria-pressed={on} onClick={() => setPick(xs => (on ? xs.filter(x => x !== b.id) : [...xs, b.id]))}
              className={cx("aspect-square rounded-lg bg-crema/90 p-1.5 grid place-items-center", on ? "ring-2 ring-senal" : "opacity-50")}>
              <img src={b.url} alt={b.name} className="max-w-full max-h-full object-contain" />
            </button>
          );
        })}
      </div>
      <Button variant="ghost" disabled={!pick.length} onClick={() => {
        const icons = generateIcons(song, p, pick, Math.floor(Math.random() * 1e9));
        if (!icons.length) { toast("No hay letra para saber dónde van los estribillos.", "error"); return; }
        change(v => ({ ...v, icons: [...v.icons.filter(i => i.src.kind !== "builtin"), ...icons] }));
        toast(`${icons.length} dibujos colocados.`);
      }}>salpicar</Button>
    </Group>
  );
}

/* Importar y exportar el proyecto entero en JSON: para montar una canción
   fuera y cargarla, o copiar un montaje de una canción a otra. */
function ImportExport({ p, change, song }: { p: VideoProject; change: (fn: (v: VideoProject) => VideoProject, key?: string) => void; song: Song }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const doImport = (raw: string) => {
    let v: VideoProject;
    try { v = JSON.parse(raw); } catch { toast("Eso no es un proyecto válido (JSON).", "error"); return; }
    if (!v || typeof v !== "object" || !Array.isArray(v.clips) || !Array.isArray(v.texts)) { toast("Al proyecto le faltan las pistas de fondos o de letra.", "error"); return; }
    change(() => normalize({ ...p, ...v }));
    setOpen(false); setText("");
    toast(`Proyecto cargado: ${v.clips.length} fondos, ${v.texts.length} textos, ${(v.icons ?? []).length} dibujos.`);
  };
  const doExport = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(p, null, 2)], { type: "application/json" }));
    a.download = `besta-editor-${song.title.toLowerCase().replace(/[^a-z0-9áéíóúñü]+/gi, "-")}.json`;
    document.body.appendChild(a); a.click(); a.remove();
  };
  return (
    <Group title="proyecto" hint="Para cargar un montaje preparado fuera o copiar el de otra canción. Importar sustituye todo (se puede deshacer).">
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" onClick={() => setOpen(o => !o)}>importar proyecto</Button>
        <Button size="sm" variant="ghost" onClick={doExport}>exportar proyecto</Button>
      </div>
      {open && (
        <div className="flex flex-col gap-2">
          <textarea value={text} onChange={e => setText(e.target.value)} rows={6} placeholder="pega aquí el proyecto (JSON)" aria-label="proyecto en JSON"
            className="rounded-xl bg-tubo border-[1.5px] border-crema/20 p-3 font-mono text-xs" />
          <div className="flex gap-2 items-center">
            <Button size="sm" variant="primary" disabled={!text.trim()} onClick={() => doImport(text)}>cargar</Button>
            <label className="text-sm underline cursor-pointer text-crema/70">o elegir archivo
              <input type="file" accept="application/json,.json" className="sr-only" onChange={async e => { const f = e.target.files?.[0]; if (f) doImport(await f.text()); e.target.value = ""; }} />
            </label>
          </div>
        </div>
      )}
    </Group>
  );
}

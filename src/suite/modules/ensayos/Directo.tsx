/* Modo directo: pantalla negra para el atril. Una canción cada vez,
   letra enorme y acordes en naranja. Tres formas de pasar:
     · toques    → una sección cada vez y pasas tú (lados, pedal o pasapáginas).
                   «grabar tiempos» apunta cuánto dura cada sección al pasarla.
     · tiempo    → una sección cada vez y pasa sola: cada una dura lo suyo.
                   Cada canción espera a un toque para arrancar.
     · prompter  → la canción entera subiendo sola, al ritmo de los tiempos de
                   cada sección. Tocar la letra arranca o para.
   Los tiempos son de la canción (sectionSecs, de toda la banda) o se estiman
   con su duración o su BPM. La pantalla no se apaga. */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { useCollection } from "@/data/hooks";
import type { ID, Song } from "@/data/types";
import { useToast } from "@/components/ui";
import { cx } from "@/lib/format";
import { sectionTimes, setlistItems, sx, updateSong, type SecTime } from "./extra";
import { displayKey, mmss, shownSections, usePase, usePref, useTranspose, useView, useWakeLock } from "./lib";
import { Icon, Punto } from "@/components/ui/icons";

const MIN = 0.5, MAX = 2;
const RATE_MIN = 0.5, RATE_MAX = 2;
const ANCHOR = 0.33; // línea de lectura: el tercio superior de la pantalla

export type DirectoModo = "toques" | "tiempo" | "prompter";
const MODOS: { value: DirectoModo; label: string; title: string }[] = [
  { value: "toques", label: "toques", title: "una sección cada vez, pasas tú" },
  { value: "tiempo", label: "tiempo", title: "una sección cada vez, pasa sola según lo que dura cada una" },
  { value: "prompter", label: "prompter", title: "la canción entera subiendo sola, como un teleprompter" },
];

/* El escenario es siempre oscuro, aunque la suite esté en claro:
   se fijan aquí los colores del tema oscuro para todo lo de dentro. */
const STAGE = {
  "--color-noche": "#0F0B08", "--color-tubo": "#1C1510", "--color-crema": "#F6E6CC",
  "--color-senal": "#DB7E4E", "--color-senal-suave": "#E79A72", colorScheme: "dark",
} as CSSProperties;

/* ---------- prompter: tiempo ↔ posición ----------
   Cada sección llega a la línea de lectura cuando le toca y se va
   desplazando hasta que entra la siguiente. */
interface PMap { tops: number[]; endTop: number; starts: number[]; durs: number[]; total: number }

function buildMap(el: HTMLElement, secEls: (HTMLElement | null)[], times: SecTime[]): PMap {
  const anchor = el.clientHeight * ANCHOR;
  const max = Math.max(0, el.scrollHeight - el.clientHeight);
  const clamp = (y: number) => Math.min(max, Math.max(0, y));
  const tops: number[] = [];
  let endTop = max;
  for (let i = 0; i < secEls.length; i++) {
    const n = secEls[i];
    tops.push(n ? clamp(n.offsetTop - anchor) : (tops[i - 1] ?? 0));
    if (n) endTop = clamp(n.offsetTop + n.offsetHeight - anchor);
  }
  const durs = tops.map((_, i) => Math.max(1, times[i]?.secs ?? 10));
  const starts: number[] = [];
  let acc = 0;
  for (const d of durs) { starts.push(acc); acc += d; }
  return { tops, endTop, starts, durs, total: acc };
}

function secAt(m: PMap, t: number) {
  let i = 0;
  while (i + 1 < m.starts.length && t >= m.starts[i + 1]) i++;
  return i;
}

function posAt(m: PMap, t: number) {
  if (!m.tops.length) return 0;
  const i = secAt(m, t);
  const next = i + 1 < m.tops.length ? m.tops[i + 1] : m.endTop;
  const f = Math.min(1, Math.max(0, (t - m.starts[i]) / m.durs[i]));
  return m.tops[i] + (next - m.tops[i]) * f;
}

function timeAt(m: PMap, y: number) {
  if (!m.tops.length) return 0;
  let i = 0;
  while (i + 1 < m.tops.length && y >= m.tops[i + 1]) i++;
  // Secciones que caben a la vez arriba del todo comparten posición: la primera manda.
  const next = i + 1 < m.tops.length ? m.tops[i + 1] : m.endTop;
  const span = next - m.tops[i];
  const f = span > 0 ? Math.min(1, Math.max(0, (y - m.tops[i]) / span)) : 0;
  return m.starts[i] + m.durs[i] * f;
}

export function Directo() {
  const { setlistId, songId } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const { data: setlists, loading: l1 } = useCollection("setlists");
  const { data: songs, loading: l2 } = useCollection("songs");
  const { data: members } = useCollection("members");
  const { me, viewAs, mode, latin } = useView();
  const viewer = members.find(m => m.id === viewAs) ?? me;

  const sl = setlistId ? setlists.find(s => s.id === setlistId) : undefined;
  const list = useMemo(
    () => (sl ? sl.songIds : songId ? [songId] : []).map(id => songs.find(s => s.id === id)).filter((s): s is Song => !!s),
    [sl, songId, songs],
  );
  const idx = Math.min(Math.max(0, Number(params.get("n")) || 0), Math.max(0, list.length - 1));
  const song = list[idx];
  const next = list[idx + 1];

  /* Lo que el setlist dice alrededor de esta canción: bloque que abre, su nota y los momentos que vienen después. */
  const around = useMemo(() => {
    const items = sl ? setlistItems(sl) : [];
    let k = -1, block = "", notes = "";
    const moments: string[] = [];
    let pendingBlock = "";
    for (const it of items) {
      if (it.type === "bloque") { pendingBlock = it.title; if (k === idx) break; continue; }
      if (it.type === "momento") { if (k === idx) moments.push(it.title || "momento"); continue; }
      if (k === idx) break;
      k++;
      if (k === idx) { block = pendingBlock; notes = it.notes ?? ""; }
      pendingBlock = "";
    }
    return { block, notes, moments };
  }, [sl, idx]);
  const go = useCallback((d: number) => {
    const n = idx + d;
    if (n < 0 || n >= list.length) return;
    setParams(p => { p.set("n", String(n)); return p; }, { replace: true });
  }, [idx, list.length, setParams]);

  const exit = () => nav(setlistId ? `/ensayos/setlists/${setlistId}` : `/ensayos/${songId ?? ""}`);

  const [scale, setScale] = usePref<number>("besta:ensayos:directo-escala", typeof window !== "undefined" && window.innerWidth < 700 ? 0.65 : 1);
  const [semis] = useTranspose(song?.id);
  // Quien ya usaba «por estrofas» entra en toques; «continuo» es el prompter.
  const [pase] = usePase();
  const [modo, setModoPref] = usePref<DirectoModo>("besta:ensayos:directo-modo", pase === "estrofas" ? "toques" : "prompter");
  const estrofas = modo !== "prompter";
  const [rate, setRate] = usePref<number>("besta:ensayos:directo-tempo", 1);
  const [auto, setAuto] = useState(false);
  const [sec, setSec] = useState(0);
  const toLast = useRef(false); // al volver atrás desde la 1ª estrofa, se entra por la última
  const [cur, setCur] = useState(0);
  const [frac, setFrac] = useState(0);
  const [clock, setClock] = useState(0);     // prompter: segundos dentro de la canción
  const [secFrac, setSecFrac] = useState(0); // tiempo: cuánto va de la sección
  const scroller = useRef<HTMLDivElement>(null);
  const lineEls = useRef<(HTMLDivElement | null)[]>([]);
  const secEls = useRef<(HTMLElement | null)[]>([]);
  const tRef = useRef(0);        // prompter: reloj mientras corre
  const progTop = useRef(-1);    // último scrollTop puesto por el prompter (para notar el dedo)
  const elapsed = useRef(0);     // tiempo: segundos consumidos de la sección
  const shownAt = useRef(0);     // grabar: cuándo apareció la sección

  useWakeLock(true);

  const times = useMemo(() => (song ? sectionTimes(song) : []), [song]);
  const timesRef = useRef(times);
  timesRef.current = times;
  const songTotal = times.reduce((a, t) => a + t.secs, 0);

  /* ---------- grabar tiempos (toques) ---------- */
  const [rec, setRec] = useState(false);
  const pending = useRef<Record<ID, Record<ID, number>>>({});
  const songsRef = useRef(songs);
  songsRef.current = songs;
  const flush = useCallback(async () => {
    const p = pending.current;
    pending.current = {};
    const names: string[] = [];
    for (const [sid, map] of Object.entries(p)) {
      const s = songsRef.current.find(x => x.id === sid);
      if (!s) continue;
      try {
        await updateSong(sid, { sectionSecs: { ...(sx(s).sectionSecs ?? {}), ...map } });
        names.push(s.title);
      } catch {
        toast(`No se han podido guardar los tiempos de «${s.title}»`, "error");
      }
    }
    if (names.length) toast(`Tiempos guardados · ${names.join(", ")}`, "ok");
  }, [toast]);
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => { void flushRef.current(); }, []);   // al salir del directo

  const setModo = (m: DirectoModo) => {
    setAuto(false);
    if (rec) { setRec(false); void flush(); }
    setModoPref(m);
  };

  /* Canción nueva: arriba del todo y parado (cada canción arranca con un toque). */
  useEffect(() => {
    setAuto(false); setCur(0); setFrac(0); setClock(0);
    setSec(toLast.current ? Number.MAX_SAFE_INTEGER : 0);
    toLast.current = false;
    tRef.current = 0;
    scroller.current?.scrollTo({ top: 0 });
    void flushRef.current();   // lo grabado de la anterior
  }, [song?.id]);

  /* Una sección cada vez (toques y tiempo); al acabar la canción, la siguiente. */
  const nSecs = song ? Math.max(1, shownSections(song, mode, viewer.id, 0, false).length) : 1;
  const secIdx = Math.min(sec, nSecs - 1);

  useEffect(() => {
    elapsed.current = 0;
    setSecFrac(0);
    shownAt.current = performance.now();
  }, [secIdx, song?.id, modo]);

  const step = useCallback((d: number) => {
    if (rec && d > 0 && song) {
      const s = Math.round((performance.now() - shownAt.current) / 1000);
      const secId = song.sections[secIdx]?.id;
      if (secId && s >= 2 && s <= 600) (pending.current[song.id] ??= {})[secId] = s;
    }
    const n = secIdx + d;
    if (n >= 0 && n < nSecs) { setSec(n); return; }
    if (d < 0 && idx > 0) toLast.current = true;
    if (d > 0 && idx >= list.length - 1) { setAuto(false); void flush(); return; }
    go(d);
  }, [rec, song, secIdx, nSecs, idx, list.length, go, flush]);

  /* Tiempo: cada sección dura lo suyo (al tempo elegido) y pasa sola. */
  useEffect(() => {
    if (!auto || modo !== "tiempo") return;
    const dur = timesRef.current[secIdx]?.secs ?? 10;
    let last = performance.now();
    let ui = 0;
    let raf = requestAnimationFrame(function tick(t) {
      elapsed.current += ((t - last) / 1000) * rate;
      last = t;
      if (elapsed.current >= dur) { step(1); return; }
      if (t - ui > 100) { ui = t; setSecFrac(elapsed.current / dur); }
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [auto, modo, secIdx, song?.id, rate, step]);

  /* Grabando: un segundero para ver cuánto va. */
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setTick(x => x + 1), 500);
    return () => clearInterval(t);
  }, [rec]);

  const map = useCallback(() => {
    const el = scroller.current;
    return el ? buildMap(el, secEls.current, timesRef.current) : null;
  }, []);

  /* Prompter: línea actual (la que cruza la línea de lectura) y reloj. */
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    // Si se mueve con el dedo mientras corre, se para ahí.
    if (auto && Math.abs(el.scrollTop - progTop.current) > 4) setAuto(false);
    const max = el.scrollHeight - el.clientHeight;
    setFrac(max > 0 ? el.scrollTop / max : 0);
    const anchor = el.scrollTop + el.clientHeight * ANCHOR;
    let c = 0;
    lineEls.current.forEach((n, i) => { if (n && n.offsetTop <= anchor) c = i; });
    setCur(el.scrollTop <= 2 ? 0 : c);
    if (!auto) { const m = map(); if (m) setClock(timeAt(m, el.scrollTop)); }
  }, [auto, map]);

  /* Prompter en marcha: arranca desde donde esté la letra. */
  useEffect(() => {
    const el = scroller.current;
    if (!auto || estrofas || !el) return;
    const m0 = map();
    if (!m0 || !m0.tops.length) { setAuto(false); return; }
    tRef.current = timeAt(m0, el.scrollTop);
    if (tRef.current >= m0.total - 0.05) tRef.current = 0;   // estaba al final: desde el principio
    let last = performance.now();
    let ui = 0;
    let raf = requestAnimationFrame(function tick(t) {
      tRef.current += ((t - last) / 1000) * rate;
      last = t;
      const m = map();
      if (!m) return;
      const y = posAt(m, tRef.current);
      progTop.current = y;
      el.scrollTop = y;
      progTop.current = el.scrollTop;   // el navegador redondea
      if (t - ui > 250) { ui = t; setClock(tRef.current); }
      if (tRef.current >= m.total) { setClock(m.total); setAuto(false); return; }
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [auto, estrofas, rate, scale, song?.id, map]);

  /* Prompter: saltar a la sección anterior / siguiente (pasapáginas). */
  const jump = useCallback((d: number) => {
    const el = scroller.current;
    const m = map();
    if (!el || !m || !m.tops.length) return;
    const t = auto ? tRef.current : timeAt(m, el.scrollTop);
    const i = secAt(m, t);
    let nt: number;
    if (d > 0) {
      if (i + 1 >= m.starts.length) { go(1); return; }
      nt = m.starts[i + 1];
    } else if (t - m.starts[i] > 2) nt = m.starts[i];   // ya metido: al principio de la sección
    else if (i > 0) nt = m.starts[i - 1];
    else { go(-1); return; }
    tRef.current = nt;
    const y = posAt(m, nt);
    progTop.current = y;
    el.scrollTop = y;
    progTop.current = el.scrollTop;
    setClock(nt);
  }, [auto, map, go]);

  /* Teclado y pasapáginas. */
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName) && e.key === " ") return;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (estrofas) {
        if (e.key === " " && modo === "tiempo") { e.preventDefault(); setAuto(a => !a); }
        else if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(e.key)) { e.preventDefault(); step(1); }
        else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) { e.preventDefault(); step(-1); }
        return;
      }
      const el = scroller.current;
      switch (e.key) {
        case "ArrowRight": e.preventDefault(); go(1); break;
        case "ArrowLeft": e.preventDefault(); go(-1); break;
        case " ": case "Enter": e.preventDefault(); setAuto(a => !a); break;
        case "PageDown": e.preventDefault(); jump(1); break;
        case "PageUp": e.preventDefault(); jump(-1); break;
        case "ArrowDown": e.preventDefault(); setAuto(false); el?.scrollBy({ top: 120, behavior: "smooth" }); break;
        case "ArrowUp": e.preventDefault(); setAuto(false); el?.scrollBy({ top: -120, behavior: "smooth" }); break;
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [go, step, jump, estrofas, modo]);

  if (l1 || l2) return <div className="fixed inset-0 bg-black" style={STAGE} />;
  if (!song) return (
    <div style={STAGE} className="fixed inset-0 z-40 bg-black text-crema grid place-items-center p-6 text-center">
      <div className="flex flex-col gap-4 items-center">
        <p className="text-2xl font-semibold">{sl ? "Este setlist está vacío" : "No hay nada que tocar"}</p>
        <button type="button" onClick={exit} className="h-12 px-6 rounded-full bg-senal text-noche font-semibold">volver</button>
      </div>
    </div>
  );

  const sections = shownSections(song, mode, viewer.id, semis, latin);
  const note = song.instrumentNotes[viewer.id];
  const cur$ = sections[secIdx];
  const nextSec = sections[secIdx + 1];
  const secTime = times[secIdx];
  const progress = list.length ? (idx + (estrofas ? (secIdx + 1) / sections.length : frac)) / list.length : 0;
  const fs = (px: number) => Math.round(px * scale);
  const waiting = modo === "tiempo" && !auto;   // tiempo en pausa: el toque arranca
  const recSecs = rec ? Math.floor((performance.now() - shownAt.current) / 1000) : 0;
  let li = -1;
  lineEls.current = [];
  secEls.current = [];

  const status = estrofas
    ? `estrofa ${secIdx + 1} / ${sections.length}${modo === "tiempo" && secTime ? ` · ${secTime.estimated ? "~" : ""}${Math.max(0, Math.ceil((secTime.secs * (1 - secFrac)) / rate))}s` : ""}${rec ? ` · ${recSecs}s` : ""}`
    : `${mmss(clock / rate)} / ${mmss(songTotal / rate)}`;

  return (
    <div style={STAGE} className="fixed inset-0 z-40 bg-black text-crema flex flex-col select-none">
      <div className="h-1 bg-crema/12" role="progressbar" aria-label="Avance del setlist" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full bg-senal transition-[width]" style={{ width: `${progress * 100}%` }} />
      </div>

      <header className="flex justify-between items-center gap-x-3 gap-y-2 flex-wrap px-3 md:px-7 py-2 md:py-3 font-mono text-[13px] md:text-[15px]">
        <span className="flex items-center gap-2 min-w-0">
          <button type="button" onClick={exit} aria-label="Salir del modo directo" className="size-11 shrink-0 rounded-full grid place-items-center text-crema/70 hover:bg-crema/10"><Icon name="x" size={18} /></button>
          <span className="truncate text-crema/70">{list.length > 1 ? `${idx + 1} / ${list.length}` : "canción suelta"}{sl ? ` · ${sl.name.toUpperCase()}` : ""}</span>
        </span>
        <span className="hidden sm:flex gap-4 md:gap-5 shrink-0">
          <span>{displayKey(song.key, semis, latin)}</span>
          {song.bpm ? <span>{song.bpm} BPM</span> : null}
          <span className={auto || rec ? "text-senal" : "text-crema/60"}>{(auto || rec) && <><Punto className="mr-1.5" />{rec ? "grabando " : "auto "}</>}{status}</span>
        </span>
        <span role="group" aria-label="cómo se pasa" className="flex shrink-0 rounded-full border border-crema/25 overflow-hidden max-sm:order-last max-sm:w-full">
          {MODOS.map(m => (
            <button key={m.value} type="button" aria-pressed={modo === m.value} title={m.title} onClick={() => setModo(m.value)}
              className={cx("h-10 px-3 md:px-4 text-[12px] md:text-[13px] max-sm:flex-1 transition", modo === m.value ? "bg-crema text-noche" : "text-crema/75 hover:text-crema")}>
              {m.label}
            </button>
          ))}
        </span>
      </header>

      {/* tiempo: lo que lleva la sección */}
      {modo === "tiempo" && (
        <div className="h-[3px] bg-crema/10" aria-hidden="true">
          <div className={cx("h-full bg-senal origin-left", !auto && "opacity-50")} style={{ transform: `scaleX(${Math.min(1, secFrac)})` }} />
        </div>
      )}

      <div className="relative flex-1 flex min-h-0">
        {/* prompter: la línea de lectura, a la altura que manda el reloj */}
        {!estrofas && <div aria-hidden="true" className={cx("absolute left-0 w-3 h-1 rounded-r-full pointer-events-none z-10", auto ? "bg-senal" : "bg-senal/40")} style={{ top: `${ANCHOR * 100}%` }} />}
        <button type="button" aria-label={estrofas ? "Estrofa anterior" : "Canción anterior"} onClick={() => estrofas ? step(-1) : go(-1)} disabled={idx === 0 && (!estrofas || secIdx === 0)}
          className="w-12 md:w-[72px] shrink-0 text-[28px] text-crema/25 hover:text-crema/60 disabled:opacity-0">‹</button>

        {estrofas ? (
          /* Tocar el tercio izquierdo vuelve; el resto avanza (como el pedal).
             En «tiempo» parado, el toque arranca el reloj en vez de pasar. */
          <div onClick={e => {
            const r = e.currentTarget.getBoundingClientRect();
            const back = e.clientX - r.left < r.width / 3;
            if (!back && waiting) { setAuto(true); return; }
            step(back ? -1 : 1);
          }}
            className="flex-1 min-w-0 overflow-y-auto no-scrollbar flex flex-col justify-center py-6 cursor-pointer" aria-live="polite">
            {secIdx === 0 && <>
              {around.block && <p className="font-mono uppercase tracking-[.16em] text-senal mb-2" style={{ fontSize: Math.max(12, fs(15)) }}>{around.block}</p>}
              <p className="font-extrabold tracking-[-.02em] text-crema/50 mb-4" style={{ fontSize: fs(24) }}>{song.title}</p>
              {around.notes && <p className="text-crema/75 mb-4" style={{ fontSize: fs(20) }}><Icon name="flecha" size={16} className="inline align-[-2px] mr-1.5" />{around.notes}</p>}
            </>}
            {cur$ && (
              <section className="flex flex-col" style={{ gap: fs(16) }}>
                <h2 className="font-mono tracking-[.14em] uppercase text-senal" style={{ fontSize: Math.max(13, fs(16)) }}>
                  {cur$.sec.name}{cur$.sec.note && mode !== "limpio" && <span className="ml-3 normal-case tracking-normal text-crema/55">{cur$.sec.note}</span>}
                </h2>
                {cur$.lines.length === 0 && <p className="text-crema/60 italic" style={{ fontSize: fs(40) }}>{cur$.sec.name.toLowerCase()}</p>}
                {cur$.lines.map((l, i) => (
                  <div key={i} className="flex flex-col gap-1">
                    {l.chords && <span className="font-mono text-senal whitespace-pre-wrap" style={{ fontSize: fs(30) }}>{l.chords}</span>}
                    {l.lyric && <span className="leading-[1.12] font-semibold tracking-[-.01em] whitespace-pre-wrap" style={{ fontSize: fs(50) }}>{l.lyric}</span>}
                  </div>
                ))}
              </section>
            )}
            {waiting && <p className="mt-6 font-mono text-crema/55" style={{ fontSize: Math.max(12, fs(15)) }}>toca para arrancar · cada sección pasa sola</p>}
          </div>
        ) : (
        <div ref={scroller} onScroll={onScroll} onWheel={() => setAuto(false)}
          onClick={() => {
            // Parado al final: el toque lleva a la siguiente canción.
            if (!auto && next && clock >= songTotal - 0.5) { go(1); return; }
            setAuto(a => !a);
          }}
          className="relative flex-1 min-w-0 overflow-y-auto no-scrollbar py-[18vh] pb-[60vh] cursor-pointer">
          {around.block && <p className="font-mono uppercase tracking-[.16em] text-senal mb-2" style={{ fontSize: Math.max(12, fs(15)) }}>{around.block}</p>}
          <h1 className="font-extrabold tracking-[-.02em] text-crema/60 mb-6" style={{ fontSize: fs(30) }}>{song.title}</h1>
          {around.notes && <p className="text-crema/75 mb-4" style={{ fontSize: fs(20) }}><Icon name="flecha" size={16} className="inline align-[-2px] mr-1.5" />{around.notes}</p>}
          {!auto && clock === 0 && <p className="font-mono text-crema/55 mb-4" style={{ fontSize: Math.max(12, fs(15)) }}>toca la letra para arrancar o parar · AvPág / RePág saltan de sección</p>}
          <div className="flex flex-col" style={{ gap: fs(22) }}>
            {sections.map(({ sec, lines }, si) => (
              <section key={sec.id} ref={el => { secEls.current[si] = el; }} className="flex flex-col" style={{ gap: fs(14) }}>
                <h2 className="font-mono tracking-[.14em] uppercase text-senal" style={{ fontSize: Math.max(12, fs(14)) }}>
                  {sec.name}{sec.note && mode !== "limpio" && <span className="ml-3 normal-case tracking-normal text-crema/55">{sec.note}</span>}
                  {times[si] && <span className="ml-3 normal-case tracking-normal text-crema/40">{times[si].estimated ? "~" : ""}{times[si].secs}s</span>}
                </h2>
                {lines.length === 0 && <p className="text-crema/45 italic pl-4 md:pl-5" style={{ fontSize: fs(30) }}>{sec.name.toLowerCase()}</p>}
                {lines.map((l, i) => {
                  li++;
                  const n = li;
                  const on = n === cur;
                  return (
                    <div key={i} ref={el => { lineEls.current[n] = el; }}
                      className={cx("flex flex-col gap-1 border-l-4 pl-4 md:pl-5 transition-opacity overflow-x-auto no-scrollbar", on ? "border-senal" : "border-transparent", n < cur && "opacity-35")}>
                      {l.chords && <span className="font-mono text-senal whitespace-pre" style={{ fontSize: fs(on ? 34 : 26) }}>{l.chords}</span>}
                      {l.lyric && <span className={cx("leading-[1.12] whitespace-pre-wrap", on && "font-semibold tracking-[-.01em]")} style={{ fontSize: fs(on ? 52 : 40) }}>{l.lyric}</span>}
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
          {note && mode !== "limpio" && (
            <p className="mt-8 inline-block px-4 py-3 rounded-xl bg-tubo" style={{ fontSize: fs(20) }}>
              {viewer.id === me.id ? "tu nota" : `nota de ${viewer.name}`} · <b className="text-senal">{note}</b>
            </p>
          )}
          <p className="mt-10 font-mono uppercase tracking-[.14em] text-crema/45" style={{ fontSize: Math.max(12, fs(15)) }}>
            {next ? `luego · ${next.title}` : "fin"}
          </p>
        </div>
        )}

        <button type="button" aria-label={estrofas ? "Estrofa siguiente" : "Canción siguiente"} onClick={() => estrofas ? step(1) : go(1)} disabled={!next && (!estrofas || !nextSec)}
          className="w-12 md:w-[72px] shrink-0 text-[28px] text-crema/25 hover:text-crema/60 disabled:opacity-0">›</button>
      </div>

      <footer className="flex justify-between items-center gap-3 flex-wrap px-3 md:px-7 py-3 md:py-4 border-t border-crema/10 pb-[max(12px,env(safe-area-inset-bottom))]">
        <span className="min-w-0 flex-1 truncate text-base md:text-xl">
          {estrofas && nextSec ? <>
            <span className="font-mono text-xs md:text-sm text-crema/60">LUEGO · </span>{nextSec.sec.name}
          </> : around.moments.length ? <>
            <span className="font-mono text-xs md:text-sm text-crema/60">LUEGO · </span><i>{around.moments.join(" · ")}</i>
            {next && <span className="text-crema/60"> <Icon name="flecha" size={14} className="inline align-[-2px]" /> {next.title}</span>}
          </> : next ? <>
            <span className="font-mono text-xs md:text-sm text-crema/60">SIGUIENTE · </span>{next.title}{" "}
            <span className="font-mono text-senal">{displayKey(next.key, 0, latin)}</span>
          </> : <span className="font-mono text-sm text-crema/60">{list.length > 1 ? "ÚLTIMA DEL SETLIST" : ""}</span>}
        </span>
        <span className="flex gap-2 shrink-0 flex-wrap justify-end">
          <button type="button" aria-label="Letra más pequeña" onClick={() => setScale(Math.max(MIN, +(scale - 0.1).toFixed(2)))} disabled={scale <= MIN}
            className="h-12 px-4 md:px-[18px] rounded-full border-[1.5px] border-crema/30 font-semibold text-lg">A−</button>
          <button type="button" aria-label="Letra más grande" onClick={() => setScale(Math.min(MAX, +(scale + 0.1).toFixed(2)))} disabled={scale >= MAX}
            className="h-12 px-4 md:px-[18px] rounded-full border-[1.5px] border-crema/30 font-semibold text-lg">A+</button>
          {modo === "toques" ? (
            <button type="button" aria-pressed={rec} onClick={() => { if (rec) void flush(); else shownAt.current = performance.now(); setRec(!rec); }}
              title="pasa las secciones a tu ritmo y se apunta cuánto dura cada una; se guarda en la canción al cambiar de tema"
              className={cx("h-12 px-5 rounded-full font-semibold text-lg inline-flex items-center gap-2", rec ? "bg-senal text-noche" : "border-[1.5px] border-crema/30")}>
              <Icon name="grabar" size={16} />{rec ? "grabando" : "grabar tiempos"}
            </button>
          ) : (<>
            <span className="inline-flex items-center h-12 rounded-full border-[1.5px] border-crema/30" title="tempo: más rápido o más lento que los tiempos de la canción">
              <button type="button" aria-label="Más lento" onClick={() => setRate(Math.max(RATE_MIN, +(rate - 0.05).toFixed(2)))} disabled={rate <= RATE_MIN} className="h-full px-3.5 text-lg font-semibold">−</button>
              <span className="font-mono text-sm w-12 text-center tabular-nums">{Math.round(rate * 100)}%</span>
              <button type="button" aria-label="Más rápido" onClick={() => setRate(Math.min(RATE_MAX, +(rate + 0.05).toFixed(2)))} disabled={rate >= RATE_MAX} className="h-full px-3.5 text-lg font-semibold">+</button>
            </span>
            <button type="button" aria-pressed={auto} onClick={() => setAuto(!auto)}
              className="h-12 px-5 md:px-[22px] rounded-full bg-senal text-noche font-semibold text-lg"><span className="inline-flex items-center gap-2"><Icon name={auto ? "pause" : "play"} size={16} />{auto ? "pausa" : "auto"}</span></button>
          </>)}
        </span>
      </footer>
    </div>
  );
}

/* Revelado de fotos: RAW de Sony y fotos de móvil, dentro de la suite.
   Las fotos se revelan en el navegador de quien edita (un worker hace
   lo pesado) y nunca se suben; lo único que se comparte con la banda
   son los estilos («looks»). Los ajustes de cada foto se recuerdan en
   este navegador. */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { Button, Input, Segmented, Textarea, useToast } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import { cx } from "@/lib/format";
import { api, uid } from "@/data/api";
import { useAction, useCollection } from "@/data/hooks";
import type { Look } from "@/data/types";
import { useMe } from "@/suite/session";
import { useMedia } from "../../composicion/audio";
import {
  ASPECTS, BAND_COL, BAND_NAMES, DEF, STYLES, analyze, autoEV, autoWB, cloneP, develop, downscale, boxToCrop, fitBox, frameOf, hasFrame, insideImage, lookOf, maxBox, ratioOf, wbFor, makeZip, matchTo, rotateImg, suggest, withLook,
  type Aspect, type Box, type Frame, type Img, type Params, type Suggestion,
} from "./engine";
import { Revelador, download, fileKey, loadEdits, saveEdit } from "./client";
import { ASSISTANT, applyReply, askClaude, canvasJpeg, parseReply, type Turn } from "./assistant";

export default function FotosPage() {
  const desktop = useMedia("(min-width: 1024px)");
  const [force, setForce] = useState(false);
  const nav = useNavigate();
  if (!desktop && !force) {
    return (
      <div className="h-dvh bg-noche text-crema grid place-items-center p-6 text-center">
        <div className="flex flex-col items-center gap-3 max-w-[340px]">
          <p className="font-mono text-[11px] text-senal tracking-wider">VISUALES</p>
          <p className="text-2xl font-bold tracking-[-.02em]">Mejor en ordenador</p>
          <p className="text-sm text-crema/70">Revelar RAW pide pantalla grande para juzgar el color y memoria para las fotos de 24 megapíxeles.</p>
          <Button variant="primary" onClick={() => setForce(true)}>abrir igualmente</Button>
          <Button variant="quiet" onClick={() => nav("/visuales")}>volver</Button>
        </div>
      </div>
    );
  }
  return <Fotos />;
}

interface Item { id: string; file: File; name: string; raw: boolean; thumb: string; orient: number; P: Params; evSet: boolean; edited: boolean; pick: boolean }
type Tab = "estilos" | "ajustes" | "claude" | "exportar";
interface ChatLine { role: "user" | "assistant"; text: string; snap?: string; error?: boolean }
const ASKS = ["sugiere mejoras para esta foto", "más analógico y vintage", "más limpio y profesional", "pieles más naturales", "look de portada de single"];
type View = "after" | "split" | "before";
type Fmt = "jpg" | "jpg-ligera" | "png";

const isRaw = (f: File) => /\.arw$/i.test(f.name);
const isPic = (f: File) => /\.(jpe?g|png|webp|hei[cf])$/i.test(f.name) || f.type.startsWith("image/");
const ROT_OF = (it: Item) => (it.raw ? ({ 1: 0, 3: 2, 6: 1, 8: 3 } as Record<number, number>)[it.orient] ?? 0 : 0);

/* Deslizadores: [clave, nombre, mín, máx, paso] */
type Num = Exclude<keyof Params, "hsl" | "aspect">;
const LUZ: [Num, string, number, number, number][] = [
  ["ev", "exposición", -4, 4, 0.05], ["rec", "recuperar luces", 0, 100, 1], ["con", "contraste", -100, 100, 1],
  ["hl", "luces", -100, 100, 1], ["sh", "sombras", -100, 100, 1], ["wh", "blancos", -100, 100, 1], ["bl", "negros", -100, 100, 1],
];
const COLOR: typeof LUZ = [["temp", "temperatura", -100, 100, 1], ["tint", "matiz", -100, 100, 1], ["vib", "intensidad", -100, 100, 1], ["sat", "saturación", -100, 100, 1]];
const VIRADO: typeof LUZ = [["hH", "tono luces", 0, 360, 1], ["hA", "fuerza luces", 0, 100, 1], ["sH", "tono sombras", 0, 360, 1], ["sA", "fuerza sombras", 0, 100, 1]];
const EFECTOS: typeof LUZ = [["mat", "mate", 0, 100, 1], ["grain", "grano", 0, 100, 1], ["vig", "viñeta", -100, 100, 1], ["shp", "nitidez", 0, 100, 1]];
const CURVAS: typeof LUZ = [["fR", "negros rojo", -50, 50, 1], ["fG", "negros verde", -50, 50, 1], ["fB", "negros azul", -50, 50, 1], ["wR", "blancos rojo", -50, 50, 1], ["wG", "blancos verde", -50, 50, 1], ["wB", "blancos azul", -50, 50, 1]];
const show = (k: Num, v: number) => k === "ev" ? `${v > 0 ? "+" : ""}${v.toFixed(2)}` : k === "cx" || k === "cy" ? v.toFixed(2) : String(Math.round(v));

function Fotos() {
  const toast = useToast();
  const nav = useNavigate();
  const { me } = useMe();
  const { data: looks } = useCollection("looks");
  const addLook = useAction((l: Look) => api.insert("looks", l));
  const delLook = useAction((id: string) => api.remove("looks", id));

  const dev = useRef<Revelador | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const itemsRef = useRef(items); itemsRef.current = items;
  const [cur, setCur] = useState(-1);
  const [P, setPState] = useState<Params>(() => cloneP());
  const Pref = useRef(P);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const base = useRef<Img | null>(null), prev = useRef<Img | null>(null), small = useRef<Img | null>(null);
  const [ver, bump] = useReducer((x: number) => x + 1, 0);
  const [view, setView] = useState<View>("after");
  const [split, setSplit] = useState(0.5);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("estilos");
  const [band, setBand] = useState(1);
  const [refIdx, setRefIdx] = useState(-1);
  const [zoom, setZoom] = useState<{ fx: number; fy: number } | null>(null);
  const [cropMode, setCropMode] = useState(false);
  const [picking, setPicking] = useState(false);   // cuentagotas de balance de blancos
  const angBase = useRef<number[] | null | undefined>(undefined);   // recorte al empezar a enderezar
  const [fmt, setFmt] = useState<Fmt>("jpg");
  const [size, setSize] = useState(0);
  const [lookName, setLookName] = useState("");
  const [sugs, setSugs] = useState<Suggestion[]>([]);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const turns = useRef<Turn[]>([]);
  const hist = useRef({ undo: [] as string[], redo: [] as string[], last: "", t: 0 as ReturnType<typeof setTimeout> | 0 });
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null), ov = useRef<HTMLCanvasElement>(null), hc = useRef<HTMLCanvasElement>(null), zc = useRef<HTMLCanvasElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const [boxSize, setBoxSize] = useState({ w: 0, h: 0 });

  useEffect(() => { dev.current = new Revelador(); return () => { dev.current?.dispose(); dev.current = null; for (const it of itemsRef.current) URL.revokeObjectURL(it.thumb); }; }, []);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setBoxSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    ro.observe(el); return () => ro.disconnect();
  }, []);

  const fail = useCallback((e: unknown) => { setBusy(null); toast(e instanceof Error ? e.message : String(e), "error"); }, [toast]);

  /* ---- ajustes e historial ---- */
  const curRef = useRef(cur); curRef.current = cur;
  const persist = useCallback((p: Params) => {
    const i = curRef.current; const it = itemsRef.current[i]; if (!it) return;
    saveEdit(fileKey(it.file), p);
    setItems(list => list.map((x, j) => (j === i ? { ...x, P: p, edited: true } : x)));
  }, []);
  const commit = useCallback(() => {
    const h = hist.current; if (h.t) { clearTimeout(h.t); h.t = 0; }
    angBase.current = undefined;
    const s = JSON.stringify(Pref.current); if (s === h.last) return;
    if (h.last) h.undo.push(h.last); if (h.undo.length > 80) h.undo.shift();
    h.last = s; h.redo = []; persist(Pref.current); rerender();
  }, [persist]);
  const setP = useCallback((np: Params, now = false) => {
    Pref.current = np; setPState(np);
    const h = hist.current; if (h.t) clearTimeout(h.t);
    if (now) commit(); else h.t = setTimeout(commit, 450);
  }, [commit]);
  const patch = (o: Partial<Params>, now = false) => setP(cloneP({ ...Pref.current, ...o }), now);
  const restore = (s: string) => { const p = cloneP(JSON.parse(s)); hist.current.last = s; Pref.current = p; setPState(p); persist(p); rerender(); };
  const undo = () => { const h = hist.current; if (h.t) commit(); if (!h.undo.length) return; h.redo.push(h.last); restore(h.undo.pop()!); };
  const redo = () => { const h = hist.current; if (!h.redo.length) return; h.undo.push(h.last); restore(h.redo.pop()!); };

  /* ---- archivos ---- */
  const addFiles = async (list: FileList | File[]) => {
    const fs = Array.from(list).filter(f => isRaw(f) || isPic(f));
    if (!fs.length) { toast("Acepto RAW de Sony (.ARW) y JPG, PNG o WebP.", "error"); return; }
    const edits = loadEdits(), first = itemsRef.current.length, added: Item[] = [];
    for (let n = 0; n < fs.length; n++) {
      const f = fs[n];
      if (itemsRef.current.some(x => x.file.name === f.name && x.file.size === f.size) || added.some(x => x.file.name === f.name && x.file.size === f.size)) continue;
      setBusy(`leyendo ${n + 1} de ${fs.length}`);
      try {
        let thumb = "", orient = 1;
        if (isRaw(f)) { const t = await dev.current!.call({ t: "thumb", file: f }); orient = t.orient; thumb = t.jpeg ? URL.createObjectURL(t.jpeg) : ""; }
        else thumb = URL.createObjectURL(f);
        const saved = edits[fileKey(f)];
        added.push({ id: uid("foto-"), file: f, name: f.name.replace(/\.[^.]+$/, ""), raw: isRaw(f), thumb, orient, P: cloneP(saved), evSet: !!saved, edited: !!saved, pick: true });
      } catch (e) { toast(`${f.name}: ${e instanceof Error ? e.message : e}`, "error"); }
    }
    setBusy(null);
    if (!added.length) return;
    setItems(l => [...l, ...added]);
    if (curRef.current < 0) void open(first, [...itemsRef.current, ...added]);
  };

  const open = async (i: number, list = itemsRef.current) => {
    const it = list[i]; if (!it || busy) return;
    if (hist.current.t) commit();
    setZoom(null); setCropMode(false); setCur(i); setBusy("revelando"); turns.current = []; setChat([]);
    try {
      base.current = null; prev.current = null;
      const r = await dev.current!.call({ t: "open", file: it.file, raw: it.raw });
      base.current = r.base; small.current = downscale(r.base, 600); setDims({ w: r.w, h: r.h });
      let p = cloneP(it.P);
      if (!it.evSet) { p = cloneP({ ...p, ev: autoEV(small.current) }); setItems(l => l.map((x, j) => (j === i ? { ...x, evSet: true, P: p } : x))); }
      hist.current = { undo: [], redo: [], last: JSON.stringify(p), t: 0 };
      Pref.current = p; setPState(p); makePreview(p, false); bump();
    } catch (e) { fail(e); return; }
    setBusy(null);
  };

  /* La vista previa: la imagen de trabajo reducida a lo que pide el visor.
     Con un recorte cerrado se usa más resolución para que no se vea blando. */
  const fracOf = (p: Params) => {
    const b = base.current; if (!b) return 1;
    const odd = (p.rot || 0) & 1, FW = odd ? b.h : b.w, FH = odd ? b.w : b.h, f = frameOf(FW, FH, p);
    return Math.max(0.05, Math.min(1, Math.max(f.w / FW, f.h / FH)));
  };
  const makePreview = (p: Params, crop: boolean) => {
    if (!base.current) return;
    const need = Math.max(boxSize.w, boxSize.h) * (window.devicePixelRatio || 1) / (crop ? 1 : fracOf(p));
    prev.current = rotateImg(downscale(base.current, Math.min(3000, Math.max(700, Math.ceil(need)))), p.rot);
  };
  const fracKey = Math.round(fracOf(P) * 10);
  useEffect(() => { if (base.current) { makePreview(Pref.current, cropMode); bump(); } }, [boxSize.w, boxSize.h, P.rot, cropMode, fracKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- dibujar ----
     Normal: el visor enseña la foto ya enderezada y recortada (lo que se exporta).
     Recortando: la foto entera enderezada, el recuadro y sus tiradores. */
  const lastOut = useRef<Uint8ClampedArray | null>(null);
  const work = useRef<HTMLCanvasElement | null>(null), workB = useRef<HTMLCanvasElement | null>(null);
  const pxPerCss = (FW: number, FH: number) => Math.max(FW / Math.max(1, boxSize.w - 32), FH / Math.max(1, boxSize.h - 32), 0.5);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const img = prev.current, c = cv.current, o = ov.current; if (!img || !c || !o) return;
      const FW = img.w, FH = img.h, f = frameOf(FW, FH, P);
      const paint = (ref: { current: HTMLCanvasElement | null }, p: Params, vig?: { cx: number; cy: number; r: number }) => {
        const wk = (ref.current ??= document.createElement("canvas")); wk.width = FW; wk.height = FH;
        const x = wk.getContext("2d"); if (!x) return null;
        const d = x.createImageData(FW, FH); develop(img, p, null, d.data, vig); x.putImageData(d, 0, 0);
        return { wk, d: d.data };
      };
      const after = view !== "before" ? paint(work, P, { cx: FW / 2 + f.tu, cy: FH / 2 + f.tv, r: Math.hypot(f.w, f.h) / 2 }) : null;
      const before = view !== "after" ? paint(workB, withLook(P, {})) : null;
      const shown = (view === "before" ? before : after) ?? after ?? before; if (!shown) return;
      if (after) lastOut.current = after.d.slice();
      drawHist(hc.current, shown.d);
      const ctx = c.getContext("2d"), x = o.getContext("2d"); if (!ctx || !x) return;
      if (cropMode) {
        c.width = FW; c.height = FH; o.width = FW; o.height = FH;
        ctx.save(); ctx.imageSmoothingQuality = "high"; ctx.translate(FW / 2, FH / 2); ctx.rotate(f.th); ctx.drawImage(shown.wk, -FW / 2, -FH / 2); ctx.restore();
        drawCropUI(x, FW, FH, f, pxPerCss(FW, FH));
        return;
      }
      const d = window.devicePixelRatio || 1, sc = Math.min((Math.max(1, boxSize.w - 32) * d) / f.w, (Math.max(1, boxSize.h - 32) * d) / f.h) || 1;
      const W = Math.max(1, Math.round(f.w * sc)), H = Math.max(1, Math.round(f.h * sc));
      c.width = W; c.height = H; o.width = W; o.height = H;
      const framed = (src: HTMLCanvasElement) => { ctx.save(); ctx.imageSmoothingQuality = "high"; ctx.translate(W / 2, H / 2); ctx.scale(sc, sc); ctx.rotate(f.th); ctx.translate(-f.tu, -f.tv); ctx.drawImage(src, -FW / 2, -FH / 2); ctx.restore(); };
      framed(shown.wk);
      if (view === "split" && before) {
        const sx = Math.round(W * split);
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, sx, H); ctx.clip(); framed(before.wk); ctx.restore();
        drawSplit(x, W, H, sx);
      }
    });
    return () => cancelAnimationFrame(id);
  }, [P, view, split, ver, cropMode, boxSize.w, boxSize.h]);

  // sugerencias: con calma, cuando se para de mover
  useEffect(() => {
    const t = setTimeout(() => { if (lastOut.current && small.current) setSugs(suggest(analyze(lastOut.current), autoWB(small.current))); }, 450);
    return () => clearTimeout(t);
  }, [P, ver]);

  /* ---- 100 % ---- */
  useEffect(() => {
    if (!zoom || !dims) return;
    const t = setTimeout(async () => {
      const it = itemsRef.current[curRef.current], z = zc.current; if (!it || !z) return;
      const k = (ROT_OF(it) + (P.rot || 0)) % 4, FW = k & 1 ? dims.h : dims.w, FH = k & 1 ? dims.w : dims.h, d = window.devicePixelRatio || 1;
      const vw = Math.min(FW, Math.round(z.clientWidth * d)), vh = Math.min(FH, Math.round(z.clientHeight * d));
      const rect = { w: vw, h: vh, x: Math.round(Math.min(FW - vw, Math.max(0, zoom.fx * FW - vw / 2))), y: Math.round(Math.min(FH - vh, Math.max(0, zoom.fy * FH - vh / 2))) };
      try {
        const bmp = await dev.current!.call({ t: "zoom", P, rect });
        z.width = bmp.width; z.height = bmp.height; z.getContext("2d")?.drawImage(bmp, 0, 0); bmp.close(); z.style.transform = "";
      } catch (e) { fail(e); }
    }, 200);
    return () => clearTimeout(t);
  }, [zoom, P, dims, fail]);
  const panZoom = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!zoom || !dims) return;
    const z = e.currentTarget, sx = e.clientX, sy = e.clientY; z.setPointerCapture(e.pointerId);
    const mv = (ev: PointerEvent) => { z.style.transform = `translate(${ev.clientX - sx}px,${ev.clientY - sy}px)`; };
    const up = (ev: PointerEvent) => {
      z.removeEventListener("pointermove", mv); z.removeEventListener("pointerup", up);
      const it = itemsRef.current[curRef.current]; const k = it ? (ROT_OF(it) + (P.rot || 0)) % 4 : 0;
      const FW = k & 1 ? dims.h : dims.w, FH = k & 1 ? dims.w : dims.h, d = window.devicePixelRatio || 1;
      setZoom({ fx: Math.min(1, Math.max(0, zoom.fx - (ev.clientX - sx) * d / FW)), fy: Math.min(1, Math.max(0, zoom.fy - (ev.clientY - sy) * d / FH)) });
    };
    z.addEventListener("pointermove", mv); z.addEventListener("pointerup", up);
  };

  /* ---- arrastrar sobre la foto: cortinilla o recuadro de recorte ---- */
  const onPhotoDown = (e: RPointerEvent<HTMLDivElement>) => {
    const img = prev.current, c = cv.current; if (!img || !c) return;
    const r = c.getBoundingClientRect(), kx = c.width / r.width;
    if (picking) {   // cuentagotas: el punto tocado pasa a ser neutro
      const X = (e.clientX - r.left) * kx, Y = (e.clientY - r.top) * kx, f = frameOf(img.w, img.h, Pref.current), co = Math.cos(f.th), si = Math.sin(f.th);
      let ox: number, oy: number, cxI: number, cyI: number;
      if (cropMode) { ox = X - img.w / 2; oy = Y - img.h / 2; cxI = 0; cyI = 0; }
      else { const sc = c.width / f.w; ox = (X - c.width / 2) / sc; oy = (Y - c.height / 2) / sc; cxI = f.tu; cyI = f.tv; }
      const ix = img.w / 2 + cxI + ox * co + oy * si, iy = img.h / 2 + cyI - ox * si + oy * co;
      const wb = neutralAt(img, ix, iy);
      setPicking(false);
      if (!wb) { toast("ese punto está fuera de la foto o demasiado oscuro o quemado; prueba en un gris o blanco con detalle", "error"); return; }
      patch(wb, true); toast(`balance desde el punto: temperatura ${wb.temp}, matiz ${wb.tint}`);
      return;
    }
    if (!cropMode) {
      if (view !== "split") return;
      const mv = (ev: PointerEvent | RPointerEvent) => setSplit(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)));
      mv(e);
      const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
      addEventListener("pointermove", mv); addEventListener("pointerup", up);
      return;
    }
    const FW = img.w, FH = img.h, p0 = Pref.current, f = frameOf(FW, FH, p0), start: Box = { x: f.x, y: f.y, w: f.w, h: f.h };
    const hit = hitCrop((e.clientX - r.left) * kx, (e.clientY - r.top) * kx, start, 12 * kx);
    if (!hit) return;
    e.preventDefault();
    const ratio = ratioOf(p0, FW, FH), min = Math.min(FW, FH) * 0.06, x0 = e.clientX, y0 = e.clientY;
    const mv = (ev: PointerEvent) => {
      const want = resizeBox(start, hit, (ev.clientX - x0) * kx, (ev.clientY - y0) * kx, ratio, min);
      let box = want;
      if (!insideImage(FW, FH, f.th, want)) {   // hasta donde quepa
        let lo = 0, hi = 1;
        for (let i = 0; i < 16; i++) { const m = (lo + hi) / 2; if (insideImage(FW, FH, f.th, lerpBox(start, want, m))) lo = m; else hi = m; }
        box = lerpBox(start, want, lo);
      }
      patch({ crop: boxToCrop(FW, FH, box), cx: 0, cy: 0, cz: 1 });
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); commit(); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  };
  const onPhotoHover = (e: RPointerEvent<HTMLDivElement>) => {
    const img = prev.current, c = cv.current; if (!cropMode || !img || !c || e.buttons) return;
    const r = c.getBoundingClientRect(), kx = c.width / r.width, f = frameOf(img.w, img.h, Pref.current);
    const h = hitCrop((e.clientX - r.left) * kx, (e.clientY - r.top) * kx, f, 12 * kx);
    e.currentTarget.style.cursor = !h ? "default" : h === "move" ? "move" : `${h}-resize`;
  };

  /* ---- recorte: proporción y enderezado ---- */
  const viewDims = () => { const img = prev.current; return img ? { FW: img.w, FH: img.h } : null; };
  const setAspect = (a: Aspect) => {
    const v = viewDims(); if (!v) { patch({ aspect: a }, true); return; }
    const p = cloneP({ ...Pref.current, aspect: a }), th = p.ang * Math.PI / 180, ratio = ratioOf(p, v.FW, v.FH);
    const f = frameOf(v.FW, v.FH, Pref.current);
    const box = ratio === null ? { x: f.x, y: f.y, w: f.w, h: f.h } : maxBox(v.FW, v.FH, th, ratio);
    patch({ aspect: a, crop: boxToCrop(v.FW, v.FH, box), cx: 0, cy: 0, cz: 1 }, true);
    setCropMode(true);
  };
  const setAngle = (ang: number) => {
    const v = viewDims(), p = Pref.current;
    if (angBase.current === undefined) angBase.current = p.crop;   // el recorte de antes de enderezar
    const b = angBase.current;
    if (!v || !b) { patch({ ang }); return; }
    const box = fitBox(v.FW, v.FH, ang * Math.PI / 180, { x: b[0] * v.FW, y: b[1] * v.FH, w: b[2] * v.FW, h: b[3] * v.FH }, ratioOf(p, v.FW, v.FH));
    patch({ ang, crop: boxToCrop(v.FW, v.FH, box) });
  };
  const clearCrop = () => patch({ aspect: "orig", crop: null, ang: 0, cz: 1, cx: 0, cy: 0 }, true);
  const turn90 = (d: 1 | 3) => patch({ rot: (Pref.current.rot + d) % 4, crop: null, cx: 0, cy: 0, cz: 1 }, true);

  /* ---- quitar fotos de la lista ---- */
  const removeItem = (i: number) => {
    if (busy) return;
    if (hist.current.t) commit();
    const list = itemsRef.current, gone = list[i]; if (!gone) return;
    const next = list.filter((_, j) => j !== i), c = curRef.current;
    if (gone.thumb) URL.revokeObjectURL(gone.thumb);
    setRefIdx(r => (r === i ? -1 : r > i ? r - 1 : r));
    itemsRef.current = next; setItems(next);
    if (i === c) {
      curRef.current = -1; setCur(-1);
      if (next.length) void open(Math.min(i, next.length - 1), next);
      else { base.current = null; prev.current = null; small.current = null; lastOut.current = null; setDims(null); setCropMode(false); setZoom(null); bump(); }
    } else if (i < c) { curRef.current = c - 1; setCur(c - 1); }
    toast(`«${gone.name}» fuera de la lista`);
  };

  /* ---- teclado ---- */
  const keys = useRef({ undo, redo, open, view, setView, cropMode, setCropMode, removeItem }); keys.current = { undo, redo, open, view, setView, cropMode, setCropMode, removeItem };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el.tagName === "INPUT" && (el as HTMLInputElement).type === "text")) return;
      const k = keys.current;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) k.redo(); else k.undo(); }
      else if (e.key === "\\" && !e.repeat && k.view !== "before") {
        e.preventDefault(); const was = k.view; k.setView("before");
        const up = (ev: KeyboardEvent) => { if (ev.key === "\\") { k.setView(was); removeEventListener("keyup", up); } };
        addEventListener("keyup", up);
      }
      else if (k.cropMode && (e.key === "Enter" || e.key === "Escape")) { e.preventDefault(); k.setCropMode(false); }
      else if ((e.key === "Delete" || e.key === "Backspace") && curRef.current >= 0 && !(el.tagName === "INPUT")) { e.preventDefault(); k.removeItem(curRef.current); }
      else if (e.altKey && e.key === "ArrowRight") void k.open(curRef.current + 1);
      else if (e.altKey && e.key === "ArrowLeft" && curRef.current > 0) void k.open(curRef.current - 1);
    };
    addEventListener("keydown", onKey); return () => removeEventListener("keydown", onKey);
  }, []);

  /* ---- estilos ---- */
  const thumbImg = useMemo(() => (small.current ? downscale(small.current, 150) : null), [ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const applyLook = (p: Partial<Params>, name: string) => { setP(withLook(Pref.current, p), true); toast(`estilo: ${name}`); };
  const saveLook = async () => {
    const name = lookName.trim() || `estilo ${looks.length + 1}`;
    try { await addLook.run({ id: uid("look-"), name, params: lookOf(Pref.current) as unknown as Record<string, unknown>, by: me.name, createdAt: new Date().toISOString() }); setLookName(""); toast(`«${name}» guardado para toda la banda`, "ok"); }
    catch (e) { fail(e); }
  };
  const copyToMarked = () => {
    if (hist.current.t) commit();
    const L = lookOf(Pref.current); let n = 0;
    const next = itemsRef.current.map((it, i) => {
      if (i === curRef.current || !it.pick) return it;
      n++; const p = withLook(it.P, L as Partial<Params>); saveEdit(fileKey(it.file), p); return { ...it, P: p, edited: true };
    });
    setItems(next);
    toast(n ? `estilo copiado a ${n} fotos; cada una conserva su exposición` : "marca primero las fotos a las que quieres llevarlo", n ? "ok" : "error");
  };

  /* ---- igualar a la referencia ---- */
  const refData = async () => {
    const r = itemsRef.current[refIdx]; if (!r) throw new Error("marca con ★ la foto de referencia");
    if (refIdx === curRef.current && small.current) return { img: small.current, P: Pref.current };
    const img = await dev.current!.call({ t: "small", file: r.file, raw: r.raw });
    return { img, P: r.evSet ? r.P : cloneP({ ...r.P, ev: autoEV(img) }) };
  };
  const matched = (p: Params, img: Img, ref: { img: Img; P: Params }) => { const m = matchTo(img, ref.img, ref.P); return withLook(cloneP({ ...p, ev: m.ev }), { ...lookOf(ref.P), temp: m.temp, tint: m.tint } as Partial<Params>); };
  const matchMarked = async (onlyCurrent: boolean) => {
    if (busy) return;
    try {
      if (onlyCurrent && refIdx === cur) { toast("esta es la referencia: abre otra foto", "error"); return; }
      setBusy("igualando");
      const ref = await refData(); let n = 0;
      const list = itemsRef.current.slice();
      for (let i = 0; i < list.length; i++) {
        if (i === refIdx || (onlyCurrent ? i !== curRef.current : !list[i].pick)) continue;
        setBusy(`igualando ${++n}`);
        if (i === curRef.current && small.current) { setP(matched(Pref.current, small.current, ref), true); continue; }
        const img = await dev.current!.call({ t: "small", file: list[i].file, raw: list[i].raw });
        const p = matched(list[i].P, img, ref); saveEdit(fileKey(list[i].file), p);
        list[i] = { ...list[i], P: p, evSet: true, edited: true };
      }
      setItems(l => l.map((x, i) => (i === curRef.current ? x : list[i] ?? x)));
      setBusy(null); toast(n ? `${n} ${n === 1 ? "foto igualada" : "fotos igualadas"} a la referencia` : "no hay fotos marcadas que igualar", n ? "ok" : "error");
    } catch (e) { fail(e); }
  };

  /* ---- Claude ---- */
  const ask = async (q: string) => {
    const it = itemsRef.current[curRef.current], c = cv.current;
    if (!q.trim() || !it || !c || asking) return;
    if (hist.current.t) commit();
    if (view !== "after") { setView("after"); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }
    const data = { ajustes_actuales: lookOf(Pref.current), exposicion: Pref.current.ev, analisis: lastOut.current ? analyze(lastOut.current) : null, foto: it.raw ? "RAW Sony A6300" : "foto de móvil (JPG)" };
    const user = `${q.trim()}\n\nDatos: ${JSON.stringify(data)}`;
    setQuestion(""); setChat(l => [...l, { role: "user", text: q.trim() }]); setAsking(true);
    try {
      const reply = parseReply(await askClaude([...turns.current, { role: "user", content: user }], await canvasJpeg(c)));
      const before = JSON.stringify(Pref.current), { next, changed } = applyReply(Pref.current, reply.ajustes);
      if (changed) setP(next, true);
      turns.current = [...turns.current, { role: "user" as const, content: user }, { role: "assistant" as const, content: JSON.stringify(reply) }].slice(-8);
      setChat(l => [...l, { role: "assistant", text: reply.mensaje || "hecho", snap: changed ? before : undefined }]);
    } catch (e) {
      setChat(l => [...l, { role: "assistant", text: e instanceof Error ? e.message : String(e), error: true }]);
    }
    setAsking(false);
  };

  /* ---- exportar ---- */
  const outOpts = () => ({ type: fmt === "png" ? "image/png" : "image/jpeg", q: fmt === "jpg-ligera" ? 0.9 : 0.97, ext: fmt === "png" ? "png" : "jpg" });
  const outName = (it: Item, p: Params, ext: string) => `${it.name}${p.bw ? "_BN" : "_BESTA"}.${ext}`;
  const exportOne = async () => {
    const it = items[cur]; if (!it || busy) return;
    if (hist.current.t) commit();
    const o = outOpts(); setBusy(size ? "exportando" : "revelando a resolución completa");
    try { const r = await dev.current!.call({ t: "export", P: Pref.current, size, type: o.type, q: o.q }); download(r.blob, outName(it, Pref.current, o.ext)); setBusy(null); toast("exportada", "ok"); }
    catch (e) { fail(e); }
  };
  const exportMarked = async () => {
    if (busy) return;
    if (hist.current.t) commit();
    const list = itemsRef.current.map((it, i) => ({ it, i, P: i === curRef.current ? Pref.current : it.P })).filter(x => x.it.pick);
    if (!list.length) { toast("marca al menos una foto", "error"); return; }
    const o = outOpts(), out: { name: string; data: Uint8Array<ArrayBuffer> }[] = [];
    try {
      for (let n = 0; n < list.length; n++) {
        const { it, i, P: p } = list[n]; setBusy(`exportando ${n + 1} de ${list.length}`);
        const r = await dev.current!.call(i === curRef.current
          ? { t: "export", P: p, size, type: o.type, q: o.q }
          : { t: "export", P: p, size, type: o.type, q: o.q, file: it.file, raw: it.raw, autoEv: !it.evSet });
        out.push({ name: outName(it, p, o.ext), data: new Uint8Array(await r.blob.arrayBuffer()) });
      }
      setBusy("preparando el zip");
      download(makeZip(out), `besta-fotos-${new Date().toISOString().slice(0, 10)}.zip`);
      setBusy(null); toast(`${out.length} fotos exportadas`, "ok");
    } catch (e) { fail(e); }
  };

  const it = items[cur];
  const marked = items.filter(x => x.pick).length;
  const ready = !!prev.current && !!it;
  const h = hist.current;

  return (
    <div className="h-dvh bg-noche text-crema flex flex-col">
      <header className="px-6 py-3 flex items-center gap-4 border-b border-crema/10">
        <button type="button" onClick={() => nav("/visuales")} className="font-mono text-xs text-crema/70 hover:text-crema inline-flex items-center gap-1.5"><Icon name="atras" size={14} />visuales</button>
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[11px] text-senal tracking-wider">REVELADO</p>
          <h1 className="text-2xl font-extrabold tracking-[-.02em] leading-tight truncate">{it ? it.name : "fotos"}</h1>
        </div>
        <span className="font-mono text-xs text-crema/60 hidden xl:inline">
          {it && dims ? `${dims.w}×${dims.h} · ${it.raw ? "RAW" : "móvil"} · ${(dims.w * dims.h / 1e6).toFixed(0)} MP` : "las fotos se quedan en este ordenador"}
        </span>
        <Button variant="primary" onClick={() => fileIn.current?.click()}><Icon name="subir" size={16} />añadir fotos</Button>
      </header>

      <div className="flex-1 min-h-0 grid grid-cols-[148px_minmax(0,1fr)_380px]">
        {/* tira de fotos */}
        <aside className="min-h-0 border-r border-crema/10 flex flex-col bg-lateral">
          <div className="px-3 py-2 flex items-center gap-1.5 border-b border-crema/10">
            <button type="button" className="font-mono text-[11px] text-crema/70 hover:text-crema" onClick={() => setItems(l => l.map(x => ({ ...x, pick: true })))}>todas</button>
            <span className="text-crema/30">·</span>
            <button type="button" className="font-mono text-[11px] text-crema/70 hover:text-crema" onClick={() => setItems(l => l.map(x => ({ ...x, pick: false })))}>ninguna</button>
            <span className="flex-1" />
            <span className="font-mono text-[11px] text-crema/50 tabular-nums">{items.length ? `${marked}/${items.length}` : ""}</span>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto p-2.5 flex flex-col gap-2.5">
            {items.map((x, i) => (
              <div key={x.id} className={cx("relative shrink-0 aspect-square rounded-[10px] overflow-hidden bg-tubo cursor-pointer ring-2", i === cur ? "ring-senal" : "ring-transparent hover:ring-crema/30")}
                role="button" tabIndex={0} aria-label={x.name} onClick={() => void open(i)} onKeyDown={e => { if (e.key === "Enter") void open(i); }}>
                {x.thumb && <img src={x.thumb} alt="" className="size-full object-contain pointer-events-none" style={{ transform: `rotate(${ROT_OF(x) * 90}deg)` }} />}
                <input type="checkbox" checked={x.pick} aria-label={`marcar ${x.name}`} onClick={e => e.stopPropagation()}
                  onChange={e => { const v = e.target.checked; setItems(l => l.map((y, j) => (j === i ? { ...y, pick: v } : y))); }}
                  className="absolute top-1.5 left-1.5 size-5 accent-[var(--color-senal)] cursor-pointer" />
                <button type="button" aria-label="usar como referencia" title="usar como referencia para igualar" aria-pressed={i === refIdx}
                  onClick={e => { e.stopPropagation(); setRefIdx(r => (r === i ? -1 : i)); }}
                  className={cx("absolute top-1 right-1 size-7 grid place-items-center rounded-full bg-noche/70", i === refIdx ? "text-senal" : "text-crema/45 hover:text-crema")}>
                  <Icon name="estrella" size={14} />
                </button>
                <button type="button" aria-label={`quitar ${x.name} de la lista`} title="quitar de la lista (no borra el archivo)"
                  onClick={e => { e.stopPropagation(); removeItem(i); }}
                  className="absolute top-1 right-9 size-7 grid place-items-center rounded-full bg-noche/70 text-crema/45 hover:text-crema">
                  <Icon name="x" size={12} />
                </button>
                {x.edited && <span className="absolute bottom-6 right-1.5 size-2 rounded-full bg-senal" />}
                <span className="absolute inset-x-0 bottom-0 px-1.5 py-0.5 bg-noche/80 font-mono text-[10px] truncate">{x.name}{x.raw ? "" : " · móvil"}</span>
              </div>
            ))}
          </div>
        </aside>

        {/* visor */}
        <section className="min-h-0 p-5 flex flex-col gap-3">
          <div ref={box}
            onDragOver={e => e.preventDefault()}
            onDrop={e => { e.preventDefault(); void addFiles(e.dataTransfer.files); }}
            className="relative flex-1 min-h-0 rounded-[20px] bg-marco grid place-items-center overflow-hidden">
            <div className={cx("relative touch-none select-none", picking && "cursor-crosshair")} style={{ display: ready && !zoom ? "block" : "none" }} onPointerDown={onPhotoDown} onPointerMove={onPhotoHover}>
              <canvas ref={cv} className="block rounded-[6px]" style={{ maxWidth: boxSize.w - 32, maxHeight: boxSize.h - 32 }} />
              <canvas ref={ov} className="absolute inset-0 w-full h-full pointer-events-none" />
            </div>
            <canvas ref={zc} onPointerDown={panZoom} className={cx("absolute inset-3 w-[calc(100%-24px)] h-[calc(100%-24px)] object-contain cursor-grab touch-none", !zoom && "hidden")} />
            {!items.length && !busy && (
              <div className="max-w-[480px] text-center flex flex-col items-center gap-3 p-6">
                <p className="text-3xl font-extrabold tracking-[-.02em]">Suelta aquí la sesión</p>
                <p className="text-crema/70">RAW de Sony (.ARW) y fotos del móvil (JPG, PNG, WebP). Se revelan en este ordenador: no se sube ninguna foto.</p>
                <Button variant="primary" onClick={() => fileIn.current?.click()}><Icon name="subir" size={16} />elegir fotos</Button>
              </div>
            )}
            {busy && (
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-noche/90 px-4 py-2 font-mono text-xs tracking-wider text-senal" aria-live="polite">{busy.toUpperCase()}…</div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Segmented<View> size="sm" value={view} onChange={setView} options={[{ value: "after", label: "después" }, { value: "split", label: "antes | después" }, { value: "before", label: "antes" }]} />
            <Button size="sm" variant={cropMode ? "primary" : "ghost"} disabled={!ready} onClick={() => { setZoom(null); setPicking(false); setCropMode(m => !m); }}>{cropMode ? "listo" : "recortar"}</Button>
            <Button size="sm" variant={picking ? "light" : "ghost"} disabled={!ready || !!zoom} onClick={() => setPicking(v => !v)} title="haz clic en algo blanco o gris de la foto">cuentagotas</Button>
            <Button size="sm" variant={zoom ? "light" : "ghost"} disabled={!ready || cropMode} onClick={() => setZoom(z => (z ? null : { fx: 0.5, fy: 0.4 }))}>100 %</Button>
            <span className="w-px h-6 bg-crema/15 mx-1" />
            <Button size="sm" variant="quiet" disabled={!h.undo.length && !h.t} onClick={undo}><Icon name="deshacer" size={14} />deshacer</Button>
            <Button size="sm" variant="quiet" disabled={!h.redo.length} onClick={redo}>rehacer</Button>
            <Button size="sm" variant="quiet" disabled={!ready} onClick={() => setP(withLook(Pref.current, {}), true)} title="quita estilo y ajustes; conserva exposición y encuadre">restablecer</Button>
            <span className="flex-1" />
            <span className="font-mono text-xs text-crema/55">{picking ? "clic en algo que deba ser blanco o gris" : cropMode ? "arrastra esquinas, lados o el recuadro · intro para terminar" : zoom ? "100 %: arrastra para moverte" : view === "split" ? "arrastra la línea · mantén \\ para ver el antes" : "⌘Z deshace · supr quita la foto de la lista"}</span>
          </div>
        </section>

        {/* panel */}
        <aside className="min-h-0 border-l border-crema/10 flex flex-col">
          <div className="p-4 pb-2 flex flex-col gap-3">
            <canvas ref={hc} width={344} height={56} className="w-full h-14 rounded-xl bg-noche" aria-label="histograma" />
            <Segmented<Tab> value={tab} onChange={setTab} options={[{ value: "estilos", label: "estilos" }, { value: "ajustes", label: "ajustes" }, ...(ASSISTANT ? [{ value: "claude" as const, label: "claude" }] : []), { value: "exportar", label: "exportar" }]} />
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-8 flex flex-col gap-6">
            {tab === "estilos" && <>
              {(["calidad", "analógico", "blanco y negro"] as const).map(cat => (
                <Group key={cat} title={cat}>
                  <div className="grid grid-cols-3 gap-2">
                    {STYLES.filter(s => s.cat === cat).map(s => <LookCard key={s.name} name={s.name} p={s.p} img={thumbImg} ev={P.ev} disabled={!ready} onClick={() => applyLook(s.p, s.name)} />)}
                  </div>
                </Group>
              ))}
              <Group title="de la banda" hint="Ajusta una foto a tu gusto y guárdala como estilo: le aparece a toda la banda. Luego marca fotos en la tira y «llevar a las marcadas».">
                {looks.length > 0 && (
                  <div className="grid grid-cols-3 gap-2">
                    {looks.map(l => <LookCard key={l.id} name={l.name} sub={l.by} p={l.params as Partial<Params>} img={thumbImg} ev={P.ev} disabled={!ready}
                      onClick={() => applyLook(l.params as Partial<Params>, l.name)}
                      onDelete={() => { if (confirm(`¿Borrar el estilo «${l.name}» para toda la banda?`)) void delLook.run(l.id).catch(fail); }} />)}
                  </div>
                )}
                <div className="flex gap-2">
                  <Input value={lookName} onChange={e => setLookName(e.target.value)} placeholder="nombre del estilo" maxLength={40} aria-label="nombre del estilo" />
                  <Button variant="primary" disabled={!ready || addLook.pending} onClick={() => void saveLook()}>guardar</Button>
                </div>
                <Button block disabled={!ready} onClick={copyToMarked}>llevar este estilo a las marcadas ({Math.max(0, marked - (it?.pick ? 1 : 0))})</Button>
              </Group>
              <Group title="igualar fotos" hint="Marca con ★ una foto de referencia. Igualar copia su estilo y adapta exposición y color: ideal para que las del móvil casen con las de la cámara.">
                <div className="flex gap-2">
                  <Button size="sm" disabled={!ready || refIdx < 0} onClick={() => void matchMarked(true)}>igualar esta</Button>
                  <Button size="sm" disabled={!ready || refIdx < 0} onClick={() => void matchMarked(false)}>igualar las marcadas</Button>
                </div>
              </Group>
            </>}

            {tab === "ajustes" && <>
              <Group title="sugerencias" action={sugs.length > 1 ? <Button size="sm" variant="quiet" onClick={() => setP(sugs.reduce((p, s) => s.apply(p), Pref.current), true)}>aplicar todas</Button> : undefined}>
                {!ready ? <p className="text-sm text-crema/60">Abre una foto para ver sugerencias.</p>
                  : sugs.length ? sugs.map(s => (
                    <div key={s.text} className="flex items-center gap-3 rounded-xl bg-tubo px-3 py-2.5">
                      <p className="flex-1 text-sm text-crema/85">{s.text}</p>
                      <Button size="sm" onClick={() => setP(s.apply(Pref.current), true)}>aplicar</Button>
                    </div>
                  )) : <p className="text-sm text-crema/60">Exposición y color equilibrados. Elige un estilo o afina a mano.</p>}
              </Group>
              <Group title="luz" action={<Button size="sm" variant="quiet" disabled={!ready} onClick={() => small.current && patch({ ev: autoEV(small.current) }, true)}>auto</Button>}>
                {LUZ.map(r => <Slider key={r[0]} r={r} P={P} onChange={patch} />)}
              </Group>
              <Group title="color" action={<div className="flex gap-1">
                <Button size="sm" variant="quiet" disabled={!ready} onClick={() => small.current && patch(autoWB(small.current), true)}>auto balance</Button>
                <Button size="sm" variant={picking ? "light" : "quiet"} disabled={!ready} onClick={() => { setZoom(null); setPicking(v => !v); }}>cuentagotas</Button>
                <Button size="sm" variant={P.bw ? "light" : "quiet"} disabled={!ready} onClick={() => patch({ bw: P.bw ? 0 : 1 }, true)}>b/n</Button>
              </div>}>
                {COLOR.map(r => <Slider key={r[0]} r={r} P={P} onChange={patch} />)}
              </Group>
              <Group title="color por tonos" hint="Las pieles viven en el naranja.">
                <div className="flex flex-wrap gap-1.5">
                  {BAND_NAMES.map((n, i) => (
                    <button key={n} type="button" aria-label={n} title={n} aria-pressed={band === i} onClick={() => setBand(i)}
                      className={cx("size-8 rounded-full ring-2 ring-offset-2 ring-offset-noche", band === i ? "ring-crema" : "ring-transparent")} style={{ background: BAND_COL[i] }} />
                  ))}
                </div>
                {["tono", "saturación", "luminancia"].map((l, j) => (
                  <Range key={l} label={`${l} ${BAND_NAMES[band]}`} value={P.hsl[band * 3 + j]} min={-100} max={100}
                    onReset={() => { const hsl = P.hsl.slice(); hsl[band * 3 + j] = 0; patch({ hsl }, true); }}
                    onChange={v => { const hsl = P.hsl.slice(); hsl[band * 3 + j] = v; patch({ hsl }); }} />
                ))}
              </Group>
              <Group title="virado">{VIRADO.map(r => <Slider key={r[0]} r={r} P={P} onChange={patch} />)}</Group>
              <Group title="efectos">{EFECTOS.map(r => <Slider key={r[0]} r={r} P={P} onChange={patch} />)}</Group>
              <Group title="curvas por canal" hint="Levantar o bajar negros y blancos de cada canal: es lo que da el aire de película.">
                {CURVAS.map(r => <Slider key={r[0]} r={r} P={P} onChange={patch} />)}
              </Group>
              <Group title="recorte" action={hasFrame(P) ? <Button size="sm" variant="quiet" onClick={clearCrop}>quitar recorte</Button> : undefined}
                hint="En «recortar» arrastra las esquinas o los lados para ajustar y el recuadro para moverlo. Con una proporción elegida, se mantiene; en «libre», no. Al enderezar se recortan solas las esquinas vacías.">
                <Button block variant={cropMode ? "light" : "primary"} disabled={!ready} onClick={() => { setZoom(null); setPicking(false); setCropMode(m => !m); }}>{cropMode ? "listo" : "recortar"}</Button>
                <Chips<Aspect> value={P.aspect} options={ASPECTS.map(a => ({ id: a.id, label: a.label }))} onChange={setAspect} />
                <Range label="enderezar" value={P.ang} min={-15} max={15} step={0.1} text={`${P.ang > 0 ? "+" : ""}${P.ang.toFixed(1)}°`}
                  onChange={setAngle} onReset={() => { setAngle(0); commit(); }} />
                <div className="flex gap-2">
                  <Button size="sm" disabled={!ready} onClick={() => turn90(3)}>↺ girar 90°</Button>
                  <Button size="sm" disabled={!ready} onClick={() => turn90(1)}>↻ girar 90°</Button>
                </div>
              </Group>
            </>}

            {tab === "claude" && ASSISTANT && <>
              <Group title="asistente" hint="Claude ve la foto tal como está ahora (una copia pequeña, no el RAW) y tus ajustes. Lo que propone se aplica al momento y se puede deshacer.">
                {chat.length > 0 && (
                  <div className="flex flex-col gap-2" aria-live="polite">
                    {chat.map((m, i) => (
                      <div key={i} className={cx("rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap", m.role === "user" ? "self-end max-w-[88%] bg-tubo-alto" : m.error ? "bg-tubo text-crema/70" : "bg-tubo")}>
                        {m.text}
                        {m.snap && (
                          <div className="flex gap-1.5 mt-2">
                            <Button size="sm" variant="quiet" onClick={() => { hist.current.undo.push(hist.current.last); restore(m.snap!); setChat(l => l.map((x, j) => (j === i ? { ...x, snap: undefined } : x))); }}>deshacer</Button>
                            <Button size="sm" variant="quiet" disabled={addLook.pending} onClick={() => void addLook.run({ id: uid("look-"), name: `idea de claude ${looks.length + 1}`, params: lookOf(Pref.current) as unknown as Record<string, unknown>, by: me.name, createdAt: new Date().toISOString() }).then(() => toast("guardado en los estilos de la banda", "ok"), fail)}>guardar como estilo</Button>
                          </div>
                        )}
                      </div>
                    ))}
                    {asking && <p className="font-mono text-xs text-senal tracking-wider">PENSANDO…</p>}
                  </div>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {ASKS.map(q => <button key={q} type="button" disabled={!ready || asking} onClick={() => void ask(q)} className="h-9 px-3 rounded-full text-sm border-[1.5px] border-crema/20 hover:border-crema/50 disabled:opacity-40">{q}</button>)}
                </div>
                <Textarea value={question} onChange={e => setQuestion(e.target.value)} rows={3} placeholder="p. ej.: quiero un look de portada, cálido pero con pieles naturales"
                  onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void ask(question); }} aria-label="pregunta para Claude" />
                <div className="flex gap-2">
                  <Button variant="primary" disabled={!ready || asking || !question.trim()} onClick={() => void ask(question)}>pedir a Claude</Button>
                  {chat.length > 0 && <Button variant="quiet" disabled={asking} onClick={() => { turns.current = []; setChat([]); }}>nueva conversación</Button>}
                </div>
              </Group>
            </>}

            {tab === "exportar" && <>
              <Group title="formato" hint={fmt === "png" ? "PNG no pierde nada, pero pesa mucho (unos 40 MB a tamaño completo)." : "JPG máxima: lo mejor para imprenta y prensa. Ligera: casi igual y pesa la mitad."}>
                <Chips<Fmt> value={fmt} onChange={setFmt} options={[{ id: "jpg", label: "jpg máxima" }, { id: "jpg-ligera", label: "jpg ligera" }, { id: "png", label: "png sin pérdida" }]} />
              </Group>
              <Group title="tamaño" hint="«Original» revela el RAW a sus 24 MP con interpolación de calidad. El recorte y el giro se aplican.">
                <Chips<string> value={String(size)} onChange={v => setSize(Number(v))} options={[{ id: "0", label: "original" }, { id: "3000", label: "3000 px" }, { id: "2048", label: "web · 2048" }, { id: "1080", label: "instagram · 1080" }]} />
              </Group>
              <Group title="exportar" hint="Las fotos que no hayas abierto salen con exposición automática y el estilo que tengan asignado.">
                <Button variant="primary" block disabled={!ready || !!busy} onClick={() => void exportOne()}><Icon name="descargar" size={16} />exportar esta</Button>
                <Button block disabled={!ready || !!busy || !marked} onClick={() => void exportMarked()}>exportar las marcadas ({marked}) · zip</Button>
              </Group>
            </>}
          </div>
        </aside>
      </div>

      <input ref={fileIn} type="file" multiple hidden accept=".arw,.ARW,image/jpeg,image/png,image/webp,image/heic,.heic"
        onChange={e => { const fs = Array.from(e.target.files ?? []); e.target.value = ""; if (fs.length) void addFiles(fs); }} />
    </div>
  );
}

/* ── piezas ── */
function drawHist(c: HTMLCanvasElement | null, d: Uint8ClampedArray) {
  const x = c?.getContext("2d"); if (!c || !x) return;
  const H = [new Uint32Array(64), new Uint32Array(64), new Uint32Array(64)];
  for (let i = 0; i < d.length; i += 16) { H[0][d[i] >> 2]++; H[1][d[i + 1] >> 2]++; H[2][d[i + 2] >> 2]++; }
  let m = 1; for (const a of H) for (const v of a) if (v > m) m = v;
  const bw = c.width / 64;
  x.clearRect(0, 0, c.width, c.height); x.globalCompositeOperation = "lighter";
  ["#9c3a22", "#3d7a46", "#36558f"].forEach((col, k) => { x.fillStyle = col; for (let i = 0; i < 64; i++) { const h = Math.sqrt(H[k][i] / m) * (c.height - 4); x.fillRect(i * bw, c.height - h, bw, h); } });
  x.globalCompositeOperation = "source-over";
}

function Group({ title, children, hint, action }: { title: ReactNode; children: ReactNode; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2 min-h-9">
        <p className="flex-1 font-mono text-[11px] text-crema/55 tracking-wider uppercase">{title}</p>
        {action}
      </div>
      {children}
      {hint && <p className="text-xs text-crema/55 leading-relaxed">{hint}</p>}
    </div>
  );
}

function Range({ label, value, min, max, step = 1, text, onChange, onReset }: {
  label: string; value: number; min: number; max: number; step?: number; text?: string; onChange: (v: number) => void; onReset?: () => void;
}) {
  return (
    <label className="grid grid-cols-[112px_minmax(0,1fr)_48px] items-center gap-3 text-sm">
      <span className="text-crema/80 truncate">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(Number(e.target.value))}
        onDoubleClick={onReset} className="w-full accent-[var(--color-senal)]" />
      <button type="button" onDoubleClick={onReset} title="doble clic: valor inicial" className="font-mono text-xs text-right tabular-nums text-crema/70">{text ?? Math.round(value)}</button>
    </label>
  );
}

function Slider({ r, P, onChange }: { r: [Num, string, number, number, number]; P: Params; onChange: (o: Partial<Params>, now?: boolean) => void }) {
  const [k, label, min, max, step] = r;
  return <Range label={label} value={P[k]} min={min} max={max} step={step} text={show(k, P[k])}
    onChange={v => onChange({ [k]: v } as Partial<Params>)} onReset={() => onChange({ [k]: DEF[k] } as Partial<Params>, true)} />;
}

function Chips<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(o => (
        <button key={o.id} type="button" onClick={() => onChange(o.id)} aria-pressed={value === o.id}
          className={cx("h-9 px-3 rounded-full text-sm transition", value === o.id ? "bg-crema text-noche font-semibold" : "border-[1.5px] border-crema/20 hover:border-crema/50")}>{o.label}</button>
      ))}
    </div>
  );
}

function LookCard({ name, sub, p, img, ev, disabled, onClick, onDelete }: {
  name: string; sub?: string; p: Partial<Params>; img: Img | null; ev: number; disabled?: boolean; onClick: () => void; onDelete?: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c || !img) return;
    const t = setTimeout(() => {
      c.width = img.w; c.height = img.h;
      const x = c.getContext("2d"); if (!x) return;
      const d = x.createImageData(img.w, img.h); develop(img, cloneP({ ...p, ev }), null, d.data); x.putImageData(d, 0, 0);
    }, 60);
    return () => clearTimeout(t);
  }, [img, p, ev]);
  return (
    <div className="relative">
      <button type="button" disabled={disabled} onClick={onClick} className="w-full text-left rounded-xl overflow-hidden bg-tubo hover:bg-tubo-alto disabled:opacity-50 transition">
        <canvas ref={ref} className="block w-full aspect-[3/2] object-cover bg-noche" />
        <span className="block px-2 py-1.5 text-xs leading-tight">{name}{sub && <span className="block font-mono text-[10px] text-crema/50 truncate">{sub}</span>}</span>
      </button>
      {onDelete && (
        <button type="button" aria-label={`borrar ${name}`} onClick={onDelete} className="absolute top-1 right-1 size-7 grid place-items-center rounded-full bg-noche/80 text-crema/70 hover:text-crema">
          <Icon name="x" size={12} />
        </button>
      )}
    </div>
  );
}

/* ── recorte: tiradores ── */
type Hit = "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
function hitCrop(px: number, py: number, b: Box, tol: number): Hit | null {
  const L = b.x, T = b.y, R = b.x + b.w, B = b.y + b.h, nearX = (v: number) => Math.abs(px - v) <= tol, nearY = (v: number) => Math.abs(py - v) <= tol;
  const inX = px > L - tol && px < R + tol, inY = py > T - tol && py < B + tol;
  if (nearX(L) && nearY(T)) return "nw"; if (nearX(R) && nearY(T)) return "ne";
  if (nearX(L) && nearY(B)) return "sw"; if (nearX(R) && nearY(B)) return "se";
  if (nearY(T) && inX) return "n"; if (nearY(B) && inX) return "s";
  if (nearX(L) && inY) return "w"; if (nearX(R) && inY) return "e";
  if (px > L && px < R && py > T && py < B) return "move";
  return null;
}
function resizeBox(b: Box, hit: Hit, dx: number, dy: number, ratio: number | null, min: number): Box {
  if (hit === "move") return { ...b, x: b.x + dx, y: b.y + dy };
  const R0 = b.x + b.w, B0 = b.y + b.h;
  let L = b.x, T = b.y, R = R0, B = B0;
  if (hit.includes("w")) L = Math.min(R0 - min, b.x + dx);
  if (hit.includes("e")) R = Math.max(b.x + min, R0 + dx);
  if (hit.includes("n")) T = Math.min(B0 - min, b.y + dy);
  if (hit.includes("s")) B = Math.max(b.y + min, B0 + dy);
  if (ratio) {
    let w = R - L, h = B - T;
    if (hit === "n" || hit === "s") { w = h * ratio; const cx = b.x + b.w / 2; L = cx - w / 2; R = cx + w / 2; }
    else if (hit === "e" || hit === "w") { h = w / ratio; const cy = b.y + b.h / 2; T = cy - h / 2; B = cy + h / 2; }
    else {
      if (w / h > ratio) h = w / ratio; else w = h * ratio;
      if (hit.includes("w")) L = R - w; else R = L + w;
      if (hit.includes("n")) T = B - h; else B = T + h;
    }
  }
  return { x: L, y: T, w: R - L, h: B - T };
}
const lerpBox = (a: Box, b: Box, t: number): Box => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });

function drawCropUI(x: CanvasRenderingContext2D, FW: number, FH: number, f: Frame, k: number) {
  x.clearRect(0, 0, FW, FH);
  x.fillStyle = "rgba(15,11,8,.68)"; x.fillRect(0, 0, FW, FH); x.clearRect(f.x, f.y, f.w, f.h);
  const lw = Math.max(1, k);
  x.strokeStyle = "rgba(246,230,204,.45)"; x.lineWidth = lw; x.beginPath();
  for (const t of [1 / 3, 2 / 3]) { x.moveTo(f.x + f.w * t, f.y); x.lineTo(f.x + f.w * t, f.y + f.h); x.moveTo(f.x, f.y + f.h * t); x.lineTo(f.x + f.w, f.y + f.h * t); }
  x.stroke();
  x.strokeStyle = "#E8662C"; x.lineWidth = lw * 2; x.strokeRect(f.x, f.y, f.w, f.h);
  // tiradores: esquinas en L y marcas en el centro de cada lado
  const L = 16 * k, t = 4 * k; x.fillStyle = "#F6E6CC";
  for (const [cx, cy, sx, sy] of [[f.x, f.y, 1, 1], [f.x + f.w, f.y, -1, 1], [f.x, f.y + f.h, 1, -1], [f.x + f.w, f.y + f.h, -1, -1]]) {
    x.fillRect(sx > 0 ? cx - t / 2 : cx - L + t / 2, cy - t / 2, L, t);
    x.fillRect(cx - t / 2, sy > 0 ? cy - t / 2 : cy - L + t / 2, t, L);
  }
  const m = 12 * k;
  x.fillRect(f.x + f.w / 2 - m / 2, f.y - t / 2, m, t); x.fillRect(f.x + f.w / 2 - m / 2, f.y + f.h - t / 2, m, t);
  x.fillRect(f.x - t / 2, f.y + f.h / 2 - m / 2, t, m); x.fillRect(f.x + f.w - t / 2, f.y + f.h / 2 - m / 2, t, m);
}

function drawSplit(x: CanvasRenderingContext2D, W: number, H: number, sx: number) {
  const lw = Math.max(2, W / 420), fs = Math.round(W / 70 + 8);
  x.clearRect(0, 0, W, H);
  x.fillStyle = "#F6E6CC"; x.fillRect(sx - lw / 2, 0, lw, H);
  x.beginPath(); x.arc(sx, H / 2, fs, 0, Math.PI * 2); x.fill();
  x.fillStyle = "#0F0B08"; x.font = `500 ${fs}px "DM Mono", monospace`; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("⇆", sx, H / 2);
  x.fillStyle = "#F6E6CCdd"; x.font = `500 ${Math.round(fs * 0.8)}px "DM Mono", monospace`; x.textBaseline = "top";
  x.textAlign = "left"; x.fillText("ANTES", 14, 14); x.textAlign = "right"; x.fillText("DESPUÉS", W - 14, 14);
}

/* ── cuentagotas: temperatura y matiz para que ese punto quede neutro ── */
function neutralAt(img: Img, x: number, y: number): { temp: number; tint: number } | null {
  const cx = Math.round(x), cy = Math.round(y), rad = Math.max(2, Math.round(Math.max(img.w, img.h) / 400));
  let R = 0, G = 0, B = 0, n = 0;
  for (let j = -rad; j <= rad; j++) for (let i = -rad; i <= rad; i++) {
    const px = cx + i, py = cy + j; if (px < 0 || py < 0 || px >= img.w || py >= img.h) continue;
    const o = (py * img.w + px) * 3; R += img.data[o]; G += img.data[o + 1]; B += img.data[o + 2]; n++;
  }
  if (!n) return null;
  R /= n; G /= n; B /= n;
  const L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  if (L < 0.01 || Math.max(R, G, B) > 0.98) return null;   // sin información fiable
  return wbFor(R, G, B);
}

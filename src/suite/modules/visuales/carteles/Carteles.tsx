/* Carteles: un «Canva» de la banda. Plantillas con la estética de BESTA
   (Jost, crema, noche y señal, el logo), fotos del directo o subidas,
   y los datos del bolo rellenados solos. Cada pieza se puede mover,
   cambiar de tamaño, de color o esconder; y se pueden añadir textos,
   fotos, logos y bloques de color, con capas y deshacer.
   Se exporta en PNG al tamaño de cada red o para imprimir. Los carteles
   guardados los ve toda la banda (ajustes «carteles»); las fotos subidas
   van al bucket público. */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { useNavigate } from "react-router";
import { useMe } from "@/suite/session";
import { useCollection } from "@/data/hooks";
import { api, uid } from "@/data/api";
import { upcomingGigs } from "@/data/selectors";
import type { Gig } from "@/data/types";
import { Button, Field, Input, Segmented, Select, Textarea, Toggle, useToast } from "@/components/ui";
import { ConfirmButton } from "../../entradas/shared";
import { Icon } from "@/components/ui/icons";
import { cx, dayNum, gigTitle, monYear } from "@/lib/format";
import {
  COLORS, EL_NAMES, EXTRA_NAMES, FORMATS, LAYOUTS, LAYOUT_ELS, exportPng, loadExtraImages, loadFonts, loadImage, render,
  type Assets, type Box, type Boxes, type ElColor, type ElId, type ElOverride, type Extra, type Format, type Layout, type PosterDesign, type Tone,
} from "./engine";

const SETTINGS_ID = "carteles";
const LIBRARY = [
  ...Array.from({ length: 13 }, (_, i) => `/img/directo/${String(i + 1).padStart(2, "0")}.jpg`),
  "/img/grupo.jpg", "/img/escenario-azul.jpg", "/img/escenario-atardecer.jpg", "/img/no-me-sale-olvidarte.jpg",
];
const WEB = "https://besta.es";

const ddmm = (iso?: string) => (iso ? `${dayNum(iso)}.${iso.slice(5, 7)}` : "");
const gigDate = (g: Gig) => (!g.date ? "fecha por confirmar" : g.dateTbc ? monYear(g.date).toLowerCase() : ddmm(g.date));
const gigLine = (g: Gig) => [g.date && !g.dateTbc ? ddmm(g.date) : g.date ? monYear(g.date).slice(0, 3).toLowerCase() : "—", gigTitle(g), g.venue].filter(Boolean).join(" · ");

function blank(layout: Layout, gigs: Gig[]): PosterDesign {
  const next = upcomingGigs(gigs).filter(g => g.status !== "cancelado");
  const g = next[0];
  const base: PosterDesign = {
    id: uid(), name: "", layout, format: "post", kicker: "", title: "", subtitle: "", date: "", lines: [], footer: "entradas en besta.es",
    photo: LIBRARY[2], fx: { x: 0.5, y: 0.45, zoom: 1 }, bw: true, darken: 0.15, grain: true, tone: "noche",
  };
  switch (layout) {
    case "bolo": return { ...base, name: g ? `bolo ${gigTitle(g)}` : "bolo", kicker: "en directo", ...(g ? fromGig(g) : { title: "barcelona", date: "12.12", subtitle: "sala · 21:00" }) };
    case "gira": return { ...base, name: "gira", title: `gira ${new Date().getFullYear() + (new Date().getMonth() > 9 ? 1 : 0)}`, lines: next.slice(0, 10).map(gigLine), photo: "/img/grupo.jpg", fx: { x: 0.5, y: 0.4, zoom: 1 } };
    case "soldout": return { ...base, name: "sold out", title: "sold out", kicker: "gracias", footer: "nos vemos allí", photo: LIBRARY[6], ...(g ? { date: gigDate(g), subtitle: [gigTitle(g), g.venue].filter(Boolean).join(" · "), gigId: g.id } : { date: "12.12", subtitle: "barcelona · sala" }) };
    case "anuncio": return { ...base, name: "anuncio", kicker: "nuevo single", title: "no me sale olvidarte", date: "ya disponible", subtitle: "en todas las plataformas", footer: "besta.es", photo: "/img/escenario-atardecer.jpg", bw: false, darken: 0.1 };
    case "tipo": return { ...base, name: "solo texto", kicker: "aviso", title: "nueva fecha confirmada", ...(g ? { date: gigDate(g), subtitle: [gigTitle(g), g.venue].filter(Boolean).join(" · "), gigId: g.id } : { date: "12.12", subtitle: "barcelona" }), tone: "senal", photo: undefined, grain: true };
    case "libre": return {
      ...base, name: "en blanco", footer: "", photo: undefined, tone: "noche", grain: true,
      extras: [
        { id: uid(), kind: "logo", x: 0.5, y: 0.16, w: 0.36, color: "crema" },
        { id: uid(), kind: "text", x: 0.5, y: 0.5, w: 0, text: "escribe aquí", size: 130, weight: 800, align: "center", color: "crema" },
        { id: uid(), kind: "text", x: 0.5, y: 0.88, w: 0, text: "besta.es", size: 30, mono: true, align: "center", color: "senal" },
      ],
    };
  }
}
function fromGig(g: Gig): Partial<PosterDesign> {
  return { title: gigTitle(g), date: gigDate(g), subtitle: [g.venue !== gigTitle(g) ? g.venue : "", g.time].filter(Boolean).join(" · "), gigId: g.id };
}

/* Fotos subidas: se reducen antes (lado largo 2400 px) para que el cartel A4 salga bien sin pesar demasiado. */
async function shrink(file: File, max = 2400): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const cv = document.createElement("canvas");
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    const x = cv.getContext("2d")!;
    x.drawImage(bmp, 0, 0, cv.width, cv.height);
    // PNG si tiene transparencia (logos, recortes), JPG si no
    const px = x.getImageData(0, 0, cv.width, cv.height).data;
    let alpha = false;
    for (let i = 3; i < px.length; i += 4 * 97) if (px[i] < 250) { alpha = true; break; }
    return (await new Promise<Blob | null>(r => cv.toBlob(r, alpha ? "image/png" : "image/jpeg", 0.9))) ?? file;
  } catch { return file; }
}

/* Qué campo de datos edita cada pieza de la plantilla. */
const EL_FIELD: Partial<Record<ElId, "title" | "date" | "subtitle" | "kicker" | "footer" | "qr">> = {
  title: "title", band: "title", date: "date", subtitle: "subtitle", kicker: "kicker", footer: "footer", qr: "qr",
};
const COLOR_OPTS: { value: ElColor; label: string }[] = [{ value: "crema", label: "crema" }, { value: "noche", label: "noche" }, { value: "senal", label: "señal" }];

type Guide = { x?: number; y?: number };
type Drag =
  | { kind: "photo"; x: number; y: number; fx: PosterDesign["fx"] }
  | { kind: "piece"; key: string; px: number; py: number; box: Box; dx0: number; dy0: number; moved: boolean };

export default function Carteles() {
  const nav = useNavigate();
  const toast = useToast();
  const { me } = useMe();
  const { data: gigs } = useCollection("gigs");
  const { data: settings } = useCollection("settings");
  const row = settings.find(s => s.id === SETTINGS_ID) as unknown as { designs?: PosterDesign[] } | undefined;
  const saved = row?.designs ?? [];
  const [d, setD] = useState<PosterDesign | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [assets, setAssets] = useState<Assets>({ photo: null, logoCrema: null, logoTinta: null });
  const [images, setImages] = useState<Record<string, HTMLImageElement>>({});
  const [sel, setSel] = useState<string | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [boxKeys, setBoxKeys] = useState("");
  const [, bump] = useState(0);
  const cv = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const extraFileRef = useRef<HTMLInputElement>(null);
  const extraTarget = useRef<string | null>(null);   // null: foto nueva; id: cambiar la de esa pieza
  const boxes = useRef<Boxes>({});
  const upcoming = useMemo(() => upcomingGigs(gigs).filter(g => g.status !== "cancelado"), [gigs]);

  // ---------- historial (deshacer / rehacer) ----------
  const dRef = useRef(d); dRef.current = d;
  const past = useRef<PosterDesign[]>([]);
  const future = useRef<PosterDesign[]>([]);
  const lastSnap = useRef(0);
  const dragging = useRef<Drag | null>(null);
  const snap = (force = false) => {
    const cur = dRef.current;
    if (!cur) return;
    const now = Date.now();
    if (force || now - lastSnap.current > 700) {
      past.current.push(cur);
      if (past.current.length > 100) past.current.shift();
      future.current = [];
    }
    lastSnap.current = now;
  };
  const open = (x: PosterDesign | null, isDirty = false) => {
    past.current = []; future.current = []; lastSnap.current = 0;
    setSel(null); setD(x); setDirty(isDirty);
  };
  const edit = (p: Partial<PosterDesign>) => {
    if (!dragging.current) snap();
    setD(x => (x ? { ...x, ...p } : x));
    setDirty(true);
  };
  const undo = useCallback(() => {
    const prev = past.current.pop(), cur = dRef.current;
    if (!prev || !cur) return;
    future.current.push(cur); lastSnap.current = 0;
    setD(prev); setDirty(true); bump(n => n + 1);
  }, []);
  const redo = useCallback(() => {
    const nx = future.current.pop(), cur = dRef.current;
    if (!nx || !cur) return;
    past.current.push(cur); lastSnap.current = 0;
    setD(nx); setDirty(true); bump(n => n + 1);
  }, []);

  const setEl = (id: ElId, p: Partial<ElOverride> | null) => {
    if (!d) return;
    const els = { ...(d.els ?? {}) };
    if (p === null) delete els[id]; else els[id] = { ...(els[id] ?? {}), ...p };
    edit({ els });
  };
  const setExtra = (id: string, p: Partial<Extra>) => d && edit({ extras: (d.extras ?? []).map(x => (x.id === id ? { ...x, ...p } : x)) });
  const addExtra = (x: Omit<Extra, "id">) => {
    if (!d) return;
    const n: Extra = { ...x, id: uid() } as Extra;
    snap(true);
    edit({ extras: [...(d.extras ?? []), n] });
    setSel(`x:${n.id}`);
  };
  const removeExtra = (id: string) => { if (!d) return; snap(true); edit({ extras: (d.extras ?? []).filter(x => x.id !== id) }); setSel(null); };
  const moveLayer = (id: string, dir: 1 | -1) => {
    if (!d) return;
    const list = [...(d.extras ?? [])], i = list.findIndex(x => x.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    snap(true); edit({ extras: list });
  };
  /** Color de tinta por defecto según el fondo. */
  const ink = (): ElColor => (d && !LAYOUTS[d.layout].photo && d.tone !== "noche" ? "noche" : "crema");

  // logos y fuentes, una vez
  useEffect(() => {
    let live = true;
    Promise.all([loadFonts(), loadImage("/img/logo-crema.png").catch(() => null), loadImage("/img/logo-tinta.png").catch(() => null)])
      .then(([, logoCrema, logoTinta]) => { if (live) setAssets(a => ({ ...a, logoCrema, logoTinta })); });
    return () => { live = false; };
  }, []);
  // la foto del cartel
  useEffect(() => {
    let live = true;
    if (!d?.photo) { setAssets(a => ({ ...a, photo: null })); return; }
    loadImage(d.photo).then(im => { if (live) setAssets(a => ({ ...a, photo: im })); }).catch(() => { if (live) { setAssets(a => ({ ...a, photo: null })); toast("No se pudo cargar la foto", "error"); } });
    return () => { live = false; };
  }, [d?.photo]); // eslint-disable-line react-hooks/exhaustive-deps
  // las fotos de las piezas añadidas
  const srcKey = (d?.extras ?? []).filter(x => x.kind === "image").map(x => x.src).join("|");
  useEffect(() => {
    let live = true;
    if (d) loadExtraImages(d).then(m => { if (live) setImages(m); });
    return () => { live = false; };
  }, [srcKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // pintar + marcas de edición (solo en la vista previa, no salen en el PNG)
  useEffect(() => {
    const c = cv.current;
    if (!d || !c) return;
    boxes.current = render(c, d, { ...assets, images });
    const keys = Object.keys(boxes.current).sort().join(",");
    if (keys !== boxKeys) setBoxKeys(keys);
    const ctx = c.getContext("2d")!, W = c.width, H = c.height, u = Math.min(W, H) / 1080;
    ctx.save();
    if (sel && boxes.current[sel]) {
      const b = boxes.current[sel], m = 10 * u;
      ctx.lineWidth = 3 * u; ctx.strokeStyle = COLORS.senal; ctx.setLineDash([12 * u, 8 * u]);
      ctx.strokeRect(b.x - m, b.y - m, b.w + m * 2, b.h + m * 2);
    }
    ctx.setLineDash([]); ctx.lineWidth = 2 * u; ctx.strokeStyle = "rgba(219,126,78,.9)";
    for (const g of guides) {
      ctx.beginPath();
      if (g.x !== undefined) { ctx.moveTo(g.x, 0); ctx.lineTo(g.x, H); }
      if (g.y !== undefined) { ctx.moveTo(0, g.y); ctx.lineTo(W, g.y); }
      ctx.stroke();
    }
    ctx.restore();
  }, [d, assets, images, sel, guides]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- ratón / dedo sobre la vista previa ----------
  const toCanvas = (e: RPointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget, r = c.getBoundingClientRect();
    return { x: (e.clientX - r.left) * c.width / r.width, y: (e.clientY - r.top) * c.height / r.height };
  };
  const hit = (x: number, y: number): string | null => {
    if (!d) return null;
    const pad = 12 * Math.min(cv.current!.width, cv.current!.height) / 1080;
    const inside = (b: Box) => x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad;
    const extras = [...(d.extras ?? [])].reverse().map(e => `x:${e.id}`);
    for (const k of extras) if (boxes.current[k] && inside(boxes.current[k])) return k;
    const tpl = (Object.keys(boxes.current) as string[]).filter(k => !k.startsWith("x:") && inside(boxes.current[k]))
      .sort((a, b) => boxes.current[a].w * boxes.current[a].h - boxes.current[b].w * boxes.current[b].h);
    return tpl[0] ?? null;
  };
  const onDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!d) return;
    const p = toCanvas(e), k = hit(p.x, p.y);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (k) {
      setSel(k);
      const box = boxes.current[k];
      const ex = k.startsWith("x:") ? d.extras?.find(x => `x:${x.id}` === k) : undefined;
      const o = ex ? { dx: ex.x, dy: ex.y } : { dx: d.els?.[k as ElId]?.dx ?? 0, dy: d.els?.[k as ElId]?.dy ?? 0 };
      dragging.current = { kind: "piece", key: k, px: p.x, py: p.y, box, dx0: o.dx, dy0: o.dy, moved: false };
      return;
    }
    setSel(null);
    if (d.photo && LAYOUTS[d.layout].photo) { snap(true); dragging.current = { kind: "photo", x: e.clientX, y: e.clientY, fx: d.fx }; }
  };
  const onMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const g = dragging.current;
    if (!g || !d) return;
    if (g.kind === "photo") {
      const r = e.currentTarget.getBoundingClientRect();
      const k = 1 / Math.max(1, d.fx.zoom);
      const nx = g.fx.x - (e.clientX - g.x) / r.width * k;
      const ny = g.fx.y - (e.clientY - g.y) / r.height * k;
      edit({ fx: { ...d.fx, x: Math.min(1, Math.max(0, nx)), y: Math.min(1, Math.max(0, ny)) } });
      return;
    }
    const p = toCanvas(e), c = e.currentTarget, W = c.width, H = c.height, u = Math.min(W, H) / 1080;
    let dx = p.x - g.px, dy = p.y - g.py;
    if (!g.moved) { if (Math.hypot(dx, dy) < 4 * u) return; snap(true); g.moved = true; }
    // imán: centro y márgenes del cartel
    const th = 16 * u, pad = 72 * u, b = g.box;
    const xs = [W / 2, pad, W - pad], ys = [H / 2, pad, H - pad];
    const gs: Guide[] = [];
    let best = th + 1, ax = 0;
    for (const t of xs) for (const v of [b.x + dx, b.x + b.w / 2 + dx, b.x + b.w + dx]) if (Math.abs(t - v) < best) { best = Math.abs(t - v); ax = t - v; }
    if (best <= th) { dx += ax; gs.push({ x: xs.find(t => [b.x + dx, b.x + b.w / 2 + dx, b.x + b.w + dx].some(v => Math.abs(t - v) < 0.5)) }); }
    best = th + 1; let ay = 0;
    for (const t of ys) for (const v of [b.y + dy, b.y + b.h / 2 + dy, b.y + b.h + dy]) if (Math.abs(t - v) < best) { best = Math.abs(t - v); ay = t - v; }
    if (best <= th) { dy += ay; gs.push({ y: ys.find(t => [b.y + dy, b.y + b.h / 2 + dy, b.y + b.h + dy].some(v => Math.abs(t - v) < 0.5)) }); }
    setGuides(gs);
    if (g.key.startsWith("x:")) setExtra(g.key.slice(2), { x: g.dx0 + dx / W, y: g.dy0 + dy / H });
    else setEl(g.key as ElId, { dx: g.dx0 + dx / W, dy: g.dy0 + dy / H });
  };
  const onUp = () => { dragging.current = null; setGuides([]); };

  // teclado: deshacer, mover con flechas, borrar, soltar
  useEffect(() => {
    if (!d) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable=true]")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); return; }
      if (!sel) return;
      if (e.key === "Escape") { setSel(null); return; }
      const W = FORMATS[d.format].w, H = FORMATS[d.format].h, u = Math.min(W, H) / 1080, step = (e.shiftKey ? 10 : 1) * u;
      const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (mv) {
        e.preventDefault();
        if (sel.startsWith("x:")) { const x = d.extras?.find(z => `x:${z.id}` === sel); if (x) setExtra(x.id, { x: x.x + mv[0] / W, y: x.y + mv[1] / H }); }
        else { const o = d.els?.[sel as ElId] ?? {}; setEl(sel as ElId, { dx: (o.dx ?? 0) + mv[0] / W, dy: (o.dy ?? 0) + mv[1] / H }); }
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        if (sel.startsWith("x:")) removeExtra(sel.slice(2)); else { setEl(sel as ElId, { hidden: true }); setSel(null); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }); // se vuelve a enganchar en cada render para ver el estado al día

  // ---------- guardar, borrar, exportar ----------
  async function persist(src: string | undefined, name: string) {
    if (!src?.startsWith("blob:")) return src;
    const blob = await fetch(src).then(r => r.blob());
    const ext = blob.type === "image/png" ? "png" : "jpg";
    return api.uploadFile("web", new File([blob], `${name}.${ext}`, { type: blob.type || "image/jpeg" }));
  }
  async function save() {
    if (!d) return;
    setBusy("guardando");
    try {
      const photo = await persist(d.photo, `cartel-${d.id}`);
      const extras = d.extras ? await Promise.all(d.extras.map(async x => (x.kind === "image" ? { ...x, src: await persist(x.src, `cartel-${d.id}-${x.id}`) } : x))) : undefined;
      const next: PosterDesign = { ...d, photo, extras, name: d.name.trim() || `${LAYOUTS[d.layout].name} ${d.title}`.trim(), updatedAt: new Date().toISOString(), by: me.name };
      const list = [next, ...saved.filter(x => x.id !== d.id)];
      if (row) await api.update("settings", SETTINGS_ID, { designs: list } as never);
      else await api.insert("settings", { id: SETTINGS_ID, designs: list } as never);
      setD(next); setDirty(false);
      toast("Cartel guardado para toda la banda", "ok");
    } catch (e) { toast((e as Error).message, "error"); }
    setBusy(null);
  }
  async function remove() {
    if (!d) return;
    const list = saved.filter(x => x.id !== d.id);
    if (row) await api.update("settings", SETTINGS_ID, { designs: list } as never);
    open(null);
    toast("Cartel borrado", "ok");
  }
  async function download(share = false) {
    if (!d) return;
    setBusy(share ? "preparando" : "exportando");
    try {
      await loadFonts();
      const blob = await exportPng(d, { ...assets, images });
      const name = `besta-${d.layout}-${d.format}-${(d.title || d.name || "cartel").toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.png`;
      const file = new File([blob], name, { type: "image/png" });
      if (share && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: d.title });
      else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob); a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      }
    } catch (e) { if ((e as Error).name !== "AbortError") toast("No se pudo exportar: " + (e as Error).message, "error"); }
    setBusy(null);
  }
  async function pickFile(f?: File) {
    if (!f) return;
    const blob = await shrink(f);
    edit({ photo: URL.createObjectURL(blob), fx: { x: 0.5, y: 0.5, zoom: 1 } });
  }
  async function pickExtraFile(f?: File) {
    if (!f) return;
    const src = URL.createObjectURL(await shrink(f, 1800));
    if (extraTarget.current) setExtra(extraTarget.current, { src });
    else addExtra({ kind: "image", x: 0.5, y: 0.5, w: 0.5, src });
  }

  const usedPhotos = [...new Set(saved.flatMap(x => [x.photo, ...(x.extras ?? []).map(e => e.src)]).filter((p): p is string => !!p && !p.startsWith("blob:") && !LIBRARY.includes(p)))];

  // ---------- portada: elegir plantilla o abrir uno guardado ----------
  if (!d) return (
    <main className="px-4 sm:px-6 lg:px-10 pt-6 md:pt-10 pb-12 flex flex-col gap-6 max-w-[1400px]">
      <button type="button" onClick={() => nav("/media")} className="self-start font-mono text-xs text-crema/70 hover:text-crema inline-flex items-center gap-1.5"><Icon name="atras" size={14} />media</button>
      <header className="flex flex-col gap-2">
        <p className="font-mono text-[11px] tracking-[.2em] text-senal">CARTELES</p>
        <h1 className="text-[34px] md:text-[48px] font-extrabold tracking-[-.04em] leading-none">haz un cartel<span className="text-senal">.</span></h1>
        <p className="text-crema/70 max-w-[620px]">Plantillas con la estética de la banda. Elige una, pon la foto y los datos del bolo se rellenan solos. Mueve cualquier pieza, añade textos, fotos o bloques, y descárgalo en PNG para cada red o para imprimir.</p>
      </header>
      <section className="flex flex-col gap-3">
        <h2 className="font-mono text-[11px] tracking-[.16em] text-crema/55">EMPEZAR DESDE UNA PLANTILLA</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {(Object.keys(LAYOUTS) as Layout[]).map(k => (
            <TemplateCard key={k} layout={k} onPick={() => open(blank(k, gigs), true)} gigs={gigs} assets={assets} />
          ))}
        </div>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="font-mono text-[11px] tracking-[.16em] text-crema/55">CARTELES DE LA BANDA · {saved.length}</h2>
        {!saved.length && <p className="text-sm text-crema/60">Todavía no hay ninguno guardado. Los que guardéis salen aquí para reutilizarlos.</p>}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {saved.map(x => (
            <button key={x.id} type="button" onClick={() => open(x)} className="text-left rounded-[18px] bg-tubo hover:bg-tubo-alto p-2 flex flex-col gap-2">
              <Thumb design={x} assets={assets} />
              <span className="px-1 pb-1">
                <span className="block font-semibold truncate">{x.name}</span>
                <span className="block font-mono text-[11px] text-crema/55">{LAYOUTS[x.layout]?.name ?? x.layout} · {FORMATS[x.format].label}{x.by ? ` · ${x.by}` : ""}</span>
              </span>
            </button>
          ))}
        </div>
      </section>
    </main>
  );

  // ---------- editor ----------
  const f = FORMATS[d.format];
  const hasPhoto = LAYOUTS[d.layout].photo;
  const extras = d.extras ?? [];
  const selExtra = sel?.startsWith("x:") ? extras.find(x => `x:${x.id}` === sel) : undefined;
  const selEl = sel && !sel.startsWith("x:") ? (sel as ElId) : null;
  const tplEls = LAYOUT_ELS[d.layout].filter(id => boxKeys.split(",").includes(id) || d.els?.[id]?.hidden);
  const qrDefault = (d.gigId && gigs.find(g => g.id === d.gigId)?.externalUrl) || `${WEB}/#directo`;

  return (
    <main className="px-4 sm:px-6 lg:px-8 pt-5 pb-12 flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => { if (!dirty || confirm("Hay cambios sin guardar. ¿Salir igualmente?")) open(null); }} className="font-mono text-xs text-crema/70 hover:text-crema inline-flex items-center gap-1.5 mr-2"><Icon name="atras" size={14} />carteles</button>
        <Input aria-label="Nombre del cartel" value={d.name} onChange={e => edit({ name: e.target.value })} placeholder="nombre del cartel" className="!h-10 max-w-[260px]" />
        <span className="font-mono text-[11px] text-crema/55">{dirty ? "sin guardar" : "guardado"}</span>
        <span className="flex gap-1">
          <button type="button" onClick={undo} disabled={!past.current.length} title="deshacer (⌘Z)" aria-label="deshacer" className="size-10 grid place-items-center rounded-full text-crema/80 hover:bg-tubo disabled:opacity-30"><Icon name="deshacer" size={17} /></button>
          <button type="button" onClick={redo} disabled={!future.current.length} title="rehacer (⇧⌘Z)" aria-label="rehacer" className="size-10 grid place-items-center rounded-full text-crema/80 hover:bg-tubo disabled:opacity-30"><Icon name="deshacer" size={17} className="-scale-x-100" /></button>
        </span>
        <span className="ml-auto flex flex-wrap gap-2">
          <Button onClick={() => open({ ...d, id: uid(), name: `${d.name} (copia)` }, true)}>duplicar</Button>
          <Button onClick={save} disabled={!!busy}>{busy === "guardando" ? "guardando…" : "guardar"}</Button>
          <Button variant="primary" onClick={() => download(false)} disabled={!!busy}><Icon name="descargar" size={16} />{busy === "exportando" ? "exportando…" : "descargar PNG"}</Button>
          {typeof navigator !== "undefined" && "share" in navigator && <Button onClick={() => download(true)} disabled={!!busy} className="md:hidden">compartir</Button>}
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px] items-start">
        {/* vista previa */}
        <div className="lg:sticky lg:top-4 flex flex-col items-center gap-2 rounded-[20px] bg-tubo p-3 sm:p-5">
          <canvas ref={cv} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            className="max-w-full h-auto shadow-2xl rounded-md touch-none cursor-pointer"
            style={{ aspectRatio: `${f.w} / ${f.h}`, maxHeight: "min(78vh, 900px)", width: f.w >= f.h ? "100%" : "auto" }} />
          <p className="font-mono text-[11px] text-crema/55 text-center">{f.w} × {f.h} px · {f.hint} · toca una pieza para moverla{hasPhoto && d.photo ? ", o el fondo para encuadrar la foto" : ""}</p>
        </div>

        {/* controles */}
        <div className="flex flex-col gap-4 min-w-0">
          <Panel title="plantilla y tamaño">
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(LAYOUTS) as Layout[]).map(k => (
                <button key={k} type="button" onClick={() => { edit({ layout: k }); setSel(null); }} className={cx("h-9 px-3 rounded-full text-sm border", d.layout === k ? "bg-crema text-noche border-crema" : "border-crema/20 text-crema/75 hover:border-crema/50")}>{LAYOUTS[k].name}</button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(FORMATS) as Format[]).map(k => (
                <button key={k} type="button" onClick={() => edit({ format: k })} title={FORMATS[k].hint} className={cx("h-9 px-3 rounded-full text-sm border", d.format === k ? "bg-senal text-noche border-senal" : "border-crema/20 text-crema/75 hover:border-crema/50")}>{FORMATS[k].label}</button>
              ))}
            </div>
          </Panel>

          {/* piezas y capas */}
          <Panel title="piezas">
            {tplEls.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tplEls.map(id => {
                  const hidden = d.els?.[id]?.hidden, touched = !!d.els?.[id];
                  return (
                    <button key={id} type="button" onClick={() => setSel(id)} className={cx("h-8 px-3 rounded-full text-[13px] border inline-flex items-center gap-1.5", sel === id ? "border-senal text-crema bg-senal/15" : "border-crema/20 text-crema/75 hover:border-crema/50", hidden && "line-through opacity-50")}>
                      {EL_NAMES[id]}{touched && !hidden && <span className="size-1.5 rounded-full bg-senal" />}
                    </button>
                  );
                })}
              </div>
            )}
            {extras.length > 0 && (
              <ul className="flex flex-col gap-1">
                {[...extras].reverse().map((x, i) => (
                  <li key={x.id} className={cx("flex items-center gap-2 rounded-xl pl-3 pr-1 h-10", sel === `x:${x.id}` ? "bg-senal/15 ring-1 ring-senal" : "bg-noche/40")}>
                    <button type="button" onClick={() => setSel(`x:${x.id}`)} className={cx("flex-1 min-w-0 text-left text-sm truncate", x.hidden && "opacity-50 line-through")}>
                      <span className="font-mono text-[11px] text-crema/55 mr-2">{EXTRA_NAMES[x.kind]}</span>
                      {x.kind === "text" ? (x.text || "…").split("\n")[0] : x.kind === "block" ? COLOR_OPTS.find(c => c.value === (x.color ?? "crema"))?.label : ""}
                    </button>
                    <IconBtn label="subir capa" onClick={() => moveLayer(x.id, 1)} disabled={i === 0}><Icon name="arriba" size={15} /></IconBtn>
                    <IconBtn label="bajar capa" onClick={() => moveLayer(x.id, -1)} disabled={i === extras.length - 1}><Icon name="abajo" size={15} /></IconBtn>
                  </li>
                ))}
              </ul>
            )}
            <div className="grid grid-cols-4 gap-1.5">
              <AddBtn label="texto" onClick={() => addExtra({ kind: "text", x: 0.5, y: 0.5, w: 0, text: "texto", size: 90, weight: 800, align: "center", color: ink() })} />
              <AddBtn label="foto" onClick={() => { extraTarget.current = null; extraFileRef.current?.click(); }} />
              <AddBtn label="logo" onClick={() => addExtra({ kind: "logo", x: 0.5, y: 0.5, w: 0.4, color: ink() })} />
              <AddBtn label="bloque" onClick={() => addExtra({ kind: "block", x: 0.5, y: 0.5, w: 0.7, h: 0.12, color: "senal", opacity: 1 })} />
            </div>
            <input ref={extraFileRef} type="file" accept="image/*" hidden onChange={e => { pickExtraFile(e.target.files?.[0]); e.target.value = ""; }} />
            <p className="text-xs text-crema/50">Lo añadido va encima de la plantilla; la de arriba de la lista es la capa de encima. Flechas para afinar, ⌫ para quitar, ⌘Z para deshacer.</p>
          </Panel>

          {selEl && (
            <Panel title={`seleccionado · ${EL_NAMES[selEl]}`} onClose={() => setSel(null)}>
              {EL_FIELD[selEl] && (
                <Field label={selEl === "qr" ? "enlace" : "texto"}>{id => <Input id={id} value={d[EL_FIELD[selEl]!] ?? ""} onChange={e => edit({ [EL_FIELD[selEl]!]: e.target.value } as Partial<PosterDesign>)} />}</Field>
              )}
              <Range label="tamaño" value={d.els?.[selEl]?.scale ?? 1} min={0.3} max={3} step={0.01} onChange={v => setEl(selEl, { scale: v })} />
              <ColorPick value={d.els?.[selEl]?.color} onChange={v => setEl(selEl, { color: v })} auto />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setEl(selEl, { hidden: !d.els?.[selEl]?.hidden })}>{d.els?.[selEl]?.hidden ? "mostrar" : "ocultar"}</Button>
                <Button size="sm" onClick={() => setEl(selEl, null)} disabled={!d.els?.[selEl]}><Icon name="reiniciar" size={14} />como en la plantilla</Button>
              </div>
            </Panel>
          )}

          {selExtra && (
            <Panel title={`seleccionado · ${EXTRA_NAMES[selExtra.kind]}`} onClose={() => setSel(null)}>
              {selExtra.kind === "text" && (<>
                <Textarea aria-label="Texto" rows={Math.min(5, (selExtra.text ?? "").split("\n").length + 1)} value={selExtra.text ?? ""} onChange={e => setExtra(selExtra.id, { text: e.target.value })} />
                <Range label="tamaño" value={selExtra.size ?? 80} min={16} max={420} step={1} onChange={v => setExtra(selExtra.id, { size: v })} />
                <div className="flex flex-wrap gap-2">
                  <Segmented size="sm" value={selExtra.mono ? "mono" : String(selExtra.weight ?? 700)} onChange={v => setExtra(selExtra.id, v === "mono" ? { mono: true } : { mono: false, weight: Number(v) as Extra["weight"] })}
                    options={[{ value: "500", label: "fina" }, { value: "700", label: "negrita" }, { value: "800", label: "extra" }, { value: "mono", label: "mono" }]} />
                  <Segmented size="sm" value={selExtra.align ?? "center"} onChange={v => setExtra(selExtra.id, { align: v })}
                    options={[{ value: "left", label: "izq." }, { value: "center", label: "centro" }, { value: "right", label: "der." }]} />
                </div>
              </>)}
              {selExtra.kind !== "text" && <Range label="ancho" value={selExtra.w} min={0.04} max={1.4} step={0.005} onChange={v => setExtra(selExtra.id, { w: v })} />}
              {selExtra.kind === "block" && <Range label="alto" value={selExtra.h ?? 0.1} min={0.005} max={1.4} step={0.005} onChange={v => setExtra(selExtra.id, { h: v })} />}
              {selExtra.kind === "image" && (<>
                <div className="grid grid-cols-6 gap-1.5">
                  <button type="button" onClick={() => { extraTarget.current = selExtra.id; extraFileRef.current?.click(); }} className="aspect-square rounded-lg border border-dashed border-crema/30 grid place-items-center text-crema/70 hover:border-crema/60"><Icon name="subir" size={15} /></button>
                  {[...usedPhotos, ...LIBRARY].map(src => (
                    <button key={src} type="button" onClick={() => setExtra(selExtra.id, { src })} className={cx("aspect-square rounded-lg overflow-hidden border-2", selExtra.src === src ? "border-senal" : "border-transparent")}>
                      <img src={src} alt="" loading="lazy" className="size-full object-cover" />
                    </button>
                  ))}
                </div>
                <Toggle checked={!!selExtra.bw} onChange={v => setExtra(selExtra.id, { bw: v })} label="blanco y negro" />
              </>)}
              {selExtra.kind !== "image" && <ColorPick value={selExtra.color ?? "crema"} onChange={v => setExtra(selExtra.id, { color: v ?? "crema" })} />}
              <Range label="opacidad" value={selExtra.opacity ?? 1} min={0.1} max={1} step={0.01} onChange={v => setExtra(selExtra.id, { opacity: v })} />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setExtra(selExtra.id, { x: 0.5 })}>centrar</Button>
                <Button size="sm" onClick={() => addExtra({ ...selExtra, x: Math.min(0.95, selExtra.x + 0.03), y: Math.min(0.95, selExtra.y + 0.03) })}><Icon name="copiar" size={14} />duplicar</Button>
                <Button size="sm" onClick={() => setExtra(selExtra.id, { hidden: !selExtra.hidden })}>{selExtra.hidden ? "mostrar" : "ocultar"}</Button>
                <Button size="sm" onClick={() => removeExtra(selExtra.id)}><Icon name="basura" size={14} />quitar</Button>
              </div>
            </Panel>
          )}

          {d.layout !== "libre" && (
            <Panel title="datos">
              {d.layout !== "gira" && upcoming.length > 0 && (
                <Field label="rellenar con un bolo">{id => (
                  <Select id={id} value={d.gigId ?? ""} onChange={e => { const g = gigs.find(x => x.id === e.target.value); if (g) edit(d.layout === "soldout" || d.layout === "tipo" ? { date: gigDate(g), subtitle: [gigTitle(g), g.venue].filter(Boolean).join(" · "), gigId: g.id } : fromGig(g)); }}>
                    <option value="">elige un bolo…</option>
                    {upcoming.map(g => <option key={g.id} value={g.id}>{gigDate(g)} · {gigTitle(g)}{g.venue ? ` · ${g.venue}` : ""}</option>)}
                  </Select>
                )}</Field>
              )}
              <Field label={d.layout === "soldout" ? "texto de la franja" : "título"}>{id => <Input id={id} value={d.title} onChange={e => edit({ title: e.target.value })} />}</Field>
              {d.layout !== "gira" && <Field label={d.layout === "bolo" ? "fecha (grande)" : "fecha o destacado"}>{id => <Input id={id} value={d.date} onChange={e => edit({ date: e.target.value })} />}</Field>}
              <Field label="subtítulo">{id => <Input id={id} value={d.subtitle} onChange={e => edit({ subtitle: e.target.value })} placeholder={d.layout === "bolo" ? "sala · hora" : ""} />}</Field>
              {d.layout === "gira" && (
                <Field label="fechas" hint="Una por línea: fecha · ciudad · sala">{id => (
                  <div className="flex flex-col gap-2">
                    <Textarea id={id} rows={Math.min(12, Math.max(4, d.lines.length + 1))} value={d.lines.join("\n")} onChange={e => edit({ lines: e.target.value.split("\n") })} className="font-mono text-sm" />
                    <Button size="sm" className="self-start" onClick={() => edit({ lines: upcoming.slice(0, 12).map(gigLine) })}>poner los próximos bolos</Button>
                  </div>
                )}</Field>
              )}
              <div className="grid grid-cols-2 gap-3">
                <Field label="arriba (pequeño)">{id => <Input id={id} value={d.kicker} onChange={e => edit({ kicker: e.target.value })} />}</Field>
                <Field label="pie">{id => <Input id={id} value={d.footer} onChange={e => edit({ footer: e.target.value })} />}</Field>
              </div>
            </Panel>
          )}

          <Panel title="código QR">
            <Field label="enlace" hint="Vacío: sin QR. Se puede mover y cambiar de tamaño como el resto.">{id => <Input id={id} value={d.qr ?? ""} onChange={e => edit({ qr: e.target.value })} placeholder="https://…" inputMode="url" />}</Field>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => { edit({ qr: qrDefault }); setSel("qr"); }}>{qrDefault.includes("besta.es") ? "web de la banda" : "entradas del bolo"}</Button>
              {d.qr && <Button size="sm" onClick={() => edit({ qr: "" })}>quitar QR</Button>}
            </div>
          </Panel>

          {hasPhoto && (
            <Panel title="foto de fondo">
              <div className="grid grid-cols-5 gap-1.5">
                <button type="button" onClick={() => fileRef.current?.click()} className="aspect-[3/4] rounded-lg border border-dashed border-crema/30 grid place-items-center text-crema/70 hover:border-crema/60 text-xs text-center p-1">
                  <span className="flex flex-col items-center gap-1"><Icon name="subir" size={16} />subir</span>
                </button>
                {[...usedPhotos, ...LIBRARY].map(src => (
                  <button key={src} type="button" onClick={() => edit({ photo: src, fx: { x: 0.5, y: 0.45, zoom: 1 } })} className={cx("aspect-[3/4] rounded-lg overflow-hidden border-2", d.photo === src ? "border-senal" : "border-transparent")}>
                    <img src={src} alt="" loading="lazy" className="size-full object-cover" />
                  </button>
                ))}
              </div>
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => { pickFile(e.target.files?.[0]); e.target.value = ""; }} />
              <Range label="zoom" value={d.fx.zoom} min={1} max={3} step={0.01} onChange={v => edit({ fx: { ...d.fx, zoom: v } })} />
              <Range label="oscurecer" value={d.darken} min={0} max={0.8} step={0.01} onChange={v => edit({ darken: v })} />
              <div className="flex flex-wrap gap-4">
                <Toggle checked={d.bw} onChange={v => edit({ bw: v })} label="blanco y negro" />
                <Toggle checked={d.grain} onChange={v => edit({ grain: v })} label="grano" />
              </div>
            </Panel>
          )}

          {(d.layout === "gira" || d.layout === "tipo" || d.layout === "soldout" || d.layout === "libre" || (d.layout === "bolo" && d.format === "pantalla")) && (
            <Panel title="color de fondo">
              <Segmented<Tone> size="sm" value={d.tone} onChange={v => edit({ tone: v })} options={[{ value: "noche", label: "noche" }, { value: "senal", label: "señal" }, { value: "crema", label: "crema" }]} />
              {!hasPhoto && <Toggle checked={d.grain} onChange={v => edit({ grain: v })} label="grano" />}
            </Panel>
          )}

          {saved.some(x => x.id === d.id) && (
            <ConfirmButton size="md" confirm="sí, borrar este cartel" onConfirm={remove} className="self-start">borrar cartel</ConfirmButton>
          )}
        </div>
      </div>
    </main>
  );
}

function Panel({ title, children, onClose }: { title: string; children: React.ReactNode; onClose?: () => void }) {
  return (
    <section className={cx("rounded-[20px] bg-tubo p-4 flex flex-col gap-3", onClose && "ring-1 ring-senal/50")}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-mono text-[11px] tracking-[.16em] uppercase text-crema/55">{title}</h2>
        {onClose && <button type="button" onClick={onClose} aria-label="Soltar" className="size-7 grid place-items-center rounded-full text-crema/60 hover:bg-noche/50"><Icon name="x" size={14} /></button>}
      </div>
      {children}
    </section>
  );
}

function IconBtn({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label} className="size-8 grid place-items-center rounded-full text-crema/70 hover:bg-tubo disabled:opacity-25">{children}</button>;
}

function AddBtn({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="h-10 rounded-xl border border-dashed border-crema/25 text-sm text-crema/80 hover:border-senal hover:text-crema">
      + {label}
    </button>
  );
}

function ColorPick({ value, onChange, auto }: { value?: ElColor; onChange: (v: ElColor | undefined) => void; auto?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-[86px] text-sm text-crema/75">color</span>
      {auto && <button type="button" onClick={() => onChange(undefined)} className={cx("h-8 px-3 rounded-full text-[13px] border", !value ? "border-senal text-crema" : "border-crema/20 text-crema/70")}>auto</button>}
      {COLOR_OPTS.map(c => (
        <button key={c.value} type="button" onClick={() => onChange(c.value)} aria-label={c.label} title={c.label}
          className={cx("size-8 rounded-full border-2", value === c.value ? "border-senal" : "border-crema/20")} style={{ background: COLORS[c.value] }} />
      ))}
    </div>
  );
}

function Range({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-3 text-sm">
      <span className="w-[86px] text-crema/75">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(Number(e.target.value))} className="flex-1 accent-[var(--color-senal)]" />
    </label>
  );
}

/* Miniatura: el mismo motor, pintado pequeño. */
function Thumb({ design, assets }: { design: PosterDesign; assets: Assets }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    const go = async () => {
      await loadFonts();
      const [photo, images] = await Promise.all([design.photo ? loadImage(design.photo).catch(() => null) : null, loadExtraImages(design)]);
      if (!live || !ref.current) return;
      const full = document.createElement("canvas");
      render(full, design, { ...assets, photo, images });
      const c = ref.current, k = 300 / full.width;
      c.width = 300; c.height = Math.round(full.height * k);
      c.getContext("2d")!.drawImage(full, 0, 0, c.width, c.height);
    };
    go();
    return () => { live = false; };
  }, [design, assets]);
  return <canvas ref={ref} className="w-full rounded-xl bg-noche" style={{ aspectRatio: `${FORMATS[design.format].w} / ${FORMATS[design.format].h}` }} />;
}

function TemplateCard({ layout, onPick, gigs, assets }: { layout: Layout; onPick: () => void; gigs: Gig[]; assets: Assets }) {
  const sample = useMemo(() => blank(layout, gigs), [layout, gigs]);
  return (
    <button type="button" onClick={onPick} className="group text-left rounded-[18px] bg-tubo hover:bg-tubo-alto p-2 flex flex-col gap-2">
      {assets.logoCrema ? <Thumb design={sample} assets={assets} /> : <div className="w-full aspect-[4/5] rounded-xl bg-noche" />}
      <span className="px-1 pb-1">
        <span className="block font-semibold">{LAYOUTS[layout].name}</span>
        <span className="block text-xs text-crema/60">{LAYOUTS[layout].desc}</span>
      </span>
    </button>
  );
}

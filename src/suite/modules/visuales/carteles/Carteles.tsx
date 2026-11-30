/* Carteles: un «Canva» de la banda. Plantillas con la estética de BESTA
   (Jost, crema, noche y señal, el logo), fotos del directo o subidas,
   y los datos del bolo rellenados solos. Se exporta en PNG al tamaño
   de cada red o para imprimir. Los carteles guardados los ve toda la
   banda (ajustes «carteles»); las fotos subidas van al bucket público. */
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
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
import { FORMATS, LAYOUTS, exportPng, loadFonts, loadImage, render, type Assets, type Format, type Layout, type PosterDesign, type Tone } from "./engine";

const SETTINGS_ID = "carteles";
const LIBRARY = [
  ...Array.from({ length: 13 }, (_, i) => `/img/directo/${String(i + 1).padStart(2, "0")}.jpg`),
  "/img/grupo.jpg", "/img/escenario-azul.jpg", "/img/escenario-atardecer.jpg", "/img/no-me-sale-olvidarte.jpg",
];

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
    cv.getContext("2d")!.drawImage(bmp, 0, 0, cv.width, cv.height);
    return (await new Promise<Blob | null>(r => cv.toBlob(r, "image/jpeg", 0.9))) ?? file;
  } catch { return file; }
}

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
  const cv = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const upcoming = useMemo(() => upcomingGigs(gigs).filter(g => g.status !== "cancelado"), [gigs]);

  const edit = (p: Partial<PosterDesign>) => { setD(x => (x ? { ...x, ...p } : x)); setDirty(true); };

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
  // pintar
  useEffect(() => { if (d && cv.current && assets.logoCrema !== undefined) render(cv.current, d, assets); }, [d, assets]);

  // arrastrar la foto en la vista previa para encuadrar
  const drag = useRef<{ x: number; y: number; fx: PosterDesign["fx"] } | null>(null);
  const onDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!d?.photo || !LAYOUTS[d.layout].photo) return;
    (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, fx: d.fx };
  };
  const onMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!drag.current || !d) return;
    const r = (e.target as HTMLCanvasElement).getBoundingClientRect();
    const k = 1 / Math.max(1, d.fx.zoom);
    const nx = drag.current.fx.x - (e.clientX - drag.current.x) / r.width * k;
    const ny = drag.current.fx.y - (e.clientY - drag.current.y) / r.height * k;
    edit({ fx: { ...d.fx, x: Math.min(1, Math.max(0, nx)), y: Math.min(1, Math.max(0, ny)) } });
  };
  const onUp = () => { drag.current = null; };

  async function save() {
    if (!d) return;
    setBusy("guardando");
    try {
      let photo = d.photo;
      if (photo?.startsWith("blob:")) {
        const blob = await fetch(photo).then(r => r.blob());
        photo = await api.uploadFile("web", new File([blob], `cartel-${d.id}.jpg`, { type: "image/jpeg" }));
      }
      const next: PosterDesign = { ...d, photo, name: d.name.trim() || `${LAYOUTS[d.layout].name} ${d.title}`.trim(), updatedAt: new Date().toISOString(), by: me.name };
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
    setD(null); setDirty(false);
    toast("Cartel borrado", "ok");
  }
  async function download(share = false) {
    if (!d) return;
    setBusy(share ? "preparando" : "exportando");
    try {
      await loadFonts();
      const blob = await exportPng(d, assets);
      const name = `besta-${d.layout}-${d.format}-${(d.title || "cartel").toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.png`;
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

  const usedPhotos = [...new Set(saved.map(x => x.photo).filter((p): p is string => !!p && !LIBRARY.includes(p)))];

  // ---------- portada: elegir plantilla o abrir uno guardado ----------
  if (!d) return (
    <main className="px-4 sm:px-6 lg:px-10 pt-6 md:pt-10 pb-12 flex flex-col gap-6 max-w-[1400px]">
      <button type="button" onClick={() => nav("/media")} className="self-start font-mono text-xs text-crema/70 hover:text-crema inline-flex items-center gap-1.5"><Icon name="atras" size={14} />media</button>
      <header className="flex flex-col gap-2">
        <p className="font-mono text-[11px] tracking-[.2em] text-senal">CARTELES</p>
        <h1 className="text-[34px] md:text-[48px] font-extrabold tracking-[-.04em] leading-none">haz un cartel<span className="text-senal">.</span></h1>
        <p className="text-crema/70 max-w-[620px]">Plantillas con la estética de la banda. Elige una, pon la foto y los datos del bolo se rellenan solos. Se descarga en PNG para cada red o para imprimir.</p>
      </header>
      <section className="flex flex-col gap-3">
        <h2 className="font-mono text-[11px] tracking-[.16em] text-crema/55">EMPEZAR DESDE UNA PLANTILLA</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {(Object.keys(LAYOUTS) as Layout[]).map(k => (
            <TemplateCard key={k} layout={k} onPick={() => { setD(blank(k, gigs)); setDirty(true); }} gigs={gigs} assets={assets} />
          ))}
        </div>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="font-mono text-[11px] tracking-[.16em] text-crema/55">CARTELES DE LA BANDA · {saved.length}</h2>
        {!saved.length && <p className="text-sm text-crema/60">Todavía no hay ninguno guardado. Los que guardéis salen aquí para reutilizarlos.</p>}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {saved.map(x => (
            <button key={x.id} type="button" onClick={() => { setD(x); setDirty(false); }} className="text-left rounded-[18px] bg-tubo hover:bg-tubo-alto p-2 flex flex-col gap-2">
              <Thumb design={x} assets={assets} />
              <span className="px-1 pb-1">
                <span className="block font-semibold truncate">{x.name}</span>
                <span className="block font-mono text-[11px] text-crema/55">{LAYOUTS[x.layout].name} · {FORMATS[x.format].label}{x.by ? ` · ${x.by}` : ""}</span>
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
  return (
    <main className="px-4 sm:px-6 lg:px-8 pt-5 pb-12 flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => { if (!dirty || confirm("Hay cambios sin guardar. ¿Salir igualmente?")) { setD(null); setDirty(false); } }} className="font-mono text-xs text-crema/70 hover:text-crema inline-flex items-center gap-1.5 mr-2"><Icon name="atras" size={14} />carteles</button>
        <Input aria-label="Nombre del cartel" value={d.name} onChange={e => edit({ name: e.target.value })} placeholder="nombre del cartel" className="!h-10 max-w-[280px]" />
        <span className="font-mono text-[11px] text-crema/55">{dirty ? "sin guardar" : "guardado"}</span>
        <span className="ml-auto flex flex-wrap gap-2">
          <Button onClick={() => { setD({ ...d, id: uid(), name: `${d.name} (copia)` }); setDirty(true); }}>duplicar</Button>
          <Button onClick={save} disabled={!!busy}>{busy === "guardando" ? "guardando…" : "guardar"}</Button>
          <Button variant="primary" onClick={() => download(false)} disabled={!!busy}><Icon name="descargar" size={16} />{busy === "exportando" ? "exportando…" : "descargar PNG"}</Button>
          {typeof navigator !== "undefined" && "share" in navigator && <Button onClick={() => download(true)} disabled={!!busy} className="md:hidden">compartir</Button>}
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px] items-start">
        {/* vista previa */}
        <div className="lg:sticky lg:top-4 flex flex-col items-center gap-2 rounded-[20px] bg-tubo p-3 sm:p-5">
          <canvas ref={cv} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            className={cx("max-w-full h-auto shadow-2xl rounded-md touch-none", hasPhoto && d.photo && "cursor-grab active:cursor-grabbing")}
            style={{ aspectRatio: `${f.w} / ${f.h}`, maxHeight: "min(78vh, 900px)", width: f.w >= f.h ? "100%" : "auto" }} />
          <p className="font-mono text-[11px] text-crema/55">{f.w} × {f.h} px · {f.hint}{hasPhoto && d.photo ? " · arrastra la foto para encuadrar" : ""}</p>
        </div>

        {/* controles */}
        <div className="flex flex-col gap-4 min-w-0">
          <Panel title="plantilla y tamaño">
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(LAYOUTS) as Layout[]).map(k => (
                <button key={k} type="button" onClick={() => edit({ layout: k })} className={cx("h-9 px-3 rounded-full text-sm border", d.layout === k ? "bg-crema text-noche border-crema" : "border-crema/20 text-crema/75 hover:border-crema/50")}>{LAYOUTS[k].name}</button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(FORMATS) as Format[]).map(k => (
                <button key={k} type="button" onClick={() => edit({ format: k })} title={FORMATS[k].hint} className={cx("h-9 px-3 rounded-full text-sm border", d.format === k ? "bg-senal text-noche border-senal" : "border-crema/20 text-crema/75 hover:border-crema/50")}>{FORMATS[k].label}</button>
              ))}
            </div>
          </Panel>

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

          {hasPhoto && (
            <Panel title="foto">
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

          {(d.layout === "gira" || d.layout === "tipo" || d.layout === "soldout" || (d.layout === "bolo" && d.format === "pantalla")) && (
            <Panel title="color">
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

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-[20px] bg-tubo p-4 flex flex-col gap-3">
      <h2 className="font-mono text-[11px] tracking-[.16em] uppercase text-crema/55">{title}</h2>
      {children}
    </section>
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
      const photo = design.photo ? await loadImage(design.photo).catch(() => null) : null;
      if (!live || !ref.current) return;
      const full = document.createElement("canvas");
      render(full, design, { ...assets, photo });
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

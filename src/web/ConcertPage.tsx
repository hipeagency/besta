/* Página del enlace de compra de un concierto: besta.es/concierto/<evento>/.
   La sirve el Worker (worker/index.js) con la vista previa de ese bolo; aquí
   se pinta según besta.public_event:
     · venta: el selector de entradas abierto (bolo publicado o venta privada)
     · próximamente: con cuenta atrás si la venta tiene fecha de inicio
     · oculto: solo «entradas próximamente», sin contar nada del bolo */
import { useEffect, useState } from "react";
import { api } from "@/data/api";
import type { PublicEvent } from "@/data/types";
import { onlineOpen } from "@/data/tickets";
import { dateLabel } from "@/lib/format";
import { ToastProvider } from "@/components/ui";
import { TicketDrawer, type IslandEvent } from "./WebIslands";
import { SubscribeForm } from "./Subscribe";

const idFromUrl = () => decodeURIComponent(location.pathname.match(/^\/concierto\/([^/]+)/)?.[1] ?? new URL(location.href).searchParams.get("e") ?? "");

export default function ConcertPage() {
  const [id] = useState(idFromUrl);
  const [data, setData] = useState<PublicEvent | null | undefined>(undefined);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!id) { setData(null); return; }
    api.publicEvent(id).then(setData).catch(() => setData(null));
  }, [id]);

  if (data === undefined) return <Shell><p className="text-crema/60">cargando…</p></Shell>;
  if (data === null) return <Shell><h1 className="text-4xl font-extrabold">este enlace no existe</h1><HomeLink /></Shell>;
  if (data.state === "cancelado") return <Shell><h1 className="text-4xl font-extrabold">este concierto se ha cancelado</h1><HomeLink /></Shell>;

  if ("hidden" in data && data.hidden) return (
    <Shell>
      <p className="font-mono text-senal tracking-wider text-sm">ENTRADAS</p>
      <h1 className="text-5xl font-extrabold tracking-[-.03em] leading-none">próximamente</h1>
      <Soon opensAt={data.opensAt} />
      <Notify />
    </Shell>
  );

  const { gig: g, event: e } = data as Extract<PublicEvent, { gig: unknown }>;
  const image = g.poster || e.image || "/img/escenario-azul.jpg";
  const ev: IslandEvent = {
    id: e.id, name: e.name, city: g.city, venue: g.venue, address: g.address, guest: g.guest, acoustic: g.acoustic, date: g.date, time: g.time,
    priceCents: e.priceCents, maxPerOrder: e.maxPerOrder, image, types: e.types, notice: e.notice, docs: e.docs,
  };
  const soldOut = !!g.soldOut || e.stock === "agotado";
  // Se compra si la venta está abierta y algún tipo online ya está en fecha.
  const ended = !!e.salesEnd && Date.parse(e.salesEnd) < Date.now();
  const buyable = data.state === "venta" && !soldOut && !ended && (e.types ?? []).some(t => onlineOpen(t));
  const when = [g.date ? `${dateLabel(g.date)} ${g.date.slice(0, 4)}` : "fecha por confirmar", g.time].filter(Boolean).join(" · ");

  return (
    <ToastProvider>
      <Shell>
        <img src={image} alt={`Cartel de besta en ${g.city}`} className="w-full rounded-2xl" />
        <p className="font-mono text-senal tracking-wider text-sm">{when}</p>
        <h1 className="text-4xl font-extrabold tracking-[-.02em] leading-none">besta en {g.city}</h1>
        {(g.acoustic || g.guest) && <p className="text-xl font-semibold text-senal -mt-2">{[g.acoustic ? "en acústico" : "", g.guest ? `+ ${g.guest}` : ""].filter(Boolean).join(" · ")}</p>}
        <p className="text-crema/80">{[g.event, g.venue].filter(Boolean).join(" · ")}</p>
        {(g.venue || g.address) && (
          <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([g.venue, g.address, g.city].filter(Boolean).join(", "))}`}
            target="_blank" rel="noopener" className="text-sm text-crema/80 underline underline-offset-2">📍 {g.address || `${g.venue}, ${g.city}`}</a>
        )}
        {soldOut ? (
          <p className="rounded-2xl bg-crema text-noche p-4 font-semibold">Agotado.</p>
        ) : buyable ? (
          <button type="button" onClick={() => setOpen(true)} className="h-12 rounded-full bg-senal text-noche font-semibold">comprar entradas</button>
        ) : (
          <>
            <p className="text-2xl font-bold">entradas aún no disponibles</p>
            <Soon opensAt={data.opensAt} />
            <Notify />
          </>
        )}
        {!data.private && <HomeLink />}
      </Shell>
      {buyable && open && <TicketDrawer ev={ev} onClose={() => setOpen(false)} />}
    </ToastProvider>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="max-w-[520px] mx-auto px-5 py-12 flex flex-col gap-5 min-h-dvh">
      <a href="/" className="logo-crop w-24"><img src="/img/logo-crema.png" alt="besta" /></a>
      {children}
    </main>
  );
}

const HomeLink = () => <a href="/#directo" className="text-sm underline text-crema/70">ver todos los conciertos</a>;

function Notify() {
  return (
    <div className="flex flex-col gap-2 pt-2">
      <p className="text-crema/80">Apúntate y te avisamos cuando salgan.</p>
      <SubscribeForm source="enlace-concierto" initial={["fechas"]} compact />
    </div>
  );
}

/* Cuenta atrás hasta que se abre la venta; sin fecha, «próximamente». Al llegar, recarga. */
function Soon({ opensAt }: { opensAt?: string }) {
  const [now, setNow] = useState(Date.now());
  const at = opensAt ? Date.parse(opensAt) : NaN;
  useEffect(() => {
    if (!Number.isFinite(at)) return;
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= at) { clearInterval(t); setTimeout(() => location.reload(), 1500); }
    }, 1000);
    return () => clearInterval(t);
  }, [at]);
  if (!Number.isFinite(at)) return <p className="text-crema/70">Las entradas saldrán próximamente.</p>;
  const s = Math.max(0, Math.floor((at - now) / 1000));
  const parts = [[Math.floor(s / 86400), "días"], [Math.floor(s / 3600) % 24, "horas"], [Math.floor(s / 60) % 60, "min"], [s % 60, "seg"]] as const;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-crema/70">A la venta el {new Date(at).toLocaleString("es-ES", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}.</p>
      <div className="grid grid-cols-4 gap-2" aria-live="polite">
        {parts.map(([n, l]) => (
          <div key={l} className="rounded-2xl bg-tubo py-3 text-center">
            <div className="font-mono text-3xl">{String(n).padStart(2, "0")}</div>
            <div className="text-xs text-crema/60">{l}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

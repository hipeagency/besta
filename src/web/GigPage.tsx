/* Página de un bolo: besta.es/bolo/<id>/. La sirve el Worker con la vista
   previa de ese bolo; aquí se pinta la info (cartel, fecha, sala, dirección,
   acústico, invitado) y cómo entrar: comprar, enlace externo, entrada
   gratuita o «entradas próximamente». */
import { useEffect, useState } from "react";
import { api } from "@/data/api";
import type { Gig } from "@/data/types";
import { dateLabel, isPast } from "@/lib/format";
import { SubscribeForm } from "./Subscribe";

const idFromUrl = () => decodeURIComponent(location.pathname.match(/^\/bolo\/([^/]+)/)?.[1] ?? "");
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export default function GigPage() {
  const [data, setData] = useState<{ gig: Gig; eventId?: string } | null | undefined>(undefined);
  useEffect(() => {
    const id = idFromUrl();
    if (!id) { setData(null); return; }
    api.publicGig(id).then(setData).catch(() => setData(null));
  }, []);

  if (data === undefined) return <Shell><p className="text-crema/60">cargando…</p></Shell>;
  if (data === null) return <Shell><h1 className="text-4xl font-extrabold">este concierto no está en la web</h1><HomeLink /></Shell>;

  const { gig: g, eventId } = data;
  const past = !!g.date && isPast(g.date);
  const when = !g.date ? "fecha por confirmar"
    : g.dateTbc ? `${MONTHS[Number(g.date.slice(5, 7)) - 1]} ${g.date.slice(0, 4)} · día por confirmar`
    : `${dateLabel(g.date)} ${g.date.slice(0, 4)} · ${g.time || "hora por confirmar"}`;
  const extra = [g.acoustic ? "en acústico" : "", g.guest ? `+ ${g.guest}` : ""].filter(Boolean).join(" · ");
  const place = [g.event, g.venue || "sala por confirmar"].filter(Boolean).join(" · ");
  const maps = g.venue || g.address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([g.venue, g.address, g.city].filter(Boolean).join(", "))}` : "";

  return (
    <Shell>
      {g.poster && <img src={g.poster} alt={`Cartel de besta en ${g.city}`} className="w-full rounded-2xl" />}
      <p className="font-mono text-senal tracking-wider text-sm uppercase">{when}{g.doors ? ` · puertas ${g.doors}` : ""}</p>
      <h1 className="text-4xl font-extrabold tracking-[-.02em] leading-none">besta en {g.city || "ciudad por confirmar"}</h1>
      {extra && <p className="text-xl font-semibold text-senal -mt-2">{extra}</p>}
      <p className="text-crema/80">{place}</p>
      {maps && <a href={maps} target="_blank" rel="noopener" className="text-sm text-crema/80 underline underline-offset-2 -mt-3">📍 {g.address || `${g.venue}, ${g.city}`}</a>}

      {past ? <p className="rounded-2xl bg-crema/10 p-4">Este concierto ya pasó. ¡Gracias a quien vino!</p>
        : g.soldOut ? <p className="rounded-2xl bg-crema text-noche p-4 font-semibold">Agotado.</p>
        : g.ticketing === "propia" && eventId ? <a href={`/concierto/${encodeURIComponent(eventId)}/`} className="h-12 rounded-full bg-senal text-noche font-semibold grid place-items-center">entradas</a>
        : g.ticketing === "externa" && g.externalUrl ? <a href={g.externalUrl} target="_blank" rel="noopener" className="h-12 rounded-full bg-senal text-noche font-semibold grid place-items-center">entradas</a>
        : g.ticketing === "ninguna" ? <p className="rounded-2xl bg-crema/10 p-4 text-center"><span className="font-semibold text-senal">Entrada gratuita.</span> No hace falta entrada: ven directamente.</p>
        : <div className="flex flex-col gap-2"><p className="text-2xl font-bold">entradas próximamente</p><p className="text-crema/80">Apúntate y te avisamos cuando salgan.</p><SubscribeForm source="pagina-bolo" initial={["fechas"]} compact /></div>}
      <HomeLink />
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="max-w-[560px] mx-auto px-5 py-12 flex flex-col gap-5 min-h-dvh">
      <a href="/" className="logo-crop w-24"><img src="/img/logo-crema.png" alt="besta" /></a>
      {children}
    </main>
  );
}

const HomeLink = () => <a href="/#directo" className="text-sm underline text-crema/70">ver todos los conciertos</a>;

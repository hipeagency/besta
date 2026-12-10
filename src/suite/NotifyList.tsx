/* Avisar a la lista: bolo, merch o canción nueva. Se escribe el email
   (con un texto ya propuesto), se manda una prueba a uno mismo y luego
   la campaña a quien eligió ese interés en la web. */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/data/api";
import type { Gig, NewsInput, Product, TicketEvent, Topic } from "@/data/types";
import { dateLong, dateShort, eur, gigTitle, monthLong } from "@/lib/format";
import { Button, Field, Input, Modal, Textarea, useToast } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import { useMe } from "./session";
import { UploadButton } from "./UploadButton";
import { buyLink } from "./BuyLink";

export const TOPIC_LABEL: Record<Topic, string> = { fechas: "conciertos", merch: "merch", lanzamientos: "canciones nuevas" };

// ---------- borradores ya escritos ----------
export function gigDraft(g: Gig, ev?: TicketEvent): NewsInput {
  const t = g.teaser;
  const city = !t || t.city ? g.city : "";
  const exact = (!t || t.date === "exacta") && !g.dateTbc;
  const date = !g.date ? "" : exact ? dateLong(g.date) : monthLong(g.date);
  const venue = [!t || t.event ? g.event : "", !t || t.venue ? g.venue : ""].filter(Boolean).join(", ");
  if (t) return {
    topic: "fechas", subject: `besta prepara algo${city ? ` en ${city}` : ""}`, title: city ? `algo se cuece en ${city}` : "concierto nuevo a la vista",
    body: [`Tenemos concierto nuevo${date ? ` en ${date}` : ""} y aún no lo podemos contar todo.`, "Te avisaremos antes que a nadie cuando lo desvelemos."].join("\n\n"),
    ctaLabel: "ver en la web", ctaUrl: "https://besta.es/#directo", image: g.poster || "/img/escenario-azul.jpg",
  };
  const own = g.ticketing === "propia" && ev;
  return {
    topic: "fechas", subject: `besta en ${gigTitle(g)}${g.date ? ` · ${exact ? dateShort(g.date) : date}` : ""}`, title: `nos vemos en ${gigTitle(g)}`,
    body: [`${date ? `${date[0].toUpperCase()}${date.slice(1)}` : "Fecha por confirmar"}${venue ? `, ${venue}` : ""}${g.time && exact ? `. Empezamos a las ${g.time}` : ""}.`,
      ...(g.acoustic ? ["En acústico."] : []),
      ...(g.guest ? [`Con ${g.guest} de artista invitado.`] : []),
      own ? "Las entradas ya están a la venta en besta.es: te llegan al momento con tu QR." : g.externalUrl ? "Entradas e info en el enlace de abajo." : "Te esperamos."].join("\n\n"),
    ctaLabel: own ? "comprar entradas" : g.externalUrl ? "entradas e info" : "ver en la web",
    ctaUrl: own ? buyLink(ev.id) : g.externalUrl || "https://besta.es/#directo",
    image: g.poster || ev?.image || "/img/escenario-azul.jpg",
  };
}

/* Una línea por bolo para el aviso de gira, con solo lo que ya se puede
   contar: en los bolos en secreto, lo no desvelado sale «por desvelar». */
export function tourLine(g: Gig): string {
  const t = g.teaser;
  const date = !g.date ? "fecha por confirmar"
    : t && t.date !== "exacta" ? monthLong(g.date)
    : g.dateTbc ? `${monthLong(g.date)} (día por confirmar)`
    : dateLong(g.date);
  const place = [!t || t.city ? g.city : "", !t || t.event ? g.event : "", !t || t.venue ? g.venue : ""].filter(Boolean);
  const extra = [g.acoustic ? "en acústico" : "", g.guest ? `con ${g.guest}` : "", g.soldOut ? "agotado" : ""].filter(Boolean);
  return [date, place.length ? place.join(", ") : "por desvelar", ...extra].join(" · ");
}

/* Aviso de gira o de varias fechas a la vez: la lista se escribe sola
   y el resto (asunto, titular, texto de arriba) es para personalizar. */
export function tourDraft(gigs: Gig[], events: TicketEvent[]): NewsInput {
  const sorted = [...gigs].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
  const selling = sorted.some(g => !g.teaser && !g.soldOut && (g.externalUrl || (g.ticketing === "propia" && events.some(e => e.gigId === g.id))));
  const n = sorted.length;
  return {
    topic: "fechas",
    subject: n === 1 ? `besta en ${gigTitle(sorted[0])}` : `besta de gira: ${n} fechas`,
    title: n === 1 ? "concierto nuevo" : "nos vamos de gira",
    body: [
      n === 1 ? "Tenemos concierto nuevo:" : `Tenemos ${n} fechas nuevas:`,
      sorted.map(tourLine).join("\n"),
      selling ? "Las entradas ya están a la venta: todas las fechas y entradas en la web." : "Todas las fechas en la web. Te avisaremos cuando salgan las entradas.",
    ].join("\n\n"),
    ctaLabel: selling ? "ver fechas y entradas" : "ver fechas",
    ctaUrl: "https://besta.es/#directo",
    image: "/img/escenario-azul.jpg",
  };
}

export const productDraft =(p: Pick<Product, "name" | "priceCents">): NewsInput => ({
  topic: "merch", subject: `merch nuevo de besta: ${p.name}`, title: p.name.toLowerCase(),
  body: `Ya tenemos ${p.name} por ${eur(p.priceCents)}.\n\nPídelo en la web y lo recoges en el próximo concierto, o te lo mandamos.`,
  ctaLabel: "lo quiero", ctaUrl: "https://besta.es/#merch",
});

export const songDraft = (): NewsInput => ({
  topic: "lanzamientos", subject: "canción nueva de besta", title: "canción nueva",
  body: "Ya está fuera nuestra canción nueva, en todas las plataformas.\n\nPonla alta.",
  ctaLabel: "escuchar en Spotify", ctaUrl: "https://open.spotify.com/intl-es/artist/14kN0Ny6BdnaWg1dShpZSe",
});

export const blankDraft = (topic: Topic): NewsInput => ({ topic, subject: "", title: "", body: "", ctaLabel: "ver en la web", ctaUrl: "https://besta.es" });

export function useNewsStats(enabled = true) {
  return useQuery({ queryKey: ["newsletter"], queryFn: () => api.newsletterStats(), enabled, staleTime: 60e3, retry: 0 });
}

/* Botón que abre el aviso con un borrador ya escrito. */
export function NotifyButton({ draft, label = "avisar a la lista", size = "md" }: { draft: NewsInput; label?: string; size?: "sm" | "md" }) {
  const { me } = useMe();
  const [open, setOpen] = useState(false);
  if (me.role !== "admin") return null;
  return (
    <>
      <Button size={size} onClick={() => setOpen(true)}><Icon name="nota" size={16} />{label}</Button>
      {open && <NotifyList draft={draft} onClose={() => setOpen(false)} />}
    </>
  );
}

export function NotifyList({ draft, onClose }: { draft: NewsInput; onClose: () => void }) {
  const { me } = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const stats = useNewsStats();
  const [d, setD] = useState<NewsInput>(draft);
  const [busy, setBusy] = useState<"" | "prueba" | "envio">("");
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setD(draft), [draft]);
  const set = <K extends keyof NewsInput>(k: K, v: NewsInput[K]) => { setD(x => ({ ...x, [k]: v })); setConfirm(false); };
  const n = stats.data?.byTopic[d.topic];

  async function run(kind: "prueba" | "envio") {
    setBusy(kind);
    try {
      if (kind === "prueba") {
        await api.newsletterSend(d, me.email);
        toast(`Prueba enviada a ${me.email}`, "ok");
      } else {
        const r = await api.newsletterSend(d);
        toast(`Aviso enviado a ${r.recipients ?? n} personas`, "ok");
        qc.invalidateQueries({ queryKey: ["newsletter"] });
        onClose();
      }
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy("");
    }
  }

  return (
    <Modal open onClose={onClose} title={`avisar de ${TOPIC_LABEL[d.topic]}`}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-crema/75">
          {stats.isPending ? "contando la lista…"
            : stats.error ? `No se ha podido leer la lista: ${(stats.error as Error).message}`
            : <>Le llega a <b className="text-crema">{n} {n === 1 ? "persona" : "personas"}</b> que pidieron avisos de {TOPIC_LABEL[d.topic]} (de {stats.data!.total} en la lista).</>}
        </p>
        <Field label="asunto">{id => <Input id={id} value={d.subject} maxLength={120} onChange={e => set("subject", e.target.value)} />}</Field>
        <Field label="titular">{id => <Input id={id} value={d.title} maxLength={120} onChange={e => set("title", e.target.value)} />}</Field>
        <Field label="texto" hint="Una línea en blanco separa párrafos.">{id => <Textarea id={id} rows={5} value={d.body} maxLength={2000} onChange={e => set("body", e.target.value)} />}</Field>
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_2fr] gap-3">
          <Field label="botón">{id => <Input id={id} value={d.ctaLabel ?? ""} maxLength={40} onChange={e => set("ctaLabel", e.target.value)} />}</Field>
          <Field label="enlace del botón">{id => <Input id={id} value={d.ctaUrl ?? ""} onChange={e => set("ctaUrl", e.target.value)} />}</Field>
        </div>
        {d.image && <img src={d.image} alt="" className="w-full max-h-60 object-contain rounded-xl bg-noche" />}
        <div className="flex gap-2 items-end">
          <Field label="imagen (opcional)" hint="El cartel o post, o una de la web como /img/escenario-azul.jpg" className="flex-1">{id => <Input id={id} value={d.image ?? ""} onChange={e => set("image", e.target.value)} />}</Field>
          <UploadButton accept="image/*" label="subir" done="Imagen subida" onFile={async file => set("image", await api.uploadFile("web", file))} />
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button onClick={() => run("prueba")} disabled={!!busy || !me.email}>{busy === "prueba" ? "enviando…" : "mandarme una prueba"}</Button>
          {!confirm
            ? <Button variant="primary" onClick={() => setConfirm(true)} disabled={!!busy || !n}>enviar a la lista</Button>
            : <Button variant="primary" onClick={() => run("envio")} disabled={!!busy}>{busy === "envio" ? "enviando…" : `sí, enviar a ${n}`}</Button>}
        </div>
        {confirm && <p className="text-xs text-crema/65">Se envía al momento y no se puede deshacer.</p>}
      </div>
    </Modal>
  );
}

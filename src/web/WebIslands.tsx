/* Lo interactivo de la web pública: compra de entradas, formulario
   de contratación y newsletter. La página es HTML estático; esto se
   engancha a los botones con data-tickets / data-contact. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "@/data/api";
import type { EventDoc, TicketType, Topic } from "@/data/types";
import { eventTypes, onlineClosedReason, onlineOpen, type Stock } from "@/data/tickets";
import { SubscribeForm } from "./Subscribe";
import { radioAudio } from "./content";
import Cookies from "./Cookies";
import { Captcha, useCaptcha } from "./Captcha";
import { EventNotice } from "./EventNotice";
import { PosterLightbox } from "./Poster";
import { Button, Field, Input, Modal, Stepper, Textarea, ToastProvider, useToast } from "@/components/ui";
import { cx, dateLabel, eur } from "@/lib/format";
import { Icon } from "@/components/ui/icons";

export interface IslandEvent {
  id: string; name: string; city: string; venue: string; date: string; time: string;
  priceCents: number; maxPerOrder: number; image: string;
  types?: TicketType[]; notice?: string; docs?: EventDoc[]; address?: string; guest?: string; acoustic?: boolean;
}

export default function WebIslands({ events }: { events: IslandEvent[] }) {
  const [eventId, setEventId] = useState<string | null>(null);
  const [contact, setContact] = useState(false);
  const [avisame, setAvisame] = useState<Topic | null>(null);
  const [gallery, setGallery] = useState(false);
  const [nlSlot, setNlSlot] = useState<Element | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [radio, setRadio] = useState(false);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-tickets],[data-avisame],[data-contact],[data-gallery],[data-radio]");
      if (!el) return;
      if (el.dataset.tickets) setEventId(el.dataset.tickets);
      else if (el.dataset.avisame) setAvisame(el.dataset.avisame as Topic);
      else if ("gallery" in el.dataset) setGallery(true);
      else if ("radio" in el.dataset) setRadio(true);
      else setContact(true);
    };
    document.addEventListener("click", onClick);
    setNlSlot(document.querySelector("[data-newsletter]"));
    const url = new URL(location.href);
    // Enlace directo a la compra de un concierto: besta.es/?entradas=<id del evento>.
    // El id no cambia aunque se editen precios o tipos: se puede dar a la sala antes.
    const want = url.searchParams.get("entradas");
    if (want) {
      // Si no está en la web (venta privada, aún sin publicar…), su página dice qué pasa.
      if (events.some(e => e.id === want)) setEventId(want);
      else location.replace(`/concierto/${encodeURIComponent(want)}/`);
    }
    // Vuelta del email de doble confirmación de Brevo (?suscrito=1).
    if (url.searchParams.has("suscrito")) {
      setConfirmed(true);
      url.searchParams.delete("suscrito");
      history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
    return () => document.removeEventListener("click", onClick);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const ev = events.find(e => e.id === eventId) ?? null;

  return (
    <ToastProvider>
      {ev && <TicketDrawer ev={ev} onClose={() => setEventId(null)} />}
      <ContactModal open={contact} onClose={() => setContact(false)} />
      {gallery && <Gallery onClose={() => setGallery(false)} />}
      {nlSlot && createPortal(<SubscribeForm source="pie" compact />, nlSlot)}
      <Modal open={!!avisame} onClose={() => setAvisame(null)} title={avisame === "merch" ? "te avisamos del merch" : "te avisamos"} tone="crema">
        {avisame && <SubscribeForm key={avisame} source={`avisame-${avisame}`} tone="crema" />}
      </Modal>
      <Modal open={radio} onClose={() => setRadio(false)} title="besta en la radio">
        <p className="text-[15px] leading-relaxed mb-4">Nuestra entrevista en Ràdio Castelldefels 98.0 FM.</p>
        {radio && <audio src={radioAudio} controls autoPlay preload="none" className="w-full" />}
      </Modal>
      <Modal open={confirmed} onClose={() => setConfirmed(false)} title="¡confirmado!" tone="crema">
        <p className="text-[17px] leading-relaxed">Ya estás dentro. Te escribiremos solo cuando haya algo que contar: fechas nuevas, preventa y lanzamientos.</p>
      </Modal>
      <Cookies />
    </ToastProvider>
  );
}

// ---------- compra ----------
type WebType = TicketType & { stock?: Stock };

export function TicketDrawer({ ev, onClose }: { ev: IslandEvent; onClose: () => void }) {
  // Lo del build mientras llega lo de ahora (precios, límites y lo que queda).
  // Las de taquilla también: no se compran aquí, pero se ve la diferencia de precio.
  const [types, setTypes] = useState<WebType[]>(() => eventTypes(ev).filter(t => t.active));
  // Nunca cuántas quedan: solo si está agotado, si quedan pocas y si se vende rápido.
  const [stock, setStock] = useState<Stock | null>(null);
  const [selling, setSelling] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [email, setEmail] = useState("");
  const [nl, setNl] = useState(false);
  const [step, setStep] = useState<"form" | "paying">("form");
  // Al ir al pago: la dirección de Stripe (para «pulsa aquí» si tarda) y si ya tarda.
  const [payUrl, setPayUrl] = useState("");
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState("");
  const captcha = useCaptcha();
  // Lo de la web compilada mientras llega lo de ahora (se puede haber cambiado después).
  const [info, setInfo] = useState<{ notice?: string; docs?: EventDoc[] }>({ notice: ev.notice, docs: ev.docs });
  // La foto del bolo: la de la web compilada hasta que llega la de ahora (el cartel se puede subir después).
  const [image, setImage] = useState(ev.image);
  const [poster, setPoster] = useState(false);

  useEffect(() => {
    api.publicTickets(ev.id).then(r => { setStock(r.stock); setSelling(r.selling); if (r.types.length) setTypes(r.types); setInfo({ notice: r.notice, docs: r.docs }); if (r.image) setImage(r.image); }).catch(() => setStock(null)).finally(() => setLoaded(true));
  }, [ev.id]);

  // Con la compra abierta, la dirección es la del concierto: se puede copiar o
  // recargar y lleva aquí mismo. Al cerrar vuelve a la de antes.
  const shareUrl = `${location.origin}/concierto/${encodeURIComponent(ev.id)}/`;
  useEffect(() => {
    const before = location.pathname + location.search + location.hash;
    if (location.pathname !== new URL(shareUrl).pathname) history.replaceState(history.state, "", shareUrl);
    return () => { if (!before.startsWith("/concierto/")) history.replaceState(history.state, "", before); };
  }, [shareUrl]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", h);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", h); document.body.style.overflow = ""; };
  }, [onClose]);

  const open = types.filter(t => onlineOpen(t));
  // Con un solo tipo, empezamos con 2 como siempre; con varios, el comprador elige.
  useEffect(() => {
    if (loaded && open.length === 1) setQty(q => (Object.keys(q).length ? q : { [open[0].id]: 2 }));
  }, [loaded, open.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = Object.values(qty).reduce((s, n) => s + n, 0);
  const maxFor = (t: WebType) => {
    // Sin el número no se puede topar aquí: si se piden más de las que hay, lo dice el servidor.
    const room = ev.maxPerOrder - (total - (qty[t.id] ?? 0));
    return t.stock === "agotado" ? 0 : Math.max(0, room);
  };
  const amount = types.reduce((s, t) => s + (qty[t.id] ?? 0) * t.priceCents, 0);
  const soldOut = stock === "agotado" || (open.length > 0 && open.every(t => t.stock === "agotado"));
  const nothing = !open.length;

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!total) { setError("Elige al menos una entrada."); return; }
    const kid = types.find(t => t.needsAdult && (qty[t.id] ?? 0) > 0);
    if (kid && !types.some(t => !t.needsAdult && (qty[t.id] ?? 0) > 0)) { setError(`La entrada «${kid.name}» solo se puede comprar junto a una entrada de adulto.`); return; }
    try {
      setStep("paying"); setPayUrl(""); setSlow(false);
      const slowTimer = setTimeout(() => setSlow(true), 4000);
      const items = Object.entries(qty).filter(([, n]) => n > 0).map(([typeId, n]) => ({ typeId, qty: n }));
      const { redirectUrl } = await api.checkout({ eventId: ev.id, items, email, newsletter: nl, captcha: await captcha.token() });
      // Se va a Stripe Checkout (de prueba, directo a «gracias»). Si el
      // navegador tarda en abrirlo, a los 4 s sale «pulsa aquí».
      setPayUrl(redirectUrl);
      window.location.href = redirectUrl;
      void slowTimer;
    } catch (err) {
      setStep("form");
      setError((err as Error).message);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end lg:items-center lg:justify-center lg:p-8">
      <button type="button" aria-label="Cerrar" onClick={onClose} className="absolute inset-0 bg-black/60 anim-fade" />
      {/* Móvil: desde abajo y a todo el ancho, la foto arriba. Ordenador: una
          ventana ancha, la foto a la izquierda y la compra a la derecha. */}
      <aside role="dialog" aria-modal="true" aria-label={`Comprar entradas para ${ev.name}`}
        className="relative w-full h-[94dvh] overflow-y-auto bg-tubo rounded-t-3xl border-t border-crema/12 anim-sheet flex flex-col
          lg:flex-row lg:max-w-[1180px] lg:h-[min(860px,calc(100dvh-4rem))] lg:overflow-hidden lg:rounded-3xl lg:border">
        <div className="vig relative h-[180px] sm:h-[300px] lg:h-auto lg:w-[44%] shrink-0 overflow-hidden">
          {/* La foto del bolo de fondo, a sangre; al pulsarla, el cartel entero. */}
          <button type="button" onClick={() => setPoster(true)} aria-label="Ver el cartel" className="absolute inset-0 cursor-zoom-in">
            <img src={image} alt={`Cartel de besta en ${ev.city}`} className="size-full object-cover" />
          </button>
          <div className="scan absolute inset-0 pointer-events-none" />
        </div>
        <ShareButton url={shareUrl} title={`besta en ${ev.city} · ${dateLabel(ev.date).toLowerCase()}`} />
        <button type="button" onClick={onClose} aria-label="Cerrar" className="absolute z-10 top-3.5 right-3.5 size-11 rounded-full bg-noche text-xl">×</button>

        {poster && <PosterLightbox src={image} alt={`Cartel de besta en ${ev.city}`} onClose={() => setPoster(false)} />}

        <div className="lg:flex-1 lg:min-w-0 lg:overflow-y-auto">
        {step === "form" ? (
          <form onSubmit={pay} className="w-full max-w-[640px] mx-auto px-6 sm:px-7 lg:px-10 pt-6 lg:pt-16 pb-10 flex flex-col gap-5">
            <div>
              <p className="font-mono text-[13px] tracking-wider text-senal mb-1.5">{dateLabel(ev.date)} · {ev.time}</p>
              <h2 className="text-[32px] sm:text-[34px] lg:text-[44px] font-bold tracking-[-.02em] leading-none">besta en {ev.city}</h2>
              {(ev.acoustic || ev.guest) && <p className="mt-1 text-lg font-semibold text-senal">{[ev.acoustic ? "en acústico" : "", ev.guest ? `+ ${ev.guest}` : ""].filter(Boolean).join(" · ")}</p>}
              <p className="mt-1.5 text-crema/70">{ev.venue}</p>
              {(ev.venue || ev.address) && (
                <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([ev.venue, ev.address, ev.city].filter(Boolean).join(", "))}`}
                  target="_blank" rel="noopener" className="mt-1 inline-flex gap-1.5 text-sm text-crema/80 underline underline-offset-2">
                  📍 {ev.address || `${ev.venue}, ${ev.city}`}
                </a>
              )}
            </div>

            {soldOut ? (
              <p className="rounded-2xl bg-crema text-noche p-4 font-semibold">Agotado. Apúntate a la newsletter y te avisamos si salen más.</p>
            ) : nothing ? (
              <p className="rounded-2xl bg-crema text-noche p-4 font-semibold">Ahora mismo no hay entradas a la venta online.</p>
            ) : stock === "ultimas" ? (
              <p className="rounded-2xl bg-senal text-noche px-4 py-3 font-semibold">Quedan pocas entradas.</p>
            ) : selling ? (
              <p className="rounded-2xl bg-senal text-noche px-4 py-3 font-semibold">Se están vendiendo rápido.</p>
            ) : null}

            <ul className="flex flex-col gap-2">
              {[...types].sort((a, b) => Number(a.channel === "puerta") - Number(b.channel === "puerta")).map(t => {
                const why = onlineClosedReason(t);
                const door = t.channel === "puerta";
                const cheapest = Math.min(...types.filter(x => x.channel !== "puerta").map(x => x.priceCents));
                const saves = door && Number.isFinite(cheapest) && t.priceCents > cheapest ? t.priceCents - cheapest : 0;
                const out = t.stock === "agotado";
                const off = !!why || out;
                return (
                  <li key={t.id} className={cx("flex items-center justify-between gap-3 p-4 rounded-[18px] border border-crema/15", off && (door ? "border-dashed" : "opacity-55"))}>
                    <div className="min-w-0">
                      <div className="font-semibold first-letter:uppercase">{t.name}</div>
                      <div className="font-mono text-[13px] text-crema/70">
                        {t.priceCents ? eur(t.priceCents) : "gratis"}
                        {out ? " · agotada"
                          : why === "aún no" && t.salesStart ? ` · a la venta el ${dateTimeShort(t.salesStart)}`
                          : door ? " · solo en taquilla, el día del concierto"
                          : why ? ` · ${why === "terminada" ? "ya no está a la venta" : why}`
                          : t.stock === "ultimas" ? " · últimas entradas" : ""}
                      </div>
                      {t.note && <div className="text-[13px] text-crema/60 mt-0.5">{t.note}</div>}
                      {t.notice && <div className="text-[13px] text-senal mt-0.5 whitespace-pre-line">{t.notice}</div>}
                      {t.needsAdult && <div className="text-[13px] text-crema/60 mt-0.5">Solo junto a una entrada de adulto.</div>}
                      {saves > 0 && <div className="text-[13px] text-senal mt-0.5">Comprando online te ahorras {eur(saves)}.</div>}
                    </div>
                    {!off && <Stepper value={Math.min(qty[t.id] ?? 0, maxFor(t))} onChange={n => setQty(q => ({ ...q, [t.id]: n }))} min={0} max={maxFor(t)} />}
                  </li>
                );
              })}
            </ul>

            <EventNotice notice={info.notice} docs={info.docs} />

            <Field label="Email — aquí te llegan las entradas">
              {id => <Input id={id} type="email" required autoComplete="email" inputMode="email" placeholder="tu@email.com" value={email} onChange={e => setEmail(e.target.value)} className="h-[52px] bg-noche" />}
            </Field>

            <label className="flex gap-2.5 items-start text-sm leading-snug text-crema/80">
              <input type="checkbox" checked={nl} onChange={e => setNl(e.target.checked)} className="size-5 m-0 accent-senal shrink-0" />
              Quiero enterarme de próximos conciertos (opcional)
            </label>

            <div className="flex justify-between items-baseline pt-4 border-t border-crema/12">
              <span className="text-crema/80">Total · {total} {total === 1 ? "entrada" : "entradas"}</span>
              <span className="font-mono text-[30px]">{amount || !total ? eur(amount) : "gratis"}</span>
            </div>

            <Captcha c={captcha} />
            {error && <p role="alert" className="rounded-xl bg-crema text-noche px-4 py-3 text-sm">{error}</p>}

            <Button type="submit" variant="primary" size="lg" block disabled={soldOut || nothing || !total}>{total && !amount ? "reservar gratis" : "pagar con tarjeta"}</Button>
            <p className="text-center text-[13px] leading-relaxed text-crema/65">
              {total && !amount ? <>Te llegan al email con su QR. Sin pagar nada.</> : <>Pago seguro con Stripe · Apple Pay · Google Pay<br />¿Tienes un código de descuento? Lo pones en la pantalla de pago.</>}<br />
              Al {total && !amount ? "reservar" : "pagar"} aceptas las <a href="/legal/condiciones/" className="underline">condiciones de venta</a>
            </p>
          </form>
        ) : (
          <div className="w-full max-w-[640px] mx-auto px-7 py-12 flex flex-col gap-4 items-center text-center">
            <div className="relative size-[72px] grid place-items-center text-senal" role="status" aria-live="polite">
              <span className="absolute inset-0 rounded-full border-4 border-senal/20 border-t-senal animate-spin" />
              <Icon name="flecha" size={28} />
            </div>
            <h2 className="text-[28px] font-bold">{amount ? (payUrl ? "abriendo el pago seguro…" : "preparando tu pedido…") : "apuntando tus entradas…"}</h2>
            <p className="text-sm text-crema/60 -mt-2">Tarda unos segundos, no cierres esta ventana.</p>
            <p className="text-crema/75 leading-relaxed">{amount
              ? <>Tus {total} {total === 1 ? "entrada queda reservada" : "entradas quedan reservadas"} 30 minutos. Al pagar te llegan al email con su QR.</>
              : <>Te llegan al email con su QR en un momento.</>}</p>
            {slow && payUrl && (
              <a href={payUrl} className="mt-2 h-12 px-6 rounded-full bg-senal text-noche font-semibold inline-flex items-center gap-2 anim-fade">
                ¿no se abre? pulsa aquí para pagar <Icon name="externo" size={16} />
              </a>)}
            {slow && !payUrl && <p className="text-sm text-crema/60 anim-fade">Un momento más…</p>}
          </div>
        )}
        </div>
      </aside>
    </div>
  );
}

const dateTimeShort = (iso: string) =>
  new Date(iso).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// ---------- contratación ----------
function ContactModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const captcha = useCaptcha();
  useEffect(() => { if (open) { setSent(false); setError(""); } }, [open]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setError(""); setBusy(true);
    try {
      await api.submitLead({
        name: String(f.get("name")), org: String(f.get("org")), city: String(f.get("city")),
        date: String(f.get("date") || "") || undefined, email: String(f.get("email")), message: String(f.get("message")),
        captcha: await captcha.token(),
      });
      setSent(true);
    } catch (err) { setError((err as Error).message); }
    setBusy(false);
  }

  const light = "h-12 bg-white border-noche/25 text-noche placeholder:text-noche/40";
  return (
    <Modal open={open} onClose={onClose} title={sent ? "recibido." : "cuéntanos tu bolo"} tone="crema">
      {sent ? (
        <p className="text-lg leading-relaxed">Te contestamos en menos de 48 h con disponibilidad y presupuesto.</p>
      ) : (
        <form onSubmit={submit} className="grid grid-cols-1 sm:grid-cols-2 gap-3 [&_label]:text-noche/75">
          <Field label="Nombre">{id => <Input id={id} name="name" required autoComplete="name" className={light} />}</Field>
          <Field label="Sala / organización">{id => <Input id={id} name="org" required autoComplete="organization" className={light} />}</Field>
          <Field label="Ciudad">{id => <Input id={id} name="city" required className={light} />}</Field>
          <Field label="Fecha aproximada">{id => <Input id={id} name="date" type="date" className={light} />}</Field>
          <Field label="Email" className="sm:col-span-2">{id => <Input id={id} name="email" type="email" required autoComplete="email" className={light} />}</Field>
          <Field label="Qué tienes en mente" className="sm:col-span-2">{id => <Textarea id={id} name="message" rows={3} required className="bg-white border-noche/25 text-noche" />}</Field>
          <Captcha c={captcha} />
          {error && <p role="alert" className="sm:col-span-2 rounded-xl bg-noche text-crema px-4 py-3 text-sm">{error}</p>}
          <Button type="submit" variant="primary" size="lg" block className="sm:col-span-2 mt-1" disabled={busy}>{busy ? "enviando…" : "enviar"}</Button>
          <p className="sm:col-span-2 text-xs text-noche/65">Usamos tus datos solo para contestarte y preparar el presupuesto (<a href="/legal/privacidad/" className="underline">privacidad</a>).</p>
        </form>
      )}
    </Modal>
  );
}


// ---------- fotos del último bolo ----------
const GALLERY = {
  title: "EL CATXULL · BENICARLÓ · 29.08.26",
  photos: [
    "el público con las manos arriba bajo la carpa",
    "el cantante bajo focos rosas",
    "la banda saltando en el escenario con luz naranja",
    "guitarra y teclado a contraluz",
    "la bajista entre focos azules y rosas",
    "la banda posando delante del público",
    "la cantante sonriendo al micro",
    "el cantante bajo focos rojos",
    "el público con una pancarta para la banda",
    "el guitarrista con luz amarilla y azul",
    "el cantante bajando a cantar con el público",
    "una pancarta para la banda entre el público",
  ],
};

function Gallery({ onClose }: { onClose: () => void }) {
  const [i, setI] = useState(0);
  const n = GALLERY.photos.length;
  const go = (d: number) => setI(x => (x + d + n) % n);
  const src = (k: number) => `/img/catxull/${String(k + 1).padStart(2, "0")}.jpg`;
  const touchX = useRef<number | null>(null);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", h);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", h); document.body.style.overflow = ""; };
  }, [onClose]);
  // precarga la siguiente para que el paso sea inmediato
  useEffect(() => { new Image().src = src((i + 1) % n); }, [i, n]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-noche anim-fade" role="dialog" aria-modal="true" aria-label="Fotos de besta en El Catxull, Benicarló"
      onTouchStart={e => { touchX.current = e.touches[0].clientX; }}
      onTouchEnd={e => { if (touchX.current === null) return; const dx = e.changedTouches[0].clientX - touchX.current; if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1); touchX.current = null; }}>
      <div className="flex items-center justify-between gap-4 px-4 sm:px-8 h-16 shrink-0">
        <p className="font-mono text-xs tracking-wider text-crema/75 truncate">{GALLERY.title}</p>
        <button type="button" onClick={onClose} aria-label="Cerrar" className="size-11 shrink-0 rounded-full bg-tubo text-xl">×</button>
      </div>
      <div className="relative flex-1 min-h-0 px-3 sm:px-20">
        <img key={i} src={src(i)} alt={`besta en El Catxull: ${GALLERY.photos[i]}`} className="size-full object-contain anim-fade" />
        <button type="button" onClick={() => go(-1)} aria-label="Foto anterior" className="hidden sm:grid absolute left-4 top-1/2 -translate-y-1/2 size-12 place-items-center rounded-full bg-tubo text-2xl hover:bg-senal hover:text-noche"><Icon name="atras" size={22} /></button>
        <button type="button" onClick={() => go(1)} aria-label="Foto siguiente" className="hidden sm:grid absolute right-4 top-1/2 -translate-y-1/2 size-12 place-items-center rounded-full bg-tubo text-2xl hover:bg-senal hover:text-noche"><Icon name="flecha" size={22} /></button>
      </div>
      <div className="flex items-center justify-center gap-4 h-16 shrink-0 font-mono text-[13px] text-crema/75">
        <button type="button" onClick={() => go(-1)} aria-label="Foto anterior" className="sm:hidden size-11 rounded-full bg-tubo grid place-items-center"><Icon name="atras" size={18} /></button>
        <span aria-live="polite">{String(i + 1).padStart(2, "0")} / {n}</span>
        <button type="button" onClick={() => go(1)} aria-label="Foto siguiente" className="sm:hidden size-11 rounded-full bg-tubo grid place-items-center"><Icon name="flecha" size={18} /></button>
      </div>
    </div>
  );
}

/* Compartir el enlace de compra: en el móvil, el menú del sistema (WhatsApp,
   Instagram…); si no hay, se copia. */
function ShareButton({ url, title }: { url: string; title: string }) {
  const toast = useToast();
  async function share() {
    if (navigator.share) {
      try { await navigator.share({ title, url }); return; }
      catch (e) { if ((e as Error).name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(url); toast("Enlace copiado", "ok"); }
    catch { window.prompt("Copia el enlace:", url); }
  }
  return (
    <button type="button" onClick={share} className="absolute z-10 top-3.5 right-[66px] h-11 px-4 rounded-full bg-noche text-sm font-semibold">compartir</button>
  );
}

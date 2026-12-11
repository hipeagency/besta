/* Ficha de bolo: el centro de todo. Lo que pasa alrededor de un
   concierto (entradas, setlist, rider, merch, dinero) se ve aquí. */
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Page } from "@/suite/Shell";
import { useAction, useCollection } from "@/data/hooks";
import { api, uid } from "@/data/api";
import { type CheckItem, commonTasks, eventStats, gigChecklist, setlistMinutes, upcomingGigs } from "@/data/selectors";
import type { Gig, Settings, Task, TicketEvent } from "@/data/types";
import { Button, Card, CardTitle, Empty, IconButton, Input, Pill, Progress, Segmented, Select, Sheet, Stat, Textarea, Toggle, useToast } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import { NewGig, WEB_OPTIONS, applySoldOut, webMode, webPatch, type WebMode } from "./Bolos";
import { NotifyButton, gigDraft } from "@/suite/NotifyList";
import { Datos } from "./BoloDatos";
import { fromLocalInput, toLocalInput } from "./entradas/shared";
import { BuyLink, buyLink } from "@/suite/BuyLink";
import { cx, dateLong, dateShort, daysUntil, eur, gigSub, gigTitle, gigWhen, isPast, monthLong } from "@/lib/format";

const WEB_TOAST: Record<WebMode, string> = {
  oculto: "Oculto en la web",
  secreto: "En la web por desvelar: elige qué se ve ya",
  publico: "Ahora sale en la web con todo",
};

type Tab = "resumen" | "entradas" | "setlist" | "rider" | "merch" | "dinero";
const TABS: Tab[] = ["resumen", "entradas", "setlist", "rider", "merch", "dinero"];

export default function Bolo() {
  const { id } = useParams();
  const toast = useToast();
  const { data: gigs, loading } = useCollection("gigs");
  const { data: events } = useCollection("events");
  const { data: orders } = useCollection("orders");
  const { data: tickets } = useCollection("tickets");
  const { data: quotes } = useCollection("quotes");
  const { data: riders } = useCollection("riders");
  const { data: setlists } = useCollection("setlists");
  const { data: settings } = useCollection("settings");
  /* La pestaña va en la URL (?tab=rider): se puede enlazar desde el inicio y el «atrás» del móvil vuelve donde estabas. */
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.includes(params.get("tab") as Tab) ? (params.get("tab") as Tab) : "resumen";
  const setTab = (t: Tab) => setParams(t === "resumen" ? {} : { tab: t }, { replace: true });
  const nav = useNavigate();
  const [editing, setEditing] = useState(false);
  const patch = useAction((p: Partial<Gig>) => api.update("gigs", id!, p));

  const g = gigs.find(x => x.id === id);
  if (loading) return null;
  if (!g) return <Page title="bolo no encontrado" back={{ to: "/bolos", label: "bolos" }}><Empty title="Este bolo ya no existe" /></Page>;

  const ev = events.find(e => e.gigId === g.id);
  const checklist = gigChecklist(g, { quotes, riders, events, setlists, settings });
  const strip = [...upcomingGigs(gigs)].slice(0, 6);
  const d = daysUntil(g.date);

  return (
    <Page
      back={{ to: "/bolos", label: "bolos" }}
      kicker={<span className="flex flex-wrap items-center gap-2">
        <Pill tone={g.status === "confirmado" ? "solid" : "mute"}>{g.status}</Pill>
        <span>{!g.date ? "FECHA POR CONFIRMAR" : g.dateTbc ? `${monthLong(g.date).toUpperCase()} · DÍA POR CONFIRMAR` : `${dateLong(g.date).toUpperCase()}${!isPast(g.date) ? ` · ${d === 0 ? "HOY" : `EN ${d} DÍAS`}` : " · PASADO"}`}{g.date && !g.time ? " · HORA POR CONFIRMAR" : ""}</span>
        {gigSub(g) && <span className="normal-case">· {gigSub(g)}</span>}
        {g.acoustic && <span className="normal-case">· acústico</span>}
        {g.guest && <span className="normal-case text-senal">· + {g.guest}</span>}
      </span>}
      title={gigTitle(g)}
      actions={<Button variant="quiet" onClick={() => setEditing(true)}><Icon name="editar" size={16} />editar todo</Button>}
    >

      {/* otros bolos */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1">
        {strip.map(x => (
          <Link key={x.id} to={`/bolos/${x.id}`} className={cx("shrink-0 min-w-[130px] px-3.5 py-2.5 rounded-2xl border flex flex-col", x.id === g.id ? "border-senal bg-tubo" : "border-crema/12 hover:border-crema/30")}>
            <span className={cx("font-mono text-[11px]", x.id === g.id ? "text-senal" : "text-crema/60")}>{dateShort(x.date).toUpperCase()}</span>
            <span className="font-medium">{x.city}</span>
          </Link>
        ))}
      </div>

      <Segmented value={tab} onChange={setTab} className="self-start" options={[
        { value: "resumen", label: "resumen" }, { value: "entradas", label: "entradas" }, { value: "setlist", label: "setlist" },
        { value: "rider", label: "rider" }, { value: "merch", label: "merch" }, { value: "dinero", label: "dinero" },
      ]} />

      {tab === "resumen" && (
        <div className="flex flex-wrap gap-4 items-start">
          <div className="flex-[2_1_420px] min-w-0 flex flex-col gap-4">
            <Datos g={g} />
            <Card>
              <CardTitle action={<IconButton label="Editar contactos" onClick={() => setEditing(true)} className="size-9 text-crema/55 hover:text-crema"><Icon name="editar" size={15} /></IconButton>}>contactos</CardTitle>
              {g.contacts.length === 0 && <button type="button" onClick={() => setEditing(true)} className="text-sm text-crema/60 underline">+ añadir contacto</button>}
              <div className="grid gap-3 sm:grid-cols-2">
                {g.contacts.map((c, i) => (
                  <div key={i} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-noche">
                    <span className="min-w-0"><span className="block font-mono text-[11px] tracking-wider text-crema/60">{c.role.toUpperCase()}</span><span className="block truncate">{c.name}</span></span>
                    <span className="flex gap-1.5 shrink-0">
                      {c.email && <a href={`mailto:${c.email}`} aria-label={`Escribir a ${c.name}`} title={c.email} className="h-10 px-3 rounded-full bg-tubo grid place-items-center font-mono text-xs">@</a>}
                      {c.phone && <a href={`tel:${c.phone}`} aria-label={`Llamar a ${c.name}`} title={c.phone} className="size-10 rounded-full bg-tubo grid place-items-center"><Icon name="telefono" size={17} /></a>}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
            <Card>
              <CardTitle>notas</CardTitle>
              <Textarea defaultValue={g.notes ?? ""} rows={4} placeholder="Aparcamiento, camerino, lo que haya que recordar…"
                onBlur={e => { if (e.target.value !== (g.notes ?? "")) { patch.run({ notes: e.target.value }); toast("Notas guardadas", "ok"); } }} />
            </Card>
            <Schedule g={g} onChange={schedule => patch.run({ schedule })} />
          </div>

          <div className="flex-[1_1_300px] min-w-0 flex flex-col gap-3">
            <WebCard g={g} ev={ev} onChange={p => patch.run(p)} />
            {g.published && g.teaser && <Teaser g={g} onChange={p => patch.run(p)} />}
            <Checklist g={g} items={checklist} settings={settings} onChange={p => patch.run(p)}
              onGo={key => key === "presupuesto" ? nav(g.quoteId ? `/presupuestos/${g.quoteId}` : "/presupuestos") : setTab(key as Tab)} />
            <Bandsintown g={g} ev={ev} />
            <LinkCard onClick={() => setTab("entradas")} mod="ENTRADAS"
              main={ev ? `${eventStats(ev, { orders, tickets }).sold} / ${ev.capacity} vendidas` : g.ticketing === "externa" ? "las vende otro" : "sin venta"}
              pct={ev ? eventStats(ev, { orders, tickets }).pct : 0} />
            <LinkCard onClick={() => setTab("setlist")} mod="SETLIST"
              main={(() => { const sl = setlists.find(s => s.id === g.setlistId || s.gigId === g.id); return sl ? `${sl.songIds.length} canciones` : "sin setlist"; })()}
              pct={(() => { const sl = setlists.find(s => s.id === g.setlistId || s.gigId === g.id); return sl?.closed ? 1 : sl ? .5 : 0; })()} />
            <LinkCard onClick={() => setTab("rider")} mod="RIDER" main={riders.find(r => r.sentTo.some(s => s.gigId === g.id))?.name ?? "sin enviar"} pct={riders.some(r => r.sentTo.some(s => s.gigId === g.id)) ? 1 : 0} />
          </div>
        </div>
      )}

      {tab === "entradas" && <TicketsTab g={g} ev={ev} />}
      {tab === "setlist" && <SetlistTab g={g} />}
      {tab === "rider" && <RiderTab g={g} />}
      {tab === "merch" && <MerchTab g={g} />}
      {tab === "dinero" && <MoneyTab g={g} ev={ev} />}

      <NewGig open={editing} onClose={() => setEditing(false)} gig={g} />
    </Page>
  );
}

function LinkCard({ mod, main, pct, onClick }: { mod: string; main: string; pct: number; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="text-left rounded-[18px] bg-tubo hover:bg-tubo-alto p-4 flex flex-col gap-2">
      <span className="flex justify-between font-mono text-[11px] tracking-wider text-crema/60"><span>{mod}</span><Icon name="flecha" size={14} /></span>
      <span className="text-lg font-semibold">{main}</span>
      <Progress value={pct} />
    </button>
  );
}

function Schedule({ g, onChange }: { g: Gig; onChange: (s: Gig["schedule"]) => void }) {
  const [time, setTime] = useState("");
  const [what, setWhat] = useState("");
  const sorted = [...g.schedule].sort((a, b) => a.time.localeCompare(b.time));
  const key = (w: string) => /puertas|besta/i.test(w);
  /* Plegado: es para el mismo día (prueba, puertas, cena…). Puertas y show ya están en «datos». */
  const [open, setOpen] = useState(false);
  return (
    <Card className="py-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} className="w-full flex items-center justify-between gap-3 py-1 text-left">
        <span className="font-semibold">horarios del día <span className="font-normal text-sm text-crema/55">{g.schedule.length ? `· ${g.schedule.length}` : "· prueba, cena, puertas…"}</span></span>
        <Icon name={open ? "arriba" : "abajo"} size={16} className="text-crema/55" />
      </button>
      {open && <>
      <ul className="mt-2">
        {sorted.map((s, i) => (
          <li key={i} className="flex items-center gap-4 py-2.5 border-t border-crema/8 group">
            <span className={cx("w-14 font-mono", key(s.what) ? "text-crema" : "text-crema/70")}>{s.time}</span>
            <span className={cx("size-2.5 rounded-full shrink-0", key(s.what) ? "bg-senal" : "bg-crema/35")} />
            <span className="flex-1">{s.what}</span>
            <span className="text-[13px] text-crema/60 hidden sm:block">{s.note}</span>
            <button type="button" aria-label={`Quitar ${s.what}`} onClick={() => onChange(g.schedule.filter(x => x !== s))} className="size-8 rounded-full grid place-items-center text-crema/50 hover:text-crema hover:bg-crema/10 sm:opacity-0 group-hover:opacity-100"><Icon name="x" size={14} /></button>
          </li>
        ))}
      </ul>
      <form className="flex gap-2 mt-3" onSubmit={e => { e.preventDefault(); if (!time || !what) return; onChange([...g.schedule, { time, what }]); setTime(""); setWhat(""); }}>
        <Input type="time" aria-label="Hora" value={time} onChange={e => setTime(e.target.value)} className="w-[110px]" />
        <Input aria-label="Qué pasa" placeholder="prueba de sonido, puertas…" value={what} onChange={e => setWhat(e.target.value)} />
        <Button type="submit">añadir</Button>
      </form>
      </>}
    </Card>
  );
}

function TicketsTab({ g, ev }: { g: Gig; ev?: TicketEvent }) {
  const nav = useNavigate();
  const privateSale = useAction((on: boolean) => api.update("gigs", g.id, { privateSale: on || undefined }));
  const { data: orders } = useCollection("orders");
  const { data: tickets } = useCollection("tickets");
  const create = useAction(async () => {
    const e: TicketEvent = { id: uid("ev-"), gigId: g.id, name: `besta en ${g.city}`, description: "", image: "/img/escenario-azul.jpg", priceCents: 1200, capacity: g.capacity ?? 200, maxPerOrder: 10, salesEnabled: false };
    await api.insert("events", e);
    await api.update("gigs", g.id, { ticketing: "propia" });
    return e;
  });
  if (g.ticketing === "externa") return <Card><p>Las entradas las vende otro. {g.externalUrl && <a className="underline" href={g.externalUrl} target="_blank" rel="noopener">Ver enlace <Icon name="externo" size={14} className="inline align-[-2px]" /></a>}</p></Card>;
  if (!ev) return <Empty title="Este bolo no tiene venta de entradas" action={<Button variant="primary" onClick={async () => { const e = await create.run(); nav(`/entradas/${e.id}`); }}>crear venta de entradas</Button>}>Se crea cerrada: revisa precio y aforo y actívala cuando quieras.</Empty>;
  const s = eventStats(ev, { orders, tickets });
  return (
    <Card>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-5">
        <Stat label="vendidas" value={s.sold} sub={`de ${ev.capacity}`} />
        <Stat label="invitaciones" value={s.invites} />
        <Stat label="ingresos" value={eur(s.gross)} sub={`neto ≈ ${eur(s.net)}`} />
        <Stat label="dentro" value={s.inside} />
      </div>
      <BuyLink eventId={ev.id} gig={g} className="mb-2" />
      {!(g.published && !g.teaser) && (
        <Toggle className="mb-4" checked={!!g.privateSale} onChange={on => privateSale.run(on)}
          label={<span>venta privada <span className="text-crema/60 text-sm">· se compra con el enlace aunque el bolo no salga en la web</span></span>} />
      )}
      {g.soldOut && <p className="mb-4 text-sm"><Pill tone="senal">sold out</Pill> <span className="text-crema/70">En la web sale el cartel y no se venden más.</span></p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => nav(`/entradas/${ev.id}`)}>gestionar entradas</Button>
        <Button onClick={() => nav(`/puerta/${ev.id}`)}><Icon name="puerta" size={16} />abrir puerta</Button>
      </div>
    </Card>
  );
}

function SetlistTab({ g }: { g: Gig }) {
  const nav = useNavigate();
  const { data: setlists } = useCollection("setlists");
  const { data: songs } = useCollection("songs");
  const sl = setlists.find(s => s.id === g.setlistId || s.gigId === g.id);
  const create = useAction(async () => {
    const s = { id: uid("sl-"), name: `${g.city} · ${dateShort(g.date)}`, gigId: g.id, songIds: [], closed: false };
    await api.insert("setlists", s);
    await api.update("gigs", g.id, { setlistId: s.id });
    return s;
  });
  if (!sl) return <Empty title="Sin setlist" action={<Button variant="primary" onClick={async () => { const s = await create.run(); nav(`/ensayos/setlists/${s.id}`); }}>crear setlist</Button>}>Se crea vacío y lo montáis en ensayos.</Empty>;
  const mins = setlistMinutes(sl.songIds, songs);
  return (
    <Card>
      <CardTitle action={<span className="font-mono text-sm text-crema/70">{sl.songIds.length} canciones · {Math.round(mins)} min{sl.closed ? " · cerrado" : ""}</span>}>{sl.name}</CardTitle>
      <ol className="flex flex-col">
        {sl.songIds.map((sid, i) => {
          const s = songs.find(x => x.id === sid);
          return <li key={sid} className="flex gap-4 py-2 border-t border-crema/8"><span className="w-6 font-mono text-crema/55">{i + 1}</span><span className="flex-1">{s?.title ?? "?"}</span><span className="font-mono text-sm text-crema/60">{s?.key}</span></li>;
        })}
      </ol>
      <div className="flex flex-wrap gap-2 mt-4">
        <Button variant="primary" onClick={() => nav(`/ensayos/setlists/${sl.id}`)}>editar en ensayos</Button>
        <Button onClick={() => nav(`/ensayos/directo/${sl.id}`)}><Icon name="play" size={14} />modo directo</Button>
      </div>
    </Card>
  );
}

function RiderTab({ g }: { g: Gig }) {
  const toast = useToast();
  const { data: riders } = useCollection("riders");
  const sent = riders.find(r => r.sentTo.some(s => s.gigId === g.id));
  const [pick, setPick] = useState(g.riderId ?? riders[0]?.id ?? "");
  const markSent = useAction(async () => {
    const r = riders.find(x => x.id === pick);
    if (!r) return;
    await api.update("riders", r.id, { sentTo: [...r.sentTo.filter(s => s.gigId !== g.id), { gigId: g.id, date: new Date().toISOString().slice(0, 10) }] });
    await api.update("gigs", g.id, { riderId: r.id });
  });
  if (!riders.length) return <Empty title="Todavía no hay ningún rider" action={<Link to="/rider" className="underline">crear rider</Link>} />;
  return (
    <Card>
      {sent ? <p className="mb-4">Se envió <b>{sent.name} v{sent.version}</b> el {dateShort(sent.sentTo.find(s => s.gigId === g.id)!.date)}.</p> : <p className="mb-4 text-crema/70">Aún no se ha enviado ningún rider a este bolo.</p>}
      <div className="flex flex-wrap gap-2 items-center">
        <Select aria-label="Formato del rider" value={pick} onChange={e => setPick(e.target.value)} className="w-auto min-w-[220px]">
          {riders.map(r => <option key={r.id} value={r.id}>{r.name} · v{r.version}</option>)}
        </Select>
        <Button variant="primary" onClick={async () => { await markSent.run(); toast("Marcado como enviado", "ok"); }}>marcar como enviado</Button>
        <Link to="/rider" className="text-sm underline text-crema/75">abrir rider</Link>
      </div>
    </Card>
  );
}

function MerchTab({ g }: { g: Gig }) {
  const nav = useNavigate();
  const { data: moves } = useCollection("moves");
  const { data: products } = useCollection("products");
  const sales = moves.filter(m => m.gigId === g.id && m.kind === "venta");
  const units = sales.reduce((s, m) => s + -m.qty, 0);
  const total = sales.reduce((s, m) => s + -m.qty * m.unitCents, 0);
  const low = products.filter(p => !p.archived).flatMap(p => p.variants.filter(v => v.stock <= 3).map(v => `${p.name}${v.label ? " " + v.label : ""}: ${v.stock < 0 ? `faltan ${-v.stock}` : v.stock}`));
  return (
    <Card>
      <div className="grid grid-cols-2 gap-4 mb-4"><Stat label="unidades vendidas" value={units} /><Stat label="ventas" value={eur(total)} /></div>
      {low.length > 0 && <p className="text-sm text-crema/75 mb-4">Stock bajo: {low.join(" · ")}</p>}
      <Button variant="primary" onClick={() => nav(`/merch/puesto?bolo=${g.id}`)}>abrir puesto para este bolo</Button>
    </Card>
  );
}

function MoneyTab({ g, ev }: { g: Gig; ev?: TicketEvent }) {
  const { data: orders } = useCollection("orders");
  const { data: tickets } = useCollection("tickets");
  const { data: expenses } = useCollection("expenses");
  const { data: moves } = useCollection("moves");
  const fee = g.feeCents ?? 0;
  const tix = ev ? eventStats(ev, { orders, tickets }).net : 0;
  const merch = moves.filter(m => m.gigId === g.id && m.kind === "venta").reduce((s, m) => s + -m.qty * m.unitCents, 0);
  const exp = expenses.filter(e => e.gigId === g.id);
  const out = exp.reduce((s, e) => s + e.amountCents, 0);
  const rows: [string, number][] = [["caché", fee], ["entradas (neto de Stripe)", tix], ["merch", merch], ["gastos del bolo", -out]];
  return (
    <Card>
      <ul>
        {rows.map(([k, v]) => <li key={k} className="flex justify-between py-2.5 border-t border-crema/8"><span>{k}</span><span className="font-mono">{v < 0 ? "− " + eur(-v) : eur(v)}</span></li>)}
        <li className="flex justify-between py-3 border-t-2 border-crema/20 text-xl font-semibold"><span>resultado</span><span className="font-mono">{eur(fee + tix + merch - out)}</span></li>
      </ul>
      {exp.length > 0 && <p className="text-sm text-crema/60 mt-3">Gastos: {exp.map(e => e.title).join(", ")}.</p>}
      <Link to={`/finanzas?nuevo=1&bolo=${g.id}`} className="inline-block mt-4 text-sm underline">+ añadir gasto a este bolo</Link>
    </Card>
  );
}

/* La web y la difusión juntas: cómo sale, sold out, aviso a la lista y desvelar a una hora. */
function WebCard({ g, ev, onChange }: { g: Gig; ev?: TicketEvent; onChange: (p: Partial<Gig>) => void }) {
  const toast = useToast();
  const [reveal, setReveal] = useState(false);
  const past = isPast(g.date);
  const canReveal = !(g.published && !g.teaser) && g.status !== "cancelado" && !past;
  return (
    <>
      <Card className="flex flex-col gap-3">
        <CardTitle className="mb-0">en la web</CardTitle>
        <Segmented size="sm" value={webMode(g)} onChange={m => { onChange(webPatch(g, m)); toast(WEB_TOAST[m], "ok"); }} options={WEB_OPTIONS} className="self-start" />
        {g.ticketing !== "ninguna" && !past && (
          <Toggle checked={!!g.soldOut} className="self-start bg-noche" label="sold out" onChange={async on => {
            if (on && !confirm(ev?.salesEnabled ? "¿Marcar sold out? Se cierra la venta de entradas y en la web sale el cartel." : "¿Marcar sold out? En la web sale el cartel en lugar del botón de entradas.")) return;
            await applySoldOut(g, on, ev);
            toast(on ? (ev?.salesEnabled ? "Sold out: venta cerrada y cartel en la web" : "Sold out: cartel en la web") : "Quitado el sold out. La venta sigue cerrada: ábrela en entradas si quieres.", "ok");
          }} />
        )}
        {(g.published && !past) || (canReveal && !g.revealAt && !reveal) ? (
          <div className="flex flex-wrap gap-2 pt-1">
            {g.published && !past && <NotifyButton draft={gigDraft(g, ev)} size="sm" />}
            {canReveal && !g.revealAt && !reveal && <Button size="sm" variant="quiet" onClick={() => setReveal(true)}><Icon name="reloj" size={14} />desvelar a una hora</Button>}
          </div>
        ) : null}
      </Card>
      {canReveal && (g.revealAt || reveal) && <RevealAt g={g} onChange={onChange} />}
    </>
  );
}

/* Bandsintown es de donde Spotify e Instagram sacan los conciertos.
   Importar de allí es automático; crear allí no: su API para artistas
   es solo de lectura. Esto deja los datos listos para pegarlos. */
function Bandsintown({ g, ev }: { g: Gig; ev?: TicketEvent }) {
  const toast = useToast();
  if (g.bandsintownId) return (
    <a href={`https://www.bandsintown.com/e/${g.bandsintownId}`} target="_blank" rel="noopener" className="rounded-[18px] bg-tubo hover:bg-tubo-alto p-4 flex items-center justify-between gap-3">
      <span><span className="block font-mono text-[11px] tracking-wider text-crema/60">BANDSINTOWN</span><span className="font-semibold">publicado · sale en Spotify</span></span>
      <Icon name="externo" size={16} className="text-crema/60 shrink-0" />
    </a>
  );
  const text = [
    `Fecha: ${gigWhen(g).toLowerCase()}`, g.event ? `Festival: ${g.event}` : "", `Sala: ${g.venue || "por confirmar"}`, `Ciudad: ${g.city}`, g.address ? `Dirección: ${g.address}` : "",
    g.ticketing === "propia" && ev ? `Entradas: ${buyLink(ev.id)} · ${eur(ev.priceCents)}` : g.externalUrl ? `Entradas: ${g.externalUrl}` : "",
  ].filter(Boolean).join("\n");
  return (
    <div className="rounded-[18px] border border-dashed border-crema/25 p-4 flex flex-col gap-2.5">
      <span className="font-mono text-[11px] tracking-wider text-crema/60">BANDSINTOWN</span>
      <span className="text-sm text-crema/80">{g.published ? "Aún no está en Bandsintown: no saldrá en Spotify." : "Cuando lo publiquéis, súbelo también a Bandsintown."}</span>
      <Button size="sm" className="self-start" onClick={async () => {
        try { await navigator.clipboard.writeText(text); toast("Datos copiados: pégalos en Bandsintown", "ok"); } catch { /* sin portapapeles */ }
        window.open("https://artists.bandsintown.com/", "_blank", "noopener");
      }}>copiar datos y abrir Bandsintown <Icon name="externo" size={14} className="inline align-[-2px]" /></Button>
      <span className="text-xs text-crema/55">Al día siguiente se enlaza solo con la importación.</span>
    </div>
  );
}

/* Qué se ve del bolo mientras está en secreto. Lo no desvelado ni siquiera
   llega a la web; allí sale borroso con un «avísame». */
function Teaser({ g, onChange }: { g: Gig; onChange: (p: Partial<Gig>) => void }) {
  const t = g.teaser!;
  const set = (p: Partial<typeof t>) => onChange({ teaser: { ...t, ...p } });
  // Si del bolo solo se sabe el mes, «exacta» no puede desvelar más.
  const exact = t.date === "exacta" && !g.dateTbc;
  const when = !g.date ? "fecha por confirmar" : exact ? dateShort(g.date) : monthLong(g.date);
  return (
    <Card className="flex flex-col gap-4 border border-senal/40">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>en la web, por desvelar</CardTitle>
        <Button size="sm" variant="primary" onClick={() => onChange({ teaser: null })}>desvelar todo</Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex items-center gap-3">
          <span className="text-sm text-crema/70">fecha</span>
          <Segmented size="sm" value={exact ? "exacta" : "mes"} onChange={date => set({ date })} options={[
            { value: "mes", label: "mes y año" }, { value: "exacta", label: "exacta" },
          ]} />
        </div>
        <Toggle checked={t.city} onChange={city => set({ city })} label="ciudad" />
        <Toggle checked={t.venue} onChange={venue => set({ venue })} label="sala" />
        {g.event && <Toggle checked={!!t.event} onChange={event => set({ event })} label="festival" />}
      </div>
      {g.dateTbc && <p className="-mt-2 text-xs text-crema/55">Del bolo solo sabéis el mes: sale mes y año aunque marquéis «exacta».</p>}
      <p className="text-sm text-crema/70">
        Así sale: <b className="text-crema">{when} · {t.city ? g.city || "ciudad por confirmar" : "ciudad por desvelar"}{t.event && g.event ? ` · ${g.event}` : ""}{t.venue && g.venue ? ` · ${g.venue}` : ""}</b>.
        Lo que no está desvelado sale borroso, con un botón de avísame. Las entradas no se venden hasta que lo desveléis todo.
      </p>
    </Card>
  );
}

/* Borrador del aviso a la lista: en secreto, solo lo desvelado. */

/* Checklist: lo automático, las tareas comunes (iguales en todos los
   bolos, ajuste «checklist») y las de este bolo. */
function Checklist({ g, items, settings, onChange, onGo }: { g: Gig; items: CheckItem[]; settings: Settings[]; onChange: (p: Partial<Gig>) => void; onGo: (key: string) => void }) {
  const done = items.filter(c => c.done).length;
  const toast = useToast();
  const [adding, setAdding] = useState("");
  const [editing, setEditing] = useState(false);
  const add = () => {
    const name = adding.trim();
    if (!name) return;
    onChange({ tasks: [...(g.tasks ?? []), { key: `t-${uid()}`, name }] });
    setAdding("");
  };
  const removeOwn = (key: string) => {
    const { [key]: _, ...checklist } = g.checklist;
    onChange({ tasks: (g.tasks ?? []).filter(t => t.key !== key), checklist });
  };
  return (
    <section className="rounded-[20px] bg-crema text-noche p-5 flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">checklist {items.length > 0 && <span className="font-mono text-sm text-noche/60">{done}/{items.length}</span>}</h2>
        <button type="button" onClick={() => setEditing(true)} className="text-xs text-noche/65 underline hover:text-noche">editar comunes</button>
      </div>
      {items.length === 0 && <p className="text-sm text-noche/60">Sin tareas. Añade las que haga falta.</p>}
      <div className={cx("h-1.5 rounded-full bg-noche/12 mb-1", !items.length && "hidden")} role="progressbar" aria-valuenow={Math.round((done / Math.max(1, items.length)) * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Preparado">
        <div className="h-full rounded-full bg-noche transition-all" style={{ width: `${(done / Math.max(1, items.length)) * 100}%` }} />
      </div>
      {items.map(c => (
        <div key={c.key} className="flex items-center gap-2.5 text-[15px]">
          <label className={cx("flex-1 flex items-center gap-2.5", c.auto ? "cursor-default" : "cursor-pointer")}>
            <input type="checkbox" checked={c.done} disabled={c.auto} className="size-5 accent-noche"
              onChange={e => onChange({ checklist: { ...g.checklist, [c.key]: e.target.checked } })} />
            <span className="flex-1">{c.name}</span>
          </label>
          {c.auto && (c.done
            ? <span className="font-mono text-[11px] text-noche/60">auto</span>
            : <button type="button" onClick={() => onGo(c.key)} className="h-7 px-2.5 rounded-full bg-noche text-crema text-xs inline-flex items-center gap-1">resolver <Icon name="flecha" size={12} /></button>)}
          {c.own && <button type="button" onClick={() => removeOwn(c.key)} aria-label={`Quitar «${c.name}»`} className="size-7 grid place-items-center rounded-full text-noche/55 hover:bg-noche/10"><Icon name="x" size={14} /></button>}
        </div>
      ))}
      <form onSubmit={e => { e.preventDefault(); add(); }} className="flex gap-2 pt-1">
        <Input value={adding} onChange={e => setAdding(e.target.value)} placeholder="+ tarea solo de este bolo" aria-label="Nueva tarea de este bolo"
          className="h-10 bg-white border-noche/20 text-noche placeholder:text-noche/45" />
        {adding.trim() && <Button type="submit" size="sm" className="bg-noche text-crema border-noche">añadir</Button>}
      </form>
      {editing && <CommonTasks settings={settings} onClose={() => { setEditing(false); toast("Tareas comunes guardadas", "ok"); }} onCancel={() => setEditing(false)} />}
    </section>
  );
}

/* Las tareas comunes: salen en todos los bolos. Quitar una no borra lo marcado. */
export function CommonTasks({ settings, onClose, onCancel }: { settings: Settings[]; onClose: () => void; onCancel: () => void }) {
  const doc = settings.find(s => s.id === "checklist");
  const [tasks, setTasks] = useState<Task[]>(commonTasks(settings));
  const [name, setName] = useState("");
  const save = useAction(async (t: Task[]) => {
    const clean = t.map(x => ({ ...x, name: x.name.trim() })).filter(x => x.name);
    if (doc) await api.update("settings", "checklist", { tasks: clean });
    else await api.insert("settings", { id: "checklist", tasks: clean });
  });
  return (
    <Sheet open onClose={onCancel} title="tareas comunes" footer={
      <Button variant="primary" block disabled={save.pending} onClick={async () => { await save.run(tasks); onClose(); }}>guardar</Button>
    }>
      <div className="flex flex-col gap-3 pt-1">
        <p className="text-sm text-crema/70">Salen en la checklist de todos los bolos. Para una sola, añádela en el bolo.</p>
        <ul className="flex flex-col gap-2">
          {tasks.map((t, i) => (
            <li key={t.key} className="flex items-center gap-2">
              <Input value={t.name} aria-label={`Tarea ${i + 1}`} onChange={e => setTasks(ts => ts.map(x => (x.key === t.key ? { ...x, name: e.target.value } : x)))} />
              <IconButton label={`Quitar «${t.name}»`} onClick={() => setTasks(ts => ts.filter(x => x.key !== t.key))} className="text-crema/60"><Icon name="x" size={16} /></IconButton>
            </li>
          ))}
        </ul>
        <form onSubmit={e => { e.preventDefault(); if (name.trim()) { setTasks(ts => [...ts, { key: `t-${uid()}`, name: name.trim() }]); setName(""); } }} className="flex gap-2">
          <Input value={name} onChange={e => setName(e.target.value)} placeholder="nueva tarea común" aria-label="Nueva tarea común" />
          <Button type="submit" size="sm" disabled={!name.trim()}>añadir</Button>
        </form>
      </div>
    </Sheet>
  );
}

/* Desvelar solo a una hora: el bolo pasa a «en la web» (publicado y sin
   secreto). Lo hace el servidor cada 5 minutos, aunque nadie tenga la suite abierta. */
function RevealAt({ g, onChange }: { g: Gig; onChange: (p: Partial<Gig>) => void }) {
  const toast = useToast();
  const [v, setV] = useState(toLocalInput(g.revealAt));
  return (
    <Card>
      <CardTitle>desvelar solo</CardTitle>
      {g.revealAt
        ? <p className="text-sm mb-3">Se desvela el <b>{new Date(g.revealAt).toLocaleString("es-ES", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}</b>: pasa a «en la web» con todo (fecha, ciudad y sala) y la web se recompila sola.</p>
        : <p className="text-sm text-crema/70 mb-3">Pon día y hora y el bolo pasará solo a «en la web». Si no, se desvela a mano con «en la web».</p>}
      <div className="flex flex-wrap gap-2 items-center">
        <Input type="datetime-local" aria-label="Cuándo se desvela" value={v} onChange={e => setV(e.target.value)} className="font-mono max-w-[240px]" />
        <Button size="sm" variant="primary" disabled={!v} onClick={() => {
          const at = fromLocalInput(v)!;
          if (Date.parse(at) <= Date.now()) { toast("Esa hora ya ha pasado", "error"); return; }
          onChange({ revealAt: at });
          toast("Programado. Se desvela solo a esa hora (con hasta 5 min de margen).", "ok");
        }}>programar</Button>
        {g.revealAt && <Button size="sm" onClick={() => { onChange({ revealAt: undefined }); setV(""); toast("Quitada la hora: se desvela a mano", "ok"); }}>quitar</Button>}
      </div>
    </Card>
  );
}

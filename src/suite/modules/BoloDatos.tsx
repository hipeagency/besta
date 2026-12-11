/* Los datos de un bolo en la ficha: se ven de un vistazo y cada uno tiene
   su lápiz para cambiarlo ahí mismo, sin abrir el formulario entero. */
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { useAction, useCollection } from "@/data/hooks";
import { api } from "@/data/api";
import type { Contact, Gig, Ticketing, TicketEvent } from "@/data/types";
import { Button, Card, CardTitle, IconButton, Input, Select, Toggle, useToast } from "@/components/ui";
import { UploadButton } from "@/suite/UploadButton";
import { Icon } from "@/components/ui/icons";
import { GigDate } from "./Bolos";
import { MoneyInput } from "./presupuestos/money";
import { cx, dateLong, daysUntil, eur, isPast, monthLong } from "@/lib/format";

const tbc = <span className="text-crema/50">por confirmar</span>;

export function Datos({ g }: { g: Gig }) {
  const toast = useToast();
  const { data: quotes } = useCollection("quotes");
  const patch = useAction((p: Partial<Gig>) => api.update("gigs", g.id, p));
  const [open, setOpen] = useState<string | null>(null);

  /* Guarda y cierra. Como al crear: algo tiene que quedar (fecha, ciudad, sala o festival). */
  const save = async (p: Partial<Gig>) => {
    const next = { ...g, ...p };
    if (![next.date, next.city, next.venue, next.event].some(x => x?.trim())) { toast("Tiene que quedar al menos la fecha, la ciudad, la sala o el festival.", "error"); return; }
    try { await patch.run(p); } catch (err) { toast((err as Error).message, "error"); return; }
    setOpen(null);
    toast("Guardado", "ok");
  };
  const row = (key: string) => ({ editing: open === key, onEdit: () => setOpen(key), onCancel: () => setOpen(null), busy: patch.pending });

  const d = daysUntil(g.date);
  const when = !g.date ? tbc
    : g.dateTbc ? <>{monthLong(g.date)} <span className="text-crema/50">· día por confirmar</span></>
    : <>{dateLong(g.date)} <span className="text-crema/50">· {isPast(g.date) ? "pasado" : d === 0 ? "hoy" : d === 1 ? "mañana" : `en ${d} días`}</span></>;
  const quote = g.quoteId && quotes.find(q => q.id === g.quoteId);
  const maps = (g.address || g.venue) && `https://www.google.com/maps/search/${encodeURIComponent(`${g.venue} ${g.address ?? ""} ${g.city}`)}`;

  return (
    <Card>
      <CardTitle>datos</CardTitle>
      <dl className="flex flex-col">
        <Fact label="fecha" {...row("fecha")} value={when}
          init={(): { date: string; dateTbc?: boolean } => ({ date: g.date, dateTbc: g.dateTbc })}
          onSave={v => save({ date: v.date, dateTbc: v.date && v.dateTbc ? true : undefined })}
          editor={(v, set) => <GigDate date={v.date} dateTbc={v.dateTbc} onChange={set} />} />

        <Fact label="hora" {...row("hora")}
          value={<>{g.doors && <>puertas {g.doors} · </>}{g.time ? <>show {g.time}</> : <>show {tbc}</>}</>}
          init={() => ({ doors: g.doors ?? "", time: g.time })}
          onSave={v => save({ doors: v.doors || undefined, time: v.time })}
          editor={(v, set) => (
            <div className="grid grid-cols-2 gap-3 max-w-[320px]">
              <label className="flex flex-col gap-1 text-xs text-crema/65">puertas<Input type="time" value={v.doors} onChange={e => set({ ...v, doors: e.target.value })} /></label>
              <label className="flex flex-col gap-1 text-xs text-crema/65">show (vacío: por confirmar)<Input type="time" value={v.time} onChange={e => set({ ...v, time: e.target.value })} /></label>
            </div>
          )} />

        <TextFact label="ciudad" value={g.city} {...row("ciudad")} onSave={city => save({ city })} />
        <TextFact label="sala" value={g.venue} placeholder="sala, plaza, teatro…" {...row("sala")} onSave={venue => save({ venue })} />
        <TextFact label="dirección" value={g.address} {...row("direccion")} onSave={address => save({ address: address || undefined })}
          extra={maps ? <a href={maps} target="_blank" rel="noopener" className="ml-2 text-sm underline text-crema/70 whitespace-nowrap">cómo llegar <Icon name="externo" size={13} className="inline align-[-2px]" /></a> : null} />
        <TextFact label="invitado" value={g.guest} placeholder="artista o grupo: sale «besta + …»" optional {...row("invitado")} onSave={guest => save({ guest: guest || undefined })} />
        <TextFact label="festival" value={g.event} placeholder="si forma parte de uno" optional {...row("festival")} onSave={event => save({ event: event || undefined })} />

        <Fact label="aforo" {...row("aforo")} value={g.capacity ?? <span className="text-crema/50">—</span>}
          init={() => (g.capacity ? String(g.capacity) : "")}
          onSave={v => save({ capacity: v ? Number(v) : undefined })}
          editor={(v, set) => <Input type="number" min={0} autoFocus value={v} onChange={e => set(e.target.value)} className="max-w-[160px]" />} />

        <div className="py-1 border-t border-crema/8 flex items-center gap-3 min-h-11">
          <dt className="w-[78px] shrink-0 font-mono text-[11px] tracking-wider uppercase text-crema/55">acústico</dt>
          <dd className="flex-1"><Toggle checked={!!g.acoustic} className="h-9 px-0 bg-transparent" onChange={v => save({ acoustic: v || undefined })}
            label={<span className="text-crema/60">{g.acoustic ? "sí · sale «acústico» en la web y los emails" : "no"}</span>} /></dd>
        </div>

        <Fact label="estado" {...row("estado")} value={g.status}
          init={() => g.status}
          onSave={status => save({ status })}
          editor={(v, set) => (
            <Select aria-label="Estado" value={v} onChange={e => set(e.target.value as Gig["status"])} className="max-w-[220px]">
              <option value="tentativo">tentativo</option><option value="confirmado">confirmado</option><option value="cancelado">cancelado</option>
            </Select>
          )} />

        <Fact label="caché" {...row("cache")}
          value={<>{g.feeCents ? eur(g.feeCents) : <span className="text-crema/50">—</span>}{g.deal && <span className="text-crema/60"> · {g.deal}</span>}
            {quote && <Link to={`/presupuestos/${quote.id}`} className="ml-2 text-sm underline text-crema/70 whitespace-nowrap">presupuesto {quote.number}</Link>}</>}
          init={() => ({ fee: g.feeCents ?? 0, deal: g.deal ?? "", quote: g.quoteId ?? "" })}
          onSave={v => save({ feeCents: v.fee || undefined, deal: v.deal.trim() || undefined, quoteId: v.quote || undefined })}
          editor={(v, set) => (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 text-xs text-crema/65">caché €, sin IVA<MoneyInput cents={v.fee} onValue={fee => set({ ...v, fee })} /></label>
                <label className="flex flex-col gap-1 text-xs text-crema/65">presupuesto
                  <Select value={v.quote} onChange={e => set({ ...v, quote: e.target.value })}>
                    <option value="">ninguno</option>
                    {quotes.map(q => <option key={q.id} value={q.id}>{q.number} · {q.client || "sin cliente"}</option>)}
                  </Select>
                </label>
              </div>
              <Input aria-label="Trato" value={v.deal} placeholder="caché fijo + taquilla propia, 70/30 de puerta…" onChange={e => set({ ...v, deal: e.target.value })} />
            </div>
          )} />

        <Fact label="entradas" {...row("entradas")}
          value={g.ticketing === "propia" ? "venta propia en besta.es"
            : g.ticketing === "externa" ? <>las vende otro {g.externalUrl ? <a href={g.externalUrl} target="_blank" rel="noopener" className="ml-1 text-sm underline text-crema/70">enlace <Icon name="externo" size={13} className="inline align-[-2px]" /></a> : <span className="text-crema/50">· sin enlace</span>}</>
            : <span className="text-crema/60">sin entradas</span>}
          init={() => ({ ticketing: g.ticketing, url: g.externalUrl ?? "" })}
          onSave={v => save({ ticketing: v.ticketing, externalUrl: v.url.trim() || undefined })}
          editor={(v, set) => (
            <div className="flex flex-col gap-2">
              <Select aria-label="Quién vende las entradas" value={v.ticketing} onChange={e => set({ ...v, ticketing: e.target.value as Ticketing })} className="max-w-[340px]">
                <option value="ninguna">sin entradas (fiesta, privado…)</option>
                <option value="propia">venta propia en besta.es</option>
                <option value="externa">las vende otro (enlace)</option>
              </Select>
              {v.ticketing === "externa" && <Input type="url" aria-label="Enlace de entradas o info" placeholder="https://…" value={v.url} onChange={e => set({ ...v, url: e.target.value })} />}
              {v.ticketing !== "ninguna" && <span className="text-xs text-crema/55">Mientras la venta no esté abierta{v.ticketing === "externa" ? " (o no haya enlace)" : ""}, en la web sale «entradas próximamente» con «avísame».</span>}
            </div>
          )} />
      </dl>
    </Card>
  );
}

function TextFact({ label, value, placeholder, optional, extra, ...rest }: {
  label: string; value?: string; placeholder?: string; optional?: boolean; extra?: ReactNode;
  editing: boolean; busy: boolean; onEdit: () => void; onCancel: () => void; onSave: (v: string) => void;
}) {
  return (
    <Fact label={label} {...rest} init={() => value ?? ""} onSave={v => rest.onSave(v.trim())}
      value={value ? <>{value}{extra}</> : optional ? <span className="text-crema/50">—</span> : tbc}
      editor={(v, set) => <Input autoFocus aria-label={label} value={v} placeholder={placeholder ?? (optional ? "" : "vacío: por confirmar")} onChange={e => set(e.target.value)} />} />
  );
}

/* Una fila: el dato y su lápiz. Al tocar el lápiz se abre ahí mismo; Esc o «cancelar» lo deja como estaba. */
function Fact<T>({ label, value, init, editor, onSave, editing, busy, onEdit, onCancel }: {
  label: string; value: ReactNode; init: () => T; editor: (v: T, set: (v: T) => void) => ReactNode; onSave: (v: T) => void;
  editing: boolean; busy: boolean; onEdit: () => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState<T>(init);
  const start = () => { setDraft(init()); onEdit(); };
  return (
    <div className={cx("border-t border-crema/8 first:border-t-0", editing ? "py-3" : "py-1")}>
      {!editing ? (
        <div className="flex items-center gap-3 min-h-9">
          <dt className="w-[78px] shrink-0 font-mono text-[11px] tracking-wider uppercase text-crema/55">{label}</dt>
          <dd className="flex-1 min-w-0">{value}</dd>
          <IconButton label={`Cambiar ${label}`} onClick={start} className="size-9 shrink-0 text-crema/55 hover:text-crema"><Icon name="editar" size={15} /></IconButton>
        </div>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); onSave(draft); }} onKeyDown={e => { if (e.key === "Escape") onCancel(); }}>
          <dt className="font-mono text-[11px] tracking-wider uppercase text-crema/55">{label}</dt>
          <dd>{editor(draft, setDraft)}</dd>
          <div className="flex gap-2">
            <Button type="submit" size="sm" variant="primary" disabled={busy}>guardar</Button>
            <Button type="button" size="sm" variant="quiet" onClick={onCancel}>cancelar</Button>
          </div>
        </form>
      )}
    </div>
  );
}

/* El cartel o post del concierto: se ve tal cual y se cambia aquí. Sale en el aviso a la lista y en el email de las entradas. */
export function Cartel({ g }: { g: Gig }) {
  const toast = useToast();
  const patch = useAction((p: Partial<Gig>) => api.update("gigs", g.id, p));
  const upload = async (file: File) => { await patch.run({ poster: await api.uploadFile("web", file) }); };
  return (
    <Card className="flex flex-col gap-3">
      <CardTitle className="mb-0">cartel</CardTitle>
      {g.poster
        ? <a href={g.poster} target="_blank" rel="noopener"><img src={g.poster} alt={`Cartel de ${g.city || "el bolo"}`} className="w-full max-h-[420px] object-contain rounded-xl bg-noche" /></a>
        : <p className="rounded-xl border border-dashed border-crema/25 p-5 text-sm text-crema/60 text-center">Sin cartel. Sale como foto en el aviso a la lista y en el email de las entradas.</p>}
      <div className="flex flex-wrap gap-2">
        <UploadButton accept="image/*" label={g.poster ? "cambiar" : "subir cartel"} done="Cartel guardado" onFile={upload} />
        {g.poster && <Button variant="quiet" onClick={async () => { if (!confirm("¿Quitar el cartel?")) return; await patch.run({ poster: undefined }); toast("Cartel quitado", "ok"); }}>quitar</Button>}
      </div>
    </Card>
  );
}

/* Contactos: se ven, se llaman y se editan aquí mismo. */
export function Contactos({ g }: { g: Gig }) {
  const toast = useToast();
  const patch = useAction((contacts: Contact[]) => api.update("gigs", g.id, { contacts }));
  const [open, setOpen] = useState<number | null>(null);
  const [draft, setDraft] = useState<Contact>({ role: "", name: "" });
  const edit = (i: number) => { setDraft(i < g.contacts.length ? g.contacts[i] : { role: "", name: "" }); setOpen(i); };
  const save = async () => {
    const c = { role: draft.role.trim(), name: draft.name.trim(), phone: draft.phone?.trim() || undefined, email: draft.email?.trim() || undefined };
    if (!c.name && !c.phone && !c.email) { toast("Pon al menos el nombre, el teléfono o el email.", "error"); return; }
    const list = open! < g.contacts.length ? g.contacts.map((x, j) => (j === open ? c : x)) : [...g.contacts, c];
    await patch.run(list);
    setOpen(null);
    toast("Contacto guardado", "ok");
  };
  const remove = async (i: number) => {
    if (!confirm(`¿Quitar a ${g.contacts[i].name || "este contacto"}?`)) return;
    await patch.run(g.contacts.filter((_, j) => j !== i));
    setOpen(null);
  };
  const form = (
    <form onSubmit={e => { e.preventDefault(); save(); }} onKeyDown={e => { if (e.key === "Escape") setOpen(null); }}
      className="sm:col-span-2 grid grid-cols-2 gap-2 p-3 rounded-xl bg-noche">
      <Input autoFocus aria-label="Rol" placeholder="sala, técnico, promotor…" value={draft.role} onChange={e => setDraft({ ...draft, role: e.target.value })} />
      <Input aria-label="Nombre" placeholder="nombre" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
      <Input aria-label="Teléfono" type="tel" placeholder="teléfono" value={draft.phone ?? ""} onChange={e => setDraft({ ...draft, phone: e.target.value })} />
      <Input aria-label="Email" type="email" placeholder="email" value={draft.email ?? ""} onChange={e => setDraft({ ...draft, email: e.target.value })} />
      <div className="col-span-2 flex gap-2 pt-1">
        <Button type="submit" size="sm" variant="primary" disabled={patch.pending}>guardar</Button>
        <Button type="button" size="sm" variant="quiet" onClick={() => setOpen(null)}>cancelar</Button>
        {open! < g.contacts.length && <Button type="button" size="sm" variant="quiet" className="ml-auto" onClick={() => remove(open!)}>quitar</Button>}
      </div>
    </form>
  );
  return (
    <Card>
      <CardTitle>contactos</CardTitle>
      <div className="grid gap-3 sm:grid-cols-2">
        {g.contacts.map((c, i) => open === i ? <div key={i} className="contents">{form}</div> : (
          <div key={i} className="flex items-center justify-between gap-2 p-3 rounded-xl bg-noche">
            <span className="min-w-0"><span className="block font-mono text-[11px] tracking-wider text-crema/60">{c.role.toUpperCase()}</span><span className="block truncate">{c.name}</span></span>
            <span className="flex gap-1.5 shrink-0">
              {c.email && <a href={`mailto:${c.email}`} aria-label={`Escribir a ${c.name}`} title={c.email} className="h-10 px-3 rounded-full bg-tubo grid place-items-center font-mono text-xs">@</a>}
              {c.phone && <a href={`tel:${c.phone}`} aria-label={`Llamar a ${c.name}`} title={c.phone} className="size-10 rounded-full bg-tubo grid place-items-center"><Icon name="telefono" size={17} /></a>}
              <IconButton label={`Cambiar ${c.name || "contacto"}`} onClick={() => edit(i)} className="size-10 text-crema/55 hover:text-crema"><Icon name="editar" size={15} /></IconButton>
            </span>
          </div>
        ))}
        {open === g.contacts.length && form}
      </div>
      {open !== g.contacts.length && <Button size="sm" className="mt-3 border-dashed" onClick={() => edit(g.contacts.length)}>+ contacto</Button>}
    </Card>
  );
}

/* Borrar: solo si no hay venta de entradas. Si el bolo no se hace, mejor «cancelado». */
export function BorrarBolo({ g, ev }: { g: Gig; ev?: TicketEvent }) {
  const toast = useToast();
  const nav = useNavigate();
  const remove = useAction(() => api.remove("gigs", g.id));
  return (
    <Button variant="quiet" className="self-start text-crema/60" disabled={remove.pending} onClick={async () => {
      if (ev) { toast("Este bolo tiene venta de entradas: no se puede borrar. Márcalo como cancelado en «estado».", "error"); return; }
      if (!confirm(`¿Borrar el bolo de ${g.city || "este bolo"} (${g.date || "sin fecha"})? No se puede deshacer. Si solo no se hace, mejor márcalo como cancelado.`)) return;
      await remove.run();
      toast("Bolo borrado", "ok");
      nav("/bolos");
    }}><Icon name="basura" size={15} />borrar bolo</Button>
  );
}

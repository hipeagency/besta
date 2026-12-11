/* Los datos de un bolo en la ficha: se ven de un vistazo y cada uno tiene
   su lápiz para cambiarlo ahí mismo, sin abrir el formulario entero. */
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useAction, useCollection } from "@/data/hooks";
import { api } from "@/data/api";
import type { Gig } from "@/data/types";
import { Button, Card, CardTitle, IconButton, Input, Select, useToast } from "@/components/ui";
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
        <TextFact label="festival" value={g.event} placeholder="si forma parte de uno" optional {...row("festival")} onSave={event => save({ event: event || undefined })} />

        <Fact label="aforo" {...row("aforo")} value={g.capacity ?? <span className="text-crema/50">—</span>}
          init={() => (g.capacity ? String(g.capacity) : "")}
          onSave={v => save({ capacity: v ? Number(v) : undefined })}
          editor={(v, set) => <Input type="number" min={0} autoFocus value={v} onChange={e => set(e.target.value)} className="max-w-[160px]" />} />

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
          init={() => ({ fee: g.feeCents ?? 0, deal: g.deal ?? "" })}
          onSave={v => save({ feeCents: v.fee || undefined, deal: v.deal.trim() || undefined })}
          editor={(v, set) => (
            <div className="flex flex-col gap-2">
              <label className="flex flex-col gap-1 text-xs text-crema/65 max-w-[200px]">caché €, sin IVA<MoneyInput cents={v.fee} onValue={fee => set({ ...v, fee })} /></label>
              <Input aria-label="Trato" value={v.deal} placeholder="caché fijo + taquilla propia, 70/30 de puerta…" onChange={e => set({ ...v, deal: e.target.value })} />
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

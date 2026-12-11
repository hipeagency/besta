/* =========================================================
   Datos de prueba: la API completa sobre localStorage, para
   enseñar y probar sin backend. La real está en supabase.ts;
   api.ts elige una u otra. Las dos tienen exactamente la misma
   forma (Api), así que las pantallas no saben cuál usan.
   ========================================================= */
import { createSeed, type DB } from "./seed";
import { buildItems, eventTypes, stockLevel, takenByType, typeLeft, type Stock } from "./tickets";
import { coverage, heldOf, onlineGuard } from "@/suite/modules/merch/shared";
import type {
  ID, Order, Ticket, TicketType, EventDoc, PublicEvent, DoorMethod, ScanResult, Quote, Lead, Gig, Song, MerchMove, MerchRequest, MerchCheckout, PayMethod, Subscriber, Member, Product, TicketEvent, NewsInput, NewsStats, NewsCampaign, NewsContact, NewsAdd, Topic,
} from "./types";

export type Collection = keyof DB;
type Item<K extends Collection> = DB[K] extends (infer T)[] ? T : never;

const KEY = "besta:datos-prueba:v11";  // subir la versión cuando cambie el seed
const isBrowser = typeof window !== "undefined";

let db: DB | null = null;
const listeners = new Set<() => void>();

function load(): DB {
  if (db) return db;
  if (isBrowser) {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        db = JSON.parse(raw) as DB;
        // Colecciones nuevas (p. ej. «looks»): se añaden vacías sin borrar lo que hubiera.
        const seed = createSeed() as unknown as Record<string, unknown>, cur = db as unknown as Record<string, unknown>;
        for (const k of Object.keys(seed)) if (cur[k] === undefined) cur[k] = seed[k];
        return db;
      }
    } catch { /* almacenamiento bloqueado: seguimos en memoria */ }
  }
  db = createSeed();
  return db;
}

function save() {
  if (!isBrowser || !db) return;
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* sin espacio o bloqueado */ }
  listeners.forEach(l => l());
}

/* Otra pestaña (la web pública comprando) cambia los datos: la suite se entera. */
if (isBrowser) {
  window.addEventListener("storage", e => {
    if (e.key !== KEY) return;
    db = null;
    listeners.forEach(l => l());
  });
}

export function subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

export const uid = (p = "") => p + Math.random().toString(36).slice(2, 10);
const now = () => new Date().toISOString();
const ticketCode = () => "BST-" + Math.floor(Math.random() * 36 ** 4).toString(36).toUpperCase().padStart(4, "0");
const tick = <T,>(v: T) => Promise.resolve(structuredClone(v));

/* Como besta.make_order: comprueba tipos, límites y aforo y deja el pedido en pago. */
function makeOrder(
  d: DB, ev: TicketEvent, want: { typeId: ID; qty: number }[], channel: "online" | "puerta",
  extra: { email?: string; newsletter?: boolean; method?: DoorMethod; soldBy?: string },
): Order {
  const recent = (o: Order) => o.status === "pendiente" && Date.now() - Date.parse(o.createdAt) < 32 * 60e3;
  const live = d.orders.filter(recent);
  const taken = d.tickets.filter(t => t.eventId === ev.id && t.status !== "cancelada").length
    + live.filter(o => o.eventId === ev.id).reduce((s, o) => s + o.qty, 0);
  const { items, qty, amountCents } = buildItems(ev, want, channel, takenByType(ev.id, live, d.tickets), Math.max(0, ev.capacity - taken));
  const order: Order = {
    id: uid("ord-"), number: Math.max(0, ...d.orders.map(o => o.number)) + 1, eventId: ev.id,
    email: (extra.email ?? "").trim().toLowerCase(), qty, amountCents, items, channel,
    ...(channel === "puerta" ? { method: extra.method, soldBy: extra.soldBy || "taquilla" } : {}),
    status: "pendiente", newsletter: !!extra.newsletter, createdAt: now(), token: uid("tk") + uid(),
  };
  d.orders.unshift(order);
  return order;
}

/* Como besta.fulfill_order: pagado y una entrada por plaza (las de taquilla, ya dentro). */
function fulfill(d: DB, o: Order) {
  if (o.status === "pagado") return;
  o.status = "pagado";
  for (const it of o.items ?? []) {
    for (let i = 0; i < it.qty; i++) {
      d.tickets.push({
        code: ticketCode(), orderId: o.id, eventId: o.eventId, kind: "general", typeId: it.typeId, typeName: it.name,
        status: o.channel === "puerta" ? "usada" : "valida",
        ...(o.channel === "puerta" ? { checkedInAt: now(), checkedInBy: o.soldBy } : {}),
      });
    }
  }
}

// ---------- genérico ----------
export const mockApi = {
  list<K extends Collection>(k: K): Promise<DB[K]> {
    return tick(load()[k]);
  },

  async insert<K extends Collection>(k: K, item: Item<K>): Promise<Item<K>> {
    (load()[k] as unknown as Item<K>[]).unshift(item);
    save();
    return item;
  },

  async update<K extends Collection>(k: K, id: ID, patch: Partial<Item<K>>, idField = "id"): Promise<void> {
    const arr = load()[k] as unknown as Record<string, unknown>[];
    const i = arr.findIndex(x => x[idField] === id);
    if (i < 0) throw new Error(`No existe ${String(k)} ${id}`);
    arr[i] = { ...arr[i], ...patch };
    // Como patch_doc: un campo a null o undefined se borra.
    for (const [key, v] of Object.entries(patch)) if (v === undefined || v === null) delete arr[i][key];
    save();
  },

  async remove<K extends Collection>(k: K, id: ID, idField = "id"): Promise<void> {
    const d = load();
    (d[k] as unknown as Record<string, unknown>[]) = (d[k] as unknown as Record<string, unknown>[]).filter(x => x[idField] !== id);
    save();
  },

  async reset(): Promise<void> {
    db = createSeed();
    save();
  },

  // ---------- web pública ----------
  /* Plazas libres de un evento (la web no puede leer pedidos). */
  async availability(eventId: ID): Promise<number> {
    const d = load();
    const ev = d.events.find(e => e.id === eventId);
    if (!ev) return 0;
    const taken = d.tickets.filter(t => t.eventId === ev.id && t.status !== "cancelada").length
      + d.orders.filter(o => o.eventId === ev.id && o.status === "pendiente").reduce((s, o) => s + o.qty, 0);
    return Math.max(0, ev.capacity - taken);
  },

  /* Merch publicable (sin coste) para la web. */
  async publicProducts(): Promise<Product[]> {
    return tick(load().products.filter(p => p.published && !p.archived).map(p => ({ ...p, costCents: 0 })));
  },

  // ---------- archivos ----------
  /* De prueba el archivo solo vive en esta pestaña. De verdad se sube
     al almacenamiento y se guarda como «sb://bucket/ruta». */
  async uploadFile(_bucket: "musica" | "recibos" | "web", file: File | Blob): Promise<string> {
    return URL.createObjectURL(file);
  },

  /* URL reproducible de un archivo guardado (las privadas caducan). */
  async fileUrl(url: string): Promise<string> { return url; },

  // ---------- usuarios ----------
  /* De verdad: invitación por email (Supabase Auth) + ficha. */
  async inviteMember(m: Member): Promise<void> {
    load().members.push({ ...m, id: m.id || uid("u-"), invitedAt: now() });
    save();
  },

  // ---------- entradas ----------
  /* Tipos a la venta online con lo que queda de cada uno (lo de la web). */
  async publicTickets(eventId: ID): Promise<{ stock: Stock; selling: boolean; types: (TicketType & { stock: Stock })[]; notice?: string; docs?: EventDoc[]; image?: string }> {
    const d = load();
    const ev = d.events.find(e => e.id === eventId);
    if (!ev) return { stock: "agotado", selling: false, types: [] };
    const free = await mockApi.availability(eventId);
    const taken = takenByType(ev.id, d.orders, d.tickets);
    const types = eventTypes(ev).filter(t => t.active)
      .map(t => ({ ...t, stock: t.channel === "puerta" ? undefined as unknown as Stock : stockLevel(typeLeft(t, taken, free), t.limit ?? ev.capacity) }));
    const g = d.gigs.find(x => x.id === ev.gigId);
    return tick({ stock: stockLevel(free, ev.capacity), selling: false, types, notice: ev.notice, docs: ev.docs, image: g?.poster || ev.image });
  },

  /* La página de un bolo (como besta.public_gig_page). */
  async publicGig(gigId: ID): Promise<{ gig: Gig; eventId?: ID } | null> {
    const d = load();
    const g = d.gigs.find(x => x.id === gigId);
    if (!g || !g.published || g.teaser || g.status === "cancelado") return null;
    return { gig: g, eventId: d.events.find(e => e.gigId === g.id)?.id };
  },

  /* El enlace del concierto (como besta.public_event). */
  async publicEvent(eventId: ID): Promise<PublicEvent | null> {
    const d = load();
    const ev = d.events.find(e => e.id === eventId);
    const g = ev && d.gigs.find(x => x.id === ev.gigId);
    if (!ev || !g) return null;
    if (g.status === "cancelado") return { state: "cancelado" };
    const opensAt = eventTypes(ev).filter(t => t.active && t.channel !== "puerta" && t.salesStart && Date.parse(t.salesStart) > Date.now())
      .map(t => t.salesStart!).sort()[0];
    const listed = g.published && !g.teaser;
    if (!listed && !g.privateSale) return { state: "proximamente", hidden: true, opensAt: ev.salesEnabled ? opensAt : undefined };
    const t = await mockApi.publicTickets(eventId);
    return {
      state: ev.salesEnabled ? "venta" : "proximamente", private: !listed, opensAt, gig: g,
      event: { ...ev, stock: t.stock, selling: t.selling, types: t.types },
    };
  },

  /* Comprador → Stripe Checkout. De verdad: Edge Function que reserva
     plazas con bloqueo en SQL y devuelve la URL de Stripe. De prueba:
     el pago se da por hecho al momento. */
  async checkout(input: { eventId: ID; items: { typeId: ID; qty: number }[]; email: string; newsletter: boolean; captcha?: string }): Promise<{ order: Order; redirectUrl: string }> {
    const d = load();
    const ev = d.events.find(e => e.id === input.eventId);
    if (!ev) throw new Error("Este evento ya no existe.");
    if (!ev.salesEnabled) throw new Error("La venta de este concierto está cerrada.");
    const gig = d.gigs.find(g => g.id === ev.gigId);
    if (!gig?.published || gig.teaser) throw new Error("La venta de este concierto aún no está abierta.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) throw new Error("Revisa el email: ahí te llegan las entradas.");
    const order = makeOrder(d, ev, input.items, "online", { email: input.email, newsletter: input.newsletter });
    fulfill(d, order);
    save();
    return { order: structuredClone(order), redirectUrl: `/entradas/?pedido=${order.token}&nuevo=1` };
  },

  /* Taquilla en efectivo o Bizum: pedido pagado y entradas ya dentro. */
  async doorSale(eventId: ID, items: { typeId: ID; qty: number }[], method: "efectivo" | "bizum", by: string): Promise<Order> {
    const d = load();
    const ev = d.events.find(e => e.id === eventId);
    if (!ev) throw new Error("Este evento ya no existe.");
    const order = makeOrder(d, ev, items, "puerta", { method, soldBy: by });
    fulfill(d, order);
    save();
    return structuredClone(order);
  },

  /* Taquilla con tarjeta: pedido en pago y enlace de Stripe para el QR.
     De prueba el enlace no cobra nada: el pago «llega» solo a los 10 s. */
  async doorCard(eventId: ID, items: { typeId: ID; qty: number }[], by: string): Promise<{ orderId: ID; number: number; url: string; amountCents: number }> {
    const d = load();
    const ev = d.events.find(e => e.id === eventId);
    if (!ev) throw new Error("Este evento ya no existe.");
    const order = makeOrder(d, ev, items, "puerta", { method: "tarjeta", soldBy: by });
    save();
    return { orderId: order.id, number: order.number, url: `https://checkout.stripe.com/c/pay/prueba-${order.id}`, amountCents: order.amountCents };
  },

  async doorStatus(orderId: ID): Promise<Order["status"]> {
    const d = load();
    const o = d.orders.find(x => x.id === orderId);
    if (!o) throw new Error("Ese pedido ya no existe.");
    if (o.status === "pendiente" && Date.now() - Date.parse(o.createdAt) > 10_000) { fulfill(d, o); save(); }
    return o.status;
  },

  async doorCancel(orderId: ID): Promise<Order["status"]> {
    const d = load();
    const o = d.orders.find(x => x.id === orderId);
    if (!o) throw new Error("Ese pedido ya no existe.");
    if (o.status === "pendiente") { o.status = "caducado"; save(); }
    return o.status;
  },

  async orderByToken(token: string): Promise<{ order: Order; tickets: Ticket[]; event?: TicketEvent; gig?: Gig } | null> {
    const d = load();
    const order = d.orders.find(o => o.token === token);
    if (!order) return null;
    const event = d.events.find(e => e.id === order.eventId);
    return tick({ order, tickets: d.tickets.filter(t => t.orderId === order.id), event, gig: d.gigs.find(g => g.id === event?.gigId) });
  },

  /* Check-in atómico. En SQL: UPDATE … SET status='usada' WHERE code=? AND status='valida' RETURNING. */
  async scan(code: string, eventId: ID, by: string): Promise<ScanResult> {
    const d = load();
    const clean = code.trim().toUpperCase().replace(/^BESTA:T:/, "");
    const t = d.tickets.find(x => x.code === clean);
    const order = t?.orderId ? d.orders.find(o => o.id === t.orderId) : undefined;
    if (!t) return { ok: false, reason: "no-existe" };
    if (t.eventId !== eventId) return tick({ ok: false as const, reason: "otro-evento" as const, ticket: t, order });
    if (t.status === "cancelada") return tick({ ok: false as const, reason: "cancelada" as const, ticket: t, order });
    if (t.status === "usada") return tick({ ok: false as const, reason: "usada" as const, ticket: t, order });
    t.status = "usada"; t.checkedInAt = now(); t.checkedInBy = by;
    save();
    return tick({ ok: true as const, ticket: t, order });
  },

  async refundOrder(orderId: ID): Promise<void> {
    const d = load();
    const o = d.orders.find(x => x.id === orderId);
    if (!o) return;
    o.status = "devuelto";
    d.tickets.forEach(t => { if (t.orderId === orderId) t.status = "cancelada"; });
    save();
  },

  async cancelTicket(code: string): Promise<void> {
    const t = load().tickets.find(x => x.code === code);
    if (t) { t.status = "cancelada"; save(); }
  },

  async checkInManual(code: string, by: string): Promise<void> {
    const t = load().tickets.find(x => x.code === code);
    if (t && t.status === "valida") { t.status = "usada"; t.checkedInAt = now(); t.checkedInBy = by; save(); }
  },

  /* De verdad: email con los QR por Brevo. De prueba: solo apunta a quién y cuándo. */
  async sendInvites(codes: string[], email: string, _name?: string): Promise<void> {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Revisa el email.");
    const at = now();
    load().tickets.forEach(t => { if (codes.includes(t.code) && t.status !== "cancelada") { t.email = email.trim().toLowerCase(); t.sentAt = at; } });
    save();
  },

  async invite(eventId: ID, holder: string, qty: number): Promise<Ticket[]> {
    const d = load();
    const out: Ticket[] = [];
    for (let i = 0; i < qty; i++) {
      const t: Ticket = { code: "INV-" + Math.floor(Math.random() * 36 ** 4).toString(36).toUpperCase(), eventId, kind: "invitacion", holder, status: "valida" };
      d.tickets.push(t); out.push(t);
    }
    save();
    return out;
  },

  /* De verdad: reenvía el email por Brevo. De prueba: solo apunta cuándo. */
  async resendTickets(orderId: ID): Promise<void> {
    const o = load().orders.find(x => x.id === orderId);
    if (o) { o.emailSentAt ??= now(); o.resentAt = now(); save(); }
  },

  // ---------- avísame / newsletter ----------
  /* De verdad: Edge Function → Brevo (contacto + intereses + email de
     confirmación). Si ya estaba, se le suman los intereses nuevos. */
  async subscribe(input: Omit<Subscriber, "id" | "createdAt"> & { captcha?: string }): Promise<void> {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) throw new Error("Revisa el email.");
    if (!input.topics.length) throw new Error("Marca al menos una cosa.");
    const d = load();
    const email = input.email.trim().toLowerCase();
    const prev = d.subscribers.find(s => s.email === email);
    if (prev) prev.topics = Array.from(new Set([...prev.topics, ...input.topics]));
    else d.subscribers.unshift({ ...input, email, id: uid("sub-"), createdAt: now() });
    save();
  },

  // ---------- contratación ----------
  async submitLead(input: Omit<Lead, "id" | "createdAt" | "status"> & { captcha?: string }): Promise<void> {
    load().leads.unshift({ ...input, id: uid("lead-"), createdAt: now(), status: "nueva" });
    save();
  },

  async quoteFromLead(leadId: ID): Promise<Quote> {
    const d = load();
    const lead = d.leads.find(l => l.id === leadId);
    if (!lead) throw new Error("Esa solicitud ya no existe.");
    const q = newQuote(d, { client: lead.org || lead.name, contactEmail: lead.email, eventDate: lead.date, place: lead.city, leadId });
    d.quotes.unshift(q);
    lead.status = "presupuestada";
    save();
    return structuredClone(q);
  },

  async createQuote(): Promise<Quote> {
    const d = load();
    const q = newQuote(d, { client: "" });
    d.quotes.unshift(q);
    save();
    return structuredClone(q);
  },

  /* Presupuesto aceptado → nace el bolo. */
  async acceptQuote(quoteId: ID): Promise<Gig> {
    const d = load();
    const q = d.quotes.find(x => x.id === quoteId);
    if (!q) throw new Error("Ese presupuesto ya no existe.");
    q.status = "aceptado";
    if (q.gigId) { save(); return structuredClone(d.gigs.find(g => g.id === q.gigId)!); }
    const gig: Gig = {
      id: uid("gig-"), date: q.eventDate || new Date().toISOString().slice(0, 10), time: "21:00",
      city: q.place || "[ciudad]", venue: q.client, status: "confirmado", published: false, ticketing: "ninguna",
      feeCents: quoteBase(q), deal: "según presupuesto " + q.number, schedule: [], contacts: q.contactEmail ? [{ role: "contratación", name: q.client, email: q.contactEmail }] : [],
      quoteId: q.id, checklist: {},
    };
    d.gigs.unshift(gig);
    q.gigId = gig.id;
    save();
    return structuredClone(gig);
  },

  // ---------- música ----------
  async ideaToSong(ideaId: ID): Promise<Song> {
    const d = load();
    const idea = d.ideas.find(i => i.id === ideaId);
    if (!idea) throw new Error("Esa idea ya no existe.");
    if (idea.songId) return structuredClone(d.songs.find(s => s.id === idea.songId)!);
    const song: Song = {
      id: uid("song-"), title: idea.title, artist: "besta", own: true, key: idea.key || "", bpm: idea.bpm,
      sections: idea.sections.map(s => ({ id: uid(), name: s.name, lines: [{ chords: s.chords, lyric: "" }] })),
      instrumentNotes: {}, memberChords: {}, comments: [],
    };
    if (idea.lyrics) song.sections.push({ id: uid(), name: "Letra", lines: idea.lyrics.split("\n").map(l => ({ chords: "", lyric: l })) });
    d.songs.unshift(song);
    idea.songId = song.id; idea.status = "lista";
    save();
    return structuredClone(song);
  },

  // ---------- merch ----------
  async sell(items: { variantId: ID; qty: number }[], payment: PayMethod, by: string, gigId?: ID): Promise<void> {
    const d = load();
    for (const it of items) {
      const p = d.products.find(p => p.variants.some(v => v.id === it.variantId));
      const v = p?.variants.find(v => v.id === it.variantId);
      if (!p || !v) continue;
      if (v.stock < it.qty) throw new Error(`No queda stock de ${p.name} ${v.label}.`);
      v.stock -= it.qty;
      const m: MerchMove = { id: uid("m"), productId: p.id, variantId: v.id, kind: "venta", qty: -it.qty, unitCents: p.priceCents, payment, by, gigId, at: now() };
      d.moves.unshift(m);
    }
    save();
  },

  async moveStock(move: Omit<MerchMove, "id" | "at">): Promise<void> {
    const d = load();
    const p = d.products.find(p => p.id === move.productId);
    const v = p?.variants.find(v => v.id === move.variantId);
    if (!v) throw new Error("Esa talla ya no existe.");
    // qty lleva signo; en un recuento es la diferencia con lo contado.
    // Solo una reserva (encargo) o un recuento dejan lo libre en negativo.
    if (v.stock + move.qty < 0 && move.kind !== "reserva" && move.kind !== "recuento") throw new Error(`No queda stock suficiente (quedan ${Math.max(0, v.stock)}).`);
    v.stock += move.qty;
    d.moves.unshift({ ...move, id: uid("m"), at: now() });
    save();
  },

  /* Web → suite. De verdad: Edge Function + email de «recibido» al
     comprador y aviso a la banda (Brevo). */
  async requestMerch(input: Omit<MerchRequest, "id" | "status" | "createdAt" | "moveId"> & { captcha?: string }): Promise<void> {
    const d = load();
    const v = d.products.find(p => p.id === input.productId && p.published && !p.archived)?.variants.find(v => v.id === input.variantId);
    if (!v) throw new Error("Esa talla ya no está disponible.");
    // Sin stock también se acepta: es un encargo y se avisa cuando haya.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) throw new Error("Revisa el email: ahí te escribimos.");
    d.requests.unshift({ ...input, id: uid("rq"), status: "nueva", createdAt: now() });
    save();
  },

  /* Comprar online. De verdad: la Edge Function «checkout» aparta, abre
     Stripe y el webhook la marca pagada. De prueba se da por pagada al momento. */
  async checkoutMerch(input: MerchCheckout & { captcha?: string }): Promise<{ redirectUrl: string }> {
    const d = load();
    const p = d.products.find(p => p.id === input.productId && p.published && !p.archived);
    const v = p?.variants.find(v => v.id === input.variantId);
    if (!p || !v) throw new Error("Esa talla ya no está disponible.");
    if (p.webMode !== "comprar") throw new Error("Este producto no se vende online: pídelo y te escribimos.");
    if (!Number.isInteger(input.qty) || input.qty < 1 || input.qty > 5) throw new Error("Puedes comprar entre 1 y 5.");
    if (v.stock < input.qty) throw new Error(v.stock > 0 ? `Solo quedan ${v.stock}.` : "Esa talla está agotada: puedes encargarla.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) throw new Error("Revisa el email: ahí te mandamos el recibo.");
    v.stock -= input.qty;
    const at = now(), reqId = uid("rq");
    const m: MerchMove = { id: uid("m"), productId: p.id, variantId: v.id, kind: "reserva", qty: -input.qty, unitCents: p.priceCents, by: "web", customer: `${input.name} · web`, open: true, online: "pagado", paidAt: at, payment: "online", note: "pagado online", at };
    d.moves.unshift(m);
    d.requests.unshift({ ...input, id: reqId, status: "apartada", moveId: m.id, pay: "pagado", amountCents: input.qty * p.priceCents, paidAt: at, createdAt: at });
    save();
    return { redirectUrl: "/?compra=merch#merch" };
  },

  /* Devolver una compra online. De verdad: Stripe devuelve y se manda email. */
  async refundMerch(requestId: ID): Promise<void> {
    const d = load();
    const r = d.requests.find(x => x.id === requestId);
    if (!r) throw new Error("Ese pedido ya no existe.");
    if (r.pay === "devuelto") return;
    if (r.pay !== "pagado") throw new Error("Solo se puede devolver una compra pagada online.");
    const at = now();
    r.pay = "devuelto"; r.refundedAt = at;
    if (r.status !== "entregada") r.status = "cancelada";
    const m = d.moves.find(x => x.id === r.moveId);
    if (m?.open) {
      const v = d.products.find(p => p.id === m.productId)?.variants.find(v => v.id === m.variantId);
      if (v) v.stock -= m.qty;   // sin entregar: la unidad vuelve
      d.moves = d.moves.filter(x => x.id !== m.id);
    } else if (m) m.refundedAt = at;
    save();
  },

  /* Apartar = crear la reserva (resta stock) enlazada a la solicitud. */
  async reserveRequest(requestId: ID, by: string): Promise<void> {
    const d = load();
    const r = d.requests.find(x => x.id === requestId);
    const p = r && d.products.find(p => p.id === r.productId);
    const v = p?.variants.find(v => v.id === r!.variantId);
    if (!r || !p || !v) throw new Error("Esa solicitud ya no existe.");
    v.stock -= r.qty;   // sin stock queda en negativo: encargo
    const m: MerchMove = { id: uid("m"), productId: p.id, variantId: v.id, kind: "reserva", qty: -r.qty, unitCents: p.priceCents, by, customer: `${r.name} · web`, gigId: r.gigId, open: true, note: r.delivery === "envio" ? "envío" : r.delivery === "concierto" ? "recoge en concierto" : undefined, at: now() };
    d.moves.unshift(m);
    r.status = "apartada"; r.moveId = m.id;
    save();
  },

  async deliverReservation(moveId: ID, payment: PayMethod): Promise<void> {
    const d = load();
    const m = d.moves.find(x => x.id === moveId);
    if (!m) return;
    const missing = coverage(d.products, d.moves).get(moveId) ?? 0;
    if (missing) throw new Error(`Aún no hay para entregarla: faltan ${missing}. Al reponer se cubre.`);
    if (m.online === "pendiente") throw new Error("Está pagando online ahora mismo: espera a que termine.");
    m.open = false; m.kind = "venta"; m.payment = m.online === "pagado" ? "online" : payment; m.reservedAt = m.at; m.at = now();
    d.requests.forEach(r => { if (r.moveId === moveId) r.status = "entregada"; });
    save();
  },

  async cancelReservation(moveId: ID): Promise<void> {
    const d = load();
    const m = d.moves.find(x => x.id === moveId);
    if (!m) return;
    onlineGuard(m);
    const v = d.products.find(p => p.id === m.productId)?.variants.find(v => v.id === m.variantId);
    if (v) v.stock -= m.qty; // la reserva restó: lo devolvemos
    d.moves = d.moves.filter(x => x.id !== moveId);
    d.requests.forEach(r => { if (r.moveId === moveId) r.status = "cancelada"; });
    save();
  },

  /* Borrar un apunte hecho por error: deshace lo que movió en el stock. */
  async deleteMove(moveId: ID): Promise<void> {
    const d = load();
    const m = d.moves.find(x => x.id === moveId);
    if (!m) return;
    const v = d.products.find(p => p.id === m.productId)?.variants.find(v => v.id === m.variantId);
    // Como en supabase: lo apartado sin cubrir pasa a encargo; la caja no baja de 0.
    const box = v ? v.stock + heldOf(d.moves, v.id) : 0;
    if (v && m.qty > 0 && box < m.qty) throw new Error(`No se puede: en la caja hay ${box} y habría que quitar ${m.qty}. Corrígelo desde «stock».`);
    if (v) v.stock -= m.qty;
    d.moves = d.moves.filter(x => x.id !== moveId);
    d.requests.forEach(r => { if (r.moveId === moveId) r.status = "cancelada"; });
    save();
  },
  // ---------- avisos a la lista ----------
  /* De prueba: cuenta los suscriptores del navegador; enviar no manda nada
     (los avisos «enviados» se recuerdan solo mientras la pestaña siga abierta). */
  async newsletterStats(): Promise<NewsStats> {
    const subs = load().subscribers;
    const by = (t: Topic) => subs.filter(s => s.topics.includes(t)).length;
    return { total: subs.length, byTopic: { fechas: by("fechas"), merch: by("merch"), lanzamientos: by("lanzamientos") }, recent: sentNews.slice(0, 5) };
  },
  async newsletterSend(input: NewsInput, test?: string): Promise<{ recipients?: number }> {
    if (test) return {};
    const n = load().subscribers.filter(s => s.topics.includes(input.topic)).length;
    if (!n) throw new Error("Nadie de la lista ha pedido este tipo de aviso todavía.");
    sentNews.unshift({ id: Date.now(), name: input.title, subject: input.subject, sentAt: now(), topic: input.topic, delivered: n, opened: 0, clicked: 0, unsubscribed: 0 });
    return { recipients: n };
  },
  async newsletterCampaigns(): Promise<NewsCampaign[]> { return [...sentNews]; },
  async newsletterContacts(): Promise<NewsContact[]> {
    return load().subscribers.map(s => ({ email: s.email, name: s.name, city: s.city, topics: s.topics, createdAt: s.createdAt }));
  },
  async newsletterTopics(email: string, topics: Topic[]): Promise<void> {
    const s = load().subscribers.find(x => x.email === email);
    if (!s) throw new Error("Ese email ya no está en la lista.");
    s.topics = s.topics.filter(t => topics.includes(t));
    save();
  },
  /* De prueba: con confirmación se apunta igual (no hay email que confirmar). */
  async newsletterAdd(input: NewsAdd): Promise<{ status: "apuntado" | "pendiente" | "actualizado" }> {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) throw new Error("Revisa el email.");
    if (!input.topics.length) throw new Error("Marca al menos un tipo de aviso.");
    if (!input.confirm && !input.consent) throw new Error("Confirma que tienes su permiso, o mándale el email de confirmación.");
    const d = load();
    const email = input.email.trim().toLowerCase();
    const prev = d.subscribers.find(s => s.email === email);
    if (prev) Object.assign(prev, { topics: input.topics, name: input.name || prev.name, city: input.city || prev.city });
    else d.subscribers.unshift({ email, name: input.name, city: input.city, topics: input.topics, source: "suite", id: uid("sub-"), createdAt: now() });
    save();
    return { status: prev ? "actualizado" : input.confirm ? "pendiente" : "apuntado" };
  },
  async newsletterRemove(email: string): Promise<void> {
    const d = load();
    d.subscribers = d.subscribers.filter(x => x.email !== email);
    save();
  },
};

const sentNews: NewsCampaign[] = [];

function quoteBase(q: Quote) { return q.lines.reduce((s, l) => s + l.amountCents, 0); }

function newQuote(d: DB, p: Partial<Quote>): Quote {
  const year = new Date().getFullYear();
  const n = d.quotes.filter(q => q.number.includes(String(year))).length + 1;
  return {
    id: uid("q-"), number: `BESTA-${year}-${String(n + 16).padStart(3, "0")}`, status: "borrador", client: "",
    lines: [{ id: uid(), name: "actuación besta · banda completa", note: "75 min · 6 músicos", amountCents: 0 }],
    ivaPct: 21, irpfPct: 15, conditions: "50 % a la firma y 50 % el día del concierto. Sonido y luces a cargo de la organización según rider.",
    createdAt: new Date().toISOString(), ...p,
  };
}

export type { DB };

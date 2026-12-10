/* PDF de las entradas (o invitaciones) y del pedido de merch, para
   adjuntar al email y descargar desde «mis entradas». Para guardarlo
   o imprimirlo: una página A4 por entrada, con el QR grande.

   El QR lleva lo mismo que el de los emails (ticket-qr): BESTA:T:<código>.
   Fondo blanco para que se imprima bien; solo la cabecera es oscura.
   Las fuentes y el logo salen de la web (SITE_URL/pdf/…). Si no se
   pueden bajar, el PDF sale igual con Helvetica y sin logo. */
import { PDFDocument, type PDFFont, type PDFImage, type PDFPage, rgb, StandardFonts } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";
// @deno-types="npm:@types/qrcode@1"
import QRCode from "npm:qrcode@1";
import type { Mail } from "./brevo.ts";
import { dateLabel, eur, type MerchInfo, merchNext, noticeParts, type OrderContext, ticketsLink } from "./emails.ts";
import { siteUrl } from "./env.ts";
import type { Gig, Order, Ticket, TicketEvent } from "./types.ts";

const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const C = { noche: hex("#0F0B08"), crema: hex("#F6E6CC"), senal: hex("#DB7E4E"), tenue: hex("#6E6253"), linea: hex("#D9CBB4"), blanco: rgb(1, 1, 1) };
const W = 595.28, H = 841.89, M = 48;   // A4 en puntos

// ---------- lo que se baja de la web ----------
export interface PdfAssets { regular?: Uint8Array; medium?: Uint8Array; bold?: Uint8Array; mono?: Uint8Array; logo?: Uint8Array }

const ASSET_FILES: Record<keyof PdfAssets, string> = {
  regular: "jost-400.woff", medium: "jost-500.woff", bold: "jost-700.woff", mono: "dm-mono-500.woff", logo: "logo-crema.png",
};

let cached: Promise<PdfAssets> | null = null;
export function loadAssets(base = siteUrl()): Promise<PdfAssets> {
  cached ??= Promise.all(Object.entries(ASSET_FILES).map(async ([k, f]) => {
    try {
      const r = await fetch(`${base}/pdf/${f}`, { signal: AbortSignal.timeout(8000) });
      return [k, r.ok ? new Uint8Array(await r.arrayBuffer()) : undefined] as const;
    } catch {
      return [k, undefined] as const;
    }
  })).then(e => Object.fromEntries(e) as PdfAssets);
  return cached;
}

interface Kit { doc: PDFDocument; reg: PDFFont; med: PDFFont; bold: PDFFont; mono: PDFFont; logo?: PDFImage }

async function kit(a: PdfAssets, title: string): Promise<Kit> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(title); doc.setAuthor("besta"); doc.setCreator("besta.es"); doc.setLanguage("es-ES");
  const font = async (b: Uint8Array | undefined, fb: StandardFonts) => {
    try { if (b) return await doc.embedFont(b, { subset: true }); } catch { /* fuente rota: Helvetica */ }
    return doc.embedFont(fb);
  };
  const [reg, med, bold, mono] = await Promise.all([
    font(a.regular, StandardFonts.Helvetica), font(a.medium, StandardFonts.Helvetica),
    font(a.bold, StandardFonts.HelveticaBold), font(a.mono, StandardFonts.Courier),
  ]);
  let logo: PDFImage | undefined;
  try { if (a.logo) logo = await doc.embedPng(a.logo); } catch { /* sin logo */ }
  return { doc, reg, med, bold, mono, logo };
}

// ---------- dibujo ----------
/* Parte el texto en líneas que caben en `width` (respeta los saltos de línea). */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
      else { out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

/* Escribe texto con salto de línea desde `y` (línea base de la primera); devuelve la y de debajo. */
function text(p: PDFPage, s: string, o: { x: number; y: number; font: PDFFont; size: number; color?: ReturnType<typeof rgb>; width?: number; lh?: number }) {
  const lh = o.lh ?? o.size * 1.3;
  const lines = o.width ? wrap(s, o.font, o.size, o.width) : s.split("\n");
  lines.forEach((l, i) => p.drawText(l, { x: o.x, y: o.y - i * lh, font: o.font, size: o.size, color: o.color ?? C.noche }));
  return o.y - lines.length * lh;
}

function header(p: PDFPage, k: Kit, right: string) {
  const h = 92;
  p.drawRectangle({ x: 0, y: H - h, width: W, height: h, color: C.noche });
  if (k.logo) {
    const lw = 132, lh = lw * (k.logo.height / k.logo.width);
    p.drawImage(k.logo, { x: M, y: H - h / 2 - lh / 2, width: lw, height: lh });
  } else {
    p.drawText("besta", { x: M, y: H - h / 2 - 12, font: k.bold, size: 34, color: C.crema });
  }
  const size = 10, w = k.mono.widthOfTextAtSize(right, size);
  p.drawText(right, { x: W - M - w, y: H - h / 2 - 4, font: k.mono, size, color: C.senal });
  return H - h - 40;
}

function footer(p: PDFPage, k: Kit, lines: string[]) {
  let y = M + 10 + (lines.length - 1) * 13;
  p.drawLine({ start: { x: M, y: y + 22 }, end: { x: W - M, y: y + 22 }, thickness: 0.8, color: C.linea });
  for (const l of lines) { p.drawText(l, { x: M, y, font: k.reg, size: 9.5, color: C.tenue }); y -= 13; }
}

const kicker = (p: PDFPage, k: Kit, s: string, x: number, y: number, color = C.senal) =>
  p.drawText(s.toUpperCase(), { x, y, font: k.mono, size: 9.5, color });

/* Recuadro naranja (aviso de la sala): devuelve la y de debajo. */
function noticeBox(p: PDFPage, k: Kit, y: number, title: string, paras: string[]) {
  const w = W - 2 * M - 36, size = 10.5, lh = 14.5;
  const lines = paras.flatMap((s, i) => [...(i ? [""] : []), ...wrap(s, k.reg, size, w)]);
  const h = 22 + 18 + lines.length * lh + 6;
  p.drawRectangle({ x: M, y: y - h, width: W - 2 * M, height: h, borderColor: C.senal, borderWidth: 1.5 });
  kicker(p, k, title, M + 18, y - 26);
  lines.forEach((l, i) => p.drawText(l, { x: M + 18, y: y - 46 - i * lh, font: k.reg, size, color: C.noche }));
  return y - h - 22;
}

async function qrPng(code: string) {
  // Mismo contenido que ticket-qr: lo lee scan_ticket en la puerta.
  return await QRCode.toBuffer(`BESTA:T:${code}`, { type: "png", errorCorrectionLevel: "M", margin: 0, width: 600, color: { dark: "#0F0B08FF", light: "#FFFFFFFF" } });
}

// ---------- entradas ----------
export interface TicketsPdf { tickets: Ticket[]; event?: TicketEvent; gig?: Gig; order?: Order; holder?: string }

const orderNo = (o: Order) => "#" + String(o.number).padStart(4, "0");

export async function ticketsPdf(ctx: TicketsPdf, assets: PdfAssets): Promise<Uint8Array> {
  const tickets = ctx.tickets.filter(t => t.status !== "cancelada");
  const { event, gig, order } = ctx;
  const invite = tickets.every(t => t.kind === "invitacion");
  const name = event?.name ?? "besta";
  const k = await kit(assets, `${invite ? "Invitaciones" : "Entradas"} · ${name}`);
  const { notice, typeNotices, docs } = noticeParts(event, tickets);
  const unit = (t: Ticket) => order?.items?.find(i => i.typeId === (t.typeId ?? "general"))?.unitCents;

  for (const [i, t] of tickets.entries()) {
    const p = k.doc.addPage([W, H]);
    const label = invite ? "invitación" : "entrada";
    let y = header(p, k, `${label} ${i + 1} de ${tickets.length}`);

    // El concierto
    const when = gig ? [dateLabel(gig.date), gig.doors ? `puertas ${gig.doors}` : "", gig.time ? `concierto ${gig.time}` : ""].filter(Boolean).join(" · ") : "";
    if (when) { kicker(p, k, when, M, y); y -= 34; }
    y = text(p, name, { x: M, y, font: k.bold, size: 30, width: W - 2 * M, lh: 34 }) - 2;
    const extra = [gig?.acoustic ? "en acústico" : "", gig?.guest ? `con ${gig.guest} de artista invitado` : ""].filter(Boolean).join(" · ");
    if (extra) y = text(p, extra, { x: M, y, font: k.med, size: 13, color: C.senal, width: W - 2 * M }) - 2;
    const where = gig ? [gig.venue, gig.city].filter(Boolean).join(" · ") : "";
    if (where) y = text(p, where, { x: M, y: y - 4, font: k.med, size: 14, width: W - 2 * M });
    if (gig?.address) y = text(p, gig.address, { x: M, y, font: k.reg, size: 11, color: C.tenue, width: W - 2 * M });
    y -= 22;
    p.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: C.linea, dashArray: [4, 4] });
    y -= 30;

    // QR + datos de la entrada
    const qs = 220;
    p.drawImage(await k.doc.embedPng(await qrPng(t.code)), { x: M, y: y - qs, width: qs, height: qs });
    const cx = M + qs + 32, cw = W - M - cx;
    let ry = y - 8;
    const row = (key: string, val: string | undefined, big = false) => {
      if (!val) return;
      kicker(p, k, key, cx, ry, C.tenue);
      ry = text(p, val, { x: cx, y: ry - (big ? 24 : 17), font: big ? k.mono : k.med, size: big ? 20 : 13, width: cw, lh: big ? 22 : 16 }) - 12;
    };
    row("código", t.code, true);
    row("tipo", t.typeName ?? (invite ? "invitación" : "entrada general"));
    row(invite ? "a nombre de" : "comprador", t.holder || ctx.holder || order?.name);
    if (order) row("pedido", `${orderNo(order)}${unit(t) !== undefined ? ` · ${unit(t) ? eur(unit(t)!) : "gratuita"}` : ""}`);
    y = Math.min(y - qs, ry) - 30;

    // Aviso de la sala
    const paras = [...(notice ? [notice] : []), ...typeNotices.filter(n => n.name === t.typeName || tickets.length === 1).map(n => `${n.name}: ${n.notice}`),
      ...docs.map(d => `${d.name}: ${/^https?:/.test(d.url) ? d.url : siteUrl() + d.url}`)];
    if (paras.length) y = noticeBox(p, k, y, "aviso de la sala", paras);

    footer(p, k, [
      "Cada QR vale para una persona y se escanea una sola vez. Puedes enseñarlo impreso o en el móvil.",
      ...(order ? [`Tus entradas, siempre a mano: ${ticketsLink(order)}`] : []),
      "¿Dudas? Escríbenos a besta@besta.es",
    ]);
  }
  return await k.doc.save();
}

// ---------- merch ----------
export interface MerchPdf extends MerchInfo { ref?: string; date?: string }

export async function merchPdf(m: MerchPdf, assets: PdfAssets): Promise<Uint8Array> {
  const k = await kit(assets, `Pedido de merch · ${m.product}`);
  const p = k.doc.addPage([W, H]);
  let y = header(p, k, m.ref ? `pedido ${m.ref}` : "pedido de merch");

  kicker(p, k, [m.date ? dateLabel(m.date) : "", m.paid ? "pagado" : m.encargo ? "encargo · sin pagar" : "pendiente de pago"].filter(Boolean).join(" · "), M, y);
  y = text(p, m.paid ? "pagado. es tuyo." : m.encargo ? "apuntado. te avisamos." : "recibido. te lo guardamos.", { x: M, y: y - 34, font: k.bold, size: 30, width: W - 2 * M, lh: 34 }) - 24;

  // Tabla: producto · cantidad · precio · total
  const cols = [M, M + 300, M + 370, W - M];
  kicker(p, k, "producto", cols[0], y, C.tenue);
  kicker(p, k, "uds.", cols[1], y, C.tenue);
  kicker(p, k, "precio", cols[2], y, C.tenue);
  const tw = k.mono.widthOfTextAtSize("TOTAL", 9.5);
  kicker(p, k, "total", cols[3] - tw, y, C.tenue);
  y -= 10;
  p.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: C.linea });
  y -= 22;
  const total = m.qty * m.priceCents;
  const end = text(p, `${m.product}${m.variant ? ` · ${m.variant}` : ""}`, { x: cols[0], y, font: k.med, size: 13, width: 285 });
  p.drawText(String(m.qty), { x: cols[1], y, font: k.reg, size: 13, color: C.noche });
  p.drawText(eur(m.priceCents), { x: cols[2], y, font: k.reg, size: 13, color: C.noche });
  const tot = eur(total);
  p.drawText(tot, { x: cols[3] - k.med.widthOfTextAtSize(tot, 13), y, font: k.med, size: 13, color: C.noche });
  y = end - 8;
  p.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: C.linea });
  y -= 26;
  const label = m.paid ? "total pagado" : "total a pagar";
  const big = eur(total);
  kicker(p, k, label, W - M - 200, y + 2, C.tenue);
  p.drawText(big, { x: W - M - k.bold.widthOfTextAtSize(big, 20), y: y - 2, font: k.bold, size: 20, color: C.noche });
  y -= 48;

  // Datos
  const rows: [string, string | undefined][] = [
    ["a nombre de", m.name], ["email", m.email], ["teléfono", m.phone],
    ["entrega", m.delivery === "envio" ? `envío${m.address ? `: ${m.address}` : ""}` : m.delivery === "concierto" ? `recoger en concierto${m.gigLabel ? `: ${m.gigLabel}` : ""}` : "la acordamos contigo"],
    ["nota", m.note],
  ];
  for (const [key, val] of rows) {
    if (!val) continue;
    kicker(p, k, key, M, y, C.tenue);
    y = text(p, val, { x: M + 120, y, font: k.reg, size: 12, width: W - 2 * M - 120 }) - 8;
  }
  y -= 14;
  y = noticeBox(p, k, y, "y ahora", [merchNext(m)]);

  footer(p, k, [
    "Este PDF es tu justificante del pedido." + (m.paid ? " El recibo del pago te llega aparte, de Stripe." : ""),
    "¿Dudas? Responde al email o escríbenos a besta@besta.es",
  ]);
  return await k.doc.save();
}

// ---------- adjuntar al email ----------
/* Si el PDF falla, el email sale igual sin él: las entradas ya van en el
   cuerpo y en «mis entradas». Nunca se queda nadie sin email por el PDF. */
export async function withPdf(mail: Mail, name: string, build: (a: PdfAssets) => Promise<Uint8Array>): Promise<Mail> {
  try {
    return { ...mail, attachments: [...(mail.attachments ?? []), { name, content: await build(await loadAssets()) }] };
  } catch (e) {
    console.error("pdf", name, e);
    return mail;
  }
}

const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "besta";

export const ticketsPdfName = (ctx: { order?: Order; event?: TicketEvent; tickets: Ticket[] }) =>
  ctx.order ? `entradas-besta-${String(ctx.order.number).padStart(4, "0")}.pdf`
  : `invitacion-besta-${slug(ctx.event?.name ?? "")}.pdf`;

export const ticketsMailWithPdf = (mail: Mail, ctx: OrderContext | TicketsPdf) =>
  withPdf(mail, ticketsPdfName(ctx), a => ticketsPdf(ctx, a));

export const merchMailWithPdf = (mail: Mail, m: MerchPdf) =>
  withPdf(mail, `pedido-merch-besta-${slug(m.product)}.pdf`, a => merchPdf(m, a));

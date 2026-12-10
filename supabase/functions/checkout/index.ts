/* Comprar entradas: reserva plazas en SQL (con bloqueo, para no pasarse
   del aforo ni del límite de cada tipo) y devuelve la URL de pago de
   Stripe. Pública: la llama la web.

   Cuerpo: { eventId, items: [{ typeId, qty }], email, newsletter }.
   La web de antes mandaba { qty } a secas: va como «general». */
import { siteUrl } from "../_shared/env.ts";
import { email, HttpError, json, readJson, serve } from "../_shared/http.ts";
import { checkoutSession } from "../_shared/payment.ts";
import { limit, limitIp, verifyCaptcha } from "../_shared/guard.ts";
import { fulfillFree } from "../_shared/orders.ts";
import { adminClient, dbError, getRow, patchDoc } from "../_shared/supabase.ts";
import type { Order, TicketEvent } from "../_shared/types.ts";

serve(["POST"], async req => {
  const body = await readJson(req);
  const eventId = typeof body.eventId === "string" ? body.eventId.trim() : "";
  if (!eventId || eventId.length > 100) throw new HttpError("Este evento ya no existe.");

  const db = adminClient();
  // Antes de apartar nada: un bot no puede dejar un concierto «agotado» de mentira.
  await limitIp(db, req, "checkout", 20, 10);
  await verifyCaptcha(req, body.captcha, db);
  const evRow = await getRow<TicketEvent>(db, "events", eventId);
  if (!evRow) throw new HttpError("Este evento ya no existe.");
  const ev = evRow.doc;

  // Mismo orden de comprobaciones que api.checkout, para que el mensaje sea el mismo.
  if (!ev.salesEnabled) throw new HttpError("La venta de este concierto está cerrada.");
  // Un bolo en secreto (o sin publicar) aún no vende, aunque el evento esté abierto.
  const { data: isPublic, error: pubErr } = await db.rpc("event_is_public", { ev: eventId });
  if (pubErr) dbError(pubErr, "No hemos podido comprobar el concierto.");
  if (!isPublic) throw new HttpError("La venta de este concierto aún no está abierta.");

  const items = Array.isArray(body.items)
    ? body.items.slice(0, 20).map((i: { typeId?: unknown; qty?: unknown }) => ({ typeId: String(i?.typeId ?? ""), qty: Number(i?.qty) }))
    : [{ typeId: "general", qty: Number(body.qty) }];
  // Menores que la sala obliga a ir acompañados: no se venden solas.
  const want = items.filter(i => i.qty > 0);
  const kids = (ev.types ?? []).filter(t => t.needsAdult);
  const kid = kids.find(t => want.some(i => i.typeId === t.id));
  if (kid && !want.some(i => !kids.some(k => k.id === i.typeId))) {
    throw new HttpError(`La entrada «${kid.name}» solo se puede comprar junto a una entrada de adulto.`);
  }
  const mail = email(body.email, "Revisa el email: ahí te llegan las entradas.");
  const newsletter = body.newsletter === true;
  await limit(db, `checkout:email:${mail}`, 8, 60);

  // Tipos, fechas, límites y aforo (otra vez, ya con el evento bloqueado) los vigila make_order.
  const { data, error } = await db.rpc("make_order", { ev: eventId, want: items, channel: "online", email: mail, newsletter });
  // make_order dice «solo quedan N» (en taquilla sirve); en la web no se enseña el número.
  if (error && /quedan \d+/i.test(error.message ?? "")) throw new HttpError("No quedan tantas entradas. Prueba con menos.");
  if (error) dbError(error, "No hemos podido reservar tus entradas.");
  const order = data as Order;
  const success = `${siteUrl()}/entradas/?pedido=${order.token}&nuevo=1`;

  // Todo gratis (registro de aforo): sin Stripe. Sale con su QR por email al momento.
  if (order.amountCents === 0) {
    try {
      await fulfillFree(db, order.id);
    } catch (e) {
      console.error("checkout gratis", e);
      // Si ya están emitidas y solo ha fallado el email, el pedido vale (se reenvía desde la suite).
      const now = await getRow<Order>(db, "orders", order.id);
      if (now?.doc.status !== "pagado") {
        await patchDoc(db, "orders", order.id, { status: "caducado" }).catch(() => {});
        throw new HttpError("No hemos podido apuntar tus entradas. Inténtalo de nuevo en un momento.", 502);
      }
    }
    return json(req, { url: success });
  }

  try {
    const session = await checkoutSession(order, ev.name, {
      success,
      cancel: `${siteUrl()}/#directo`,
    }, mail);
    const { error: upErr } = await db.from("orders").update({ stripe_session: session.id }).eq("id", order.id);
    if (upErr) throw upErr;
    if (!session.url) throw new Error("Stripe no ha devuelto URL de pago");
    return json(req, { url: session.url });
  } catch (e) {
    // Sin sesión de pago la reserva no sirve: se libera al momento.
    console.error("checkout", e);
    await patchDoc(db, "orders", order.id, { status: "caducado" }).catch(() => {});
    throw new HttpError("No hemos podido abrir el pago. Inténtalo de nuevo en un momento.", 502);
  }
});

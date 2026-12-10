/* PDF de las entradas de un pedido, para el botón «descargar PDF» de
   «mis entradas». Sin cuenta, como esa página: basta el token secreto
   del pedido (el del enlace del email). Los devueltos no tienen PDF. */
import { limitIp } from "../_shared/guard.ts";
import { loadOrderContext } from "../_shared/orders.ts";
import { loadAssets, ticketsPdf, ticketsPdfName } from "../_shared/pdf.ts";
import { adminClient } from "../_shared/supabase.ts";

const plain = (msg: string, status: number) =>
  new Response(msg, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Access-Control-Allow-Origin": "*" } });

Deno.serve(async req => {
  if (req.method !== "GET") return plain("Método no permitido.", 405);
  const token = (new URL(req.url).searchParams.get("pedido") ?? "").trim();
  if (token.length < 32 || token.length > 200) return plain("Enlace no válido.", 400);

  try {
    const db = adminClient();
    await limitIp(db, req, "order-pdf", 30, 10);
    const { data, error } = await db.from("orders").select("id").eq("token", token).maybeSingle();
    if (error) throw error;
    const ctx = data ? await loadOrderContext(db, data.id) : null;
    if (!ctx || ctx.order.status !== "pagado") return plain("No encontramos ese pedido.", 404);
    if (!ctx.tickets.some(t => t.status !== "cancelada")) return plain("Este pedido no tiene entradas válidas.", 404);

    const pdf = await ticketsPdf(ctx, await loadAssets());
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${ticketsPdfName(ctx)}"`,
        "Cache-Control": "private, no-store",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 429) return plain("Demasiadas descargas seguidas. Prueba en unos minutos.", 429);
    console.error("order-pdf", e);
    return plain("No se ha podido generar el PDF. Prueba otra vez.", 500);
  }
});

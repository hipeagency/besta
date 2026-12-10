/* Comprar merch online (producto en modo «comprar»): aparta el stock y
   devuelve la URL de pago de Stripe. Pública: la llama la web. El resto
   del flujo (pagado, caducado, devuelto) va en stripe-webhook; todo en
   _shared/merch.ts. */
import { limitIp, verifyCaptcha } from "../_shared/guard.ts";
import { json, readJson, serve } from "../_shared/http.ts";
import { merchCheckout } from "../_shared/merch.ts";
import { adminClient } from "../_shared/supabase.ts";

serve(["POST"], async req => {
  const body = await readJson(req);
  const db = adminClient();
  await limitIp(db, req, "merch-checkout", 20, 10);
  await verifyCaptcha(req, body.captcha, db);
  return json(req, await merchCheckout(db, body));
});

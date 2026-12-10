/* Defensa de lo público frente a bots: límite de peticiones (por IP y por
   email) y captcha de Cloudflare Turnstile.
   - El límite va siempre. Si la base de datos falla al contarlo, se deja
     pasar: mejor un bot que una venta perdida.
   - El captcha solo se exige si existe el secreto TURNSTILE_SECRET (y la web
     se compila con su clave pública, src/web/content.ts → turnstileSiteKey).
     Poner los dos a la vez. Si Cloudflare no responde, también se deja pasar. */
import { env, optEnv } from "./env.ts";
import { HttpError } from "./http.ts";
import type { Admin } from "./supabase.ts";

const TOO_MANY = "Demasiados intentos seguidos. Espera unos minutos y vuelve a probar.";
const NO_CAPTCHA = "No hemos podido comprobar que no eres un robot. Recarga la página y vuelve a probar.";

/* cf-connecting-ip la pone Cloudflare y no se puede falsear desde fuera. */
export function clientIp(req: Request): string {
  return req.headers.get("cf-connecting-ip")?.trim()
    || req.headers.get("x-real-ip")?.trim()
    || req.headers.get("x-forwarded-for")?.split(",")[0].trim()
    || "";
}

/* Hash con sal: en la base de datos no queda ni la IP ni el email. */
async function hash(s: string): Promise<string> {
  const salt = env("SUPABASE_SERVICE_ROLE_KEY").slice(-24);
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(salt + "|" + s));
  return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, "0")).join("");
}

/* Como mucho `max` veces cada `minutes` minutos para esta clave. */
export async function limit(db: Admin, key: string, max: number, minutes: number) {
  try {
    const { data, error } = await db.rpc("rate_hit", { key_hash: await hash(key), max_hits: max, win_secs: minutes * 60 });
    if (error) throw error;
    if (data === false) throw new HttpError(TOO_MANY, 429);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error("límite de peticiones", e);
  }
}

export async function limitIp(db: Admin, req: Request, what: string, max: number, minutes: number) {
  const ip = clientIp(req);
  if (ip) await limit(db, `${what}:ip:${ip}`, max, minutes);
}

/* El captcha suma, pero nunca deja a nadie sin comprar: si el navegador no
   consigue token (bloqueadores, navegadores estrictos, Cloudflare dudando…)
   o Cloudflare lo rechaza, se deja pasar con un límite mucho más estricto por
   IP (`db`). Sin `db`, un fallo bloquea. Un fallo de configuración (secreto
   mal puesto) se registra y deja pasar. */
export async function verifyCaptcha(req: Request, token: unknown, db?: Admin) {
  const secret = optEnv("TURNSTILE_SECRET");
  if (!secret) return;
  const fallback = async (why: string) => {
    console.warn("captcha sin validar:", why);
    if (!db) throw new HttpError(NO_CAPTCHA, 403);
    await limit(db, `nocaptcha:${clientIp(req)}`, 6, 60);
  };
  if (typeof token !== "string" || !token || token.length > 2048) return fallback("sin token");
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  const ip = clientIp(req);
  if (ip) form.append("remoteip", ip);
  let res: { success?: boolean; "error-codes"?: string[] };
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form, signal: AbortSignal.timeout(5000) });
    res = await r.json();
  } catch (e) {
    console.error("turnstile caído: se deja pasar", e);
    return;
  }
  if (res.success) return;
  const codes = res["error-codes"] ?? [];
  if (codes.some(c => c.includes("secret"))) { console.error("TURNSTILE_SECRET mal configurado:", codes); return; }
  return fallback(codes.join(",") || "rechazado");
}

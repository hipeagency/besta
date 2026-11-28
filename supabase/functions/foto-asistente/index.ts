/* Asistente de revelado (visuales → fotos): Claude mira la foto tal como
   se ve ahora (una copia pequeña en JPG, no el RAW) y propone ajustes del
   editor. Solo quien tiene el módulo «visuales» (se pregunta a la base con
   su propio JWT). Necesita el secreto ANTHROPIC_API_KEY; ANTHROPIC_MODEL
   es opcional. Las instrucciones viven aquí, no en el navegador. */
import { HttpError, json, readJson, serve } from "../_shared/http.ts";
import { optEnv } from "../_shared/env.ts";
import { userClient } from "../_shared/supabase.ts";

const SYSTEM = `Eres el retocador fotográfico de BESTA, una banda emergente de pop rock español, dentro de su editor de fotos.
Con cada petición recibes la foto TAL COMO SE VE AHORA con los ajustes actuales, esos ajustes y un pequeño análisis.
Responde SOLO con JSON, sin texto alrededor: {"mensaje": "en español, 1-3 frases directas: qué cambias y por qué", "ajustes": {"param": valor}}.
En "ajustes" pon solo los parámetros que cambies, con valores ABSOLUTOS (no incrementos) dentro de su rango. Si no hace falta cambiar nada, "ajustes": {}.
Parámetros: ev exposición en pasos (-4..4); rec recuperar luces (0..100); con contraste, hl luces, sh sombras, wh blancos, bl negros (-100..100); temp (-100 frío..100 cálido); tint (-100 verde..100 magenta); vib intensidad, sat saturación (-100..100); bw blanco y negro (0 o 1); hH y sH tono del virado en luces y en sombras (0..360; 30 naranja, 210 azul); hA y sA fuerza del virado (0..100); mat mate, levanta negros (0..100); grain grano (0..100); vig viñeta (-100 oscurece bordes..100 aclara); shp nitidez (0..100); fR fG fB levantan los negros de cada canal (-50..50; fB 8 = sombras azuladas); wR wG wB blancos por canal (-50..50); hsl lista de 24 números: 8 bandas [rojo, naranja, amarillo, verde, aguamarina, azul, morado, magenta] × [tono, saturación, luminancia], cada uno -100..100 (las pieles están en naranja).
Criterio: pieles naturales salvo que pidan otra cosa, sin quemar luces, estética contemporánea de banda. Sé concreto. No toques el encuadre.`;

type Msg = { role: "user" | "assistant"; content: string };

serve(["POST"], async req => {
  const { data: allowed, error: permErr } = await userClient(req).rpc("can", { scope: "visuales" });
  if (permErr) throw new HttpError("Inicia sesión de nuevo.", 401);
  if (allowed !== true) throw new HttpError("Sin permiso para visuales.", 403);

  const key = optEnv("ANTHROPIC_API_KEY");
  if (!key) throw new HttpError("El asistente aún no está configurado: falta el secreto ANTHROPIC_API_KEY.", 503);

  const body = await readJson<{ messages?: unknown; image?: unknown }>(req);
  const raw = Array.isArray(body.messages) ? body.messages.slice(-12) : [];
  const msgs: Msg[] = raw
    .filter((m): m is Msg => !!m && typeof m === "object" && ((m as Msg).role === "user" || (m as Msg).role === "assistant") && typeof (m as Msg).content === "string" && !!(m as Msg).content.trim())
    .map(m => ({ role: m.role, content: m.content.slice(0, 8000) }));
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") throw new HttpError("Escribe qué quieres hacer con la foto.");
  if (typeof body.image !== "string" || body.image.length > 2_000_000 || !/^[A-Za-z0-9+/=]+$/.test(body.image)) throw new HttpError("Falta la foto o pesa demasiado.");

  const last = msgs.pop()!;
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: optEnv("ANTHROPIC_MODEL", "claude-sonnet-5-5"),
      max_tokens: 1200,
      system: SYSTEM,
      messages: [...msgs, { role: "user", content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: body.image } },
        { type: "text", text: last.content },
      ] }],
    }),
  });
  if (!res.ok) {
    console.error("anthropic", res.status, await res.text());
    throw new HttpError(res.status === 429 ? "Claude está saturado ahora mismo; prueba en un momento." : "Claude no ha podido responder. Prueba otra vez.", 502);
  }
  const out = await res.json() as { content?: { type: string; text?: string }[] };
  const text = (out.content ?? []).filter(b => b.type === "text").map(b => b.text ?? "").join("").trim();
  if (!text) throw new HttpError("Claude no ha devuelto nada. Prueba otra vez.", 502);
  return json(req, { text });
});

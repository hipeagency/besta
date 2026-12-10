/* Worker de besta.es. Todo lo estático lo sirve Cloudflare tal cual (dist/);
   este código solo entra en /concierto/* (run_worker_first en wrangler.jsonc).

   besta.es/concierto/<evento>/ es el enlace de compra de un concierto. La
   página es la misma para todos (dist/concierto/index.html); aquí se le ponen
   el título, la descripción y el cartel de ESE bolo en las etiquetas de vista
   previa (WhatsApp, Instagram, Telegram…), leyendo besta.public_event al
   momento: vale desde que se crea la venta, sin esperar a recompilar.
   Un bolo oculto (ni publicado ni venta privada) sale como «entradas
   próximamente», sin contar nada de él. */

const SITE = "https://besta.es";
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // /concierto/<evento>/ (compra) y /bolo/<id>/ (info del bolo).
    const m = url.pathname.match(/^\/(concierto|bolo)\/([^/]+)\/?$/);
    if (!m) return env.ASSETS.fetch(request);
    if (!url.pathname.endsWith("/")) return Response.redirect(`${url.origin}${url.pathname}/${url.search}`, 301);
    const kind = m[1];

    const shell = await env.ASSETS.fetch(new Request(new URL(`/${kind}/`, url), request));
    if (!shell.ok) return shell;

    let meta = { title: kind === "bolo" ? "besta · concierto" : "besta · entradas", description: "Los conciertos de besta.", image: `${SITE}/img/og.jpg`, standard: true };
    try {
      meta = await (kind === "bolo" ? describeGig : describe)(decodeURIComponent(m[2]), env) ?? meta;
    } catch (e) {
      console.error("public_event", e);   // sin datos: la vista previa genérica, la página funciona igual
    }
    const pageUrl = `${SITE}${url.pathname}`;
    const set = (attr) => ({ element(el) { el.setAttribute("content", attr); } });

    const res = new HTMLRewriter()
      .on("title", { element(el) { el.setInnerContent(meta.title); } })
      .on('meta[name="description"]', set(meta.description))
      .on('meta[property="og:title"]', set(meta.title))
      .on('meta[property="og:description"]', set(meta.description))
      .on('meta[property="og:image"]', set(meta.image))
      .on('meta[property="og:image:alt"]', set(meta.title))
      .on('meta[property="og:url"]', set(pageUrl))
      .on('meta[name="twitter:title"]', set(meta.title))
      .on('meta[name="twitter:description"]', set(meta.description))
      .on('meta[name="twitter:image"]', set(meta.image))
      .on('meta[name="twitter:image:alt"]', set(meta.title))
      .on('link[rel="canonical"]', { element(el) { el.setAttribute("href", pageUrl); } })
      // Medidas solo para la imagen de siempre (el cartel puede ser vertical).
      .on('meta[property="og:image:width"], meta[property="og:image:height"]', { element(el) { if (!meta.standard) el.remove(); } })
      .transform(shell);

    const headers = new Headers(res.headers);
    headers.set("Cache-Control", "public, max-age=60");   // un cambio en la suite se ve al minuto
    return new Response(res.body, { status: 200, headers });
  },
};

async function rpc(env, fn, body) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json", "Content-Profile": "besta", "Accept-Profile": "besta",
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${fn} ${r.status}`);
  return r.json();
}

/* Vista previa de la página de un bolo. */
async function describeGig(id, env) {
  const d = await rpc(env, "public_gig_page", { gid: id });
  if (!d?.gig) return null;
  const g = d.gig;
  const when = [g.date ? fecha(g.date) : "", g.time].filter(Boolean).join(" · ");
  const where = [g.event, g.venue, g.city].filter(Boolean).join(" · ");
  const how = g.soldOut ? "Agotado." : g.ticketing === "ninguna" ? "Entrada gratuita."
    : g.ticketing === "propia" && d.eventId ? "Entradas en besta.es." : g.externalUrl ? "Entradas a la venta." : "Entradas próximamente.";
  return {
    title: `besta${g.acoustic ? " en acústico" : ""}${g.guest ? ` + ${g.guest}` : ""} en ${g.city || "concierto"}${when ? ` · ${when}` : ""}`,
    description: `${where ? `${where}. ` : ""}${how}`,
    image: g.poster ? (g.poster.startsWith("http") ? g.poster : `${SITE}${g.poster.startsWith("/") ? "" : "/"}${g.poster}`) : `${SITE}/img/og.jpg`,
    standard: !g.poster,
  };
}

async function describe(id, env) {
  const d = await rpc(env, "public_event", { ev: id });
  if (!d) return null;
  if (d.state === "cancelado") return { title: "besta · concierto cancelado", description: "Este concierto se ha cancelado.", image: `${SITE}/img/og.jpg`, standard: true };
  if (d.hidden) return { title: "besta · entradas próximamente", description: "Las entradas saldrán muy pronto. Apúntate y te avisamos.", image: `${SITE}/img/og.jpg`, standard: true };

  const g = d.gig ?? {}, e = d.event ?? {};
  const when = [g.date ? fecha(g.date) : "", g.time].filter(Boolean).join(" · ");
  const where = [g.event, g.venue, g.city].filter(Boolean).join(" · ");
  const prices = (e.types ?? []).filter(t => t.channel !== "puerta").map(t => t.priceCents).filter(n => typeof n === "number");
  const from = prices.length ? Math.min(...prices) : e.priceCents;
  const sale = g.soldOut || e.stock === "agotado" ? "Agotado."
    : d.state === "venta" ? `Entradas ${from ? `desde ${(from / 100).toLocaleString("es-ES", { minimumFractionDigits: 2 })} €` : "gratis"} en besta.es.`
    : "Entradas próximamente.";
  const src = g.poster || (e.image && !e.image.includes("escenario-azul") ? e.image : "");
  return {
    title: `besta${g.acoustic ? " en acústico" : ""}${g.guest ? ` + ${g.guest}` : ""} en ${g.city || e.name}${when ? ` · ${when}` : ""}`,
    description: `${where ? `${where}. ` : ""}${sale}`,
    image: src ? (src.startsWith("http") ? src : `${SITE}${src.startsWith("/") ? "" : "/"}${src}`) : `${SITE}/img/og.jpg`,
    standard: !src,
  };
}

function fecha(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} ${MESES[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

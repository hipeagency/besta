/* Textos y enlaces de la web pública. Lo que va entre corchetes
   está pendiente de que la banda lo escriba. */

export const platforms = [
  { name: "Spotify", url: "https://open.spotify.com/intl-es/artist/14kN0Ny6BdnaWg1dShpZSe" },
  { name: "Apple Music", url: "https://music.apple.com/us/artist/besta/6785490450" },
  { name: "YouTube Music", url: "https://music.youtube.com/channel/UC65W26oTuS8fjpXq1ca24BA" },
  { name: "Amazon Music", url: "https://music.amazon.es/artists/B00B7Y26HS/besta" },
];

export const socials = [
  { name: "Instagram", url: "https://instagram.com/besta_oficial" },
  { name: "TikTok", url: "https://tiktok.com/@besta_oficial" },
  { name: "YouTube", url: "https://youtube.com/@besta_oficial" },
];

/* El único correo público: contacto, contratación, prensa y envíos.
   (El de Ana es privado y no sale en la web.) */
export const contactEmail = "besta@besta.es";

export const single = {
  title: "No me sale olvidarte",
  cover: "/img/no-me-sale-olvidarte.jpg",
  spotify: "https://open.spotify.com/intl-es/artist/14kN0Ny6BdnaWg1dShpZSe",
};

/* Con sus palabras (Instagram y Maxim, oct 2026). */
export const bio = "Seis amigos de Barcelona, la mayoría de Castelldefels. Nos juntamos un día porque nos apetecía tocar y, cuando nos dimos cuenta, ya no nos queríamos bajar del escenario. Ahora contamos nuestras historias con canciones, y no para tocar solo para nosotros: buscamos gente a la que contárselas.";

/* Píxeles de analítica y anuncios. Vacíos = no hay banner de cookies
   y no se carga nada. Al rellenarlos aparece el banner solo. */
export const trackers = {
  googleAnalyticsId: "",   // G-XXXXXXX
  metaPixelId: "",         // id del píxel de Meta (Instagram/Facebook Ads)
};

/* Captcha de Cloudflare Turnstile (clave pública, «site key»). Vacía = sin
   captcha. Al rellenarla, poner a la vez el secreto en Supabase:
   supabase secrets set TURNSTILE_SECRET=… (si no, la web lo manda y nadie lo mira). */
export const turnstileSiteKey = "0x4AAAAAAGpty2WN-ISd2oRz";

/* Entrevista en Ràdio Castelldefels 98.0 FM (antes en /radio.html). */
export const radioAudio = "/audio/entrevista-radio-castelldefels.m4a";

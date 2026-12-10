/* Captcha de Cloudflare Turnstile para los formularios públicos.
   Sin clave (content.ts → turnstileSiteKey vacía) no pinta nada y no
   manda nada: el servidor solo lo exige si tiene TURNSTILE_SECRET.
   Casi siempre es invisible: solo pide un clic si Cloudflare duda.

   Uso: const captcha = useCaptcha();  …  <Captcha c={captcha} />
        y al enviar: api.x({ ..., captcha: await captcha.token() }) */
import { useEffect, useRef } from "react";
import { turnstileSiteKey } from "./content";

interface Turnstile {
  render(el: HTMLElement, o: Record<string, unknown>): string;
  execute(id: string): void;
  reset(id: string): void;
  remove(id: string): void;
}
declare global { interface Window { turnstile?: Turnstile } }

let loading: Promise<Turnstile> | null = null;
function load(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  return loading ??= new Promise((ok, ko) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => window.turnstile ? ok(window.turnstile) : ko(new Error("turnstile"));
    s.onerror = () => { loading = null; ko(new Error("turnstile")); };
    document.head.appendChild(s);
  });
}

interface Ctl {
  el: HTMLDivElement | null;
  id: string | null;
  used: boolean;
  wait: ((t: string | undefined) => void) | null;
  retried?: boolean;
}

export function useCaptcha() {
  const c = useRef<Ctl>({ el: null, id: null, used: false, wait: null }).current;
  return {
    c,
    /* Un token nuevo por envío (cada uno vale una sola vez). */
    async token(): Promise<string | undefined> {
      if (!turnstileSiteKey) return undefined;
      let ts: Turnstile;
      try { ts = await load(); } catch { return undefined; }   // sin Cloudflare: que decida el servidor
      for (let i = 0; i < 50 && !c.id; i++) await new Promise(r => setTimeout(r, 100));
      if (!c.id) return undefined;
      if (c.used) ts.reset(c.id);
      c.used = true;
      c.retried = false;
      return new Promise(resolve => {
        // Sin respuesta en 20 s, se envía sin token: mejor que dejar el botón colgado.
        const timer = setTimeout(() => { c.wait = null; resolve(undefined); }, 20000);
        c.wait = t => { clearTimeout(timer); c.wait = null; resolve(t); };
        ts.execute(c.id!);
      });
    },
  };
}

export function Captcha({ c }: { c: ReturnType<typeof useCaptcha> }) {
  const box = useRef<HTMLDivElement>(null);
  const ctl = c.c;
  useEffect(() => {
    if (!turnstileSiteKey || !box.current) return;
    let gone = false;
    load().then(ts => {
      if (gone || !box.current) return;
      ctl.id = ts.render(box.current, {
        sitekey: turnstileSiteKey,
        execution: "execute",
        appearance: "interaction-only",
        size: "flexible",
        language: "es",
        callback: (t: string) => ctl.wait?.(t),
        // Si falla, un segundo intento; si vuelve a fallar, se envía sin token
        // (el servidor deja pasar con un límite más estricto).
        "error-callback": () => {
          if (ctl.wait && !ctl.retried && ctl.id) { ctl.retried = true; window.turnstile?.reset(ctl.id); window.turnstile?.execute(ctl.id); }
          else ctl.wait?.(undefined);
          return true;
        },
        "expired-callback": () => { ctl.used = true; },
      });
      ctl.used = false;
    }).catch(() => {});
    return () => {
      gone = true;
      if (ctl.id) window.turnstile?.remove(ctl.id);
      ctl.id = null;
    };
  }, [ctl]);
  if (!turnstileSiteKey) return null;
  return <div ref={box} className="empty:hidden sm:col-span-2" />;
}

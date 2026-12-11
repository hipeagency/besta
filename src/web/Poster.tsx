/* El cartel de un bolo a pantalla completa (al pulsar la foto) y el botón de
   volver de las páginas de concierto. */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/ui/icons";

export function PosterLightbox({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); onClose(); } };
    // En captura: que Escape cierre el cartel y no también la compra de debajo.
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [onClose]);
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={alt} className="fixed inset-0 z-[60] grid place-items-center p-4 sm:p-8 anim-fade">
      <button type="button" aria-label="Cerrar cartel" onClick={onClose} className="absolute inset-0 bg-black/90" />
      <img src={src} alt={alt} className="relative max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] sm:max-w-[calc(100vw-4rem)] sm:max-h-[calc(100dvh-4rem)] object-contain rounded-xl shadow-2xl" />
      <button type="button" onClick={onClose} aria-label="Cerrar" className="absolute top-3.5 right-3.5 size-11 rounded-full bg-noche text-xl">×</button>
    </div>,
    document.body,
  );
}

/* Vuelve a donde estaba si venía de la web; si entró por el enlace, a los conciertos. */
export function BackButton() {
  const back = (e: React.MouseEvent) => {
    let same = false;
    try { same = !!document.referrer && new URL(document.referrer).origin === location.origin; } catch { /* sin referrer */ }
    if (same && history.length > 1) { e.preventDefault(); history.back(); }
  };
  return (
    <a href="/#directo" onClick={back} aria-label="Volver"
      className="inline-flex items-center gap-1.5 h-10 pl-2.5 pr-4 rounded-full bg-crema/10 hover:bg-crema/15 text-sm font-semibold transition-colors">
      <Icon name="atras" size={18} /> volver
    </a>
  );
}

/* La página de un concierto (/bolo y /concierto). En móvil, una columna; en
   ordenador, el cartel a la izquierda y la info a la derecha. Sin cartel,
   una sola columna también en ordenador. */
export function GigShell({ poster, alt, children }: { poster?: string; alt?: string; children: React.ReactNode }) {
  const [big, setBig] = useState(false);
  return (
    <main className={`mx-auto px-5 lg:px-10 pt-5 pb-12 lg:pt-8 lg:pb-16 min-h-dvh flex flex-col ${poster ? "max-w-[560px] lg:max-w-[1180px]" : "max-w-[560px] lg:max-w-[720px]"}`}>
      <header className="flex items-center justify-between gap-4 mb-7 lg:mb-12">
        <BackButton />
        <a href="/" className="logo-crop w-24"><img src="/img/logo-crema.png" alt="besta" /></a>
      </header>
      <div className={poster ? "flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16 lg:items-center flex-1" : "flex flex-col flex-1"}>
        {poster && (
          <div className="lg:sticky lg:top-8 lg:self-start">
            <button type="button" onClick={() => setBig(true)} aria-label="Ver el cartel en grande" className="block w-full cursor-zoom-in">
              <img src={poster} alt={alt ?? ""} className="w-full lg:w-auto lg:max-w-full lg:max-h-[calc(100dvh-9rem)] lg:mx-auto rounded-2xl" />
            </button>
          </div>
        )}
        <div className="flex flex-col gap-5 lg:gap-6">{children}</div>
      </div>
      {big && poster && <PosterLightbox src={poster} alt={alt ?? ""} onClose={() => setBig(false)} />}
    </main>
  );
}

/* «ver todos los conciertos»: centrado bajo el botón en móvil, alineado con la info en ordenador. */
export const HomeLink = () => <a href="/#directo" className="self-center lg:self-start text-sm underline underline-offset-2 text-crema/70 hover:text-crema">ver todos los conciertos</a>;

/* Los dibujos de serie del editor: se cargan una vez y se reutilizan. */
const cache = new Map<string, HTMLImageElement>();
let onLoad: (() => void) | null = null;

export function image(url: string): HTMLImageElement | null {
  let im = cache.get(url);
  if (!im) {
    im = new Image();
    im.decoding = "async";
    im.onload = () => onLoad?.();
    im.src = url;
    cache.set(url, im);
  }
  return im.complete && im.naturalWidth ? im : null;
}
export const whenImagesLoad = (fn: (() => void) | null) => { onLoad = fn; };

/* Esperar a que estén cargadas (para exportar sin huecos). */
export async function preload(urls: string[]) {
  await Promise.all([...new Set(urls)].map(u => new Promise<void>(ok => {
    image(u);
    const im = cache.get(u)!;
    if (im.complete) { ok(); return; }
    im.addEventListener("load", () => ok(), { once: true });
    im.addEventListener("error", () => ok(), { once: true });
  })));
}

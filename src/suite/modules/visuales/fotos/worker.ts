/* Worker de revelado: abre los RAW, revela al 100 % y exporta sin
   bloquear la pantalla. Guarda la foto abierta para el zoom y la
   exportación; las del lote las abre, las revela y las suelta. */
import {
  ORIENT_ROT, autoEV, baseOf, cropRect, decodeMosaic, developSource, downscale, imgSource, mod4, parseARW, rectToSource, rotateImg, sharpen,
  type Img, type Params, type Rect, type Source,
} from "./engine";

export type Req =
  | { t: "thumb"; file: File }
  | { t: "open"; file: File; raw: boolean }
  | { t: "small"; file: File; raw: boolean }
  | { t: "zoom"; P: Params; rect: Rect }
  | { t: "export"; P: Params; size: number; type: string; q: number; file?: File; raw?: boolean; autoEv?: boolean };

export interface OpenRes { w: number; h: number; orient: number; base: Img }
export interface ThumbRes { orient: number; jpeg: Blob | null }
export interface ExportRes { blob: Blob; ev: number }

type Loaded = { S: Source; orient: number };
let cur: Loaded | null = null;

const post = (m: unknown, t: Transferable[] = []) => (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(m, t);

async function load(file: File, raw: boolean): Promise<Loaded> {
  if (raw) {
    const buf = await file.arrayBuffer(), info = parseARW(buf);
    return { S: decodeMosaic(buf, info), orient: info.orient };
  }
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch { throw new Error(/\.hei[cf]$/i.test(file.name) ? "este navegador no abre HEIC: usa Safari o pásala a JPG" : "formato de imagen no compatible"); }
  const c = new OffscreenCanvas(bmp.width, bmp.height), ctx = c.getContext("2d");
  if (!ctx) throw new Error("sin lienzo 2D");
  ctx.drawImage(bmp, 0, 0); bmp.close();
  return { S: imgSource(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height), orient: 1 };
}

/* Gira (y escala) un lienzo k cuartos de vuelta. */
function turn(c: OffscreenCanvas, k: number, scale = 1): OffscreenCanvas {
  if (!k && scale === 1) return c;
  const W = Math.round(((k & 1) ? c.height : c.width) * scale), H = Math.round(((k & 1) ? c.width : c.height) * scale);
  const o = new OffscreenCanvas(W, H), x = o.getContext("2d");
  if (!x) throw new Error("sin lienzo 2D");
  x.imageSmoothingQuality = "high"; x.translate(W / 2, H / 2); x.rotate(k * Math.PI / 2);
  const dw = c.width * scale, dh = c.height * scale; x.drawImage(c, -dw / 2, -dh / 2, dw, dh);
  return o;
}

/* Revela un rectángulo (en la imagen ya girada) a resolución completa. */
function render(L: Loaded, P: Params, rect: Rect | null, size: number): OffscreenCanvas {
  const { S } = L, k = mod4((ORIENT_ROT[L.orient] ?? 0) + (P.rot || 0));
  const FW = (k & 1) ? S.h : S.w, FH = (k & 1) ? S.w : S.h;
  const cr = rect ?? cropRect(FW, FH, P), sr = rectToSource(cr, k, S.w, S.h);
  const scale = size && Math.max(cr.w, cr.h) > size ? size / Math.max(cr.w, cr.h) : 1;
  const id = new ImageData(sr.w, sr.h);
  developSource(S, P, sr, id.data);
  if (scale === 1) sharpen(id.data, sr.w, sr.h, P.shp);
  const c = new OffscreenCanvas(sr.w, sr.h), ctx = c.getContext("2d");
  if (!ctx) throw new Error("sin lienzo 2D");
  ctx.putImageData(id, 0, 0);
  const out = turn(c, k, scale);
  if (scale < 1) {
    const x = out.getContext("2d");
    if (x) { const od = x.getImageData(0, 0, out.width, out.height); sharpen(od.data, out.width, out.height, P.shp); x.putImageData(od, 0, 0); }
  }
  return out;
}

self.onmessage = async (e: MessageEvent<{ id: number; req: Req }>) => {
  const { id, req } = e.data;
  try {
    if (req.t === "thumb") {
      const buf = await req.file.arrayBuffer(), info = parseARW(buf);
      if (!info.raw) throw new Error("no es un RAW de Sony");
      const jpeg = info.jpeg ? new Blob([new Uint8Array(buf, info.jpeg.off, info.jpeg.len)], { type: "image/jpeg" }) : null;
      post({ id, ok: { orient: info.orient, jpeg } satisfies ThumbRes });
    } else if (req.t === "open") {
      cur = null;
      cur = await load(req.file, req.raw);
      const base = rotateImg(baseOf(cur.S), ORIENT_ROT[cur.orient] ?? 0);
      post({ id, ok: { w: cur.S.w, h: cur.S.h, orient: cur.orient, base } satisfies OpenRes }, [base.data.buffer]);
    } else if (req.t === "small") {
      const L = await load(req.file, req.raw), img = downscale(baseOf(L.S), 500);
      post({ id, ok: img }, [img.data.buffer]);
    } else if (req.t === "zoom") {
      if (!cur) throw new Error("no hay foto abierta");
      const bitmap = render(cur, { ...req.P, vig: 0 }, req.rect, 0).transferToImageBitmap();
      post({ id, ok: bitmap }, [bitmap]);
    } else if (req.t === "export") {
      const L = req.file ? await load(req.file, !!req.raw) : cur;
      if (!L) throw new Error("no hay foto abierta");
      const P = req.autoEv ? { ...req.P, ev: autoEV(downscale(baseOf(L.S), 500)) } : req.P;
      const blob = await render(L, P, null, req.size).convertToBlob({ type: req.type, quality: req.q });
      post({ id, ok: { blob, ev: P.ev } satisfies ExportRes });
    }
  } catch (err) {
    post({ id, error: err instanceof Error ? err.message : String(err) });
  }
};

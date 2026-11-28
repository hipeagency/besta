/* Worker de revelado: abre los RAW, revela al 100 % y exporta sin
   bloquear la pantalla. Guarda la foto abierta para el zoom y la
   exportación; las del lote las abre, las revela y las suelta. */
import {
  ORIENT_ROT, autoEV, baseOf, decodeMosaic, developSource, downscale, geom, imgSource, mod4, parseARW, pointToSource, rectToSource, rotateImg, sharpen,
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

/* Zoom al 100 %: un trozo de la imagen ya girada, sin enderezar ni recortar. */
function renderRect(L: Loaded, P: Params, rect: Rect): OffscreenCanvas {
  const { S } = L, k = mod4((ORIENT_ROT[L.orient] ?? 0) + (P.rot || 0));
  const sr = rectToSource(rect, k, S.w, S.h), id = new ImageData(sr.w, sr.h);
  developSource(S, P, sr, id.data);
  sharpen(id.data, sr.w, sr.h, P.shp);
  const c = new OffscreenCanvas(sr.w, sr.h), ctx = c.getContext("2d");
  if (!ctx) throw new Error("sin lienzo 2D");
  ctx.putImageData(id, 0, 0);
  return turn(c, k);
}

/* La foto final a resolución completa: revelada entera, girada, enderezada,
   recortada y, si se pide, reducida a `size` px de lado. */
function renderFinal(L: Loaded, P: Params, size: number): OffscreenCanvas {
  const { S } = L, k = mod4((ORIENT_ROT[L.orient] ?? 0) + (P.rot || 0));
  const FW = (k & 1) ? S.h : S.w, FH = (k & 1) ? S.w : S.h, g = geom(FW, FH, P);
  const scale = size && Math.max(g.cw, g.ch) > size ? size / Math.max(g.cw, g.ch) : 1;
  const [vx, vy] = pointToSource(FW / 2 + g.tu, FH / 2 + g.tv, k, S.w, S.h);
  let id: ImageData | null = new ImageData(S.w, S.h);
  developSource(S, P, { x: 0, y: 0, w: S.w, h: S.h }, id.data, { cx: vx, cy: vy, r: Math.hypot(g.cw, g.ch) / 2 });
  const late = scale < 0.75;   // si se reduce mucho, mejor enfocar al final
  if (!late) sharpen(id.data, S.w, S.h, P.shp);
  const src = new OffscreenCanvas(S.w, S.h), sctx = src.getContext("2d");
  if (!sctx) throw new Error("sin lienzo 2D");
  sctx.putImageData(id, 0, 0); id = null;
  const img = turn(src, k);
  const W = Math.max(1, Math.round(g.cw * scale)), H = Math.max(1, Math.round(g.ch * scale));
  if (W === FW && H === FH && !g.th && scale === 1) return img;   // sin encuadre: tal cual
  const out = new OffscreenCanvas(W, H), x = out.getContext("2d");
  if (!x) throw new Error("sin lienzo 2D");
  x.imageSmoothingQuality = "high";
  x.translate(W / 2, H / 2); x.scale(scale, scale); x.rotate(g.th); x.translate(-g.tu, -g.tv);
  x.drawImage(img, -FW / 2, -FH / 2);
  if (late) { const od = x.getImageData(0, 0, W, H); sharpen(od.data, W, H, P.shp); x.putImageData(od, 0, 0); }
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
      const bitmap = renderRect(cur, { ...req.P, vig: 0 }, req.rect).transferToImageBitmap();
      post({ id, ok: bitmap }, [bitmap]);
    } else if (req.t === "export") {
      const L = req.file ? await load(req.file, !!req.raw) : cur;
      if (!L) throw new Error("no hay foto abierta");
      const P = req.autoEv ? { ...req.P, ev: autoEV(downscale(baseOf(L.S), 500)) } : req.P;
      const blob = await renderFinal(L, P, req.size).convertToBlob({ type: req.type, quality: req.q });
      post({ id, ok: { blob, ev: P.ev } satisfies ExportRes });
    }
  } catch (err) {
    post({ id, error: err instanceof Error ? err.message : String(err) });
  }
};

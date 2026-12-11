/* Imágenes que van a la web (carteles, fotos de merch, avisos): antes de
   subirlas se dejan en un formato que lea cualquier navegador. Safari abre
   TIFF y HEIC, pero Chrome, Android, Firefox o Windows no: un cartel en TIFF
   se ve en un iPhone y sale roto en el resto. Aquí:
     · JPG, PNG, WebP y GIF que no pasan de maxSide se suben tal cual;
     · los demás (TIFF, HEIC, fotos enormes…) se redibujan en un canvas y
       salen como JPEG (o PNG si venían en PNG, para no perder transparencia);
     · si el navegador no sabe leer el archivo y no es un formato web, se
       avisa en vez de subir algo que luego nadie podrá ver. */

const WEB_SAFE = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const baseName = (f: File) => f.name.replace(/\.[^.]+$/, "") || "imagen";

export async function toWebImage(file: File, maxSide = 2000): Promise<File> {
  const safe = WEB_SAFE.includes(file.type);
  if (file.type === "image/gif") return file;   // se perdería la animación
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    if (safe) return file;
    throw new Error("Este formato de imagen no se ve en todos los navegadores. Expórtala como JPG o PNG y súbela otra vez.");
  }
  if (safe && Math.max(bmp.width, bmp.height) <= maxSide) { bmp.close(); return file; }

  const png = file.type === "image/png";
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * k);
  canvas.height = Math.round(bmp.height * k);
  const ctx = canvas.getContext("2d");
  if (!ctx) { bmp.close(); if (safe) return file; throw new Error("No se ha podido convertir la imagen. Súbela en JPG o PNG."); }
  if (!png) { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height); }   // sin transparencia en JPEG
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const type = png ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, type, 0.85));
  if (!blob) { if (safe) return file; throw new Error("No se ha podido convertir la imagen. Súbela en JPG o PNG."); }
  if (safe && blob.size >= file.size && file.type === type) return file;
  return new File([blob], `${baseName(file)}.${png ? "png" : "jpg"}`, { type });
}

/** ¿Es una imagen? (para convertir solo eso y dejar PDFs y demás en paz) */
export const isImage = (f: File) => f.type.startsWith("image/") || /\.(tiff?|heic|heif)$/i.test(f.name);

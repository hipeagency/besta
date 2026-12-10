/* Avisos de la sala y documentos para descargar de un concierto (y los
   avisos de cada tipo de entrada). Al comprar y en «mis entradas». */
import type { EventDoc } from "@/data/types";
import { cx } from "@/lib/format";

export function EventNotice({ notice, typeNotices = [], docs = [], tone = "noche" }: {
  notice?: string; typeNotices?: { name: string; notice: string }[]; docs?: EventDoc[]; tone?: "noche" | "crema";
}) {
  if (!notice && !typeNotices.length && !docs.length) return null;
  return (
    <div className={cx("rounded-2xl border-[1.5px] border-senal p-4 flex flex-col gap-2 text-sm leading-relaxed", tone === "crema" ? "text-noche" : "text-crema")}>
      <p className="font-mono text-xs tracking-wider text-senal">AVISO DE LA SALA</p>
      {notice && <p className="whitespace-pre-line">{notice}</p>}
      {typeNotices.map(t => <p key={t.name} className="whitespace-pre-line"><b className="first-letter:uppercase inline-block">{t.name}:</b> {t.notice}</p>)}
      {docs.length > 0 && (
        <ul className="flex flex-col gap-1">
          {docs.map(d => <li key={d.url}><a href={d.url} target="_blank" rel="noopener" download className="underline font-semibold">↓ {d.name}</a></li>)}
        </ul>
      )}
    </div>
  );
}

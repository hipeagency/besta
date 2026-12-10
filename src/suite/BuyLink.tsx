/* El enlace directo a la compra de un concierto (besta.es/concierto/<evento>/:
   con la vista previa de ese bolo al compartirlo, y abre la compra),
   con botón de copiar y de abrir. El id del evento no cambia al editar
   precios o tipos: se puede dar a la sala antes de abrir la venta. */
import { Button, useToast } from "@/components/ui";

export const buyLink = (eventId: string) => `https://besta.es/concierto/${encodeURIComponent(eventId)}/`;

export function BuyLink({ eventId, className }: { eventId: string; className?: string }) {
  const toast = useToast();
  const url = buyLink(eventId);
  return (
    <div className={className}>
      <div className="flex flex-wrap gap-2 items-center rounded-xl bg-noche p-3">
        <span className="flex-1 min-w-[180px] truncate font-mono text-[13px]">{url}</span>
        <Button type="button" size="sm" onClick={() => navigator.clipboard.writeText(url).then(() => toast("Enlace copiado", "ok"), () => toast("No se ha podido copiar", "error"))}>copiar</Button>
        <a href={url} target="_blank" rel="noopener" className="text-sm underline text-crema/70 px-1">abrir</a>
      </div>
      <p className="mt-1.5 text-xs text-crema/55">Enlace de compra: al compartirlo sale el cartel, la fecha y la sala de este concierto, y abre la compra en besta.es. No cambia aunque toquéis precios o tipos. Funciona en cuanto el bolo está publicado en la web (y la web se ha recompilado, un par de minutos).</p>
    </div>
  );
}

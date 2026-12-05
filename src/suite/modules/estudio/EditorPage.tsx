/* /estudio/:id — carga la maqueta y abre el editor a pantalla completa. */
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useCollection } from "@/data/hooks";
import { Button } from "@/components/ui";
import { useMedia } from "../composicion/audio";
import { Editor } from "./Editor";

export default function EditorPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const desktop = useMedia("(min-width: 1024px)");
  const [force, setForce] = useState(false);
  const { data, loading } = useCollection("studio");
  // el editor toma la maqueta al abrir; a partir de ahí manda él (y es quien guarda)
  const s = data.find(x => x.id === id);

  if (!desktop && !force) {
    return (
      <Full>
        <p className="font-mono text-[11px] text-senal tracking-wider">ESTUDIO</p>
        <p className="text-2xl font-bold tracking-[-.02em]">Mejor en ordenador</p>
        <p className="text-sm text-crema/70">Para grabar y mezclar hace falta pantalla grande, ratón y unos cascos. En el móvil puedes escuchar las demos desde composición.</p>
        <Button variant="primary" onClick={() => setForce(true)}>abrir igualmente</Button>
        <Button variant="quiet" onClick={() => nav("/estudio")}>volver</Button>
      </Full>
    );
  }
  if (loading) return <Full><p className="text-crema/60">abriendo la maqueta…</p></Full>;
  if (!s) return (
    <Full>
      <p className="text-2xl font-bold">Esta maqueta ya no está</p>
      <Button variant="quiet" onClick={() => nav("/estudio")}>volver al estudio</Button>
    </Full>
  );
  if (typeof AudioContext === "undefined" || typeof AudioWorkletNode === "undefined") return (
    <Full>
      <p className="text-2xl font-bold">Este navegador no puede</p>
      <p className="text-sm text-crema/70">El estudio necesita un navegador actual: Chrome, Edge, Brave o Safari al día.</p>
    </Full>
  );
  return <Editor key={s.id} initial={s} />;
}

function Full({ children }: { children: React.ReactNode }) {
  return <div className="h-dvh bg-noche text-crema grid place-items-center p-6 text-center"><div className="flex flex-col items-center gap-3 max-w-[380px]">{children}</div></div>;
}

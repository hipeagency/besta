/* Media: todo lo visual de la banda en un sitio. Carteles para redes y
   para imprimir, revelado de fotos, videolyrics para el directo y el
   muro CRT. (El estudio de audio, para maquetas, está en música → estudio.) (La ruta es /media; el permiso sigue llamándose
   «visuales» para no tocar los accesos ya dados.) */
import { Link } from "react-router";
import { Page } from "@/suite/Shell";
import { Pill } from "@/components/ui";
import { Icon, type IconName } from "@/components/ui/icons";
import { useMedia } from "./composicion/audio";
import { cx } from "@/lib/format";

const TOOLS: { to: string; icon: IconName; kicker: string; title: string; desc: string; img: string; badge?: string; desk?: boolean }[] = [
  { to: "/media/editor", icon: "visuales", kicker: "DIRECTO", title: "editor de vídeo", badge: "nuevo", desk: true,
    desc: "Un proyecto por canción para las pantallas: fondos, letra dinámica, vuestros dibujos y momentos sobre la pista. Se guarda solo y se exporta a vídeo.",
    img: "/img/escenario-atardecer.jpg" },
  { to: "/media/carteles", icon: "bloques", kicker: "CARTELES", title: "carteles",
    desc: "Bolo, gira, sold out o anuncio con la estética de la banda. Los datos del bolo se rellenan solos; PNG para cada red o para imprimir.",
    img: "/img/directo/03.jpg" },
  { to: "/media/fotos", icon: "camara", kicker: "FOTOS", title: "revelado de fotos",
    desc: "Los RAW de las sesiones y las fotos del móvil con los estilos de la banda. Se revelan en tu ordenador.",
    img: "/img/directo/09.jpg" },
  { to: "/media/letra", icon: "nota", kicker: "DIRECTO", title: "videolyrics",
    desc: "Vídeos con la letra para las pantallas, que duran lo mismo que la pista de Ableton.",
    img: "/img/escenario-azul.jpg" },
  { to: "/media/muro", icon: "visuales", kicker: "MURO", title: "muro CRT", desk: true,
    desc: "La pared de teles con lo que emite cada pantalla, o la portada flotante. Exporta en vídeo, PNG o GIF.",
    img: "/img/escenario-atardecer.jpg" },
];

export default function Visuales() {
  const desktop = useMedia("(min-width: 1024px)");
  return (
    <Page title="media" kicker="LO VISUAL DE LA BANDA">
      <div className="grid gap-4 sm:grid-cols-2">
        {TOOLS.map((t, i) => (
          <Link key={t.to} to={t.to} className={cx("group relative overflow-hidden rounded-[22px] bg-tubo min-h-[230px] flex", i === 0 && "sm:col-span-2 min-h-[280px]")}>
            <img src={t.img} alt="" className="absolute inset-0 size-full object-cover grayscale opacity-45 group-hover:opacity-60 group-hover:scale-[1.02] transition duration-500" />
            <div className="absolute inset-0 bg-gradient-to-t from-noche via-noche/70 to-noche/10" />
            <div className="relative mt-auto p-5 sm:p-6 flex flex-col gap-2 max-w-[620px]">
              <span className="flex items-center gap-2">
                <span className="size-9 rounded-xl bg-senal/20 text-senal grid place-items-center"><Icon name={t.icon} size={18} /></span>
                <span className="font-mono text-[11px] tracking-[.18em] text-senal">{t.kicker}</span>
                {t.badge && <Pill tone="senal">{t.badge}</Pill>}
                {t.desk && !desktop && <Pill>mejor en ordenador</Pill>}
              </span>
              <span className={cx("font-extrabold tracking-[-.03em] leading-none text-crema", i === 0 ? "text-[38px] sm:text-[48px]" : "text-[28px]")}>{t.title}</span>
              <span className="text-sm text-crema/75">{t.desc}</span>
              <span className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold text-crema group-hover:text-senal-suave">abrir <Icon name="flecha" size={14} /></span>
            </div>
          </Link>
        ))}
      </div>
    </Page>
  );
}

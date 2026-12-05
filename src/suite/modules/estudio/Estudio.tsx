/* /estudio — las maquetas de la banda. Se empieza soltando la carpeta
   de stems, desde una idea de composición o con una maqueta vacía. */
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "@/data/api";
import { useCollection } from "@/data/hooks";
import type { Idea, Song, StudioSession } from "@/data/types";
import { Button, Empty, Input, Modal, Pill, Segmented, Select, useToast } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import { cx, dateShort } from "@/lib/format";
import { Page } from "@/suite/Shell";
import { useMe } from "@/suite/session";
import { useMedia } from "../composicion/audio";
import { cache } from "./assets";
import { fmtClock, newSession, songEnd } from "./model";
import { folderOf, linksOf, readDrop, sessionForIdea, sessionForSong, sessionFromFolder, songAudioOf } from "./open";

export default function Estudio() {
  const { me } = useMe();
  const nav = useNavigate();
  const toast = useToast();
  const desktop = useMedia("(min-width: 1024px)");
  const { data: sessions, loading } = useCollection("studio");
  const { data: ideas } = useCollection("ideas");
  const { data: songs } = useCollection("songs");
  const [hot, setHot] = useState(false);
  const [creating, setCreating] = useState(false);
  const folder = useRef<HTMLInputElement>(null);
  const list = [...sessions].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));

  async function fromFiles(files: File[], name?: string) {
    if (!files.length) return;
    try {
      const s = await sessionFromFolder(files, name, me.name);
      nav(`/estudio/${s.id}`);
    } catch (e) { toast((e as Error).message, "error"); }
  }

  async function remove(s: StudioSession) {
    if (!confirm(`¿Borrar la maqueta «${s.title}»? Las demos que exportaste siguen en composición.`)) return;
    await api.remove("studio", s.id);
    for (const a of s.assets) void cache.del(a.id);
    toast("Maqueta borrada", "ok");
  }

  return (
    <Page title="estudio" kicker="MAQUETAS · GRABAR, MEZCLAR Y SACAR DEMOS"
      actions={<Button variant="primary" onClick={() => setCreating(true)}><Icon name="mas_add" size={16} />nueva maqueta</Button>}>
      {!desktop && <p className="text-sm text-crema/70 -mt-2">El estudio va en ordenador. Desde aquí puedes ver las maquetas; las demos se escuchan en composición.</p>}

      {/* soltar la carpeta */}
      <div onDragOver={e => { e.preventDefault(); setHot(true); }} onDragLeave={() => setHot(false)}
        onDrop={async e => { e.preventDefault(); setHot(false); const { files, folder: f } = await readDrop(e.dataTransfer); void fromFiles(files, f); }}
        className={cx("rounded-[22px] border-2 border-dashed p-6 md:p-8 flex flex-col md:flex-row md:items-center gap-5 transition", hot ? "border-senal bg-senal/8" : "border-crema/15 bg-tubo/40")}>
        <span className="size-14 shrink-0 rounded-2xl bg-senal/15 text-senal grid place-items-center"><Icon name="onda" size={26} /></span>
        <div className="flex-1 flex flex-col gap-1">
          <p className="text-xl font-bold tracking-[-.01em]">Suelta aquí la carpeta de stems</p>
          <p className="text-sm text-crema/70 max-w-[620px]">Se monta sola: una pista por archivo con su nombre limpio, sus efectos según sea voz, coro, guitarra, bajo o batería, los L/R a su lado y los grupos hechos. El tempo y el tono salen del nombre de la carpeta («Stems 95BPM», «150bpm Em»).</p>
        </div>
        <Button onClick={() => folder.current?.click()}>elegir carpeta…</Button>
        <input ref={folder} type="file" multiple className="sr-only" tabIndex={-1} aria-hidden="true"
          {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
          onChange={e => { const l = Array.from(e.target.files ?? []); e.target.value = ""; void fromFiles(l, folderOf(l)); }} />
      </div>

      {loading ? <p className="text-crema/60">cargando…</p> : !list.length ? (
        <Empty title="Todavía no hay maquetas">Suelta una carpeta de stems, abre una idea de composición en el estudio o empieza una vacía para grabar encima de la claqueta.</Empty>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {list.map(s => {
            const { idea, song } = linksOf(s, ideas, songs);
            const n = s.tracks.filter(t => t.kind === "audio").length;
            const len = songEnd(s);
            return (
              <article key={s.id} className="group relative rounded-[20px] bg-tubo p-5 flex flex-col gap-3 hover:bg-tubo-alto transition">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-[11px] text-crema/60 truncate">{idea && song ? `idea «${idea.title}» · en ensayos` : idea ? `idea «${idea.title}»` : song ? `ensayos · «${song.title}»` : "maqueta suelta"}</p>
                    <Link to={`/estudio/${s.id}`} className="block text-[22px] font-extrabold tracking-[-.02em] leading-tight truncate after:absolute after:inset-0 after:rounded-[20px]">{s.title}</Link>
                  </div>
                  <button type="button" onClick={() => void remove(s)} aria-label={`Borrar ${s.title}`} title="Borrar"
                    className="relative z-10 size-9 rounded-full grid place-items-center text-crema/45 hover:text-error hover:bg-crema/5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"><Icon name="basura" size={15} /></button>
                </div>
                <MiniLanes s={s} />
                <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                  <Pill>{Math.round(s.bpm * 10) / 10} BPM</Pill>
                  {s.key && <Pill>{s.key}</Pill>}
                  <Pill>{n} {n === 1 ? "pista" : "pistas"}</Pill>
                  {len > 0 && <Pill>{fmtClock(len).replace(/\.\d$/, "")}</Pill>}
                </div>
                <p className="text-[12px] text-crema/55">{s.updatedBy ? `${s.updatedBy} · ` : ""}{s.updatedAt ? dateShort(s.updatedAt.slice(0, 10)) : ""}</p>
              </article>
            );
          })}
        </div>
      )}

      <NewSession open={creating} onClose={() => setCreating(false)} onCreated={id => nav(`/estudio/${id}`)} ideas={ideas} songs={songs} me={me.name} />
    </Page>
  );
}

/* Dibujo de las pistas en pequeño: dónde hay audio. */
function MiniLanes({ s }: { s: StudioSession }) {
  const end = songEnd(s) || 1;
  const tracks = s.tracks.filter(t => t.kind === "audio").slice(0, 10);
  if (!tracks.length) return <div className="h-[46px] rounded-lg bg-noche/60 grid place-items-center text-[12px] text-crema/45">vacía</div>;
  const h = Math.max(3, Math.min(8, Math.floor(46 / tracks.length) - 1));
  return (
    <div className="rounded-lg bg-noche/60 p-1.5 flex flex-col gap-[2px]" aria-hidden="true">
      {tracks.map(t => (
        <div key={t.id} className="relative" style={{ height: h }}>
          {t.clips.map(c => <span key={c.id} className="absolute top-0 bottom-0 rounded-[2px] bg-crema/30 group-hover:bg-senal/70 transition" style={{ left: `${(c.start / end) * 100}%`, width: `${Math.max(0.6, (c.length / end) * 100)}%` }} />)}
        </div>
      ))}
    </div>
  );
}

function NewSession({ open, onClose, onCreated, ideas, songs, me }: { open: boolean; onClose: () => void; onCreated: (id: string) => void; ideas: Idea[]; songs: Song[]; me: string }) {
  const toast = useToast();
  const [mode, setMode] = useState<"vacia" | "idea" | "cancion">(ideas.length ? "idea" : "vacia");
  const [songId, setSongId] = useState("");
  const song = songs.find(x => x.id === songId);
  const songAudio = song ? songAudioOf(song) : undefined;
  const [title, setTitle] = useState("");
  const [bpm, setBpm] = useState("100");
  const [ideaId, setIdeaId] = useState("");
  const [busy, setBusy] = useState(false);
  const idea = ideas.find(i => i.id === ideaId);

  async function create() {
    setBusy(true);
    try {
      if (mode === "cancion" && song) {
        const s = await sessionForSong(song, ideas, me);
        onCreated(s.id);
      } else if (mode === "idea" && idea) {
        const last = [...idea.demos].sort((a, b) => b.version - a.version)[0];
        const s = await sessionForIdea(idea, me, last?.url);
        onCreated(s.id);
      } else {
        const s = newSession({ title: title.trim() || "nueva maqueta", bpm: Number(bpm) || 100, by: me });
        await api.insert("studio", s);
        onCreated(s.id);
      }
    } catch (e) { toast((e as Error).message, "error"); }
    setBusy(false);
  }
  return (
    <Modal open={open} onClose={onClose} title="nueva maqueta">
      <div className="flex flex-col gap-4">
        <Segmented value={mode} onChange={setMode} options={[{ value: "idea", label: "desde una idea" }, { value: "cancion", label: "desde ensayos" }, { value: "vacia", label: "vacía" }]} />
        {mode === "idea" ? (
          <>
            <label className="flex flex-col gap-1.5 text-sm">idea de composición
              <Select value={ideaId} onChange={e => setIdeaId(e.target.value)}>
                <option value="">elige…</option>
                {ideas.map(i => <option key={i.id} value={i.id}>{i.title}{i.bpm ? ` · ${i.bpm} BPM` : ""}</option>)}
              </Select>
            </label>
            {idea && <p className="text-sm text-crema/70">Sale con {idea.bpm ? `${idea.bpm} BPM` : "el tempo por poner"}{idea.key ? `, en ${idea.key}` : ""}, las secciones como marcas{idea.demos.length ? ` y la demo v${Math.max(...idea.demos.map(d => d.version))} en una pista para grabar encima` : ""}. Si ya tiene maqueta, se abre esa.</p>}
          </>
        ) : mode === "cancion" ? (
          <>
            <label className="flex flex-col gap-1.5 text-sm">canción de ensayos
              <Select value={songId} onChange={e => setSongId(e.target.value)}>
                <option value="">elige…</option>
                {[...songs].sort((a, b) => Number(b.own) - Number(a.own) || a.title.localeCompare(b.title)).map(x => <option key={x.id} value={x.id}>{x.title}{x.own ? "" : ` · ${x.artist}`}{x.bpm ? ` · ${x.bpm} BPM` : ""}</option>)}
              </Select>
            </label>
            {song && <p className="text-sm text-crema/70">Sale con {song.bpm ? `${song.bpm} BPM` : "el tempo por poner"}{song.key ? `, en ${song.key}` : ""}, sus partes como marcas{songAudio ? ` y «${songAudio.name}» en una pista para grabar encima` : ""}. Al exportar, la mezcla queda en su material como «maqueta». Si ya tiene maqueta, se abre esa.</p>}
          </>
        ) : (
          <div className="grid grid-cols-[1fr_110px] gap-3">
            <label className="flex flex-col gap-1.5 text-sm">título<Input value={title} onChange={e => setTitle(e.target.value)} placeholder="tema nuevo" /></label>
            <label className="flex flex-col gap-1.5 text-sm">tempo<Input type="number" min={30} max={300} value={bpm} onChange={e => setBpm(e.target.value)} className="font-mono" /></label>
          </div>
        )}
        <Button variant="primary" disabled={busy || (mode === "idea" && !idea) || (mode === "cancion" && !song)} onClick={() => void create()} className="self-start">{busy ? "abriendo…" : "abrir en el estudio"}</Button>
      </div>
    </Modal>
  );
}

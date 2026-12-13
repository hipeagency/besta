// Monta el proyecto del editor de vídeo de una canción del SHOW 90MIN a partir de
// su letra (secciones y líneas) y de la idea visual acordada para cada tema.
// Se ejecuta en el navegador: new Function("song", "slug", código)(song, slug).
// song = { title, bpm, dur, sections: [{ n, l: [líneas] }] }. Devuelve el proyecto.
const BPM = Number(song.bpm) || 120, BEAT = 60 / BPM, BAR = BEAT * 4;
const r3 = x => Math.round(x * 1000) / 1000;
let seed = 0; for (const ch of slug) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const pick = xs => xs[Math.floor(rnd() * xs.length)];
let n = 0; const id = () => `${slug.slice(0, 6)}-${++n}`;
const clock = s => { const m = /^(\d+):(\d{1,2})$/.exec(s || ""); return m ? +m[1] * 60 + +m[2] : 0; };
const gen = (g, tint = "senal") => ({ kind: "gen", id: g, tint });
const vid = (name, label) => ({ kind: "media", id: `editor-${name}`, name: label, fit: "cover", url: `/video/editor/${name}.mp4` });
const color = c => ({ kind: "color", color: c });

/* ---------- idea de cada tema ---------- */
const COVER = { cover: true };
const CFG = {
  "maxim-esteban-petdido": {
    note: "fondo provisional: cambiarlo por el videoclip",
    verse: [gen("franjas"), gen("respira")], chorus: [gen("pulso")], pool: ["corazon-roto", "estrella-2", "estrella-1"],
    key: [{ re: /me vuelves a llamar/i, icon: { id: "llamada", x: .82, y: .52, size: .78, anim: "late" } }],
  },
  "mariposas-song": {
    note: "fondo provisional: cambiarlo por el videoclip",
    chorusRe: /mariposas/i, verse: [gen("respira"), gen("niebla")], chorus: [gen("pulso")],
    pool: ["mariposa"], poolEvery: 2, chorusIcons: 2, bandWord: /mariposas/i,
  },
  "besta-no-fue-por-no-amar": {
    verse: [vid("persianas", "persianas")], chorus: [vid("persianas", "persianas")], chorusMove: "latido", verseDim: .1,
    pool: ["estrella-2"], poolEvery: 4,
    end: { src: gen("respira"), bars: 8 },   // al final, la luz llena la habitación
    key: [{ re: /no fue por no amar/i, mark: "flash" }],
  },
  "maxim-esteban-qbm": {
    light: true, verse: [color("#FFFFFF")], chorus: [color("#FFFFFF")], verseMove: "fijo", chorusMove: "fijo", verseDim: 0,
    phrases: true, textBox: { x0: .2, x1: .8, y0: .1, y1: .3 }, pool: ["avion-papel", "estrella-1"], poolEvery: 3,
    persistent: [{ id: "qbm-madrid", x: .5, y: .66, size: .62, anim: "aparece", chorusAnim: "late" }],
    overlay: { scan: false, grain: false, vignette: false },
  },
  "besta-apaga-el-llum": {
    calm: true, verse: [vid("ventanas", "ventanas de noche")], chorus: [vid("ventanas", "ventanas de noche")], verseMove: "deriva", chorusMove: "acercar", verseDim: .15,
    pool: [], noFlash: true,
    key: [{ re: /apaga el llum/i, mark: "negro", icon: { id: "ventana-luz", x: .5, y: .5, size: .5, anim: "aparece" } },
          { re: /amb tu per sempre|hi ets en nosaltres/i, icon: { id: "ventana-luz", x: .5, y: .5, size: .95, anim: "late" } }],
  },
  "besta-mi-error-favorito": {
    chorusRe: /error favorito/i,
    verse: [gen("ruido", "crema"), gen("barras")], chorus: [gen("pulso"), gen("ruido")], fonts: ["gruesa", "gruesa", "mano"],
    pool: ["estrella-1", "estrella-3"], poolEvery: 3,
    key: [{ re: /error favorito/i, mark: "temblor", flash: true, text: { text: "ERROR", size: .5, band: "senal", in: "caida", out: "rompe" } }],
  },
  "besta-ibiza": {
    verse: [vid("aeropuerto", "panel de salidas")], verseMove: "deriva", verseDim: .35,
    chorus: [color("#F6E6CC")], chorusMove: "fijo", chorusLight: true, chorusBox: { x0: .14, x1: .55, y0: .14, y1: .86 },
    chorusPersistent: [{ id: "ibiza-estrella", x: .76, y: .54, size: .82, anim: "late" }],
    pool: ["avion-papel"], poolEvery: 3,
    key: [{ re: /estoy de suerte/i, flash: true, icon: { id: "estrella-1", x: .9, y: .16, size: .26, anim: "gira" } }],
  },
  "besta-que-nos-vuelva-a-presentar": {
    verse: [vid("vhs", "cinta VHS")], verseMove: "deriva", chorus: [vid("vhs", "cinta VHS")], chorusMove: "latido",
    fonts: ["maquina", "mano", "mano"], chorusStart: [{ kind: "temblor", dur: .8 }, { kind: "flash", dur: .5 }],
    pool: [], key: [{ re: /vuelva a presentar/i, icon: { id: "hola-me-llamo", x: .5, y: .5, size: .5, anim: "late" } }],
  },
  "song": {   // Que le den por culo
    verse: [gen("teles"), gen("ruido")], chorus: [gen("pulso"), gen("teles")], chorusComments: true,
    persistent: [{ id: "en-directo", x: .2, y: .09, size: .09, anim: "aparece" }], pool: [],
    key: [{ re: /que le den por culo/i, flash: true, mark: "temblor", text: { text: "QUE LE DEN POR CULO", size: .3, band: "senal", in: "caida", out: "rompe" } }],
  },
  "extasis-demasiado-normal": COVER, "leiva-como-si-fueras-a-morir-manana": COVER, "dani-fernandez-bailemos": COVER,
  "karol-g-si-antes-te-hubiera-conocido": COVER, "la-la-love-you-el-fin-del-mundo": COVER,
};
const cfg = CFG[slug] || COVER;

/* ---------- tiempos: como el editor sin letra sincronizada ---------- */
const isChorus = s => cfg.chorusRe ? s.l.some(x => cfg.chorusRe.test(x)) : /estrib|coro|chorus/i.test(s.n) && !/pre/i.test(s.n);
const lines = [], spans = [];
let t = BAR * 2;
for (const s of song.sections) {
  // intros, solos e instrumentales: notas para la banda, no letra para la pantalla
  const instr = /intro|solo|instrumental|outro instr/i.test(s.n) || (s.l || []).some(x => /\b(entramos|vuelta|batería|bateria|solo [a-z]+$|sin voz)\b/i.test(x));
  // fuera también las líneas que son acordes o notas («INTRO - C Em Am ConG F»)
  const chordy = x => { const w = x.split(/\s+/); return /^(intro|outro|solo)\b/i.test(x) || w.filter(v => /^([A-G][#b]?(m|maj7?|m7|7|sus\d?|dim|add\d|aug)?(\/?[A-G][#b]?)?|con[A-G]\w*|-|–|x\d|\|)$/.test(v)).length >= w.length * .6; };
  const ls = instr ? [] : (s.l || []).filter(x => x && !chordy(x)), t0 = t, ch = isChorus(s);
  if (!ls.length) { t += BAR * 2; continue; }
  for (const text of ls) {
    const words = text.split(/\s+/), step = Math.min(BEAT, (BAR * 2 * .75) / words.length);
    lines.push({ sec: s.n, chorus: ch, text, words, times: words.map((_, i) => t + i * step), end: t + BAR * 2 });
    t += BAR * 2;
  }
  spans.push({ name: s.n, chorus: ch, t0, t1: t });
  t += BAR;
}
const durationSec = r3(cfg.cover ? (clock(song.dur) || 210) : Math.max(t + BAR * 2, 30));

const clips = [], texts = [], icons = [], marks = [];

/* ---------- fondos: un plano cada 8 compases ---------- */
const sectionAt = x => spans.find(s => s.t0 <= x && x < s.t1 + BAR);
if (cfg.cover) {
  const g = ["teles", "barras", "rejilla", "pulso", "franjas", "ruido", "respira", "niebla"].sort(() => rnd() - .5);
  const mv = ["deriva", "acercar", "alejar", "latido"];
  let k = 0;
  for (let x = 0; x < durationSec - .01; x += BAR * 8, k++)
    clips.push({ id: id(), start: r3(x), end: r3(Math.min(durationSec, x + BAR * 8)), src: gen(g[k % g.length], k % 3 === 2 ? "crema" : "senal"), move: mv[k % mv.length], dim: .1 });
  for (let x = BAR * 16; x < durationSec; x += BAR * 16) marks.push({ id: id(), t: r3(x), dur: .4, kind: "flash" });
} else {
  let k = 0;
  const endStart = cfg.end ? Math.max(0, durationSec - cfg.end.bars * BAR) : durationSec;
  for (let x = 0; x < endStart - .01; x += BAR * 8, k++) {
    const sec = sectionAt(x), ch = !!sec?.chorus;
    const list = ch ? cfg.chorus : cfg.verse;
    clips.push({ id: id(), start: r3(x), end: r3(Math.min(endStart, x + BAR * 8)), src: list[k % list.length],
      move: ch ? (cfg.chorusMove || "latido") : (cfg.verseMove || ["deriva", "acercar", "alejar"][k % 3]), dim: ch ? 0 : (cfg.verseDim ?? .15) });
  }
  if (cfg.end) clips.push({ id: id(), start: r3(endStart), end: durationSec, src: cfg.end.src, move: "acercar", dim: 0 });
}

/* ---------- letra dinámica ---------- */
const SHORT = /^(y|e|o|u|a|de|del|la|el|lo|los|las|en|con|por|que|se|me|te|tu|mi|un|una|ni|si|no|ya|al|pa|na|i|i|la|les|el|els|per|amb|que)$/i;
function chunks(words, times) {
  const out = []; let buf = [], t0 = 0;
  words.forEach((w, i) => {
    if (!buf.length) t0 = times[i];
    buf.push(w);
    const clean = w.replace(/[.,;:!?¿¡"«»…]/g, "");
    if (!SHORT.test(clean) || buf.length >= 3 || i === words.length - 1) { out.push({ text: buf.join(" ").replace(/[,;.]$/, ""), t: t0 }); buf = []; }
  });
  return out;
}
const SPOTS = [[.12, .18], [.88, .18], [.12, .82], [.88, .82], [.5, .87], [.9, .5], [.1, .5]];
const keyFor = ln => (cfg.key || []).find(k => k.re.test(ln.text));
if (!cfg.cover) lines.forEach((ln, li) => {
  const key = keyFor(ln);
  const light = cfg.light || (ln.chorus && cfg.chorusLight);
  const box = (ln.chorus && cfg.chorusBox) || cfg.textBox || { x0: .2, x1: .8, y0: .2, y1: .8 };
  if (key?.text) {
    texts.push({ id: id(), start: r3(ln.times[0]), end: r3(ln.end), text: key.text.text, font: "gruesa", size: key.text.size, x: .5, y: .5, rot: -2,
      color: "crema", band: key.text.band || "no", in: key.text.in, out: key.text.out, pulse: true });
  }
  if (key?.icon) icons.push({ id: id(), start: r3(ln.times[0]), end: r3(ln.end), src: { kind: "builtin", id: key.icon.id }, x: key.icon.x, y: key.icon.y, size: key.icon.size, rot: 0, anim: key.icon.anim });
  if (key?.mark) marks.push({ id: id(), t: r3(ln.times[0]), dur: key.mark === "negro" ? r3(ln.end - ln.times[0]) : .6, kind: key.mark });
  if (key?.flash) marks.push({ id: id(), t: r3(ln.times[0]), dur: .45, kind: "flash" });
  if (key?.text) return;   // la frase clave va sola
  let cs = chunks(ln.words, ln.times);
  if (cfg.phrases) {   // frase entera en uno o dos renglones: nada se pisa
    const half = Math.ceil(ln.words.length / 2), two = ln.words.length > 4;
    cs = two ? [{ text: ln.words.slice(0, half).join(" "), t: ln.times[0] }, { text: ln.words.slice(half).join(" "), t: ln.times[half] }] : [{ text: ln.words.join(" "), t: ln.times[0] }];
    cs = cs.map(c => ({ ...c, text: c.text.replace(/[,;.]$/, "") }));
  }
  const m = cs.length;
  let hero = 0; cs.forEach((c, i) => { if (c.text.length >= cs[hero].text.length) hero = i; });
  const side = rnd() < .5 ? -1 : 1, cx = (box.x0 + box.x1) / 2, hw = (box.x1 - box.x0) / 2;
  cs.forEach((c, i) => {
    const isHero = i === hero, ch = ln.chorus;
    const y = m === 1 ? (box.y0 + box.y1) / 2 : box.y0 + ((box.y1 - box.y0) * i) / Math.max(1, m - 1);
    const x = cfg.phrases ? cx + (m > 1 ? (i ? 1 : -1) * hw * .25 : 0) : cx + side * (i % 2 ? -1 : 1) * (.2 + rnd() * .5) * hw * (isHero ? .4 : 1);
    const calm = cfg.calm;
    let size = ch ? (isHero ? (li % 3 === 0 ? .22 : .27) : .18) : isHero ? .23 : .14 + rnd() * .04;
    if (cfg.textBox && !ln.chorus) size *= .8;
    if (cfg.phrases) size = ch ? .11 : .095;
    const caps = cfg.phrases ? ch : !calm && (ch || (isHero && rnd() < .6));
    const fonts = cfg.fonts || ["mano", "mano", "gruesa"];
    const font = calm ? (isHero ? "mano" : pick(["mano", "fina"])) : ch && cfg.chorusComments ? "gruesa" : isHero ? pick(fonts) : pick(["mano", "mano", "fina", fonts[0]]);
    const comment = ch && cfg.chorusComments;
    let text = caps ? c.text.toLocaleUpperCase("es") : c.text;
    const band = comment ? "crema" : ch && isHero && li % 3 === 0 && !light ? "senal" : cfg.bandWord && cfg.bandWord.test(c.text) ? "senal" : "no";
    texts.push({
      id: id(), start: r3(c.t), end: r3(Math.max(c.t + .6, ln.end)), text,
      font, size: r3(size), x: r3(Math.min(box.x1, Math.max(box.x0, x))), y: r3(Math.min(box.y1, Math.max(box.y0, y + (rnd() - .5) * .05))),
      rot: calm || cfg.phrases ? Math.round((rnd() - .5) * 4) : Math.round((rnd() - .5) * (isHero ? 10 : 6)),
      color: band !== "no" ? "noche" : light ? "senal" : "crema", band,
      in: calm ? pick(["desenfoque", "desliza"]) : comment ? "desliza" : ch && isHero ? "caida" : pick(["golpe", "desliza", "golpe", "desenfoque", "maquina"]),
      out: calm ? "fundido" : ch && isHero && !comment ? "rompe" : pick(["fundido", "fundido", "sube"]),
      pulse: !calm && (ch || isHero),
    });
  });
  // dibujos que aparecen en una esquina
  const every = cfg.poolEvery || 3;
  if ((cfg.pool || []).length && (ln.chorus || li % every === 0)) {
    const times = ln.chorus ? (cfg.chorusIcons || 1) : 1;
    for (let k = 0; k < times; k++) {
      const [sx, sy] = pick(SPOTS), t1 = ln.times[Math.min(1 + k, ln.times.length - 1)];
      icons.push({ id: id(), start: r3(t1), end: r3(Math.min(ln.end, t1 + BEAT * 6)), src: { kind: "builtin", id: pick(cfg.pool) },
        x: sx, y: sy, size: r3(.17 + rnd() * .1), rot: Math.round((rnd() - .5) * 24), anim: ln.chorus ? "late" : "aparece" });
    }
  }
});

/* ---------- dibujos fijos y momentos de sección ---------- */
for (const s of spans) {
  for (const p of cfg.persistent || []) icons.push({ id: id(), start: r3(s.t0), end: r3(s.t1), src: { kind: "builtin", id: p.id }, x: p.x, y: p.y, size: p.size, rot: 0, anim: s.chorus && p.chorusAnim ? p.chorusAnim : p.anim });
  if (s.chorus) {
    for (const p of cfg.chorusPersistent || []) icons.push({ id: id(), start: r3(s.t0), end: r3(s.t1), src: { kind: "builtin", id: p.id }, x: p.x, y: p.y, size: p.size, rot: 0, anim: p.anim });
    if (!cfg.noFlash) marks.push({ id: id(), t: r3(s.t0), dur: .45, kind: "flash" });
    for (const m of cfg.chorusStart || []) marks.push({ id: id(), t: r3(s.t0), dur: m.dur, kind: m.kind });
  }
}

return {
  durationSec, bpm: BPM, offsetSec: 0, width: 1920, height: 1080, fps: 30,
  clips, texts, icons, marks,
  overlay: cfg.overlay || { scan: false, grain: true, vignette: !cfg.light },
  seed: seed % 1000000, updatedAt: new Date().toISOString(),
};

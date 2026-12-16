/**
 * The idea bench: a page on which the owner tries an offer against the game's
 * own code. It builds the question the game puts to Claude, asks Claude (or
 * the offline stand-in, or takes a pasted answer), runs the answer through the
 * game's judge, and reports in sections what the fish would get: whether it
 * takes it, how it looks and moves in the tank, whether it fits, and what it
 * costs. Every report is worked out again from the stored answer each time it
 * is shown, so an old idea is judged by the code the page was built from.
 */
import { buildWishPrompt } from '../mind/wish';
import { stubJudge } from '../mind/stub';
import { judge, priceFor } from '../world/wishes';
import type { Judgement } from '../world/wishes';
import { ART_BY_ID } from '../art/library';
import { ART_SIZE, drawingRows } from '../art/look';
import { MOVES, MOVE_STEPS, moveStep, validDrawing } from '../art/shapes';
import type { Drawing } from '../art/shapes';
import { CORAL_SPEC } from '../art/coral';
import { TANK_TIERS } from '../world/constants';
import type { WishKind } from '../world/types';

type Mind = 'claude' | 'stand-in' | 'paste';
interface Run {
  id: number;
  t: number;
  words: string;
  page: WishKind | null;
  tier: number;
  standing: number;
  stage: string;
  temperament: string[];
  mind: Mind;
  prompt: string;
  raw: unknown;
}
type Sample = ((input: string, opts?: Record<string, unknown>) => Promise<{ text: string }>) & { json: (input: string, opts?: Record<string, unknown>) => Promise<unknown> };

const KEY = 'idea-bench-runs';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (v: unknown) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CORAL_FLOOR = 2 / 3;
const MOVE_WORDS = /\b(windmill|pendulum|propeller|pinwheel|fan|flag|wheel|spin|spins|spinning|turn|turns|turning|rotat\w*|whirl\w*|sway\w*|swing\w*|bob\w*|moving|moves|move|wav\w*|flap\w*|flutter\w*)\b/i;

let runs: Run[] = [];
try {
  runs = JSON.parse(localStorage.getItem(KEY) ?? '[]');
} catch {
  runs = [];
}
const save = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(runs.slice(0, 30)));
  } catch {
    /* the bench works without memory */
  }
};

let sample: Sample | null = null;
let current: Run | null = null;

// ------------------------------------------------------------ the picture

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

interface Picture {
  frames: string[][];
  drawing?: Drawing;
}

const pictureOf = (j: Judgement): Picture => {
  const doors = j.kind === 'decor';
  if (j.drawing) {
    const n = j.drawing.move ? MOVE_STEPS[j.drawing.move.kind] : 1;
    return { frames: Array.from({ length: n }, (_, i) => drawingRows(j.drawing!, ART_SIZE[j.kind], doors, i)), drawing: j.drawing };
  }
  return { frames: j.frame2 ? [j.sprite, j.frame2] : [j.sprite] };
};

const paintRows = (cx: CanvasRenderingContext2D, rows: string[], x0: number, y0: number, px: number, light: string, dark: string) => {
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const c = row[x];
      if (c === '.') continue;
      const lit = c === '#' || (c === ':' && (x + y) % 2 === 0) || (c === '+' && x % 2 === 0 && y % 2 === 0);
      cx.fillStyle = lit ? light : dark;
      cx.fillRect(x0 + x * px, y0 + y * px, px, px);
    }
  });
};

let pic: Picture | null = null;
let picKind: WishKind = 'decor';
const tank = $<HTMLCanvasElement>('tank');

const drawTank = (now: number) => {
  const cx = tank.getContext('2d');
  if (!cx) return;
  const w = tank.clientWidth;
  const h = tank.clientHeight;
  const dpr = window.devicePixelRatio || 1;
  if (tank.width !== Math.round(w * dpr)) tank.width = Math.round(w * dpr);
  if (tank.height !== Math.round(h * dpr)) tank.height = Math.round(h * dpr);
  cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const water = css('--water');
  const ink = css('--pix');
  const dark = css('--deep');
  cx.fillStyle = water;
  cx.fillRect(0, 0, w, h);
  // The tank's pixel, as large as the canvas allows for a 60-pixel slice of the tank.
  const px = Math.max(2, Math.floor(Math.min(w / 60, h / 46)));
  const floor = Math.floor(h - px * 7);
  for (let i = 0; i * px < w; i++) {
    for (let j = 0; floor + j * px < h; j++) {
      const k = (i * 7 + j * 13 + ((i * j) % 3)) % 5;
      const x = i * px;
      const y = floor + j * px;
      cx.fillStyle = k === 0 ? ink : k === 1 ? css('--grit') : dark;
      cx.fillRect(x, y, px, px);
    }
  }
  if (!pic) return;
  const t = now / 1000;
  const i = pic.drawing ? moveStep(pic.drawing, t) : pic.frames.length > 1 ? Math.floor(t * 1.5) % 2 : 0;
  const rows = pic.frames[i % pic.frames.length];
  const rw = Math.max(...rows.map((r) => r.length));
  const x0 = Math.round(w / 2 - (rw * px) / 2);
  const y0 = picKind === 'food' || picKind === 'game' ? Math.round(floor / 2 - (rows.length * px) / 2) : floor - rows.length * px;
  paintRows(cx, rows, x0, y0, px, ink, dark);
};

const loop = (now: number) => {
  drawTank(now);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches || !pic?.drawing?.move) requestAnimationFrame(loop);
  else setTimeout(() => requestAnimationFrame(loop), 600);
};
requestAnimationFrame(loop);

const poseStrip = (p: Picture): string => {
  const cells = p.frames.map((rows) => {
    const c = document.createElement('canvas');
    const rw = Math.max(...rows.map((r) => r.length));
    const px = 3;
    c.width = rw * px;
    c.height = rows.length * px;
    const cx = c.getContext('2d')!;
    paintRows(cx, rows, 0, 0, px, css('--pix'), css('--deep'));
    return `<img alt="" src="${c.toDataURL()}" width="${c.width}" height="${c.height}">`;
  });
  return `<div class="poses">${cells.join('')}</div>`;
};

// ------------------------------------------------------------ the report

interface Section {
  id: string;
  title: string;
  state: 'good' | 'warn' | 'bad' | 'info';
  finding: string;
  body: string;
}

const rawObj = (raw: unknown): Record<string, unknown> => (raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {});

const movementSection = (run: Run, j: Judgement): Section => {
  const o = rawObj(run.raw);
  const asked = MOVE_WORDS.test(run.words);
  const shapes = Array.isArray(o.shapes) ? (o.shapes as Record<string, unknown>[]) : [];
  const marked = shapes.filter((s) => s && s.m === true).length;
  const move = j.drawing?.move;
  const rows: string[] = [];
  let state: Section['state'] = 'info';
  let finding: string;
  if (move) {
    state = 'good';
    finding = `It ${move.kind === 'spin' ? 'spins' : move.kind === 'sway' ? 'sways' : 'bobs'} in the tank, in ${MOVE_STEPS[move.kind]} poses.`;
    rows.push(`The ${j.art ? `library drawing "${esc(j.art)}"` : 'drawing Claude made'} moves about the point (${move.at.join(', ')}) at ${move.speed} times the usual pace.`);
    rows.push(`${j.drawing!.shapes.filter((s) => s.m).length} of its ${j.drawing!.shapes.length} shapes move; the rest stand still.`);
  } else if (j.frame2) {
    state = 'good';
    finding = 'It flips between two frames drawn as rows.';
  } else if (j.art) {
    state = asked ? 'warn' : 'info';
    finding = `It stands still: the game used the library drawing "${j.art}" as it is, and that drawing has no movement.`;
    if (o.move) rows.push('Claude sent a movement too, but the game ignores it whenever Claude names a library drawing.');
  } else if (!j.drawing) {
    state = asked ? 'bad' : 'info';
    finding = 'It stands still: Claude drew it as rows of pixels with one frame.';
  } else if (!o.move) {
    state = asked ? 'bad' : 'info';
    finding = asked ? 'It stands still: your words ask for movement, but Claude sent no "move".' : 'It stands still, as Claude sent no movement.';
  } else {
    state = 'bad';
    const total = shapes.length;
    finding =
      marked === 0
        ? 'The game dropped the movement: Claude sent a "move" but marked no shape with "m".'
        : marked >= total
          ? 'The game dropped the movement: Claude marked every shape, so nothing would stay still.'
          : 'The game dropped the movement: it could not read the "move" Claude sent.';
    rows.push(`The game accepts a kind of ${MOVES.map((m) => `"${m}"`).join(', ')}, a point inside the box, and a speed from 0.25 to 3.`);
    rows.push(`Claude sent <code>${esc(JSON.stringify(o.move))}</code>.`);
  }
  if (asked && !move && !j.frame2) rows.push('Try the offer again, or name the movement plainly: "a windmill whose sails spin".');
  return { id: 'movement', title: 'Movement', state, finding, body: rows.map((r) => `<p>${r}</p>`).join('') + (pic && pic.frames.length > 1 ? poseStrip(pic) : '') };
};

const drawingSection = (j: Judgement, raw: unknown): Section => {
  const o = rawObj(raw);
  const rows = j.sprite;
  const size = `${Math.max(...rows.map((r) => r.length))} by ${rows.length} pixels at its usual size`;
  let source: string;
  let state: Section['state'] = 'good';
  if (j.art && (o.art === j.art || String(o.art ?? '').toLowerCase() === j.art)) source = `Claude picked the tank's own drawing "${esc(j.art)}" from the library.`;
  else if (j.art) {
    state = 'warn';
    source = `Claude's drawing did not pass the game's checks, so the game fell back on the library's "${esc(j.art)}".`;
  } else if (j.drawing) source = `Claude drew it in ${j.drawing.shapes.length} shapes, and the game accepted all of them.`;
  else {
    state = 'warn';
    source = 'Claude drew it as rows of pixels, the last resort. It cannot move unless it has a second frame.';
  }
  const parts = [`<p>${source}</p>`, `<p>It is ${size}.</p>`];
  if (rows.some((r) => r.includes('o'))) parts.push('<p>It has a doorway, so the fish can swim into it as a home.</p>');
  if (o.shapes && !validDrawing(o.shapes, o.h, o.move)) parts.push('<p>The shapes Claude sent break one of the game\'s rules: at most 40 shapes and 200 points, numbers in range, known fills, and at least one solid shape.</p>');
  return { id: 'drawing', title: 'Drawing', state, finding: source, body: parts.slice(1).join('') };
};

const roomSection = (run: Run, j: Judgement): Section => {
  const tier = TANK_TIERS[run.tier];
  if (j.kind === 'food' || j.kind === 'game') {
    return { id: 'room', title: 'Room in the tank', state: 'good', finding: `${j.kind === 'food' ? 'Food' : 'A game'} takes no place in the tank.`, body: '' };
  }
  const limit = 4 + run.tier;
  const free = limit - run.standing;
  const bars = TANK_TIERS.map((t, k) => {
    const lim = 4 + k;
    return `<div class="bar${k === run.tier ? ' on' : ''}"><span>${esc(t.name)}</span><i style="--w:${(lim / 7) * 100}%"></i><b>${lim}</b></div>`;
  }).join('');
  const parts = [`<p>Rocks, caves and wished things share one limit of four plus the tank's size step.</p>`, `<div class="bars">${bars}</div>`];
  let state: Section['state'] = free > 0 ? 'good' : 'bad';
  let finding = free > 0 ? `It fits: ${run.standing} of ${limit} places in the ${tier.name} tank are taken.` : `It does not fit: all ${limit} places in the ${tier.name} tank are taken. Take something out, or buy a bigger tank.`;
  if (j.coral) {
    const type = j.coral === 'any' ? null : j.coral;
    const foot = type ? CORAL_SPEC[type].foot : null;
    if (foot !== null) {
      parts.push(`<p>A ${esc(type)} coral takes ${Math.round(foot * 100)} per cent of one layer's floor, full grown, and the corals in a layer may take ${Math.round(CORAL_FLOOR * 100)} per cent between them.</p>`);
      if (foot > CORAL_FLOOR - 0.36) {
        state = state === 'bad' ? 'bad' : 'warn';
        finding += ' It is a large coral, so few others will share its layer.';
      }
    } else parts.push('<p>The offer names no coral type, so the coral\'s seed picks one when it is planted.</p>');
  }
  return { id: 'room', title: 'Room in the tank', state, finding, body: parts.join('') };
};

const costSection = (j: Judgement): Section => {
  const price = priceFor(j.kind, j.sprite, j.coral ? undefined : j.frame2);
  const sound = j.sound ? `It sounds like the "${esc(j.sound.preset)}" preset.` : 'Claude chose no sound, so the game picks one from its name.';
  const smart = j.smart ? `It is a smart ${esc(j.smart)}, which takes something from your world.` : 'It is not a smart thing.';
  return {
    id: 'cost',
    title: 'Price and sound',
    state: 'info',
    finding: price ? `It costs ${price} pearls.` : 'It is free.',
    body: `<p>${sound}</p><p>${smart}</p>`,
  };
};

const askedSection = (run: Run): Section => ({
  id: 'question',
  title: 'Question and answer',
  state: 'info',
  finding: `The game's question runs to ${run.prompt.length.toLocaleString()} characters; the answer came from ${run.mind === 'claude' ? 'Claude' : run.mind === 'stand-in' ? 'the offline stand-in' : 'your pasted text'}.`,
  body: `<details><summary>The question</summary><button type="button" class="copy" data-copy="prompt">Copy</button><pre>${esc(run.prompt)}</pre></details><details open><summary>The answer</summary><button type="button" class="copy" data-copy="raw">Copy</button><pre>${esc(JSON.stringify(run.raw, null, 2))}</pre></details>`,
});

const render = (run: Run) => {
  current = run;
  const judged = judge(run.raw, run.words);
  const verdict = $('verdict');
  const out = $('report');
  if (!judged.ok) {
    pic = null;
    verdict.className = 'verdict bad';
    verdict.textContent =
      judged.why === 'unsafe' ? 'The game refuses this offer: Claude judged it unsafe for the fish.' : 'The game could not use this answer: Claude did not understand the offer, or the answer is not one the game reads.';
    out.innerHTML = renderSections([askedSection(run)]);
    return;
  }
  const j = judged.j;
  pic = pictureOf(j);
  picKind = j.kind;
  const sections = [movementSection(run, j), drawingSection(j, run.raw), roomSection(run, j), costSection(j), askedSection(run)];
  const kindWord = j.kind === 'decor' ? 'decoration' : j.kind === 'thing' ? 'thing for the back glass' : j.kind;
  const worst = sections.some((s) => s.state === 'bad') ? 'bad' : sections.some((s) => s.state === 'warn') ? 'warn' : 'good';
  verdict.className = `verdict ${j.take ? worst : 'bad'}`;
  verdict.textContent = j.take
    ? `The fish takes the ${j.name}, a ${kindWord}. ${sections[0].finding}`
    : `The fish turns the ${j.name} away. It would be a ${kindWord}; a refusal stands for a day.`;
  $('caption').textContent = `${j.name} in a ${TANK_TIERS[run.tier].name} tank, at the size the fish sees it`;
  out.innerHTML = renderSections(sections);
};

const renderSections = (ss: Section[]) =>
  ss
    .map(
      (s) => `<section id="${s.id}" class="sec ${s.state}"><h2>${esc(s.title)}</h2><p class="finding">${s.state === 'info' ? '' : `<span class="tag">${s.state === 'good' ? 'Passes' : s.state === 'warn' ? 'Check' : 'Fails'}</span> `}${esc(s.finding)}</p>${s.body}</section>`,
    )
    .join('');

// ------------------------------------------------------------ running an idea

const form = $<HTMLFormElement>('idea');
const status = $('status');

const formRun = (): Omit<Run, 'id' | 't' | 'prompt' | 'raw'> => ({
  words: $<HTMLInputElement>('words').value.trim(),
  page: ($<HTMLSelectElement>('page').value || null) as WishKind | null,
  tier: Number($<HTMLSelectElement>('tier').value),
  standing: Math.max(0, Number($<HTMLInputElement>('standing').value) || 0),
  stage: $<HTMLSelectElement>('stage').value,
  temperament: $<HTMLInputElement>('temper')
    .value.split(',')
    .map((w) => w.trim())
    .filter(Boolean),
  mind: (form.querySelector<HTMLInputElement>('input[name=mind]:checked')?.value ?? 'stand-in') as Mind,
});

const promptFor = (r: Omit<Run, 'id' | 't' | 'prompt' | 'raw'>) =>
  buildWishPrompt({ words: r.words, page: r.page, fish: { stage: r.stage, temperament: r.temperament, now: [], today: 'it has taken nothing new today' }, owned: [], wanted: null });

const go = async () => {
  const base = formRun();
  if (!base.words) {
    status.textContent = 'Type an offer first.';
    return;
  }
  const prompt = promptFor(base);
  let raw: unknown;
  const btn = $<HTMLButtonElement>('run');
  btn.disabled = true;
  try {
    if (base.mind === 'claude') {
      if (!sample) throw new Error('Claude is not available on this page right now. Use the stand-in or paste an answer.');
      status.textContent = 'Asking Claude the game\'s question…';
      raw = await sample.json(prompt, { cache: false });
    } else if (base.mind === 'paste') {
      raw = JSON.parse($<HTMLTextAreaElement>('pasted').value);
    } else raw = stubJudge(prompt);
    const run: Run = { ...base, id: Date.now(), t: Date.now(), prompt, raw };
    runs.unshift(run);
    save();
    render(run);
    renderHistory();
    status.textContent = '';
    $('report').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    const err = e as { code?: string; message?: string };
    status.textContent = err.code === 'rate_limited' ? 'Claude asked the page to wait; try again in a minute.' : err.code === 'not_granted' ? 'Claude was not allowed for this page.' : (err.message ?? 'That did not work.');
  } finally {
    btn.disabled = false;
  }
};

form.addEventListener('submit', (e) => {
  e.preventDefault();
  void go();
});
form.addEventListener('change', () => {
  $('pastebox').hidden = formRun().mind !== 'paste';
});

const fill = (r: Pick<Run, 'words' | 'page'> & Partial<Run>) => {
  $<HTMLInputElement>('words').value = r.words;
  $<HTMLSelectElement>('page').value = r.page ?? '';
  if (r.tier !== undefined) $<HTMLSelectElement>('tier').value = String(r.tier);
  if (r.standing !== undefined) $<HTMLInputElement>('standing').value = String(r.standing);
  if (r.stage) $<HTMLSelectElement>('stage').value = r.stage;
  if (r.temperament) $<HTMLInputElement>('temper').value = r.temperament.join(', ');
};

const PRESETS: { words: string; page: WishKind | null }[] = [
  { words: 'a windmill whose sails spin', page: 'decor' },
  { words: 'a pendulum clock', page: 'thing' },
  { words: 'a spinning top', page: 'game' },
  { words: 'a castle', page: 'decor' },
  { words: 'a staghorn coral', page: 'decor' },
  { words: 'a flag waving on a pole', page: 'decor' },
];
$('presets').innerHTML = PRESETS.map((p, i) => `<button type="button" data-p="${i}">${esc(p.words)}</button>`).join('');
$('presets').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-p]');
  if (b) fill(PRESETS[Number(b.dataset.p)]);
});

const renderHistory = () => {
  const list = $('history');
  list.innerHTML = runs.length
    ? runs
        .map((r) => {
          const j = judge(r.raw, r.words);
          const what = j.ok ? `${j.j.take ? 'takes' : 'turns away'} ${j.j.name}${j.j.drawing?.move ? `, ${j.j.drawing.move.kind}` : ''}` : j.why;
          return `<li><button type="button" data-r="${r.id}"><b>${esc(r.words)}</b><span>${esc(what)} · ${esc(r.mind)} · ${new Date(r.t).toLocaleString()}</span></button></li>`;
        })
        .join('')
    : '<li class="empty">Ideas you try appear here, judged again by this page\'s code each time you open one.</li>';
};
$('history').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-r]');
  const r = b && runs.find((x) => String(x.id) === b.dataset.r);
  if (r) {
    fill(r);
    render(r);
    $('report').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
});
$('clear').addEventListener('click', () => {
  runs = [];
  save();
  renderHistory();
});

$('report').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-copy]');
  if (!b || !current) return;
  const text = b.dataset.copy === 'prompt' ? current.prompt : JSON.stringify(current.raw, null, 2);
  navigator.clipboard.writeText(text).then(
    () => (b.textContent = 'Copied'),
    () => (b.textContent = 'Copy refused'),
  );
});

// The bench opens mid-use: the last idea tried, or the windmill run past the library.
const opening = (): Run => {
  if (runs[0]) return runs[0];
  const base = { words: 'a windmill whose sails spin', page: 'decor' as WishKind, tier: 0, standing: 2, stage: 'juvenile', temperament: ['curious', 'playful'], mind: 'paste' as Mind };
  const mill = ART_BY_ID.get('windmill');
  const raw = { understood: true, safe: true, kind: 'decor', thought: 'It turns and turns. I want to watch it.', take: true, name: 'WINDMILL', base: 'WINDMILL', art: mill ? 'windmill' : 'none', home: false, sound: { preset: 'creak' }, smart: 'none', coral: 'none' };
  return { ...base, id: 0, t: Date.now(), prompt: promptFor(base), raw };
};
const first = opening();
fill(first);
render(first);
renderHistory();

void (async () => {
  const use = (window as unknown as { claude?: { use: (n: string) => Promise<unknown> } }).claude?.use;
  sample = use ? ((await use('sample').catch(() => null)) as Sample | null) : null;
  const opt = $<HTMLInputElement>('mind-claude');
  opt.disabled = !sample;
  $('claude-note').textContent = sample ? 'Asks Claude the same question the game asks.' : 'Claude is not available in this view.';
  if (sample && !runs.length) opt.checked = true;
})();

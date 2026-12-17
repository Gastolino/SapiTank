/**
 * The movement bench: the live fish and earlier versions swim in one tank, each in its own colour
 * and each switchable, and every number in creature/tune.ts can be changed while the live fish
 * swims and copied. Built apart from the game (npm run build:bench); nothing of it reaches the tank.
 */
import { makeRunner } from './benchRunner';
import type { BenchRunner, BenchSetup } from './benchRunner';
import { TUNE, TUNE_DEFAULTS, TUNE_SPECS } from '../creature/tune';
import type { Tune } from '../creature/tune';
import VERSIONS from './benchVersions.json';

type Maker = (o: BenchSetup) => BenchRunner;
const older = import.meta.glob('../../lab-gens/bench/*/src/lab/benchRunner.ts', { eager: true }) as Record<string, { makeRunner: Maker }>;
const makerFor = (id: string): Maker | null => {
  if (id === 'live') return makeRunner;
  const key = Object.keys(older).find((k) => k.includes(`/bench/${id}/`));
  return key ? older[key].makeRunner : null;
};

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const store = {
  get: <T>(k: string, d: T): T => {
    try {
      const v = localStorage.getItem(k);
      return v ? (JSON.parse(v) as T) : d;
    } catch {
      return d;
    }
  },
  set: (k: string, v: unknown): void => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* private mode */
    }
  },
};

const STAGES = [
  { label: 'Fry', growth: 4 },
  { label: 'Juvenile', growth: 9 },
  { label: 'Adult', growth: 22 },
  { label: 'Behemoth', growth: 45 },
];
const SHAPES = [
  { label: 'Wide tank', w: 225, h: 160 },
  { label: 'Phone tank', w: 150, h: 270 },
];

const state = {
  stage: store.get('bench.stage', 1),
  shape: store.get('bench.shape', 0),
  seed: 7,
  playing: true,
  speed: 1,
  on: store.get<Record<string, boolean>>('bench.on', {}),
};
const saved = store.get<Partial<Tune>>('bench.tune.v1', {});
for (const k of Object.keys(saved) as (keyof Tune)[]) if (k in TUNE_DEFAULTS && Number.isFinite(saved[k])) TUNE[k] = saved[k] as number;

interface Lane {
  v: (typeof VERSIONS)[number];
  rgb: [number, number, number];
  run: BenchRunner | null;
  error: string | null;
}
const rgbOf = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const lanes: Lane[] = VERSIONS.map((v) => ({ v, rgb: rgbOf(v.color), run: null, error: makerFor(v.id) ? null : 'not built' }));
const isOn = (l: Lane): boolean => state.on[l.v.id] ?? true;

const canvas = $<HTMLCanvasElement>('tank');
const ctx = canvas.getContext('2d')!;
let img: ImageData;

const restart = (): void => {
  const shape = SHAPES[state.shape];
  canvas.width = shape.w;
  canvas.height = shape.h;
  img = ctx.createImageData(shape.w, shape.h);
  const setup: BenchSetup = { seed: state.seed, growth: STAGES[state.stage].growth, w: shape.w, h: shape.h, hour: 10 };
  for (const l of lanes) {
    const make = makerFor(l.v.id);
    if (!make) continue;
    try {
      l.run = make(setup);
      l.error = null;
    } catch (e) {
      l.run = null;
      l.error = String((e as Error).message ?? e);
    }
  }
};

const draw = (): void => {
  const d = img.data;
  const live = lanes.find((l) => l.v.id === 'live')?.run;
  const bg = live ? live.scene() : null;
  for (let i = 0, n = canvas.width * canvas.height; i < n; i++) {
    const on = bg && bg[i];
    d[i * 4] = on ? 70 : 20;
    d[i * 4 + 1] = on ? 76 : 20;
    d[i * 4 + 2] = on ? 86 : 31;
    d[i * 4 + 3] = 255;
  }
  // The others first, so the white fish lies on top.
  for (const l of [...lanes].reverse()) {
    if (!l.run || !isOn(l)) continue;
    const px = l.run.fish();
    for (let i = 0; i < px.length; i++)
      if (px[i]) {
        d[i * 4] = l.rgb[0];
        d[i * 4 + 1] = l.rgb[1];
        d[i * 4 + 2] = l.rgb[2];
      }
  }
  ctx.putImageData(img, 0, 0);
};

const readouts = (): void => {
  for (const l of lanes) {
    const el = document.getElementById(`rd-${l.v.id}`);
    if (!el) continue;
    if (l.error) el.textContent = l.error;
    else if (l.run && isOn(l)) {
      const p = l.run.probe();
      el.textContent = `${Math.round(p.fold)}° · ${p.beh}`;
    } else el.textContent = 'off';
  }
};

// ------------------------------------------------------------ controls

const renderVersions = (): void => {
  $('vers').innerHTML = lanes
    .map(
      (l) => `<label class="ver${isOn(l) ? '' : ' off'}" style="--c:${l.v.color}">
  <input type="checkbox" data-id="${l.v.id}" ${isOn(l) ? 'checked' : ''} aria-label="Show ${l.v.name}">
  <span class="sw" aria-hidden="true"></span>
  <span><b>${l.v.name}</b><br><span class="note">${l.v.note}</span></span>
  <span class="rd" id="rd-${l.v.id}"></span>
</label>`,
    )
    .join('');
};
$('vers').addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement;
  if (!t.dataset.id) return;
  state.on[t.dataset.id] = t.checked;
  store.set('bench.on', state.on);
  t.closest('.ver')?.classList.toggle('off', !t.checked);
});

const group = (id: string, items: { label: string }[], key: 'stage' | 'shape'): void => {
  const el = $(id);
  const paint = (): void => {
    el.innerHTML = items.map((s, i) => `<button data-i="${i}" aria-pressed="${i === state[key]}">${s.label}</button>`).join('');
  };
  paint();
  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    state[key] = Number(b.dataset.i);
    store.set(`bench.${key}`, state[key]);
    paint();
    restart();
  });
};

$('play').addEventListener('click', () => {
  state.playing = !state.playing;
  $('play').textContent = state.playing ? 'Pause' : 'Play';
  $('play').setAttribute('aria-pressed', String(state.playing));
});
const SPEEDS = [1, 2, 4, 0.25, 0.5];
$('speed').addEventListener('click', () => {
  state.speed = SPEEDS[(SPEEDS.indexOf(state.speed) + 1) % SPEEDS.length];
  $('speed').textContent = `Speed ${state.speed}×`;
});
$('restart').addEventListener('click', () => restart());
const feedAt = (fx: number): void => {
  for (const l of lanes) if (l.run) l.run.feed(fx);
};
$('feed').addEventListener('click', () => feedAt(0.3 + Math.random() * 0.4));
canvas.addEventListener('click', (e) => {
  const r = canvas.getBoundingClientRect();
  feedAt(Math.min(0.95, Math.max(0.05, (e.clientX - r.left) / r.width)));
});

// ------------------------------------------------------------ settings

const changed = (): Partial<Tune> => {
  const out: Partial<Tune> = {};
  for (const s of TUNE_SPECS) if (TUNE[s.key] !== TUNE_DEFAULTS[s.key]) out[s.key] = TUNE[s.key];
  return out;
};
const report = (): void => {
  const c = changed();
  const n = Object.keys(c).length;
  $('count').textContent = `${n} changed`;
  ($('out') as HTMLTextAreaElement).value = n ? JSON.stringify(c, null, 2) : '';
  store.set('bench.tune.v1', c);
};
const groups = [...new Set(TUNE_SPECS.map((s) => s.group))];
const fmt = (v: number, step: number): string => {
  const dec = Math.max(0, Math.min(6, Math.ceil(-Math.log10(step))));
  return v.toFixed(dec);
};
const renderParams = (): void => {
  $('params').innerHTML = groups
    .map(
      (gname, gi) => `<details ${gi === 0 ? 'open' : ''}><summary>${gname}</summary>${TUNE_SPECS.filter((s) => s.group === gname)
        .map(
          (s) => `<div class="p${TUNE[s.key] !== TUNE_DEFAULTS[s.key] ? ' ch' : ''}" data-k="${s.key}">
  <label for="r-${s.key}">${s.label} <span class="note">(default ${fmt(TUNE_DEFAULTS[s.key], s.step)})</span></label>
  <input type="range" id="r-${s.key}" min="${s.min}" max="${s.max}" step="${s.step}" value="${TUNE[s.key]}">
  <input type="number" min="${s.min}" max="${s.max}" step="${s.step}" value="${fmt(TUNE[s.key], s.step)}" aria-label="${s.label}">
  <button data-reset title="Back to the default" aria-label="Reset ${s.label}">↺</button>
</div>`,
        )
        .join('')}</details>`,
    )
    .join('');
};
const setParam = (row: HTMLElement, v: number): void => {
  const k = row.dataset.k as keyof Tune;
  const spec = TUNE_SPECS.find((s) => s.key === k)!;
  if (!Number.isFinite(v)) return;
  TUNE[k] = v;
  (row.querySelector('input[type=range]') as HTMLInputElement).value = String(v);
  (row.querySelector('input[type=number]') as HTMLInputElement).value = fmt(v, spec.step);
  row.classList.toggle('ch', v !== TUNE_DEFAULTS[k]);
  report();
};
$('params').addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  const row = t.closest('.p') as HTMLElement | null;
  if (row && t.tagName === 'INPUT') setParam(row, Number(t.value));
});
$('params').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button[data-reset]');
  const row = b?.closest('.p') as HTMLElement | null;
  if (row) setParam(row, TUNE_DEFAULTS[row.dataset.k as keyof Tune]);
});
$('resetAll').addEventListener('click', () => {
  Object.assign(TUNE, TUNE_DEFAULTS);
  renderParams();
  report();
});
$('copy').addEventListener('click', async () => {
  const ta = $('out') as HTMLTextAreaElement;
  const text = ta.value || '{}';
  try {
    await navigator.clipboard.writeText(text);
    $('copy').textContent = 'Copied';
  } catch {
    ta.focus();
    ta.select();
    $('copy').textContent = 'Selected: copy it';
  }
  setTimeout(() => ($('copy').textContent = 'Copy changes'), 1800);
});

// ------------------------------------------------------------ the loop

const STEP = 1 / 60;
let acc = 0;
let last = 0;
let readAt = 0;
const frame = (t: number): void => {
  if (last && state.playing) {
    acc += Math.min(0.1, (t - last) / 1000) * state.speed;
    let n = 0;
    while (acc >= STEP && n < 16) {
      // A version switched off swims on unseen, so it is in step with the rest when switched back on.
      for (const l of lanes) {
        if (!l.run) continue;
        try {
          l.run.step(STEP);
        } catch (e) {
          l.error = String((e as Error).message ?? e);
          l.run = null;
        }
      }
      acc -= STEP;
      n++;
    }
  }
  last = t;
  draw();
  if (t - readAt > 250) {
    readAt = t;
    readouts();
  }
  requestAnimationFrame(frame);
};

group('stages', STAGES, 'stage');
group('shapes', SHAPES, 'shape');
renderVersions();
renderParams();
report();
restart();
requestAnimationFrame(frame);

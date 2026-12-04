/**
 * Boots the tank: loads or creates the world, catches up on the time that
 * passed while the owner was away, and runs the frame loop that ties the
 * world, the fish, the scene, the mini-games and the controls together.
 */
import { clamp01, dist } from './util/math';
import { Raster } from './render/raster';
import { blitToImageData, cssColor, paletteFor } from './render/palette';
import type { Palette } from './render/palette';
import { hungerOf, tankTier } from './world/biology';
import { loadOrCreate, save, wipe } from './world/save';
import type { WorldState } from './world/types';
import {
  advance,
  buy,
  createWorld,
  dirtOf,
  dropFood,
  effectiveStress,
  eventsSince,
  freshSeed,
  killFish,
  nameFish,
  nightness,
  recordGame,
  recordTap,
  trimPlant,
  vacuumGravel,
  waterChange,
  wipeGlass,
} from './world/world';
import { TankScene } from './tank/scene';
import { fromX, makeGeom, toX } from './tank/geom';
import type { TankGeom } from './tank/geom';
import { Creature } from './creature/creature';
import type { PointerView } from './creature/brain';
import { Hud } from './ui/hud';
import type { HudCommand } from './ui/hud';
import { Sheet } from './ui/sheet';
import { FlagStore, takeSnapshot } from './dev/flags';
import { buildReport, reportToText } from './dev/report';
import type { DevReport } from './dev/report';
import { buildLabel } from './dev/build';
import { GAMES } from './games/registry';
import type { MiniGame } from './games/types';

const SPEED_KEY = 'sapitank.dev.speed';

/** Local storage, or an in-memory stand-in where the browser refuses it (private modes, sandboxed frames). */
const openStorage = (): Storage => {
  try {
    const s = window.localStorage;
    s.setItem('sapitank.probe', '1');
    s.removeItem('sapitank.probe');
    return s;
  } catch {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, String(v)),
      removeItem: (k: string) => void m.delete(k),
      clear: () => m.clear(),
      key: (i: number) => [...m.keys()][i] ?? null,
      get length() {
        return m.size;
      },
    };
  }
};
const storage = openStorage();

const canvas = document.getElementById('screen') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const tankCanvas = document.createElement('canvas');
const tankCtx = tankCanvas.getContext('2d')!;
const uiCanvas = document.createElement('canvas');
const uiCtx = uiCanvas.getContext('2d')!;

const loaded = loadOrCreate(storage);
let world: WorldState = loaded.state;
const scene = new TankScene();
let creature = new Creature();
const tankRaster = new Raster(1, 1);
const uiRaster = new Raster(1, 1);
let tankImage = tankCtx.createImageData(1, 1);
let uiImage = uiCtx.createImageData(1, 1);
let geom: TankGeom = makeGeom(1, 1);
let tankScale = 1;
let uiScale = 3;
let safeTop = 0;
let safeBottom = 0;
let speed = Number(storage.getItem(SPEED_KEY) || '1') || 1;
let game: MiniGame | null = null;
let lastSeq = world.eventSeq;
let fps = 60;
let pendingArrival: number | null = loaded.fresh ? null : loaded.awaySeconds / 3600;
let hiddenAt: number | null = null;
let namePromptOpen = false;
let saveTimer = 5;
let cssTimer = 0;
let palette: Palette = paletteFor(0, 0, 0);
let geomKey = '';
/** Heights in UI pixels of the toolbar and the status bar, which the tank keeps clear. */
const TOOLBAR_UI_HEIGHT = 27;
const STATUS_UI_HEIGHT = 18;

const hud = new Hud(handleCommand);
const sheet = new Sheet();
const flags = new FlagStore(storage);
const QUICK_FLAG_KEY = 'sapitank.dev.quickflag';
let quickFlag = storage.getItem(QUICK_FLAG_KEY) !== 'off';
/** The recent window for behaviour statistics in the report. */
const REPORT_WINDOW_S = 600;

const makeReport = (): DevReport =>
  buildReport({
    world,
    brain: creature.body ? creature.brain : null,
    body: creature.body,
    telemetry: creature.body ? creature.telemetry : null,
    flags: flags.list,
    build: buildLabel(),
    realNow: Date.now(),
    speed,
    fps,
    windowSec: REPORT_WINDOW_S,
  });

/** Captures what the fish is doing now and asks the tester what they noticed. */
function flagMoment(): void {
  const snap = takeSnapshot(world, creature.body ? creature.brain : null, creature.body, { w: geom.w, h: geom.h }, speed, !!game);
  const flag = flags.add(snap, world.simTime, Date.now());
  hud.toast(`FLAG #${flag.id} KEPT: ${snap.behaviour.toUpperCase()}.`);
  sheet.open({
    title: `Flag #${flag.id}: what did you notice?`,
    input: { placeholder: 'Optional note, for example: it swam in the same circle three times' },
    primary: {
      label: 'Save note',
      onClick: (value, sh) => {
        flags.setNote(flag.id, value);
        sh.close();
        hud.toast(value.trim() ? `NOTE SAVED ON FLAG #${flag.id}.` : `FLAG #${flag.id} SAVED WITHOUT A NOTE.`);
      },
    },
    secondary: { label: 'Skip', onClick: (sh) => sh.close() },
    hint: 'The fish was ' + snap.behaviour + (snap.recent.length ? ', after ' + snap.recent.slice(-3).join(', ') : '') + '.',
  });
}

function exportReport(): void {
  const text = reportToText(makeReport(), flags.list);
  sheet.open({
    title: 'Developer report',
    text,
    primary: {
      label: 'Copy',
      onClick: async (_value, sh) => {
        const ok = await sh.copyText();
        sh.hint(ok ? 'Copied. Paste it into the chat with your feedback.' : 'Copy was blocked here: the text is selected, so copy it by hand.');
      },
    },
    secondary: { label: 'Close', onClick: (sh) => sh.close() },
    hint: `${text.split('\n').length} lines. Paste it into the chat with your feedback.`,
  });
}

/** What the owner notices on returning: the tank's state, described without numbers. */
function noticeLines(s: WorldState): string[] {
  const lines: string[] = [];
  const fish = s.fish;
  const name = fish?.name ? fish.name.toUpperCase() : 'YOUR FISH';
  if (fish?.alive) {
    if (hungerOf(fish, s.ledger) > 0.6) lines.push(`${name} LOOKS HUNGRY.`);
    if (fish.health < 0.6) lines.push(`${name} LOOKS WEAK.`);
    else if (effectiveStress(fish) > 0.5) lines.push(`${name} SEEMS ON EDGE.`);
  }
  if (s.water.ammonia > 0.25 || s.water.nitrite > 0.5 || s.water.nitrate > 40) lines.push('THE WATER NEEDS CHANGING.');
  if (s.water.algae > 0.3) lines.push('ALGAE IS CREEPING OVER THE GLASS.');
  if (s.pellets.some((p) => p.settledAt !== null)) lines.push('UNEATEN FOOD LIES ON THE GRAVEL.');
  return lines;
}

if (loaded.fresh) {
  hud.toast('AN EGG RESTS ON THE GRAVEL. IT HATCHES IN TWO DAYS.', 9);
  hud.toast('OPEN DEV TO SPEED UP TIME WHILE TESTING.', 9);
} else if (loaded.awaySeconds > 600) {
  hud.away = { seconds: loaded.awaySeconds, events: [...loaded.awayEvents.map((e) => e.text), ...noticeLines(world)] };
  hud.panel = 'away';
}

// ------------------------------------------------------------ layout

const probe = document.createElement('div');
probe.style.cssText =
  'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
document.body.appendChild(probe);

const resize = (): void => {
  const dpr = window.devicePixelRatio || 1;
  const cw = Math.max(1, Math.floor(window.innerWidth * dpr));
  const ch = Math.max(1, Math.floor(window.innerHeight * dpr));
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  uiScale = Math.max(1, Math.round(3.2 * dpr));
  while (uiScale > 1 && cw / uiScale < 124) uiScale -= 1;
  const uw = Math.ceil(cw / uiScale);
  const uh = Math.ceil(ch / uiScale);
  if (uw !== uiRaster.w || uh !== uiRaster.h) {
    uiRaster.resize(uw, uh);
    uiCanvas.width = uw;
    uiCanvas.height = uh;
    uiImage = uiCtx.createImageData(uw, uh);
  }
  const cs = getComputedStyle(probe);
  safeTop = Math.ceil(((parseFloat(cs.paddingTop) || 0) * dpr) / uiScale);
  safeBottom = Math.ceil(((parseFloat(cs.paddingBottom) || 0) * dpr) / uiScale);

  tankScale = Math.max(1, Math.round(Math.min(cw, ch) / tankTier(world).short));
  const tw = Math.ceil(cw / tankScale);
  const th = Math.ceil(ch / tankScale);
  // The toolbar is 22 UI pixels tall with a margin; the gravel starts above it.
  const reserve = Math.ceil(((TOOLBAR_UI_HEIGHT + safeBottom) * uiScale) / tankScale);
  const reserveTop = Math.ceil(((STATUS_UI_HEIGHT + safeTop) * uiScale) / tankScale);
  const key = `${tw}x${th}:${reserve}:${reserveTop}`;
  if (key !== geomKey) {
    geomKey = key;
    tankRaster.resize(tw, th);
    tankCanvas.width = tw;
    tankCanvas.height = th;
    tankImage = tankCtx.createImageData(tw, th);
    geom = makeGeom(tw, th, reserve, reserveTop);
  }
};

// ------------------------------------------------------------ input

const pointer = {
  x: 0,
  y: 0,
  down: false,
  dragging: false,
  ui: false,
  inside: false,
  touch: false,
  startX: 0,
  startY: 0,
  startT: 0,
  lastMove: 0,
};

const toTank = (e: PointerEvent) => {
  const dpr = window.devicePixelRatio || 1;
  return { x: (e.clientX * dpr) / tankScale, y: (e.clientY * dpr) / tankScale };
};
const toUi = (e: PointerEvent) => {
  const dpr = window.devicePixelRatio || 1;
  return { x: Math.floor((e.clientX * dpr) / uiScale), y: Math.floor((e.clientY * dpr) / uiScale) };
};

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  const t = toTank(e);
  const u = toUi(e);
  Object.assign(pointer, {
    x: t.x,
    y: t.y,
    startX: t.x,
    startY: t.y,
    startT: performance.now(),
    lastMove: performance.now(),
    down: true,
    dragging: false,
    inside: true,
    touch: e.pointerType !== 'mouse',
  });
  pointer.ui = hud.pointerDown(u.x, u.y);
});

canvas.addEventListener('pointermove', (e) => {
  const t = toTank(e);
  pointer.x = t.x;
  pointer.y = t.y;
  pointer.inside = true;
  pointer.lastMove = performance.now();
  if (pointer.down && dist(t.x, t.y, pointer.startX, pointer.startY) > 4) pointer.dragging = true;
});

const release = (e: PointerEvent, cancelled: boolean): void => {
  const t = toTank(e);
  const quick = performance.now() - pointer.startT < 450;
  if (!cancelled && pointer.down && !pointer.ui && !pointer.dragging && quick) tankTap(t.x, t.y);
  pointer.down = false;
  pointer.dragging = false;
  if (pointer.touch) pointer.inside = false;
};
canvas.addEventListener('pointerup', (e) => release(e, false));
canvas.addEventListener('pointercancel', (e) => release(e, true));
canvas.addEventListener('pointerleave', () => {
  if (!pointer.down) pointer.inside = false;
});

const pointerView = (): PointerView | null =>
  pointer.inside && (!pointer.touch || pointer.down)
    ? {
        x: pointer.x,
        y: pointer.y,
        down: pointer.down && !pointer.ui,
        dragging: pointer.dragging && !pointer.ui,
        idleFor: (performance.now() - pointer.lastMove) / 1000,
      }
    : null;

function tankTap(x: number, y: number): void {
  if (game) {
    game.tap(x, y);
    return;
  }
  if (hud.feedMode) {
    if (!world.fish?.alive) hud.toast(world.egg ? 'THE EGG DOES NOT EAT. THE FOOD WILL ROT.' : 'THERE IS NO FISH TO FEED.');
    const msg = dropFood(world, fromX(geom, x));
    scene.ripple(x);
    hud.feedModeUntil = hudTime() + 8;
    if (msg) hud.toast(msg);
    return;
  }
  if (hud.placing) {
    const res = buy(world, hud.placing, fromX(geom, x));
    hud.toast(res.text);
    hud.placing = null;
    return;
  }
  if (hud.trimMode) {
    let best: { id: number; d: number } | null = null;
    for (const p of world.plants) {
      const d = Math.abs(toX(geom, p.fx) - x);
      if (d < 9 && (!best || d < best.d)) best = { id: p.id, d };
    }
    hud.toast(best ? trimPlant(world, best.id) ?? 'TRIMMED.' : 'THERE IS NO PLANT THERE.');
    return;
  }
  scene.tap(x, y);
  const reaction = creature.tap({ x, y }, world, geom, scene, pointerView());
  if (reaction) recordTap(world, reaction === 'startled');
}

let hudClock = 0;
const hudTime = (): number => hudClock;

// ------------------------------------------------------------ commands

function handleCommand(c: HudCommand): void {
  switch (c.kind) {
    case 'feed-mode':
      return;
    case 'water':
      hud.toast(waterChange(world));
      for (let i = 0; i < 6; i++) scene.ripple(Math.random() * geom.w);
      return;
    case 'vacuum':
      hud.toast(vacuumGravel(world));
      return;
    case 'wipe':
      hud.toast(wipeGlass(world));
      return;
    case 'trim-mode':
      return;
    case 'start-game': {
      const info = GAMES.find((g) => g.id === c.id);
      if (!info?.available || !world.fish?.alive) return;
      hud.clearModes();
      hud.panel = 'none';
      game = info.create(geom, world.fish.traits.playfulness);
      return;
    }
    case 'buy': {
      const res = buy(world, c.id);
      hud.toast(res.text);
      return;
    }
    case 'speed':
      speed = c.value;
      storage.setItem(SPEED_KEY, String(speed));
      return;
    case 'dev':
      devAction(c.action);
      return;
  }
}

function devAction(action: string): void {
  const fish = world.fish;
  switch (action) {
    case 'hatch':
      if (world.egg) world.egg.progress = 1;
      break;
    case 'grow':
      if (fish?.alive) fish.growth += 5;
      break;
    case 'kill':
      killFish(world);
      break;
    case 'autocare':
      world.debug.autoCare = world.debug.autoCare ? null : { feed: true, waterChangeEveryDays: 7 };
      hud.toast(world.debug.autoCare ? 'AUTO CARE FEEDS AT 08 AND 19, AND CHANGES WATER WEEKLY.' : 'AUTO CARE OFF.');
      break;
    case 'enrich':
      world.debug.enrichmentOverride = world.debug.enrichmentOverride === null ? 0.8 : null;
      break;
    case 'dirty':
      world.water.ammonia += 0.6;
      world.water.nitrate += 40;
      world.water.algae = Math.max(world.water.algae, 0.5);
      world.water.detritus += 3;
      break;
    case 'reset':
      wipe(storage);
      world = createWorld(freshSeed(), Date.now(), -new Date().getTimezoneOffset());
      creature = new Creature();
      game = null;
      lastSeq = world.eventSeq;
      hud.panel = 'none';
      hud.toast('A NEW TANK. AN EGG RESTS ON THE GRAVEL.');
      break;
    case 'flag':
      flagMoment();
      break;
    case 'export':
      exportReport();
      break;
    case 'clear-flags':
      flags.clear();
      hud.toast('ALL FLAGS CLEARED.');
      break;
    case 'reset-telemetry':
      creature.telemetry.reset(creature.time);
      hud.toast('THE BEHAVIOUR RECORD STARTS AGAIN NOW.');
      break;
    case 'quick-flag':
      quickFlag = !quickFlag;
      storage.setItem(QUICK_FLAG_KEY, quickFlag ? 'on' : 'off');
      break;
  }
}

// Keyboard shortcuts for testers on a computer: F flags, R opens the report, E exports, arrows change section.
window.addEventListener('keydown', (e) => {
  if (sheet.isOpen || namePromptOpen || e.metaKey || e.ctrlKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === 'f') flagMoment();
  else if (key === 'r') hud.panel === 'report' ? (hud.panel = 'none') : hud.openReport();
  else if (key === 'e') exportReport();
  else if (hud.panel === 'report' && (key === 'arrowright' || key === 'arrowleft')) hud.stepSection(key === 'arrowright' ? 1 : -1);
  else return;
  e.preventDefault();
});

function finishGame(): void {
  if (!game) return;
  const result = game.result();
  const pearls = recordGame(world, result.score);
  hud.result = { ...result, pearls };
  hud.panel = 'result';
  game = null;
}

// ------------------------------------------------------------ naming

const promptEl = document.getElementById('name-prompt') as HTMLDivElement;
const promptForm = promptEl.querySelector('form') as HTMLFormElement;
const promptInput = promptEl.querySelector('input') as HTMLInputElement;
const promptLabel = promptEl.querySelector('label') as HTMLLabelElement;

const openNamePrompt = (): void => {
  namePromptOpen = true;
  const parent = world.fish?.genes.parentName;
  promptLabel.textContent = parent ? `${parent}'s egg hatched. Name the new fish:` : 'Your egg hatched. Name your fish:';
  promptEl.classList.add('open');
  promptInput.value = '';
  setTimeout(() => promptInput.focus(), 50);
};

promptForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const v = promptInput.value.trim();
  if (!v) return;
  nameFish(world, v);
  promptEl.classList.remove('open');
  namePromptOpen = false;
  save(storage, world);
});

// ------------------------------------------------------------ lifecycle

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now();
    save(storage, world);
    return;
  }
  if (hiddenAt === null) return;
  const away = (Date.now() - hiddenAt) / 1000;
  hiddenAt = null;
  if (away < 2) return;
  const seq = world.eventSeq;
  advance(world, away, { ownerPresent: false });
  if (away > 600) {
    hud.away = { seconds: away, events: [...eventsSince(world, seq).map((e) => e.text), ...noticeLines(world)] };
    hud.panel = 'away';
    lastSeq = world.eventSeq;
  }
  if (away > 120) pendingArrival = away / 3600;
});
window.addEventListener('pagehide', () => save(storage, world));

// ------------------------------------------------------------ frame loop

let lastFrame = performance.now();

const frame = (now: number): void => {
  const dt = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  hudClock += dt;
  if (dt > 0) fps = fps * 0.95 + (1 / dt) * 0.05;
  resize();

  const visible = document.visibilityState === 'visible';
  advance(world, dt * speed, { ownerPresent: visible });
  for (const e of eventsSince(world, lastSeq)) {
    lastSeq = e.seq;
    hud.toast(e.text);
  }

  creature.sync(world, geom, scene);
  if (pendingArrival !== null && creature.body && world.fish?.alive) {
    creature.brain.onOwnerArrive(pendingArrival, world.fish.bond);
    pendingArrival = null;
  }
  if (world.fish?.alive && !world.fish.name && !namePromptOpen) openNamePrompt();

  if (game) {
    game.update(dt, geom);
    if (game.over) finishGame();
  }
  const pv = pointerView();
  const out = creature.update(dt, world, geom, scene, pv, game ? game.targets() : null);
  if (game) for (const id of out.pops) game.fishPop(id);
  scene.update(dt, world, geom);

  scene.drawBack(tankRaster, world, geom);
  creature.draw(tankRaster, world, pv ? { x: pv.x, y: pv.y } : null);
  scene.drawFront(tankRaster, world, geom);
  if (game) game.draw(tankRaster, geom);

  const murk = clamp01(dirtOf(world) * 1.4 - 0.2);
  const ailing = world.fish?.alive ? clamp01((0.7 - world.fish.health) / 0.7) : 0;
  palette = paletteFor(nightness(world), murk, ailing);
  blitToImageData(tankRaster, tankImage, palette);
  tankCtx.putImageData(tankImage, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tankCanvas, 0, 0, tankRaster.w * tankScale, tankRaster.h * tankScale);

  hud.draw(
    uiRaster,
    {
      world,
      brain: creature.body ? creature.brain : null,
      body: creature.body,
      speed,
      fps,
      game,
      safeTop,
      safeBottom,
      report: makeReport,
      flagCount: flags.list.length,
      quickFlag,
    },
    dt,
  );
  blitToImageData(uiRaster, uiImage, palette);
  uiCtx.putImageData(uiImage, 0, 0);
  ctx.drawImage(uiCanvas, 0, 0, uiRaster.w * uiScale, uiRaster.h * uiScale);

  cssTimer -= dt;
  if (cssTimer <= 0) {
    cssTimer = 0.5;
    const root = document.documentElement.style;
    root.setProperty('--ink', cssColor(palette.ink));
    root.setProperty('--paper', cssColor(palette.paper));
    document.body.style.background = cssColor(palette.paper);
  }
  saveTimer -= dt;
  if (saveTimer <= 0) {
    saveTimer = 5;
    save(storage, world);
  }
  requestAnimationFrame(frame);
};

requestAnimationFrame(frame);

// A handle for automated checks and debugging from the console.
if (import.meta.env.DEV || location.search.includes('debug')) {
  (window as unknown as { sapitank: unknown }).sapitank = {
    get world() {
      return world;
    },
    get brain() {
      return creature.brain;
    },
    get body() {
      return creature.body;
    },
    command: handleCommand,
    setSpeed: (v: number) => (speed = v),
    hatch: () => devAction('hatch'),
    grow: (n: number) => {
      if (world.fish) world.fish.growth += n;
    },
    advance: (seconds: number) => advance(world, seconds, { ownerPresent: true }),
    feed: (fx: number) => dropFood(world, fx),
    tap: (x: number, y: number) => tankTap(x, y),
    report: () => makeReport(),
    reportText: () => reportToText(makeReport(), flags.list),
    flag: () => flagMoment(),
    openReport: (section?: number, page?: number) => hud.openReport(section, page),
    get telemetry() {
      return creature.telemetry;
    },
  };
}

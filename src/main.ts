/**
 * Boots the tank: loads or creates the world, catches up on the time that
 * passed while the owner was away, and runs the frame loop that ties the
 * world, the fish, the scene, the mini-games and the controls together.
 */
import { clamp, clamp01, dist } from './util/math';
import { CLEAR, INK, PAPER, Raster } from './render/raster';
import { blitToImageData, cssColor, paletteFor } from './render/palette';
import type { Palette } from './render/palette';
import { hungerOf, lengthFor, tankTier } from './world/biology';
import { SAVE_KEY, loadOrCreate, save, wipe } from './world/save';
import { SANDBOX, sandboxWorld } from './world/sandbox';
import { ServerStorage } from './site/serverStorage';
import type { ServerBoot } from './site/serverStorage';
import type { Decor, WorldState } from './world/types';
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
  logDev,
  nameFish,
  nightness,
  placeStored,
  wishHasHole,
  adjustDecor,
  decorLayer,
  itemLabel,
  recordGame,
  recordTap,
  removeDecor,
  removePlant,
  trimPlant,
  vacuumGravel,
  waterChange,
  wipeGlass,
} from './world/world';
import { TankScene } from './tank/scene';
import { floorAt, fromX, fromXAt, makeGeom, scaleAt, toX, toXAt } from './tank/geom';
import { SIZE_MIN, openingNeed, rockShape, wishShape } from './tank/shapes';
import { CoralSides, drawCoralArt, frontStands, sliceNear } from './tank/coral';
import { CORAL_TYPES, isCoralType } from './art/coral';
import { CORAL_STAGE_DAYS } from './world/coral';
import type { TankGeom } from './tank/geom';
import { Creature } from './creature/creature';
import type { PointerView } from './creature/brain';
import { Hud } from './ui/hud';
import type { DecorEdit, EditAction, HudCommand } from './ui/hud';
import { Sheet } from './ui/sheet';
import { FLAG_TAGS, FlagStore, describeBehaviour, takeSnapshot } from './dev/flags';
import { buildReport, reportToShortText, reportToText } from './dev/report';
import { Forecast } from './dev/forecast';
import { MindLink } from './mind/link';
import type { ClaudeRuntime } from './mind/link';
import { stubSample } from './mind/stub';
import type { WishAsk } from './mind/wish';
import type { TeachAsk } from './mind/teach';
import {
  WISH_LIMIT,
  CORAL_OFFER,
  answerAgain,
  buyWish,
  devCoral,
  forgetWish,
  knownAnswer,
  maskKey,
  recordNoJudgement,
  recordWish,
  touchWish,
  wantOffer,
  wishFacts,
  wishesClosedReason,
  wishesOpen,
} from './world/wishes';
import type { WishResult } from './world/wishes';
import type { WishKind } from './world/types';
import type { DevReport } from './dev/report';
import { buildLabel } from './dev/build';
import { TAUGHT_LIMIT, answerTeachAgain, knownTeachNo, recordTaughtGame, recordTeachAnswer, recordTeachDeclined } from './world/teach';
import type { TeachAnswer } from './world/teach';
import { GAMES } from './games/registry';
import type { MiniGame } from './games/types';
import { sound } from './audio/sound';
import { SoundFeed } from './audio/feed';
import { SmartHost } from './smart/host';
import { ToyPlay, treatSpot } from './games/toys';
import {
  NAME_MAX,
  SUGGESTED_NAME,
  TREATS_PER_LESSON,
  endLesson,
  forgetTaughtGame,
  lessonLines,
  lookThing,
  makeTaughtGame,
  noteLessonEvent,
  partsKey,
  playable,
  rewardHint,
  rewardLesson,
  roleHint,
  startLesson,
  tickLesson,
} from './world/teach';
import type { Lesson } from './world/teach';
import type { GameParts } from './world/types';
import { BottleTalk } from './mind/bottleTalk';
import { BottleSheet } from './ui/bottleSheet';
import { BOTTLE_Z, bottleHit, drawBottleOver } from './tank/bottle';
import { bottleOf, maskBottle, moveBottle } from './world/bottle';
import { bottleHooks } from './dev/bottleDebug';
import { native } from './site/native';
import { startSignals } from './site/signals';

const SPEED_KEY = 'sapitank.dev.speed';

/** On the site, what the server handed the page: the owner's tank and whether they are a tester. */
const server = (window as unknown as { __SAPITANK_SERVER__?: ServerBoot }).__SAPITANK_SERVER__ ?? null;
/** The developer tools show in the standalone tank and, on the site, only to testers. */
const devTools = !server || server.tester;
/** The tank on the server, local storage, or an in-memory stand-in where the browser refuses it (private modes, sandboxed frames). */
let storageMode = (server ? 'server' : 'local') as 'server' | 'local' | 'memory';
/** Whether a write to storage failed in this page, and whether the owner has been told. */
const saveTrouble = { failed: false, told: false };
/**
 * Local storage whose writes never throw: a full store loses the write, not
 * the page, so the tank keeps running and the owner is told once.
 */
const guarded = (s: Storage): Storage => ({
  getItem: (k: string) => s.getItem(k),
  setItem: (k: string, v: string) => {
    try {
      s.setItem(k, v);
    } catch {
      saveTrouble.failed = true;
    }
  },
  removeItem: (k: string) => s.removeItem(k),
  clear: () => s.clear(),
  key: (i: number) => s.key(i),
  get length() {
    return s.length;
  },
});
const openStorage = (): Storage => {
  try {
    const s = window.localStorage;
    s.setItem('sapitank.probe', '1');
    s.removeItem('sapitank.probe');
    return guarded(s);
  } catch {
    storageMode = 'memory';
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
/** What the server said about saving, told once each. */
const serverSaid = new Set<string>();
function serverTrouble(why: 'stale' | 'signed_out' | 'unreachable' | 'too_large'): void {
  if (serverSaid.has(why)) return;
  serverSaid.add(why);
  if (why === 'stale') {
    hud.toast('THIS TANK WAS SAVED FROM ANOTHER WINDOW. LOADING THE NEWER ONE.', 4);
    setTimeout(() => location.reload(), 2500);
  } else if (why === 'signed_out') location.href = '/?signin=1';
  else if (why === 'unreachable') hud.toast('THE TANK CANNOT REACH THE SERVER. IT KEEPS TRYING; KEEP THIS PAGE OPEN.', 8);
  else hud.toast('THE TANK HAS GROWN TOO LARGE TO SAVE. EXPORT THE REPORT AND TELL US.', 10);
}
const storage: Storage = server
  ? new ServerStorage({
      boot: server,
      worldKey: SAVE_KEY,
      local: openStorage(),
      fetch: (...a) => fetch(...a),
      now: () => Date.now(),
      hidden: () => document.visibilityState === 'hidden',
      onStale: () => serverTrouble('stale'),
      onSignedOut: () => serverTrouble('signed_out'),
      onTrouble: (why) => serverTrouble(why),
    })
  : openStorage();
if (server && storageMode === 'memory') storageMode = 'server';

const canvas = document.getElementById('screen') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const tankCanvas = document.createElement('canvas');
const tankCtx = tankCanvas.getContext('2d')!;
const uiCanvas = document.createElement('canvas');
const uiCtx = uiCanvas.getContext('2d')!;

const tzNow = (): number => -new Date().getTimezoneOffset();
/** The sandbox begins with a grown fish whose mind is awake; the tank otherwise begins with an egg. */
const loaded = SANDBOX ? loadOrCreate(storage, Date.now(), (t) => sandboxWorld(20261205, t, tzNow())) : loadOrCreate(storage);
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
let speed = devTools ? Number(storage.getItem(SPEED_KEY) || '1') || 1 : 1;
let game: MiniGame | null = null;
/** The lesson under way, with the toy in `game`; it lives with the page, not the save. */
let lesson: Lesson | null = null;
/** When the taught game under way began, by the HUD's clock, so its role is told for the first seconds. */
let toyStartedAt = 0;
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
// Sound starts at the owner's first tap or click, and stops while the page is hidden.
sound.attach();
const soundFeed = new SoundFeed();
/** Smart things in the tank, such as a radio tuned to a station or a TV showing stills. */
const smart = new SmartHost(sheet, (text) => hud.toast(text));
const flags = new FlagStore(storage);
const QUICK_FLAG_KEY = 'sapitank.dev.quickflag';
let quickFlag = storage.getItem(QUICK_FLAG_KEY) !== 'off';
/** The recent window for behaviour statistics in the report. */
const REPORT_WINDOW_S = 600;

const forecast = new Forecast();
const mindParam = new URLSearchParams(location.search).get('mind');
/**
 * Who judges wishes: Claude in the artifact viewer; on a developer's own
 * computer (or with ?mind=stub) a stand-in; ?mind=none shows asking switched off.
 */
const mind = new MindLink(
  mindParam === 'none' ? undefined : (window as unknown as { claude?: ClaudeRuntime }).claude,
  !server && mindParam !== 'none' && (import.meta.env.DEV || mindParam === 'stub') ? stubSample : null,
);
/** A rest after Claude said it had been asked too much, kept across reloads so a reload asks nothing meanwhile. */
const REST_KEY = 'sapitank.mind.rest';
try {
  const rest = JSON.parse(storage.getItem(REST_KEY) ?? 'null') as { until?: unknown; usage?: unknown } | null;
  if (rest && typeof rest.until === 'number') mind.restFrom(rest.until, rest.usage === true, Date.now());
} catch {
  storage.removeItem(REST_KEY);
}
/** The message bottle: the fish's mind answers through the same link as wishes, and the sheet is where the owner writes and reads. */
const talk = new BottleTalk(mind);
const bottleSheet = new BottleSheet(sheet, (text, seconds) => hud.toast(text, seconds), () => world, talk, () => save(storage, world));
/** The question out to the mind, if any: what was offered, from which page, to which fish in which tank. */
let pendingAsk: { world: WorldState; bornAt: number; words: string; page: WishKind | null } | null = null;
/** A game described in words, out to the mind, if any: the words, and which fish in which tank. */
let pendingTeach: { world: WorldState; bornAt: number; words: string } | null = null;
/** Whether the fish is drawn behind the front layer, changed only where it overlaps nothing there. */
let drawAtBack = false;
/** Whether the fish is drawn behind the message bottle, for it swims deeper than the bottle stands. */
let behindBottle = false;
/** Which side of the fish each stand of a coral colony is drawn on, changed only clear of the stand. */
const coralSides = new CoralSides();
/** The fish drawn alone, so a coral stand it swims behind is drawn again over it and nothing else. */
const fishScratch = new Raster(1, 1);
/** How long the tester has watched the tank with nothing open over it, in real seconds. */
const watching = { total: 0, longest: 0, current: 0, lastBreak: null as string | null };
/** Real seconds spent at each time speed this session, and frame pacing over the last minute. */
const speedTime = new Map<number, number>();
const slowFrames: number[] = [];
let worstFrameMs = 0;
let worstFrameAt = 0;
const EXPORT_KEY = 'sapitank.dev.lastexport';

interface ExportMark {
  n: number;
  realMs: number;
  simTime: number;
  growth: number | null;
  health: number | null;
  bond: number | null;
  flags: number;
  tank: number;
  generation: number;
}

const readExportMark = (): ExportMark | null => {
  try {
    const raw = storage.getItem(EXPORT_KEY);
    return raw ? (JSON.parse(raw) as ExportMark) : null;
  } catch {
    return null;
  }
};

const deviceLine = (): string => {
  const dpr = window.devicePixelRatio || 1;
  const touch = window.matchMedia?.('(pointer: coarse)').matches ? 'TOUCH' : 'MOUSE';
  const framed = window.self !== window.top ? 'IN A FRAME' : 'TOP WINDOW';
  const portrait = window.innerHeight > window.innerWidth ? 'PORTRAIT' : 'LANDSCAPE';
  return `${window.innerWidth}X${window.innerHeight} CSS PX AT ${dpr}X, ${portrait}, ${touch}, ${framed} | TANK ${geom.w}X${geom.h} PX AT ${tankScale}X, WATER ${geom.right - geom.left}X${geom.gravelY - geom.surfaceY} | UI ${uiRaster.w}X${uiRaster.h} AT ${uiScale}X`;
};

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
    session: (() => {
      const mark = readExportMark();
      const total = [...speedTime.values()].reduce((a, b) => a + b, 0) || 1;
      return {
        storage: storageMode,
        watching: { ...watching },
        device: deviceLine(),
        frames: { slowPerMin: slowFrames.length, worstMs: worstFrameMs },
        speeds: [...speedTime.entries()].sort((a, b) => b[1] - a[1]).map(([v, t]) => ({ speed: v, share: t / total })),
        reportNo: (mark?.n ?? 0) + 1,
        since: mark && mark.tank === world.seed ? mark : null,
      };
    })(),
    forecast: forecast.runs.length
      ? { running: forecast.running, done: forecast.done, progress: forecast.progress, startedAtSim: forecast.startedAtSim, results: forecast.results }
      : null,
  });

/** Captures what the fish is doing now and asks the tester what they noticed. The tank pauses meanwhile. */
function flagMoment(): void {
  if (sheet.isOpen) return;
  const trail = creature.body ? creature.telemetry.trail(20) : [];
  // Positions are fractions of the water, the same frame the behaviour heat map uses.
  const water = { left: geom.left, top: geom.surfaceY, w: geom.right - geom.left, h: geom.gravelY - geom.surfaceY };
  const snap = takeSnapshot(world, creature.body ? creature.brain : null, creature.body, water, speed, !!game, trail);
  const report = makeReport();
  snap.alerts = report.sections
    .filter((sec) => sec.id !== 'summary')
    .flatMap((sec) => sec.lines.filter((l) => l.level === 'bad' || l.level === 'watch').map((l) => `${l.level === 'bad' ? '!!' : '!'} ${sec.title} ${l.label.trim()}${l.value ? ' ' + l.value : ''}`))
    .slice(0, 5);
  const flag = flags.add(snap, world.simTime, Date.now(), world.seed);
  hud.toast(`FLAG #${flag.id}: THE FISH WAS ${describeBehaviour(snap.behaviour).toUpperCase()}.`);
  const finish = (sh: Sheet, note: string, tag?: string) => {
    flags.setNote(flag.id, note);
    if (tag) flags.setTag(flag.id, tag);
    sh.close();
    const what = `${tag ? ' AS ' + tag : ''}${note.trim() ? ' WITH A NOTE' : ''}`;
    if (storageMode === 'memory') {
      // This page cannot save, so the flag lasts only as long as the page stays open.
      hud.toast(`FLAG #${flag.id} KEPT${what} UNTIL THIS PAGE CLOSES.`);
      if (flags.list.length === 1 || flags.list.length % 5 === 0) hud.toast('THIS PAGE CANNOT SAVE: EXPORT YOUR FLAGS BEFORE CLOSING IT.', 8);
    } else hud.toast(`FLAG #${flag.id} SAVED${what}.`);
  };
  sheet.open({
    title: `Flag #${flag.id}: what did you notice?`,
    input: { placeholder: 'What did you see? (optional)' },
    extraLabel: 'Or tap one word to save:',
    extra: FLAG_TAGS.map((tag) => ({ label: tag, onClick: (value: string, sh: Sheet) => finish(sh, value, tag) })),
    primary: { label: 'Save note', onClick: (value, sh) => finish(sh, value) },
    secondary: { label: 'Skip', onClick: (sh) => finish(sh, '') },
    hint:
      `The fish was ${describeBehaviour(snap.behaviour)}` +
      (snap.recent.length ? `; before that, ${snap.recent.slice(-3).map(describeBehaviour).join(', then ')}` : '') +
      '. The tank is paused.',
  });
}

/** What the mind may know when asked for a wish: what anyone watching could tell, in words. */
function wishAsk(words: string, page: WishKind | null): WishAsk {
  return {
    words,
    page,
    fish: wishFacts(world),
    owned: world.wishes.map((w) => w.name),
    wanted: world.want?.kind ?? null,
    ...(world.want?.what === 'coral' ? { wantedCoral: true } : {}),
  };
}

const WANT_WORDS: Record<WishKind, string> = { food: 'something to eat', decor: 'a place to hide in', game: 'something to play with', thing: 'something new' };

/** Why asking waits, after Claude said it had been asked too much. */
const restText = (usage: boolean, name: string): string =>
  usage ? 'CLAUDE CAN ANSWER AGAIN WHEN YOUR USAGE LIMIT RESETS.' : `${name} HAS HAD ENOUGH QUESTIONS FOR NOW. ASK AGAIN IN A MINUTE.`;

/**
 * The owner offers the fish something. The sheet closes as soon as the owner
 * offers; the fish shows its answer with its body when the mind has judged.
 * When the fish has been showing that it wants something, the sheet says so,
 * and an empty offer offers that kind of thing, unless the fish has it already.
 */
function askWish(page: WishKind | null): void {
  if (sheet.isOpen) return;
  const name = world.fish?.name ? world.fish.name.toUpperCase() : 'YOUR FISH';
  // Asking shows only once Claude can answer in this view; until then the "?" pages offer nothing to ask with.
  if (mind.gate !== 'open') {
    if (mind.gate === 'off') hud.toast('ASKING IS OFF IN THIS VIEW.', 5);
    return;
  }
  if (!wishesOpen(world)) return hud.toast(wishesClosedReason(world), 6);
  if (pendingAsk || pendingTeach) return hud.toast(`${name} IS STILL THINKING ABOUT THE LAST THING.`, 5);
  if (world.wishes.length >= WISH_LIMIT) return hud.toast('THE "?" PAGES ARE FULL. FORGET SOMETHING ON THEM FIRST.', 6);
  const rest = mind.restingAt(Date.now());
  if (rest) return hud.toast(restText(rest.usage, name), 6);
  const want = world.want && (page === null || page === world.want.kind) ? world.want.kind : null;
  const fallback = want ? wantOffer(world, want) : null;
  const fishName = world.fish?.name || 'your fish';
  const example: Record<WishKind, string> = { food: 'a hot dog', decor: 'a pirate skull to live in', game: 'a ball', thing: 'a television' };
  const coral = want === 'decor' && world.want?.what === 'coral';
  sheet.open({
    title: want ? `${fishName} seems to want ${coral ? 'a coral to shelter in' : WANT_WORDS[want]}` : `Ask ${fishName} if it would like something`,
    input: { placeholder: `For example: ${coral ? 'a staghorn coral' : example[want ?? page ?? 'thing']}${fallback ? ', or leave it empty' : ''}` },
    primary: {
      label: 'Offer',
      onClick: (value, sh) => {
        const words = value.trim() || (fallback ?? '');
        if (words.length < 2) {
          sh.hint('Type what you would like to offer.');
          return;
        }
        sh.close();
        void offerWish(words, page ?? want);
      },
    },
    secondary: { label: 'Cancel', onClick: (sh) => sh.close() },
    hint: `${fishName} cannot talk. If it wants the thing, it will show you.`,
  });
}

/** The fish's body answers what the world decided. */
function showAnswer(res: WishResult): void {
  const a = res.answer === 'yes' ? 'yes' : res.answer === 'no' ? 'no' : res.answer === 'unclear' ? 'unclear' : null;
  if (a) creature.reactToWish(a, world, geom, scene);
}

/**
 * Puts an offer to the mind and records the fish's answer. An offer the fish
 * answered lately, or a thing it has, is answered again without a question.
 * The answer lands only in the tank, and with the fish, it was asked about,
 * and only if nobody stopped the question meanwhile.
 */
async function offerWish(words: string, page: WishKind | null): Promise<void> {
  const fish = world.fish;
  if (!fish?.alive || !wishesOpen(world) || pendingAsk) return;
  const known = knownAnswer(world, words);
  if (known) {
    showAnswer(answerAgain(world, words, known, mind.source));
    return;
  }
  const token = { world, bornAt: fish.bornAt, words, page };
  pendingAsk = token;
  creature.onAsked(world);
  const reply = await mind.ask(wishAsk(words, page), Date.now());
  if (pendingAsk !== token) return;
  pendingAsk = null;
  const now = world.fish;
  if (world !== token.world || !now?.alive || now.bornAt !== token.bornAt || !wishesOpen(world)) return;
  const name = now.name ? now.name.toUpperCase() : 'YOUR FISH';
  switch (reply.kind) {
    case 'judged':
      showAnswer(recordWish(world, words, reply.raw, mind.source));
      return;
    case 'declined':
    case 'unclear':
      showAnswer(recordNoJudgement(world, words, mind.source, reply.kind === 'declined'));
      return;
    case 'off':
      hud.toast('ASKING IS OFF IN THIS VIEW.', 6);
      return;
    case 'busy':
      hud.toast(`${name} IS STILL THINKING ABOUT THE LAST THING.`, 5);
      return;
    case 'resting':
      hud.toast(restText(reply.usage, name), 6);
      storage.setItem(REST_KEY, JSON.stringify({ until: reply.until, usage: reply.usage }));
      return;
    case 'cancelled':
      return;
    case 'failed':
      hud.toast(reply.code === 'session_expired' ? 'SIGN IN TO CLAUDE AGAIN TO ASK.' : 'THE QUESTION GOT LOST ON THE WAY. ASK AGAIN.', 6);
      return;
  }
}

/** What the mind may know when asked about a described game: what anyone watching could tell, in words, and the names of what the fish wished to play with. */
function teachAsk(words: string): TeachAsk {
  const f = wishFacts(world);
  return { words, fish: { stage: f.stage, temperament: f.temperament, now: f.now }, looks: world.wishes.filter((w) => w.kind === 'game').map((w) => w.name) };
}

/**
 * DESCRIBE IT: the owner tells the fish a game in their own words, where its mind can answer, as
 * for wishes. The sheet closes as soon as the owner asks; the fish shows its answer with its body.
 */
function describeGame(): void {
  if (sheet.isOpen) return;
  const name = fishCalled();
  if (mind.gate !== 'open' || !wishesOpen(world)) return;
  if (pendingAsk || pendingTeach) return hud.toast(`${name} IS STILL THINKING ABOUT THE LAST THING.`, 5);
  if (world.taught.length >= TAUGHT_LIMIT) return hud.toast(`${name} KEEPS ${TAUGHT_LIMIT} GAMES. FORGET ONE FIRST.`, 6);
  const rest = mind.restingAt(Date.now());
  if (rest) return hud.toast(restText(rest.usage, name), 6);
  const fishName = world.fish?.name || 'your fish';
  sheet.open({
    title: `Describe a game for ${fishName}`,
    input: { placeholder: 'For example: pass the ball back and forth' },
    primary: {
      label: 'Ask',
      onClick: (value, sh) => {
        const words = value.trim();
        if (words.length < 3) {
          sh.hint('Describe the game in a few words.');
          return;
        }
        sh.close();
        void offerGame(words);
      },
    },
    secondary: { label: 'Cancel', onClick: (sh) => sh.close() },
    hint: `${fishName} can learn games with a ball and a goal, a hoop or a bell. If it wants to learn yours, it will show you.`,
  });
}

/** The fish answers a described game with its body; words the mind could not make a game of open the parts menus. */
function showTeach(res: TeachAnswer): void {
  if (res.answer === 'yes') creature.reactToWish('yes', world, geom, scene);
  else if (res.answer === 'no') creature.reactToWish('no', world, geom, scene);
  else if (res.answer === 'unclear') {
    creature.reactToWish('unclear', world, geom, scene);
    hud.clearModes();
    hud.draft = { step: 0 };
    hud.panel = 'parts';
  }
}

/**
 * Puts a described game to the mind. Words the fish turned down today get the same no without a
 * question. The answer lands only in the tank, and with the fish, it was asked about, and only if
 * nobody stopped the question meanwhile.
 */
async function offerGame(words: string): Promise<void> {
  const fish = world.fish;
  if (!fish?.alive || !wishesOpen(world) || pendingTeach || pendingAsk) return;
  if (knownTeachNo(world, words)) {
    answerTeachAgain(world);
    creature.reactToWish('no', world, geom, scene);
    return;
  }
  const token = { world, bornAt: fish.bornAt, words };
  pendingTeach = token;
  creature.onAsked(world);
  const reply = await mind.askTeach(teachAsk(words), Date.now());
  if (pendingTeach !== token) return;
  pendingTeach = null;
  const now = world.fish;
  if (world !== token.world || !now?.alive || now.bornAt !== token.bornAt) return;
  const name = fishCalled();
  switch (reply.kind) {
    case 'judged':
      showTeach(recordTeachAnswer(world, words, reply.raw, mind.source));
      return;
    case 'declined':
      showTeach(recordTeachDeclined(world, words, mind.source));
      return;
    case 'unclear':
      hud.toast(`${name} COULD NOT MAKE A GAME OF THAT. PICK THE PARTS INSTEAD.`, 6);
      showTeach({ answer: 'unclear' });
      return;
    case 'off':
      hud.toast('ASKING IS OFF IN THIS VIEW.', 6);
      return;
    case 'busy':
      hud.toast(`${name} IS STILL THINKING ABOUT THE LAST THING.`, 5);
      return;
    case 'resting':
      hud.toast(restText(reply.usage, name), 6);
      storage.setItem(REST_KEY, JSON.stringify({ until: reply.until, usage: reply.usage }));
      return;
    case 'cancelled':
      return;
    case 'failed':
      hud.toast(reply.code === 'session_expired' ? 'SIGN IN TO CLAUDE AGAIN TO ASK.' : 'THE QUESTION GOT LOST ON THE WAY. ASK AGAIN.', 6);
      return;
  }
}

/** Stops the described game out to the mind; nothing it answers is kept. */
function cancelTeach(note?: string): void {
  if (!pendingTeach) return;
  pendingTeach = null;
  mind.cancel();
  if (note) hud.toast(note);
}

/** Stops the question out to the mind; nothing it answers is kept. */
function cancelAsk(note?: string): void {
  if (!pendingAsk) return;
  pendingAsk = null;
  mind.cancel();
  if (note) hud.toast(note);
}

/** Clearing flags loses the tester's notes, so it asks first. */
function confirmClearFlags(): void {
  if (sheet.isOpen || !flags.list.length) return;
  const n = flags.list.length;
  sheet.open({
    title: `Clear all ${n} flag${n === 1 ? '' : 's'}?`,
    primary: {
      label: 'Clear them',
      onClick: (_value, sh) => {
        flags.clear();
        sh.close();
        hud.toast('ALL FLAGS CLEARED.');
      },
    },
    secondary: { label: 'Keep them', onClick: (sh) => sh.close() },
    hint: 'Their notes and tags go with them. Export the report first to keep a copy.',
  });
}

/** Opens the report as text, with buttons for the short, full and save-file versions. */
function exportReport(format: 'short' | 'full' | 'save' = 'short'): void {
  if (sheet.isOpen) return;
  const texts = {
    short: () => reportToShortText(makeReport(), flags.list),
    full: () => reportToText(makeReport(), flags.list, world),
    // What things are, as compared, can be the mind's own word, so the save file shows stand-ins for it.
    save: () =>
      JSON.stringify({ build: buildLabel(), savedAtReal: Date.now(), state: world }, (key, value: unknown) =>
        // A message waiting in the bottle shows only how long it is.
        key === 'bottle' ? maskBottle(value) : (key === 'ident' || key === 'named') && typeof value === 'string' ? maskKey(value) : value,
      ),
  };
  const hints = {
    short: 'Short version for a chat message. Copy it and paste it with your feedback.',
    full: 'Full version with every section, flag details and the daybook.',
    save: 'The whole tank as data, so it can be replayed exactly. It is long.',
  };
  let current = format;
  const text = texts[current]();
  sheet.open({
    title: 'Developer report',
    text,
    extraLabel: 'Version:',
    extra: (['short', 'full', 'save'] as const).map((k) => ({
      label: k === 'save' ? 'Save file' : k === 'short' ? 'Short' : 'Full',
      onClick: (_v: string, sh: Sheet) => {
        current = k;
        const t = texts[k]();
        sh.setText(t);
        sh.hint(`${hints[k]} ${t.length.toLocaleString()} characters.`);
      },
    })),
    primary: {
      label: 'Copy',
      onClick: async (_value, sh) => {
        const ok = await sh.copyText();
        sh.hint(ok ? `Copied the ${current} version. Paste it into the chat with your feedback.` : 'Copy was blocked here: the text is selected, so copy it by hand.');
        if (current !== 'save') {
          // The next report says what changed since this one.
          const prev = readExportMark();
          const fish = world.fish?.alive ? world.fish : null;
          const mark: ExportMark = {
            n: (prev?.n ?? 0) + 1,
            realMs: Date.now(),
            simTime: world.simTime,
            growth: fish ? fish.growth : null,
            health: fish ? fish.health : null,
            bond: fish ? fish.bond : null,
            flags: flags.list.length,
            tank: world.seed,
            generation: world.generation,
          };
          try {
            storage.setItem(EXPORT_KEY, JSON.stringify(mark));
          } catch {
            // Without storage the next report cannot compare.
          }
        }
      },
    },
    secondary: { label: 'Close', onClick: (sh) => sh.close() },
    hint: `${hints[current]} ${text.length.toLocaleString()} characters.`,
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

if (storageMode === 'memory') hud.toast('THIS PAGE CANNOT SAVE: THE TANK RESTARTS WHEN IT CLOSES. EXPORT THE REPORT FIRST.', 10);
if (loaded.unreadable) hud.toast('THE SAVED TANK COULD NOT BE READ, SO A NEW ONE BEGAN. THE OLD SAVE IS KEPT ASIDE.', 10);
if (SANDBOX && loaded.fresh) {
  const name = world.fish?.name?.toUpperCase() ?? 'THE FISH';
  hud.toast(`SANDBOX: ${name} IS GROWN AND ITS MIND IS AWAKE. PRESS ? TO OFFER IT SOMETHING.`, 10);
  hud.toast('DEV > START A NEW TANK BRINGS ANOTHER GROWN FISH.', 10);
} else if (loaded.fresh) {
  hud.toast('AN EGG RESTS ON THE GRAVEL. IT HATCHES IN A FEW MINUTES.', 9);
  if (devTools) hud.toast('OPEN DEV TO SPEED UP TIME WHILE TESTING.', 9);
} else if (loaded.awaySeconds > 600) {
  hud.away = { seconds: loaded.awaySeconds, events: [...loaded.awayEvents.map((e) => e.text), ...noticeLines(world)] };
  hud.panel = 'away';
}

{
  // A message from the fish waits unread: the owner is told once.
  const note = talk.arrivalNotice(world);
  if (note) hud.toast(note, 6);
}

// ------------------------------------------------------------ layout

const probe = document.createElement('div');
probe.style.cssText =
  'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
document.body.appendChild(probe);

/**
 * How many tank pixels the screen's shorter side shows: the tank's own size, or more once the fish
 * has grown to need it, three body lengths, so a grown fish keeps room to swim in and the view
 * draws back from it as it grows. Taken in steps of 30 pixels, so the layout does not shift with
 * every day's growth. The tank the fish feels (its room, its cramp) is still the tank bought.
 */
const viewShort = (s: WorldState, shortPx: number): number => {
  const tier = tankTier(s).short;
  const len = s.fish ? lengthFor(s.fish.growth) : 0;
  // Never so far out that a tank pixel is a single device pixel: at least two, unless the tank bought is already that fine.
  const finest = Math.floor(shortPx / 2);
  return Math.max(tier, Math.min(finest, Math.ceil((len * 3) / 30) * 30));
};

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
  // Two UI pixels of room under the dotted rim at the top of the tank, above the name and the buttons beside it.
  safeTop = Math.ceil(((parseFloat(cs.paddingTop) || 0) * dpr) / uiScale) + 2;
  // The toolbar stands 25 CSS pixels above the bottom of the screen, or above the home indicator where that is higher.
  // The HUD keeps a margin of 3 UI pixels under the toolbar itself, so that much is taken off here.
  const inset = Math.ceil(((parseFloat(cs.paddingBottom) || 0) * dpr) / uiScale);
  safeBottom = Math.max(inset + 3, Math.ceil((25 * dpr) / uiScale)) - 3;

  tankScale = Math.max(1, Math.round(Math.min(cw, ch) / viewShort(world, Math.min(cw, ch))));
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
    const before = geom;
    geom = makeGeom(tw, th, reserve, reserveTop);
    // The fish keeps its place in the water, so a layout that settles after the first frames, or a
    // phone turned, does not leave it under the gravel.
    creature.refit(before, geom);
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
  /** Where the pointer is in UI pixels, to tell the HUD's controls from the water. */
  ux: 0,
  uy: 0,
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
    ux: u.x,
    uy: u.y,
  });
  pointer.ui = hud.pointerDown(u.x, u.y);
  if (hud.edit && !pointer.ui) {
    // Grabbed where the finger is, so the thing moves with it rather than jumping under it.
    const a = editAnchor(hud.edit);
    hud.edit.grab = { dx: a.x - t.x, dy: a.y - t.y };
  }
});

canvas.addEventListener('pointermove', (e) => {
  const t = toTank(e);
  const u = toUi(e);
  pointer.x = t.x;
  pointer.y = t.y;
  pointer.ux = u.x;
  pointer.uy = u.y;
  pointer.inside = true;
  // A mouse moves without being pressed; a finger only while it touches, so this tells them apart before any press.
  if (!pointer.down) pointer.touch = e.pointerType !== 'mouse';
  pointer.lastMove = performance.now();
  if (pointer.down && dist(t.x, t.y, pointer.startX, pointer.startY) > 4) pointer.dragging = true;
  const ed = hud.edit;
  if (ed && pointer.down) {
    if (pointer.ui && ed.turning && !ed.fixed) ed.draft.angle = normalAngle(ed.turning.angle + (u.x - ed.turning.ux) * 0.05);
    else if (!pointer.ui && pointer.dragging) moveEdit(ed, t.x, t.y, true);
  }
});

const release = (e: PointerEvent, cancelled: boolean): void => {
  const t = toTank(e);
  const quick = performance.now() - pointer.startT < 450;
  if (!cancelled && pointer.down && !pointer.ui && !pointer.dragging && quick) tankTap(t.x, t.y);
  pointer.down = false;
  pointer.dragging = false;
  if (hud.edit) {
    hud.edit.turning = null;
    hud.edit.grab = null;
  }
  if (pointer.touch) pointer.inside = false;
};
canvas.addEventListener('pointerup', (e) => release(e, false));
canvas.addEventListener('pointercancel', (e) => release(e, true));
canvas.addEventListener('pointerleave', () => {
  if (!pointer.down) pointer.inside = false;
});

/**
 * Whether the pointer is a mouse cursor resting in the water on its own, which the fish may come
 * to on a computer without a click: not pressed, inside the water, not over the HUD or a panel,
 * and not while a game or a sheet has the owner's attention. On a phone the fish follows only a
 * finger held and dragged through the water.
 */
const hovering = (): boolean =>
  pointer.inside &&
  !pointer.touch &&
  !pointer.down &&
  !game &&
  !sheet.isOpen &&
  !namePromptOpen &&
  pointer.x > geom.left + 1 &&
  pointer.x < geom.right - 1 &&
  pointer.y > geom.surfaceY + 2 &&
  pointer.y < geom.gravelY - 1 &&
  !hud.covers(pointer.ux, pointer.uy);

const pointerView = (): PointerView | null =>
  !hud.edit && pointer.inside && (!pointer.touch || pointer.down)
    ? {
        x: pointer.x,
        y: pointer.y,
        down: pointer.down && !pointer.ui,
        dragging: pointer.dragging && !pointer.ui,
        idleFor: (performance.now() - pointer.lastMove) / 1000,
        hover: hovering(),
      }
    : null;

/** The rock, cave, wished thing or plant under a tap, front layer first. */
function thingAt(x: number, y: number): { kind: 'plant' | 'decor'; id: number } | null {
  // A coral's stands stand in front, and a coral is tapped only where it is drawn, not anywhere in its box.
  for (const sl of frontStands(geom, world)) if (sliceNear(sl, x, y, 2)) return { kind: 'decor', id: sl.decorId };
  for (const layer of [0, 1]) {
    for (const d of world.decor) {
      if ((d.z > 0.5 ? 1 : 0) !== layer) continue;
      let box: { x0: number; x1: number; y0: number; y1: number };
      if (d.kind === 'wish') {
        const item = world.wishes.find((w) => w.id === d.wishId);
        if (!item) continue;
        const sh = wishShape(geom, d, item, openingNeed(world.fish));
        const art = sh.coral;
        if (art) {
          if (sliceNear({ x0: sh.x0, y0: sh.y0, art }, x, y, 2)) return { kind: 'decor', id: d.id };
          continue;
        }
        box = { x0: sh.x0, x1: sh.x0 + sh.w * sh.px, y0: sh.y0, y1: sh.y0 + sh.h * sh.px };
      } else {
        const sh = rockShape(geom, d);
        box = { x0: sh.cx - sh.W / 2, x1: sh.cx + sh.W / 2, y0: sh.base - sh.H * 1.15, y1: sh.base + 2 };
      }
      if (x >= box.x0 - 2 && x <= box.x1 + 2 && y >= box.y0 - 2 && y <= box.y1 + 2) return { kind: 'decor', id: d.id };
    }
    for (const p of world.plants) {
      const k = p.z > 0.5 ? 1 : 0;
      if (k !== layer) continue;
      const floor = floorAt(geom, k);
      const tall = (p.species === 'carpet' ? 7 : p.growth * (p.species === 'stem' ? 0.72 : 0.5) * (geom.gravelY - geom.surfaceY)) * scaleAt(k);
      if (Math.abs(toXAt(geom, p.fx, k) - x) < 6 && y >= floor - tall - 2 && y <= floor + 3) return { kind: 'plant', id: p.id };
    }
  }
  return null;
}

// ------------------------------------------------------------ placing and arranging

const TURN_STEP = Math.PI / 12;
const normalAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Whether a decoration has an opening the fish goes into, which must not shrink below its own size. */
const hasOpening = (d: Decor): boolean => {
  if (d.kind === 'cave') return true;
  return d.kind === 'wish' && wishHasHole(world, d.wishId);
};

const makeEdit = (origin: DecorEdit['origin'], draft: Decor, storedIndex?: number): DecorEdit => {
  const item = draft.kind === 'wish' ? world.wishes.find((w) => w.id === draft.wishId) : undefined;
  return {
    origin,
    draft,
    storedIndex,
    hung: item?.kind === 'thing',
    sizeMin: hasOpening(draft) ? 1 : SIZE_MIN,
    name: itemLabel(world, draft),
    turning: null,
    grab: null,
    fixed: !!item?.coral,
  };
};

/**
 * Turns a choice to place something into the placing controls: a rock from the shop, a stored
 * rock, cave or wished thing, or a wished decoration or thing, which then appears in the middle
 * of the tank. Plants are still placed with a tap.
 */
function beginEdit(): void {
  if (hud.edit) return;
  const mid = 0.5;
  if (hud.placing === 'rock') {
    hud.placing = null;
    hud.edit = makeEdit('shop', { id: -1, kind: 'rock', fx: mid, seed: 1 + Math.floor(Math.random() * 1e9), scale: 0.8 + Math.random() * 0.5, z: 0 });
    return;
  }
  if (hud.placingStored !== null) {
    const i = hud.placingStored;
    const item = world.stored[i];
    if (!item || item.kind === 'plant') return;
    hud.placingStored = null;
    const z = decorLayer(world, item.kind, item.wishId, 0);
    const thing = item.kind === 'wish' && world.wishes.find((w) => w.id === item.wishId)?.kind === 'thing';
    hud.edit = makeEdit(
      'stored',
      {
        id: -1,
        kind: item.kind,
        fx: mid,
        seed: item.seed,
        scale: item.scale,
        z,
        ...(item.wishId !== undefined ? { wishId: item.wishId } : {}),
        ...(thing ? { lift: item.lift ?? 0.5 } : {}),
        ...(item.size !== undefined ? { size: item.size } : {}),
        ...(item.angle !== undefined ? { angle: item.angle } : {}),
      },
      i,
    );
    return;
  }
  if (hud.placingWish !== null) {
    const item = world.wishes.find((w) => w.id === hud.placingWish);
    hud.placingWish = null;
    if (!item || (item.kind !== 'decor' && item.kind !== 'thing')) return;
    hud.edit = makeEdit('wish', {
      id: -1,
      kind: 'wish',
      fx: mid,
      seed: item.id,
      scale: 1,
      z: decorLayer(world, 'wish', item.id, 0),
      wishId: item.id,
      ...(item.kind === 'thing' ? { lift: 0.5 } : {}),
    });
  }
}

/** Where the thing being placed stands, in tank pixels: the middle of its foot, or of its height on the back glass. */
const editAnchor = (e: DecorEdit): { x: number; y: number } => {
  const d = e.draft;
  const k = d.z > 0.5 ? 1 : 0;
  const top = floorAt(geom, 1);
  const y = e.hung ? top - clamp01(d.lift ?? 0.5) * Math.max(1, top - geom.surfaceY) : floorAt(geom, k);
  return { x: toXAt(geom, d.fx, k), y };
};

/**
 * Moves the thing being placed to a point in the tank: across, and up or down between the front
 * gravel and the floor behind it, or up and down the back glass for a hung thing. A drag keeps
 * the thing where it was grabbed; a tap puts it right there.
 */
function moveEdit(e: DecorEdit, x: number, y: number, dragged: boolean): void {
  const gx = x + (dragged && e.grab ? e.grab.dx : 0);
  const gy = y + (dragged && e.grab ? e.grab.dy : 0);
  const d = e.draft;
  const top = floorAt(geom, 1);
  if (e.hung) {
    d.z = 1;
    d.lift = clamp(clamp01((top - gy) / Math.max(1, top - geom.surfaceY)), 0.15, 0.8);
  } else {
    // Nearer the floor behind than the front gravel, it goes to the back; caves and homes stay there.
    const between = (top + floorAt(geom, 0)) / 2;
    d.z = decorLayer(world, d.kind, d.wishId, gy < between ? 1 : 0);
  }
  d.fx = clamp(fromXAt(geom, gx, d.z > 0.5 ? 1 : 0), 0.08, 0.92);
}

function editCommand(a: EditAction): void {
  const e = hud.edit;
  if (!e) return;
  const d = e.draft;
  switch (a) {
    case 'bigger':
    case 'smaller': {
      if (e.fixed) return;
      const step = a === 'bigger' ? 0.1 : -0.1;
      d.size = Math.round(clamp((d.size ?? 1) + step, e.sizeMin, 2.5) * 10) / 10;
      return;
    }
    case 'turn-left':
    case 'turn-right':
      if (e.fixed) return;
      d.angle = normalAngle((d.angle ?? 0) + (a === 'turn-left' ? -TURN_STEP : TURN_STEP));
      return;
    case 'cancel':
      hud.edit = null;
      return;
    case 'take-out':
      if (e.origin === 'existing') hud.toast(removeDecor(world, d.id));
      hud.edit = null;
      return;
    case 'place': {
      const look = { size: d.size, angle: d.angle };
      let res: { ok: boolean; text: string };
      if (e.origin === 'existing') res = { ok: true, text: adjustDecor(world, d.id, { fx: d.fx, z: d.z, lift: d.lift, ...look }) };
      else if (e.origin === 'shop') res = buy(world, 'rock', d.fx, d.z, { ...look, seed: d.seed, scale: d.scale });
      else if (e.origin === 'stored') res = placeStored(world, e.storedIndex ?? -1, d.fx, d.z, d.lift, look);
      else res = buyWish(world, d.wishId ?? -1, d.fx, d.z, d.lift ?? 0, look);
      hud.toast(res.text);
      hud.edit = null;
      save(storage, world);
      return;
    }
  }
}

/** Corner marks round the thing being placed, so it reads as picked up. */
function drawEditMarks(e: DecorEdit): void {
  const d = e.draft;
  let box: { x0: number; y0: number; x1: number; y1: number };
  if (d.kind === 'wish') {
    const item = world.wishes.find((w) => w.id === d.wishId);
    if (!item) return;
    const sh = wishShape(geom, d, item, openingNeed(world.fish));
    box = { x0: sh.x0, y0: sh.y0, x1: sh.x0 + sh.w * sh.px, y1: sh.y0 + sh.h * sh.px };
  } else {
    const sh = rockShape(geom, d);
    const xs = sh.pts.map((p) => p.x);
    const ys = sh.pts.map((p) => p.y);
    box = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }
  const x0 = Math.round(box.x0) - 2;
  const y0 = Math.round(box.y0) - 2;
  const x1 = Math.round(box.x1) + 1;
  const y1 = Math.round(box.y1) + 1;
  const L = 3;
  // Light corners with a dark rim, so they show on gravel and in open water alike.
  for (const [cx, cy, sx, sy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]]) {
    for (let i = 0; i <= L; i++) {
      tankRaster.seti(cx + sx * i, cy, INK);
      tankRaster.seti(cx, cy + sy * i, INK);
      tankRaster.seti(cx + sx * i, cy - sy, PAPER);
      tankRaster.seti(cx - sx, cy + sy * i, PAPER);
    }
  }
}

function tankTap(x: number, y: number): void {
  if (game) {
    game.tap(x, y);
    return;
  }
  if (hud.feedMode) {
    if (!world.fish?.alive) hud.toast(world.egg ? 'THE EGG DOES NOT EAT. THE FOOD WILL ROT.' : 'THERE IS NO FISH TO FEED.');
    if (hud.feedLook !== null) touchWish(world, hud.feedLook);
    const msg = dropFood(world, fromX(geom, x), hud.feedLook ?? undefined);
    scene.ripple(x);
    hud.feedModeUntil = hudTime() + 8;
    if (msg) hud.toast(msg);
    return;
  }
  if (hud.edit) {
    // A tap while placing puts the thing there, as a drag would.
    moveEdit(hud.edit, x, y, false);
    return;
  }
  if (hud.placing || hud.placingStored !== null) {
    // On the front gravel it goes in the front layer; on the floor behind it, or higher, at the back.
    // A stored thing hangs on the back glass again, at the height tapped.
    const stored = hud.placingStored !== null ? world.stored[hud.placingStored] : undefined;
    const hung = stored?.kind === 'wish' && world.wishes.find((w) => w.id === stored.wishId)?.kind === 'thing';
    const z = hung || y < geom.gravelY - 1 ? 1 : 0;
    const top = floorAt(geom, 1);
    const lift = hung ? clamp01((top - y) / Math.max(1, top - geom.surfaceY)) : undefined;
    const fx = fromXAt(geom, x, z);
    const res = hud.placingStored !== null ? placeStored(world, hud.placingStored, fx, z, lift) : buy(world, hud.placing!, fx, z);
    hud.toast(res.text);
    hud.placing = null;
    hud.placingStored = null;
    return;
  }
  if (hud.placingWish !== null) {
    const item = world.wishes.find((w) => w.id === hud.placingWish);
    const thing = item?.kind === 'thing';
    // A thing hangs on the back glass at the height tapped; a decoration stands on the floor of the layer tapped.
    const z = thing || y < geom.gravelY - 1 ? 1 : 0;
    const top = floorAt(geom, 1);
    const lift = thing ? clamp01((top - y) / Math.max(1, top - geom.surfaceY)) : 0;
    const res = buyWish(world, hud.placingWish, fromXAt(geom, x, z), z, lift);
    hud.toast(res.text);
    hud.placingWish = null;
    return;
  }
  if (hud.movingBottle) {
    moveBottle(world, fromX(geom, x));
    hud.movingBottle = false;
    hud.toast('THE BOTTLE LIES THERE NOW.');
    return;
  }
  if (hud.arranging) {
    // The bottle cannot be taken out or sold; it can be moved along the gravel.
    if (bottleHit(geom, bottleOf(world), x, y)) {
      hud.clearModes();
      hud.movingBottle = true;
      return;
    }
    const hit = thingAt(x, y);
    if (hit?.kind === 'decor') {
      const d = world.decor.find((q) => q.id === hit.id);
      if (d) {
        hud.clearModes();
        hud.edit = makeEdit('existing', { ...d });
        return;
      }
    }
    hud.toast(!hit ? 'TAP RIGHT ON A ROCK, THE CAVE, A WISHED THING OR A PLANT.' : hit.kind === 'plant' ? removePlant(world, hit.id) : removeDecor(world, hit.id));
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
  if (bottleHit(geom, bottleOf(world), x, y)) {
    bottleSheet.open();
    return;
  }
  // A smart thing, such as a radio, opens its sheet instead of knocking.
  if (smart.tapAt(world, x, y)) return;
  // A thing that sounds answers a tap as well as the glass does.
  const hit = thingAt(x, y);
  if (hit?.kind === 'decor') soundFeed.tapThing(hit.id);
  scene.tap(x, y);
  const reaction = creature.tap({ x, y }, world, geom, scene, pointerView());
  if (reaction) recordTap(world, reaction === 'startled');
}

let hudClock = 0;
const hudTime = (): number => hudClock;

// ------------------------------------------------------------ commands

function handleCommand(c: HudCommand): void {
  if (c.kind === 'edit') return editCommand(c.action);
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
      if (!info?.available || !info.create || !world.fish?.alive) return;
      hud.clearModes();
      hud.panel = 'none';
      const skin = c.skin !== undefined ? (world.wishes.find((w) => w.id === c.skin) ?? null) : null;
      game = info.create(geom, world.fish.traits.playfulness, skin);
      return;
    }
    case 'ask-wish':
      askWish(c.page);
      return;
    case 'stop-asking':
      cancelAsk('YOU STOPPED ASKING.');
      return;
    case 'forget-wish': {
      // The thing vanishing from the grid says it is forgotten; only a refusal needs words.
      const res = forgetWish(world, c.id);
      if (!res.ok) hud.toast(res.text);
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
    case 'account':
      save(storage, world);
      location.href = '/account';
      return;
    case 'share':
      void shareTank();
      return;
    case 'sound':
      sound.cycleLevel();
      return;
    case 'teach-lesson':
      startToy(c.id, true);
      return;
    case 'teach-play':
      startToy(c.id, false);
      return;
    case 'reward':
      giveTreat();
      return;
    case 'end-lesson':
      if (game instanceof ToyPlay) game.stop();
      return;
    case 'name-game':
      nameGame(c.parts);
      return;
    case 'describe-game':
      describeGame();
      return;
    case 'stop-describing':
      cancelTeach('YOU STOPPED ASKING.');
      return;
    case 'forget-game': {
      const res = forgetTaughtGame(world, c.id);
      if (!res.ok) hud.toast(res.text);
      return;
    }
  }
}

const fishCalled = (): string => (world.fish?.name ? world.fish.name.toUpperCase() : 'YOUR FISH');

/**
 * Starts a lesson in a taught game, or the game itself once the fish is getting it. The toy is set
 * out in the front of the tank, away from the fish, and sized to it.
 */
function startToy(id: number, asLesson: boolean): void {
  const tg = world.taught.find((g) => g.id === id);
  const sn = creature.snout();
  if (!tg || !world.fish?.alive || !sn || game) return;
  if (!asLesson && !playable(tg)) return;
  hud.clearModes();
  hud.panel = 'none';
  if (asLesson) {
    const r = startLesson(world, id);
    if (!r.ok) {
      hud.toast(r.text);
      return;
    }
    lesson = r.lesson;
    if (!lesson.fresh) hud.toast(`${fishCalled()} HAS HAD ITS LESSONS TODAY. THIS ONE WILL STRESS IT.`, 6);
  }
  game = new ToyPlay({ gameId: id, title: tg.name, parts: tg.parts, lesson: asLesson, skill: tg.skill, look: lookThing(world, tg.parts), fishHalf: sn.half, fishX: sn.x, fishY: sn.y });
  toyStartedAt = hudTime();
}

/** REWARD: a treat drops ahead of the fish's snout, where it swims on to it, and the world judges whether it came at the right moment. */
function giveTreat(): void {
  const sn = creature.snout();
  if (!lesson || !(game instanceof ToyPlay) || !sn) return;
  const at = treatSpot(sn);
  const r = rewardLesson(world, lesson, fromX(geom, at.x), clamp01((at.y - geom.surfaceY - 2) / Math.max(1, geom.gravelY - geom.surfaceY - 3)));
  if (!r.ok) hud.toast(r.text);
  else game.rewarded();
}

/** The parts are picked: the owner names the game in the sheet, in their own words. */
function nameGame(parts: GameParts): void {
  if (sheet.isOpen) return;
  const suggest = SUGGESTED_NAME[partsKey(parts)] ?? 'MY GAME';
  const fishName = world.fish?.name || 'your fish';
  sheet.open({
    title: 'Name the game',
    input: { placeholder: `For example: ${suggest.toLowerCase()}` },
    primary: {
      label: 'Make it',
      onClick: (value, sh) => {
        const res = makeTaughtGame(world, parts, value.trim() || suggest, 'parts');
        if (!res.ok) {
          sh.hint(res.text);
          return;
        }
        sh.close();
        hud.openTeach();
      },
    },
    secondary: {
      label: 'Back',
      onClick: (sh) => {
        sh.close();
        hud.panel = 'parts';
      },
    },
    hint: `Up to ${NAME_MAX} letters. ${fishName} learns it in short lessons with treats.`,
  });
}

function devAction(action: string): void {
  const fish = world.fish;
  switch (action) {
    case 'hatch':
      if (world.egg) {
        world.egg.progress = 1;
        logDev(world, 'HATCH NOW');
      }
      break;
    case 'grow':
      if (fish?.alive) {
        fish.growth += 5;
        logDev(world, 'GROWTH +5');
      }
      break;
    case 'kill':
      killFish(world, true);
      break;
    case 'autocare':
      world.debug.autoCare = world.debug.autoCare ? null : { feed: true, waterChangeEveryDays: 7 };
      logDev(world, world.debug.autoCare ? 'AUTO CARE ON' : 'AUTO CARE OFF');
      hud.toast(world.debug.autoCare ? 'AUTO CARE FEEDS AT 08 AND 19, AND CHANGES WATER WEEKLY.' : 'AUTO CARE OFF.');
      break;
    case 'enrich':
      world.debug.enrichmentOverride = world.debug.enrichmentOverride === null ? 0.8 : null;
      logDev(world, world.debug.enrichmentOverride !== null ? 'FULL ENRICHMENT ON' : 'FULL ENRICHMENT OFF');
      break;
    case 'wishes-early':
      world.debug.wishesEarly = !world.debug.wishesEarly;
      logDev(world, world.debug.wishesEarly ? 'WISHES EARLY ON' : 'WISHES EARLY OFF');
      hud.toast(world.debug.wishesEarly ? 'THE OWNER CAN ASK THE FISH FOR THINGS NOW, BEFORE ITS MIND WAKES.' : 'WISHES WAIT FOR THE FISH\'S MIND AGAIN.');
      break;
    case 'dirty':
      world.water.ammonia += 0.6;
      world.water.nitrate += 40;
      world.water.algae = Math.max(world.water.algae, 0.5);
      world.water.detritus += 3;
      logDev(world, 'FOUL THE WATER');
      break;
    case 'reset':
      cancelAsk();
      cancelTeach();
      talk.cancel();
      wipe(storage);
      world = SANDBOX ? sandboxWorld(freshSeed(), Date.now(), tzNow()) : createWorld(freshSeed(), Date.now(), tzNow());
      clockLead = Date.now() - world.simTime;
      creature = new Creature();
      game = null;
      lesson = null;
      lastSeq = world.eventSeq;
      hud.panel = 'none';
      hud.toast(SANDBOX ? `A NEW TANK WITH ANOTHER GROWN FISH, ${world.fish?.name?.toUpperCase() ?? 'UNNAMED'}.` : 'A NEW TANK. AN EGG RESTS ON THE GRAVEL.');
      break;
    case 'flag':
      flagMoment();
      break;
    case 'export':
      exportReport();
      break;
    case 'clear-flags':
      confirmClearFlags();
      break;
    case 'reset-telemetry':
      creature.telemetry.reset(creature.time);
      hud.toast('THE BEHAVIOUR RECORD STARTS AGAIN NOW.');
      break;
    case 'quick-flag':
      quickFlag = !quickFlag;
      storage.setItem(QUICK_FLAG_KEY, quickFlag ? 'on' : 'off');
      break;
    case 'forecast':
      forecast.start(world, 30);
      hud.toast('FORECASTING 30 DAYS UNDER THREE KINDS OF CARE.');
      break;
    case 'export-save':
      exportReport('save');
      break;
  }
}

// Keyboard shortcuts for testers on a computer: F flags, R opens the report, E exports, arrows change section.
window.addEventListener('keydown', (e) => {
  if (!devTools || sheet.isOpen || namePromptOpen || e.metaKey || e.ctrlKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === 'f') flagMoment();
  else if (key === 'r') hud.panel === 'report' ? (hud.panel = 'none') : hud.openReport();
  else if (key === 'e') exportReport('short');
  else if (hud.panel === 'report' && (key === 'arrowright' || key === 'arrowleft')) hud.stepSection(key === 'arrowright' ? 1 : -1);
  else return;
  e.preventDefault();
});

function finishGame(): void {
  if (!game) return;
  const result = game.result();
  if (game instanceof ToyPlay) {
    const toy = game;
    game = null;
    if (lesson) {
      const sum = endLesson(world, lesson);
      lesson = null;
      hud.result = { ...result, title: 'LESSON', lines: lessonLines(world, sum), pearls: null, after: 'teach' };
      hud.panel = 'result';
      return;
    }
    const pearls = world.fish?.alive ? recordTaughtGame(world, toy.gameId, { fishPoints: toy.fishScore, ownerPoints: toy.score, seconds: toy.clock }) : 0;
    hud.result = { ...result, pearls };
    hud.panel = 'result';
    return;
  }
  const pearls = recordGame(world, result.score, result.fishScore);
  hud.result = { ...result, pearls };
  hud.panel = 'result';
  game = null;
}

/** The line at the top during a lesson (what to reward now) and the first seconds of a taught game (what the owner does). */
function teachHint(): string | null {
  if (!(game instanceof ToyPlay)) return null;
  const tg = world.taught.find((g) => g.id === (game as ToyPlay).gameId);
  if (!tg) return null;
  if (lesson) return rewardHint(tg.parts, tg.skill, fishCalled());
  return hudTime() - toyStartedAt < 8 ? roleHint(tg.parts) : null;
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
    // A message from the fish on show leaves the world now, so no save keeps it.
    bottleSheet.hidden();
    save(storage, world);
    return;
  }
  if (hiddenAt === null) return;
  const away = (Date.now() - hiddenAt) / 1000;
  hiddenAt = null;
  if (away < 2) return;
  const seq = world.eventSeq;
  // The tank moves on to the real time, by however far it is behind it: never by the time away on
  // top of a catch-up a frame has already made, which would run it ahead.
  const lag = clockLag();
  if (lag > 0) advance(world, lag, { ownerPresent: false });
  if (away > 600) {
    hud.away = { seconds: away, events: [...eventsSince(world, seq).map((e) => e.text), ...noticeLines(world)] };
    hud.panel = 'away';
    lastSeq = world.eventSeq;
  }
  if (away > 120) pendingArrival = away / 3600;
  const note = talk.arrivalNotice(world);
  if (note) hud.toast(note, 6);
});
window.addEventListener('pagehide', () => {
  bottleSheet.hidden();
  save(storage, world);
});

// ------------------------------------------------------------ frame loop

let lastFrame = performance.now();
/**
 * How far the real clock is ahead of the tank's, in milliseconds: nought once the tank has caught
 * up, and negative while the tank runs ahead of real time by the developer's speeds and jumps,
 * which are kept. A save that arrives ahead of this device's clock (saved on a device whose
 * clock runs fast, or replayed twice) is not kept ahead: the tank's clock stands until the real
 * one has caught it up, so the tank shows the real time again by itself.
 */
let clockLead = 0;
/** The tank's clock is behind the real one by this many seconds (negative while it is ahead). */
const clockLag = (): number => (Date.now() - clockLead - world.simTime) / 1000;
/** The most one frame moves the tank on when it finds itself behind: an hour, as a return from a hidden page is handled apart. */
const MAX_CLOCK_CATCH_UP_S = 3600;

const frame = (now: number): void => {
  const raw = now - lastFrame;
  const dt = Math.min(0.1, Math.max(0, raw / 1000));
  lastFrame = now;
  // Frame pacing over the last minute, before the clamp hides long frames.
  if (raw > 50 && raw < 5000) slowFrames.push(now);
  while (slowFrames.length && now - slowFrames[0] > 60_000) slowFrames.shift();
  if (raw < 5000 && (raw > worstFrameMs || now - worstFrameAt > 60_000)) {
    worstFrameMs = raw;
    worstFrameAt = now;
  }
  speedTime.set(speed, (speedTime.get(speed) ?? 0) + dt);
  hudClock += dt;
  if (dt > 0) fps = fps * 0.95 + (1 / dt) * 0.05;
  resize();

  const visible = document.visibilityState === 'visible';
  // The tank pauses while a sheet is open, so a note typed at high speed does not cost the fish hours.
  if (!sheet.isOpen) {
    if (speed === 1) {
      // At the ordinary pace the tank keeps the real clock: it moves on by however far the real time
      // has gone past it, so long frames, a sheet that was open and a page throttled but not hidden
      // never leave the tank's clock behind. The tank may be ahead of real time by what the developer
      // ran it ahead; that lead is kept, never caught up on.
      const lag = clockLag();
      if (lag > 0) advance(world, Math.min(lag, MAX_CLOCK_CATCH_UP_S), { ownerPresent: visible, speed });
    } else {
      advance(world, dt * speed, { ownerPresent: visible, speed });
      clockLead = Date.now() - world.simTime;
    }
  }
  forecast.step(6);
  const watchingNow = visible && hud.panel === 'none' && !sheet.isOpen && !namePromptOpen;
  if (watchingNow) {
    watching.total += dt;
    watching.current += dt;
    watching.longest = Math.max(watching.longest, watching.current);
  } else if (watching.current > 0) {
    watching.lastBreak = !visible ? 'THE PAGE WAS HIDDEN' : sheet.isOpen ? 'A SHEET OPENED' : namePromptOpen ? 'THE NAMING PROMPT OPENED' : `THE ${hud.panel.toUpperCase()} PANEL OPENED`;
    watching.current = 0;
  }
  for (const e of eventsSince(world, lastSeq)) {
    lastSeq = e.seq;
    hud.toast(e.text);
  }

  // A question out about a fish that has died, or a tank that was replaced, is dropped.
  if (pendingAsk && (pendingAsk.world !== world || !world.fish?.alive || world.fish.bornAt !== pendingAsk.bornAt)) cancelAsk();
  if (pendingTeach && (pendingTeach.world !== world || !world.fish?.alive || world.fish.bornAt !== pendingTeach.bornAt)) cancelTeach();
  beginEdit();
  scene.previewDecor = hud.edit?.draft ?? null;
  scene.hiddenDecor = hud.edit?.origin === 'existing' ? hud.edit.draft.id : null;
  creature.sync(world, geom, scene);
  if (pendingArrival !== null && creature.body && world.fish?.alive) {
    creature.brain.onOwnerArrive(pendingArrival, world.fish.bond);
    pendingArrival = null;
  }
  if (world.fish?.alive && !world.fish.name && !namePromptOpen && !sheet.isOpen) openNamePrompt();

  if (game instanceof ToyPlay && !world.fish?.alive) {
    // A lesson or a taught game ends, uncounted, if the fish dies during it.
    game = null;
    lesson = null;
  }
  if (game) {
    game.update(dt, geom);
    if (game instanceof ToyPlay) {
      const tg = world.taught.find((g) => g.id === (game as ToyPlay).gameId);
      if (!tg) game.stop();
      else game.skill = tg.skill;
      if (lesson) tickLesson(lesson, dt);
      // A finger held and dragged in the water moves a hoop the owner moves.
      if (game.drag && pointer.down && pointer.dragging && !pointer.ui) game.drag(pointer.x, pointer.y);
    }
    if (game.over) finishGame();
  }
  const pv = pointerView();
  // The fish asks for what it wants only where and while the owner can answer, and it goes to the glass by the "?" button.
  const resting = mind.restingAt(Date.now()) !== null;
  creature.askable = mind.gate === 'open' && !resting;
  const q = hud.hitAt('?');
  creature.askX = q ? (q.x * uiScale) / tankScale : null;
  const toyTask = game?.task?.() ?? null;
  // The fish goes to read only while its mind is free to answer what it reads.
  creature.bottleOpen = talk.free;
  const out = creature.update(dt, world, geom, scene, pv, game && !toyTask ? game.targets() : null, sheet.isOpen ? 0 : speed, toyTask);
  if (game) for (const id of out.pops) game.fishPop(id);
  const sn = creature.snout();
  if (game?.feel && sn) game.feel(sn);
  if (game instanceof ToyPlay) for (const e of game.drainEvents()) if (lesson) noteLessonEvent(lesson, e);
  if (out.bottle) {
    // The fish read the owner's message, which has left the world, or put in its own; the save follows at once.
    void talk.fishAt(world, out.bottle);
    save(storage, world);
  }
  talk.tick(world);
  scene.update(dt, world, geom);
  soundFeed.frame({ world, scene, creature, geom, game, out });
  smart.frame({
    world,
    geom,
    dt,
    visible,
    palette,
    night: nightness(world),
    cssPerPixel: tankScale / (window.devicePixelRatio || 1),
    ui: { raster: uiRaster, uiScale, tankScale },
  });

  // The fish is drawn between the layers at its depth: behind the front layer when it swims at the back.
  // It changes slot only clear of front-layer things, so it never jumps in front of a rock in plain view.
  const pointAt = pv ? { x: pv.x, y: pv.y } : null;
  // A coral colony's stands each take a side of the fish by its depth, as the bottle does, changing only clear of it.
  const stands = frontStands(geom, world);
  coralSides.update(stands, creature.depth, creature.drawnBox());
  const standOver = (key: string) => coralSides.isOver(key);
  const wantBack = creature.depth >= 0.5;
  if (wantBack !== drawAtBack && (creature.depth < 0.15 || creature.depth > 0.85 || !creature.overlapsFront(world, geom, scene, standOver))) drawAtBack = wantBack;
  const atBack = drawAtBack;
  scene.drawBackLayer(tankRaster, world, geom);
  smart.draw(tankRaster, 1);
  if (atBack) creature.draw(tankRaster, world, pointAt);
  scene.drawFrontLayer(tankRaster, world, geom);
  smart.draw(tankRaster, 0);
  // What lies behind a fish in the front layer, such as the far side of a hoop; in front of one at the back.
  if (game?.drawBack) game.drawBack(tankRaster, geom);
  const over = atBack ? [] : stands.filter((sl) => standOver(sl.key));
  if (!atBack && over.length) {
    // A stand the fish swims behind is drawn again over it, with its dark rim, where the fish is and nowhere else.
    if (fishScratch.w !== tankRaster.w || fishScratch.h !== tankRaster.h) fishScratch.resize(tankRaster.w, tankRaster.h);
    fishScratch.clear(CLEAR);
    creature.draw(fishScratch, world, pointAt);
    tankRaster.drawHazed(fishScratch, 0);
    for (const sl of over) drawCoralArt(tankRaster, sl.art, sl.x0, sl.y0, fishScratch);
  } else if (!atBack) creature.draw(tankRaster, world, pointAt);
  // A fish deeper than the bottle passes behind it, showing through its glass. It changes side only
  // clear of the bottle, so it never jumps in front of it or behind it in plain view.
  const wantBehindBottle = creature.depth > BOTTLE_Z;
  if (wantBehindBottle !== behindBottle && !creature.overlapsBottle(world, geom)) behindBottle = wantBehindBottle;
  if (!atBack && behindBottle) drawBottleOver(tankRaster, geom, bottleOf(world));
  scene.drawForeground(tankRaster, world, geom);
  if (hud.edit) drawEditMarks(hud.edit);
  // A fish leaping out of the water shows above it, in front of the air the foreground paints there.
  if (creature.aboveWater(geom)) creature.drawAboveWater(tankRaster, world, geom, pointAt);
  if (game) game.draw(tankRaster, geom);

  const murk = clamp01(dirtOf(world) * 1.4 - 0.2);
  const ailing = world.fish?.alive ? clamp01((0.7 - world.fish.health) / 0.7) : 0;
  palette = paletteFor(nightness(world), murk, ailing);
  blitToImageData(tankRaster, tankImage, palette);
  tankCtx.putImageData(tankImage, 0, 0);
  ctx.imageSmoothingEnabled = false;
  // A screen in the tank may leave pixels clear, to show a picture behind the canvas, so the canvas is cleared first.
  ctx.clearRect(0, 0, canvas.width, canvas.height);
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
      dev: devTools,
      account: !!server,
      share: !!server,
      sound: sound.level,
      mind: {
        label: mind.label,
        // Asking shows only where Claude can answer: hidden while the page waits to know, and for good where it cannot.
        live: mind.gate === 'open',
        waiting: mind.gate === 'waiting',
        canAsk: mind.gate === 'open' && wishesOpen(world),
        why:
          storageMode === 'memory' && world.fish?.alive
            ? `THIS PAGE CANNOT SAVE, SO ${world.fish.name ? world.fish.name.toUpperCase() : 'THE FISH'} CANNOT GROW A MIND HERE. DEV > WISHES BEFORE THE MIND WAKES LETS YOU TRY IT.`
            : wishesClosedReason(world),
        pending: pendingAsk ? { page: pendingAsk.page } : null,
        // A want the owner cannot answer in this view gets no mark. During a rest the mark stays where it was,
        // dormant, so nothing moves under the owner's finger, and a tap on it says when Claude can answer again.
        want: mind.gate === 'open' && wishesOpen(world) ? world.want?.kind ?? null : null,
        resting,
        full: world.wishes.length >= WISH_LIMIT,
      },
      teach: {
        pending: !!pendingTeach,
        treatsLeft: lesson ? TREATS_PER_LESSON - lesson.treats : null,
        hint: teachHint(),
        // Describing a game shows only where the fish's mind can answer, as asking for wishes does.
        canDescribe: mind.gate === 'open' && wishesOpen(world),
      },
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
  if (saveTrouble.failed && !saveTrouble.told) {
    saveTrouble.told = true;
    hud.toast('THE TANK COULD NOT BE SAVED: THE BROWSER HAS NO ROOM LEFT FOR IT.', 8);
  }
  requestAnimationFrame(frame);
};

requestAnimationFrame(frame);

/**
 * A picture of the tank for the owner to share: the tank alone, without the
 * HUD, in its two colours, scaled up in whole pixels. In the iPhone app it goes
 * to the system's share sheet, which reaches Instagram, TikTok, Messages and
 * the rest; in a browser, to the browser's share sheet where it takes files,
 * and otherwise it downloads.
 */
async function shareTank(): Promise<void> {
  const k = Math.max(1, Math.round(1080 / Math.max(1, tankRaster.w)));
  const out = document.createElement('canvas');
  out.width = tankRaster.w * k;
  out.height = tankRaster.h * k;
  const o = out.getContext('2d')!;
  o.imageSmoothingEnabled = false;
  o.drawImage(tankCanvas, 0, 0, out.width, out.height);
  const name = world.fish?.name ? world.fish.name.toUpperCase() : 'MY FISH';
  const text = world.fish?.alive ? `${name}, ${world.fish.stage.toUpperCase()}, IN MY TANK ON AQUARIMO` : 'MY TANK ON AQUARIMO';
  const url = 'https://aquarimo.com';
  if (native.available) {
    await native.call('share.image', { image: out.toDataURL('image/png'), text, url }).catch(() => hud.toast('THE PICTURE COULD NOT BE SHARED.', 4));
    return;
  }
  const blob = await new Promise<Blob | null>((res) => out.toBlob(res, 'image/png'));
  if (!blob) return;
  const file = new File([blob], 'aquarimo.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], text, url }).catch(() => undefined);
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'aquarimo.png';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// On the site, the owner's linked sources reach the tank (src/site/signals.ts).
if (server)
  startSignals({ world: () => world, fetch: (...a) => fetch(...a), now: () => Date.now(), hidden: () => document.visibilityState === 'hidden' });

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
    get tankScale() {
      return tankScale;
    },
    command: handleCommand,
    setSpeed: (v: number) => (speed = v),
    hatch: () => devAction('hatch'),
    grow: (n: number) => {
      if (world.fish) world.fish.growth += n;
    },
    advance: (seconds: number) => {
      advance(world, seconds, { ownerPresent: true });
      clockLead = Date.now() - world.simTime;
    },
    feed: (fx: number) => dropFood(world, fx),
    tap: (x: number, y: number) => tankTap(x, y),
    report: () => makeReport(),
    reportText: () => reportToText(makeReport(), flags.list, world),
    flag: () => flagMoment(),
    openReport: (section?: number, page?: number) => hud.openReport(section, page),
    get telemetry() {
      return creature.telemetry;
    },
    get creature() {
      return creature;
    },
    hudArrange: () => {
      hud.clearModes();
      hud.arranging = true;
    },
    hudPlaceStored: (i: number) => {
      hud.clearModes();
      hud.placingStored = i;
    },
    hudPlaceWish: (id: number) => {
      hud.clearModes();
      hud.placingWish = id;
    },
    hudPlace: (id: string) => {
      hud.clearModes();
      hud.placing = id as typeof hud.placing;
    },
    /** The decoration being placed or arranged, and where its foot is drawn, in CSS pixels. */
    get edit() {
      const e = hud.edit;
      if (!e) return null;
      const a = editAnchor(e);
      const dpr = window.devicePixelRatio || 1;
      return { origin: e.origin, draft: { ...e.draft }, foot: { x: (a.x * tankScale) / dpr, y: (a.y * tankScale) / dpr } };
    },
    /**
     * Coral, for checks and pictures: put one of a type in the tank at a stage (0 to 7, full grown by default),
     * set the stage of one standing there, list the types, and read where its pieces stand and which side of the fish each stand is on.
     */
    coral: {
      types: CORAL_TYPES,
      offer: CORAL_OFFER,
      add: (type: string, stage = 7, fx = 0.62, z = 1) => (isCoralType(type) ? devCoral(world, type, stage, fx, z) : null),
      stage: (decorId: number, stage: number) => {
        const d = world.decor.find((x) => x.id === decorId);
        const item = d && world.wishes.find((w) => w.id === d.wishId);
        if (!d || !item?.coral) return false;
        item.coral.planted = world.simTime - Math.max(0, Math.min(7, Math.round(stage))) * CORAL_STAGE_DAYS * 86_400_000;
        d.scale = Math.max(0, Math.min(7, Math.round(stage))) / 7;
        return true;
      },
      clear: () => {
        world.decor = world.decor.filter((d) => !world.wishes.find((w) => w.id === d.wishId)?.coral);
      },
      shape: (decorId: number) => {
        const d = world.decor.find((x) => x.id === decorId);
        const item = d && world.wishes.find((w) => w.id === d.wishId);
        if (!d || !item) return null;
        const sh = wishShape(geom, d, item);
        return { x0: sh.x0, y0: sh.y0, w: sh.w, h: sh.h, z: d.z };
      },
      get stands() {
        return frontStands(geom, world).map((sl) => ({ key: sl.key, k: sl.k, x0: sl.x0, y0: sl.y0, w: sl.art.w, h: sl.art.h, over: coralSides.isOver(sl.key) }));
      },
    },
    hud: {
      toggleFor: (panel: string) => {
        hud.clearModes();
        hud.panel = panel as typeof hud.panel;
      },
      pageTo: (n: number) => hud.setPage(n),
      /** The centre of a labelled control, in CSS pixels, from the last frame drawn. */
      hitAt: (label: string) => {
        const h = hud.hitAt(label);
        const dpr = window.devicePixelRatio || 1;
        return h ? { x: (h.x * uiScale) / dpr, y: (h.y * uiScale) / dpr } : null;
      },
      get labels() {
        return hud.labels();
      },
    },
    get mind() {
      return { gate: mind.gate, source: mind.source, pending: mind.pending, asking: pendingAsk ? { ...pendingAsk, world: undefined } : null };
    },
    offer: (words: string, page: WishKind | null = null) => offerWish(words, page),
    get geom() {
      return geom;
    },
    get scene() {
      return scene;
    },
    /** Starts a behaviour now, as if the fish chose it, for checks and screenshots. */
    act: (id: string) => {
      if (!creature.body) return false;
      const brain = creature.brain as unknown as { force: (id: string, why: string, body: unknown, s: unknown) => void; lastCheck: number };
      brain.force(id, 'done', creature.body, creature.senses(world, geom, scene, pointerView(), null));
      return creature.brain.current === id;
    },
    get forecast() {
      return forecast;
    },
    shortText: () => reportToShortText(makeReport(), flags.list),
    sound,
    soundFeed,
    smart,
    /** The message bottle, for checks and screenshots: its state shows how long a message is, never its words. */
    bottle: bottleHooks({
      world: () => world,
      geom: () => geom,
      tankScale: () => tankScale,
      creature: () => creature,
      senses: () => creature.senses(world, geom, scene, pointerView(), null),
      talk,
      sheet: bottleSheet,
      hud,
    }),
    exportReport: (format?: 'short' | 'full' | 'save') => exportReport(format),
    /** Taught games: make one, set its skill, start a lesson or a game, reward, ring the bell, and look at the toy. */
    teach: {
      get games() {
        return world.taught;
      },
      get lesson() {
        return lesson ? { ...lesson, events: [...lesson.events] } : null;
      },
      get toy() {
        return game instanceof ToyPlay ? game : null;
      },
      make: (parts: GameParts, name: string) => makeTaughtGame(world, parts, name, 'parts'),
      setSkill: (id: number, v: number) => {
        const g = world.taught.find((x) => x.id === id);
        if (g) g.skill = clamp01(v);
        return g?.skill ?? null;
      },
      startLesson: (id: number) => handleCommand({ kind: 'teach-lesson', id }),
      startGame: (id: number) => handleCommand({ kind: 'teach-play', id }),
      reward: () => handleCommand({ kind: 'reward' }),
      end: () => handleCommand({ kind: 'end-lesson' }),
      cue: () => (game instanceof ToyPlay ? game.cue() : undefined),
      tap: (x: number, y: number) => (game ? game.tap(x, y) : false),
      openTeach: () => hud.openTeach(),
      openParts: (step = 0, draft: Partial<{ toy: string; role: string; end: string; look: number | null }> = {}) => {
        hud.clearModes();
        hud.draft = { step, ...(draft as object) };
        hud.panel = 'parts';
      },
      openMake: () => {
        hud.clearModes();
        hud.panel = 'make';
      },
      describe: (words: string) => offerGame(words),
      openDescribe: () => describeGame(),
      get pending() {
        return pendingTeach ? { words: pendingTeach.words } : null;
      },
    },
  };
}

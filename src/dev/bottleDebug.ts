/**
 * The message bottle's part of the debug handle (`?debug`), for checks and
 * screenshots: put a message in either way, give the fish a mind stage, send
 * it to the bottle, open the sheet. Its view of the bottle shows how long a
 * message is, never its words.
 */
import { advance } from '../world/world';
import { MIND_THRESHOLDS, STAGE_START } from '../world/constants';
import { bottleOf, cleanReply, fishWrites, maskBottle, ownerWrite, setOutbox } from '../world/bottle';
import type { MarkName } from '../world/bottle';
import type { WorldState } from '../world/types';
import { BOTTLE_H, BOTTLE_W, bottleShape } from '../tank/bottle';
import type { TankGeom } from '../tank/geom';
import type { Creature } from '../creature/creature';
import type { Senses } from '../creature/brain';
import type { BottleTalk } from '../mind/bottleTalk';
import type { BottleSheet } from '../ui/bottleSheet';
import type { Hud } from '../ui/hud';

export interface BottleDebugDeps {
  world: () => WorldState;
  geom: () => TankGeom;
  tankScale: () => number;
  creature: () => Creature;
  senses: () => Senses;
  talk: BottleTalk;
  sheet: BottleSheet;
  hud: Hud;
}

export const bottleHooks = (d: BottleDebugDeps) => ({
  get state() {
    return maskBottle(bottleOf(d.world()));
  },
  get talk() {
    return { thinking: d.talk.thinking, free: d.talk.free };
  },
  /** Where the bottle and its mouth are, in CSS pixels, from the last frame's geometry. */
  get at() {
    const sh = bottleShape(d.geom(), bottleOf(d.world()));
    const k = d.tankScale() / (window.devicePixelRatio || 1);
    return { x: (sh.x0 + BOTTLE_W / 2) * k, y: (sh.y0 + BOTTLE_H / 2) * k, mouth: { x: sh.mouth.x * k, y: sh.mouth.y * k } };
  },
  open: () => d.sheet.open(),
  write: (text: string) => ownerWrite(d.world(), text),
  /** Puts a message from the fish straight into the bottle: words cut to a stage's limits, or a mark. */
  fishNote: (text: string | null, mark?: MarkName, stage = 4) => {
    const s = d.world();
    const b = bottleOf(s);
    b.message = null;
    b.outbox = null;
    const words = text === null ? null : cleanReply(text, stage);
    if (!setOutbox(s, mark ? { mark } : { text: words ?? '' }, 0)) return false;
    return fishWrites(s);
  },
  /** Gives the fish this mind stage, 0 SILENT to 4 LETTERS, growing its body as far as the stage needs. */
  mindStage: (n: number) => {
    const s = d.world();
    const fish = s.fish;
    if (!fish?.alive) return false;
    const k = Math.max(0, Math.min(4, Math.floor(n)));
    const body = k >= 4 ? 'behemoth' : k === 3 ? 'adult' : k >= 1 ? 'juvenile' : null;
    if (body && fish.growth < STAGE_START[body]) fish.growth = STAGE_START[body] + 0.05;
    fish.mind = k === 0 ? 0 : MIND_THRESHOLDS[k] + 0.05;
    advance(s, 1, { ownerPresent: true });
    return true;
  },
  /** Sends the fish to the bottle now, as if it chose to go. */
  visit: () => {
    const c = d.creature();
    if (!c.body) return false;
    (c.brain as unknown as { force: (id: string, why: string, body: unknown, s: unknown) => void }).force('bottle', 'done', c.body, d.senses());
    return c.brain.current === 'bottle';
  },
  arrange: () => {
    d.hud.clearModes();
    d.hud.arranging = true;
  },
});

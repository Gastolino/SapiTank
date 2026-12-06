/**
 * Bubble Tap: bubbles rise from the gravel and the owner pops them before
 * they reach the surface. The fish plays too, and a playful fish steals
 * bubbles from its owner, so each fish plays the game in its own way.
 */
import { INK, PAPER, dither } from '../render/raster';
import type { Raster } from '../render/raster';
import type { TankGeom } from '../tank/geom';
import type { GameResult, GameTarget, MiniGame } from './types';
import { sound } from '../audio/sound';

interface GameBubble {
  id: number;
  x: number;
  y: number;
  r: number;
  vy: number;
  phase: number;
  golden: boolean;
}

interface Burst {
  x: number;
  y: number;
  age: number;
  byFish: boolean;
}

const DURATION = 30;

export class BubbleTap implements MiniGame {
  readonly id = 'bubble-tap';
  readonly title = 'BUBBLE TAP';
  score = 0;
  fishScore = 0;
  private elapsed = 0;
  private bubbles: GameBubble[] = [];
  private bursts: Burst[] = [];
  private spawnTimer = 0.4;
  private nextId = 1;
  private combo = 0;
  private bestCombo = 0;
  private lastPop = -10;
  private missed = 0;
  private countdown = 2.2;

  /** A wished thing drawn in place of the bubbles, as rows of '#' and '.'. */
  constructor(
    private playfulness: number,
    private skin: string[] | null = null,
  ) {}

  get over(): boolean {
    return this.elapsed >= DURATION;
  }

  get timeLeft(): number {
    return Math.max(0, DURATION - this.elapsed);
  }

  update(dt: number, g: TankGeom): void {
    for (const b of this.bursts) b.age += dt;
    this.bursts = this.bursts.filter((b) => b.age < 0.45);
    if (this.countdown > 0) {
      this.countdown -= dt;
      return;
    }
    if (this.over) return;
    this.elapsed += dt;
    const pace = 1 + this.elapsed / DURATION;
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = (0.75 + Math.random() * 0.6) / pace;
      const golden = Math.random() < 0.08;
      this.bubbles.push({
        id: this.nextId++,
        x: g.left + 10 + Math.random() * (g.right - g.left - 20),
        y: g.gravelY - 4,
        r: golden ? 4 : 2 + Math.floor(Math.random() * 3),
        vy: (10 + Math.random() * 8) * pace,
        phase: Math.random() * 6.28,
        golden,
      });
    }
    for (const b of this.bubbles) {
      b.y -= b.vy * dt;
      b.x += Math.sin(this.elapsed * 2.5 + b.phase) * 8 * dt;
    }
    const escaped = this.bubbles.filter((b) => b.y - b.r <= g.surfaceY + 1);
    if (escaped.length) {
      this.missed += escaped.length;
      this.combo = 0;
    }
    this.bubbles = this.bubbles.filter((b) => b.y - b.r > g.surfaceY + 1);
  }

  draw(r: Raster, g: TankGeom): void {
    for (const b of this.bubbles) {
      if (this.skin) {
        this.drawSkin(r, b.x, b.y, b.r, b.golden);
        continue;
      }
      r.fillCircle(b.x, b.y, b.r, PAPER);
      if (b.golden) {
        r.ellipseFn(b.x, b.y, b.r, b.r, (x, y) => (dither(x, y, 8) ? INK : PAPER));
      }
      r.circle(b.x, b.y, b.r, INK);
      r.set(b.x - Math.max(1, b.r - 2), b.y - Math.max(1, b.r - 2), INK);
    }
    for (const p of this.bursts) {
      const rad = 2 + p.age * 16;
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + (p.byFish ? 0.4 : 0);
        r.set(p.x + Math.cos(a) * rad, p.y + Math.sin(a) * rad, INK);
      }
    }
    if (this.countdown > 0) {
      const n = Math.ceil(this.countdown / 0.75);
      const cx = g.w / 2;
      const cy = (g.surfaceY + g.gravelY) / 2;
      r.circle(cx, cy, 6 + n, INK);
      r.fillCircle(cx, cy, Math.max(1, n), INK);
    }
  }

  /** The wished thing, fitted to a bubble's size; a golden one is ringed. */
  private drawSkin(r: Raster, cx: number, cy: number, rad: number, golden: boolean): void {
    const rows = this.skin!;
    const w = rows.reduce((m, row) => Math.max(m, row.length), 0);
    const h = rows.length;
    const px = Math.max(1, Math.round((rad * 2) / Math.max(w, h)));
    const ox = Math.round(cx - (w * px) / 2);
    const oy = Math.round(cy - (h * px) / 2);
    for (let j = 0; j < h * px; j++)
      for (let i = 0; i < w * px; i++) if (rows[Math.floor(j / px)]?.[Math.floor(i / px)] === '#') r.seti(ox + i, oy + j, INK);
    if (golden) r.circle(cx, cy, rad + 2, INK);
  }

  tap(x: number, y: number): boolean {
    if (this.countdown > 0 || this.over) return false;
    let hit: GameBubble | null = null;
    let best = Infinity;
    for (const b of this.bubbles) {
      const d = Math.hypot(b.x - x, b.y - y);
      if (d <= b.r + 5 && d < best) {
        best = d;
        hit = b;
      }
    }
    if (!hit) {
      this.combo = 0;
      return false;
    }
    this.pop(hit, false);
    return true;
  }

  private pop(b: GameBubble, byFish: boolean): void {
    this.bubbles = this.bubbles.filter((q) => q.id !== b.id);
    this.bursts.push({ x: b.x, y: b.y, age: 0, byFish });
    sound.play(b.golden ? 'golden' : 'pop', { x: b.x, strength: byFish ? 0.6 : 0.9 });
    const value = b.golden ? 5 : 1;
    if (byFish) {
      this.fishScore += value;
      return;
    }
    if (this.elapsed - this.lastPop < 1.2) this.combo += 1;
    else this.combo = 1;
    this.lastPop = this.elapsed;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.score += value + Math.min(4, Math.floor(this.combo / 3));
  }

  targets(): GameTarget[] {
    // A less playful fish ignores some bubbles, so it competes less.
    const keep = 0.35 + this.playfulness * 0.65;
    return this.bubbles.filter((b) => (b.id * 0.6180339) % 1 < keep).map((b) => ({ id: b.id, x: b.x, y: b.y, r: b.r }));
  }

  fishPop(id: number): void {
    const b = this.bubbles.find((q) => q.id === id);
    if (b) this.pop(b, true);
  }

  result(): GameResult {
    const lines = [`YOU POPPED ${this.score}`, `YOUR FISH POPPED ${this.fishScore}`, `BEST COMBO ${this.bestCombo}`, `ESCAPED ${this.missed}`];
    return { score: this.score, fishScore: this.fishScore, lines };
  }
}

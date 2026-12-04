/**
 * The fish's body: a chain of joints that follows the head, moved by a
 * burst-and-glide swimming rhythm. Nothing here loops: speed, tail beat and
 * the bend of the body all follow from the head's motion.
 */
import { TAU, angleDiff, clamp } from '../util/math';
import { noise1 } from '../util/noise';
import type { Pt } from '../render/raster';

export const JOINTS = 40;
const MAX_BEND = 0.32;

export interface MoveCommand {
  tx: number;
  ty: number;
  /** Cruising speed in pixels per second; 0 asks the fish to hover. */
  speed: number;
  /** Distance within which the fish slows down to arrive. */
  arrive: number;
  /** 0 calm, 1 urgent; urgent swimming bursts harder. */
  urgency: number;
  /** Whether the fish may swim steeply up or down. */
  steep: boolean;
  /** Amount of noise on the heading, in radians. */
  wander: number;
}

export interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export const cruiseSpeedFor = (length: number): number => 5 + 0.45 * Math.pow(length, 0.9);

export class FishBody {
  x: number;
  y: number;
  heading: number;
  speed = 0;
  joints: Pt[] = [];
  length: number;
  segLen: number;
  tailPhase = 0;
  tailAmp = 0.2;
  tailFreq = 1;
  finPhase = 0;
  /** Seconds left in the current burst of tail beats. */
  burst = 0;
  private burstTarget = 0;
  private coastThreshold = 0.7;
  /** Upward drift from a swollen swim bladder, in pixels per second. */
  buoyancy = 0;
  /** Extra downward pitch from swim bladder trouble. */
  headDown = 0;
  /** Whether the body is swimming under its own power. */
  limp = false;
  seed: number;
  turnRate = 0;

  constructor(x: number, y: number, length: number, heading: number, seed: number) {
    this.x = x;
    this.y = y;
    this.heading = heading;
    this.length = length;
    this.segLen = length / (JOINTS - 1);
    this.seed = seed;
    for (let i = 0; i < JOINTS; i++)
      this.joints.push({ x: x - Math.cos(heading) * this.segLen * i, y: y - Math.sin(heading) * this.segLen * i });
  }

  setLength(length: number): void {
    this.length = length;
    this.segLen = length / (JOINTS - 1);
  }

  get cruise(): number {
    return cruiseSpeedFor(this.length);
  }

  /** Thrust level in [0, 1], used by the brain to measure exertion. */
  get thrust(): number {
    return this.burst > 0 ? 1 : 0;
  }

  update(dt: number, cmd: MoveCommand, b: Bounds, time: number): void {
    const prevHeading = this.heading;
    if (this.limp) this.updateLimp(dt, b);
    else this.steer(dt, cmd, b, time);
    this.turnRate = angleDiff(this.heading, prevHeading) / Math.max(dt, 1e-4);
    this.followChain(dt);
    this.updateRhythm(dt, cmd);
  }

  private steer(dt: number, cmd: MoveCommand, b: Bounds, time: number): void {
    let dx = cmd.tx - this.x;
    let dy = cmd.ty - this.y;
    const dist = Math.hypot(dx, dy);
    if (!cmd.steep && Math.abs(dx) < Math.abs(dy) * 0.6 && dist > 6) {
      // Fish rarely swim straight up or down; it rises or sinks on a slant.
      dx = Math.sign(Math.cos(this.heading) || 1) * Math.abs(dy) * 0.8;
    }
    let desired = Math.atan2(dy, dx);
    if (cmd.speed <= 0.4 && dist < 6) {
      // Hovering at its spot: the fish levels out facing the way it was going, instead of
      // pointing at a target beneath its nose or turning circles around it.
      const level = Math.cos(this.heading) >= 0 ? 0 : Math.PI;
      desired = level + noise1(time * 0.2 + this.seed, this.seed + 1) * 0.12;
    }
    desired += noise1(time * 0.35 + this.seed * 0.01, this.seed) * cmd.wander;

    // Avoid the walls, looking further ahead the faster and longer the fish is.
    const margin = 4 + this.length * 0.12 + this.speed * 0.25;
    let ax = Math.cos(desired);
    let ay = Math.sin(desired);
    const push = (d: number) => clamp((margin - d) / margin, 0, 1);
    ax += push(this.x - b.left) * 2.2 - push(b.right - this.x) * 2.2;
    ay += push(this.y - b.top) * 2.2 - push(b.bottom - this.y) * 2.2;
    desired = Math.atan2(ay, ax);
    desired += this.headDown * 0.6;

    // Pectoral fins let a small fish turn on the spot; a long body cannot, so
    // it turns in wide arcs instead of wrapping itself around its head.
    const slow = 1 - Math.min(1, this.speed / Math.max(1, this.cruise));
    const maxTurn = 2.4 / (1 + this.length / 45) + (1.3 * slow) / (1 + this.length / 30);
    this.heading += clamp(angleDiff(desired, this.heading), -maxTurn * dt, maxTurn * dt);

    const want = cmd.speed * clamp(dist / Math.max(1, cmd.arrive), 0, 1);
    if (this.burst > 0) {
      this.burst -= dt;
      this.speed += (this.burstTarget - this.speed) * (1 - Math.exp(-dt * 5));
    } else {
      this.speed *= Math.exp(-dt * 1.1);
      if (want > 0.4 && this.speed < want * this.coastThreshold) {
        // A burst of a few tail beats; the thresholds vary so that no two bursts match.
        this.burst = 0.22 + Math.random() * 0.3 + cmd.urgency * 0.15;
        this.burstTarget = want * (1.2 + Math.random() * 0.35 + cmd.urgency * 0.6);
        this.coastThreshold = 0.5 + Math.random() * 0.35;
      } else if (want <= 0.4) {
        // Hovering: the pectoral fins hold the fish nearly still.
        this.speed += (want - this.speed) * (1 - Math.exp(-dt * 2));
      }
    }

    this.x += Math.cos(this.heading) * this.speed * dt;
    this.y += Math.sin(this.heading) * this.speed * dt - this.buoyancy * dt;
    if (cmd.speed <= 0.4) this.y += Math.sin(time * 0.9 + this.seed) * 0.6 * dt;
    this.contain(b);
  }

  private updateLimp(dt: number, b: Bounds): void {
    // A dead fish drifts down and settles on the gravel.
    this.speed *= Math.exp(-dt * 2);
    this.x += Math.cos(this.heading) * this.speed * dt;
    this.y = Math.min(b.bottom, this.y + 4 * dt);
    const flat = Math.cos(this.heading) >= 0 ? 0 : Math.PI;
    this.heading += angleDiff(flat, this.heading) * (1 - Math.exp(-dt * 0.5));
    this.contain(b);
  }

  /** Times the head ran into the side glass while swimming at speed. */
  bumps = 0;
  private pinned = false;

  private contain(b: Bounds): void {
    const fast = this.speed > this.cruise * 0.3 && !this.limp;
    const side = this.clamp(b);
    // Count the moment of impact, not every frame spent against the glass. The surface and the gravel are not glass.
    if (side && !this.pinned && fast) this.bumps += 1;
    this.pinned = side;
  }

  /**
   * Keeps the head inside the water. The fish slides along the glass and loses
   * speed instead of flipping round in a single frame; steering turns it away.
   */
  private clamp(b: Bounds): boolean {
    let hit = false;
    let side = false;
    if (this.x < b.left) {
      this.x = b.left;
      hit = side = true;
    } else if (this.x > b.right) {
      this.x = b.right;
      hit = side = true;
    }
    if (this.y < b.top) {
      this.y = b.top;
      hit = true;
    } else if (this.y > b.bottom) {
      this.y = b.bottom;
      hit = true;
    }
    if (hit && !this.limp) this.speed *= 0.85;
    return side;
  }

  private followChain(dt: number): void {
    const j = this.joints;
    j[0].x = this.x;
    j[0].y = this.y;
    // The spine is springy: it straightens itself, quickly when the fish is
    // still and gently while it swims, so a long body never piles up in a knot.
    const slow = 1 - Math.min(1, this.speed / Math.max(1, this.cruise));
    const relax = this.limp ? 0 : 1 - Math.exp(-dt * (0.6 + 2.4 * slow));
    for (let i = 1; i < JOINTS; i++) {
      const prev = j[i - 1];
      const a0 = Math.atan2(j[i].y - prev.y, j[i].x - prev.x);
      const ref = i === 1 ? this.heading + Math.PI : Math.atan2(prev.y - j[i - 2].y, prev.x - j[i - 2].x);
      let diff = angleDiff(a0, ref) * (1 - relax);
      if (Math.abs(diff) > MAX_BEND) diff = Math.sign(diff) * MAX_BEND;
      const a = ref + diff;
      j[i].x = prev.x + Math.cos(a) * this.segLen;
      j[i].y = prev.y + Math.sin(a) * this.segLen;
    }
  }

  private updateRhythm(dt: number, cmd: MoveCommand): void {
    const size = Math.pow(30 / Math.max(10, this.length), 0.3);
    const bursting = this.burst > 0 && !this.limp;
    const freq = bursting ? (2.2 + 2 * cmd.urgency) * size : (0.8 + 0.6 * Math.min(1, this.speed / this.cruise)) * size;
    this.tailFreq += (freq - this.tailFreq) * (1 - Math.exp(-dt * 6));
    const turning = Math.min(1, Math.abs(this.turnRate) * 0.4);
    const amp = this.limp ? 0 : bursting ? 1 : 0.16 + 0.3 * Math.min(1, this.speed / this.cruise) + turning * 0.3;
    this.tailAmp += (amp - this.tailAmp) * (1 - Math.exp(-dt * (bursting ? 8 : 2.2)));
    this.tailPhase = (this.tailPhase + TAU * this.tailFreq * dt) % (TAU * 1000);
    const paddle = cmd.speed <= 0.4 || this.speed < this.cruise * 0.3 ? 3.2 : 1.2;
    if (!this.limp) this.finPhase += TAU * paddle * dt;
  }
}

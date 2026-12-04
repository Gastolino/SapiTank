// Checks the filter headroom estimate against the simulation under steady automatic care.
import { advance, createWorld } from '../src/world/world';
import { massFor, tankTier } from '../src/world/biology';

const s = createWorld(77, Date.UTC(2026, 0, 1, 6), 0);
s.debug.autoCare = { feed: true, waterChangeEveryDays: 7 };
for (let hr = 0; hr <= 24 * 30; hr++) {
  advance(s, 3600, { ownerPresent: false });
  if (hr % 48 === 0 && s.fish?.alive) {
    const f = s.fish;
    const V = tankTier(s).volume;
    const w = s.water;
    const made = (f.digestedRolling * 2 + massFor(f.growth) * 0.08 * 24 + w.detritus * 8 * (1 - Math.exp(-24 / 10))) / V;
    const canClear = w.aob * 0.15 * 24;
    const fA = w.ammonia / (0.15 + w.ammonia);
    console.log(
      'day', (hr / 24).toFixed(0), 'growth', f.growth.toFixed(1), 'NH3', w.ammonia.toFixed(3), 'fA', fA.toFixed(2),
      'aob', w.aob.toFixed(3), 'made/day', made.toFixed(3), 'clear/day', canClear.toFixed(3), 'headroom', (canClear / made).toFixed(2),
      'actual conv/day', (w.aob * 0.15 * fA * 24).toFixed(3),
    );
  }
}

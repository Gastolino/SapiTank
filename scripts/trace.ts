import { createWorld, advance, feedDirect, hourOfDay, effectiveStress, comfortOf } from '../src/world/world';
import { mealSize, lengthFor, nutritionOf, crampFor, tankTier } from '../src/world/biology';
const s = createWorld(777, Date.UTC(2026, 0, 1, 6), 0);
for (let hr = 0; hr < 50 * 24; hr++) {
  const hour = Math.floor(hourOfDay(s));
  if (s.fish?.alive && (hour === 8 || hour === 19)) feedDirect(s, mealSize(s.fish.growth));
  advance(s, 3600, { ownerPresent: hour === 18 });
  const d = hr / 24;
  if (s.fish && ((d > 41 && d < 44.5 && hr % 6 === 0) || (d > 46 && d < 48.7 && hr % 3 === 0))) {
    const f = s.fish;
    console.log('d', d.toFixed(2), 'alive', f.alive, 'L', lengthFor(f.growth).toFixed(0), 'cramp', crampFor(f.growth, tankTier(s).short).toFixed(2), 'nut', nutritionOf(f, s.ledger).toFixed(2), 'hp', f.health.toFixed(3), 'st', f.stress.toFixed(2), 'eff', effectiveStress(f).toFixed(2), 'NH3', s.water.ammonia.toFixed(2), 'NO2', s.water.nitrite.toFixed(2), 'NO3', s.water.nitrate.toFixed(0), 'det', s.water.detritus.toFixed(2), 'ich', f.illness.ich.toFixed(2), 'fin', f.illness.finrot.toFixed(2), 'sb', f.illness.swimBladder.toFixed(2), 'stom', f.stomach.toFixed(2));
  }
}

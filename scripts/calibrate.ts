import { createWorld, advance, dayIndexOf } from '../src/world/world';
import { lengthFor, nutritionOf, enrichmentOf } from '../src/world/biology';
import { comfortOf } from '../src/world/world';

function run(name: string, opts: { override: number | null; waterDays: number; days: number; present?: boolean }) {
  const start = Date.UTC(2026, 0, 1, 6, 0, 0);
  const s = createWorld(12345, start, 0);
  s.debug.enrichmentOverride = opts.override;
  s.debug.autoCare = { feed: true, waterChangeEveryDays: opts.waterDays };
  let hatchDay = -1, stageDays: Record<string, number> = {};
  let maxNH3 = 0, maxNO2 = 0, maxNO3 = 0, minHealth = 1;
  for (let hr = 0; hr < opts.days * 24; hr++) {
    advance(s, 3600, { ownerPresent: !!opts.present && (hr % 24) === 18 });
    const d = hr / 24;
    if (s.fish && hatchDay < 0) hatchDay = d;
    if (s.fish && !stageDays[s.fish.stage]) stageDays[s.fish.stage] = d;
    maxNH3 = Math.max(maxNH3, s.water.ammonia); maxNO2 = Math.max(maxNO2, s.water.nitrite); maxNO3 = Math.max(maxNO3, s.water.nitrate);
    if (s.fish) minHealth = Math.min(minHealth, s.fish.health);
    if (s.fish && hr % (24*4) === 0) {
      const f = s.fish;
      console.log(name, 'day', d.toFixed(1), 'g', f.growth.toFixed(2), 'L', lengthFor(f.growth).toFixed(0), 'nut', nutritionOf(f, s.ledger).toFixed(2), 'hp', f.health.toFixed(2), 'st', f.stress.toFixed(2), 'NH3', s.water.ammonia.toFixed(3), 'NO2', s.water.nitrite.toFixed(3), 'NO3', s.water.nitrate.toFixed(1), 'aob', s.water.aob.toFixed(3), 'alg', s.water.algae.toFixed(3), 'comf', comfortOf(s).toFixed(2), 'E', enrichmentOf(s, comfortOf(s)).total.toFixed(2), 'ich', f.illness.ich.toFixed(2), 'fin', f.illness.finrot.toFixed(2), 'sb', f.illness.swimBladder.toFixed(2), 'plants', s.plants.length, 'snails', s.snails.length);
    }
  }
  console.log(name, 'RESULT hatch', hatchDay.toFixed(1), 'stages', JSON.stringify(stageDays), 'maxNH3', maxNH3.toFixed(3), 'maxNO2', maxNO2.toFixed(3), 'maxNO3', maxNO3.toFixed(1), 'minHealth', minHealth.toFixed(2), 'alive', s.fish?.alive);
}
run('E0', { override: 0, waterDays: 7, days: 50 });
run('E08', { override: 0.8, waterDays: 7, days: 30 });
run('auto', { override: null, waterDays: 7, days: 45 });

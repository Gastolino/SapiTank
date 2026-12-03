import { createWorld, advance, feedDirect, hourOfDay, eventsSince } from '../src/world/world';
import { mealSize, lengthFor, nutritionOf } from '../src/world/biology';

function scenario(name: string, days: number, feed: (day: number, hour: number) => number, waterEvery = 0) {
  const s = createWorld(777, Date.UTC(2026, 0, 1, 6), 0);
  s.debug.autoCare = waterEvery ? { feed: false, waterChangeEveryDays: waterEvery } : null;
  let seq = 0;
  for (let hr = 0; hr < days * 24; hr++) {
    const day = Math.floor(hr / 24);
    const hour = Math.floor(hourOfDay(s));
    if (s.fish?.alive) {
      const mult = feed(day, hour);
      if (mult > 0) feedDirect(s, mealSize(s.fish.growth) * mult);
    }
    advance(s, 3600, { ownerPresent: hour === 18 });
    for (const e of eventsSince(s, seq)) { console.log(name, 'd' + (hr / 24).toFixed(1), e.text); seq = e.seq; }
    if (hr % (24 * 5) === 0 && s.fish) {
      const f = s.fish;
      console.log(name, 'day', (hr / 24).toFixed(0), 'L', lengthFor(f.growth).toFixed(0), 'nut', nutritionOf(f, s.ledger).toFixed(2), 'hp', f.health.toFixed(2), 'st', f.stress.toFixed(2), 'NH3', s.water.ammonia.toFixed(2), 'NO2', s.water.nitrite.toFixed(2), 'NO3', s.water.nitrate.toFixed(0), 'alg', s.water.algae.toFixed(2), 'ich', f.illness.ich.toFixed(2), 'fin', f.illness.finrot.toFixed(2), 'sb', f.illness.swimBladder.toFixed(2), 'plants', s.plants.length);
    }
  }
}
const twice = (h: number) => (h === 8 || h === 19 ? 1 : 0);
scenario('noWater', 60, (_d, h) => twice(h), 0);
scenario('starve', 20, (d, h) => (d < 10 ? twice(h) : 0), 7);
scenario('overfeed', 25, (_d, h) => (h === 8 || h === 13 || h === 19 ? 2.5 : 0), 7);

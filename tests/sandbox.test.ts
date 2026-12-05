import { sandboxWorld } from '../src/world/sandbox';
import { wishesOpen } from '../src/world/world';

const NOW = Date.UTC(2026, 11, 5, 15);

describe('the sandbox', () => {
  it('begins with a named adult whose mind is awake, its clock at now, the same every time', () => {
    const a = sandboxWorld(20261205, NOW, 60);
    const b = sandboxWorld(20261205, NOW, 60);
    expect(a.fish?.stage).toBe('adult');
    expect(a.fish?.alive).toBe(true);
    expect(a.fish?.name).toBe('Nori');
    expect(wishesOpen(a)).toBe(true);
    expect(a.egg).toBeNull();
    expect(a.debug.autoCare).toBeNull();
    expect(Math.abs(a.simTime - NOW)).toBeLessThan(120_000);
    expect(a.fish?.health).toBeGreaterThan(0.9);
    expect(JSON.stringify(a.fish)).toBe(JSON.stringify(b.fish));
  });

  it('grows another fish from another seed', () => {
    const a = sandboxWorld(1, NOW, 0);
    const b = sandboxWorld(2, NOW, 0);
    expect(wishesOpen(b)).toBe(true);
    expect(a.fish?.genes.seed).not.toBe(b.fish?.genes.seed);
  });
});

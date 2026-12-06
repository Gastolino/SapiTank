import { describe, expect, it } from 'vitest';
import { Hud } from '../src/ui/hud';

describe('the HUD and the cursor', () => {
  it('claims the cursor on and beside its controls, over an open panel, and while a mode gives the pointer a job', () => {
    const hud = new Hud(() => {});
    // A button where the last frame drew one.
    (hud as unknown as { hits: { x: number; y: number; w: number; h: number; fn: () => void }[] }).hits = [{ x: 10, y: 100, w: 20, h: 10, fn: () => {} }];
    expect(hud.covers(15, 105)).toBe(true);
    expect(hud.covers(8, 98)).toBe(true);
    // Open water is the fish's.
    expect(hud.covers(60, 50)).toBe(false);
    hud.panel = 'shop';
    expect(hud.covers(60, 50)).toBe(true);
    hud.panel = 'none';
    hud.feedMode = true;
    expect(hud.covers(60, 50)).toBe(true);
    hud.clearModes();
    hud.placing = 'rock';
    expect(hud.covers(60, 50)).toBe(true);
    hud.clearModes();
    expect(hud.covers(60, 50)).toBe(false);
  });
});

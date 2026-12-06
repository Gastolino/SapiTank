import { describe, expect, it } from 'vitest';
import { makeGeom } from '../src/tank/geom';
import { BOTTLE_H, BOTTLE_W, BOTTLE_Z, bottleBox, bottleShape, drawBottleOver } from '../src/tank/bottle';
import { INK, PAPER, Raster } from '../src/render/raster';

describe('a fish behind the bottle', () => {
  const g = makeGeom(256, 152, 22, 8);
  const b = { fx: 0.3, message: null };

  it('stands a little back from the front glass, in front of the back layer', () => {
    expect(BOTTLE_Z).toBeGreaterThan(0);
    expect(BOTTLE_Z).toBeLessThan(0.5);
    const box = bottleBox(g, b);
    expect(box.x1 - box.x0).toBe(BOTTLE_W);
    expect(box.y1 - box.y0).toBe(BOTTLE_H);
  });

  it('shows through the glass, dimmed, while the cork and the shells hide it', () => {
    const r = new Raster(g.w, g.h);
    // A fish, all light, filling the bottle's box from behind.
    const sh = bottleShape(g, b);
    r.fillRect(sh.x0, sh.y0, BOTTLE_W, BOTTLE_H, INK);
    drawBottleOver(r, g, b);
    const at = (i: number, y: number) => r.get(sh.x0 + i, sh.y0 + y);
    // The body of the glass: about half of the fish shows through.
    let shows = 0;
    let cells = 0;
    for (let y = 12; y <= 17; y++)
      for (let i = 11; i <= 18; i++) {
        cells++;
        if (at(i, y) === INK) shows++;
      }
    expect(shows / cells).toBeGreaterThan(0.35);
    expect(shows / cells).toBeLessThan(0.75);
    // Inside the spiral shell it is dark: the shell hides the fish.
    expect(at(3, 19)).toBe(PAPER);
    // The cork is the cork, mostly light, with its pores.
    let cork = 0;
    for (let i = 15; i <= 19; i++) if (at(i, 0) === INK) cork++;
    expect(cork).toBeGreaterThanOrEqual(3);
  });

  it('hides the fish behind the rolled paper when it holds a message', () => {
    const r = new Raster(g.w, g.h);
    const sh = bottleShape(g, b);
    r.fillRect(sh.x0, sh.y0, BOTTLE_W, BOTTLE_H, INK);
    drawBottleOver(r, g, { ...b, message: { from: 'owner', text: 'hi', at: 0 } as never });
    // The curl of the paper is dark at its middle, whatever is behind.
    expect(r.get(sh.x0 + 14, sh.y0 + 14)).toBe(PAPER);
  });
});

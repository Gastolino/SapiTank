import { describe, expect, it } from 'vitest';
import { DRAWING_LIMITS, hasClear, hasDoor, rasterSize, rasterise, validDrawing } from '../src/art/shapes';
import type { Drawing, Shape } from '../src/art/shapes';
import { ART_BY_ID, LIBRARY } from '../src/art/library';
import { ART_SIZE, drawingRows, fitLook, rowsWithin } from '../src/art/look';
import { artId, artNamed, carveDoor, carveScreen, examplesFor, fallbackArt, plainWords, withoutDoors } from '../src/art/choose';
import { codePixel, drawHalo, drawRows, fitRows, solidCell } from '../src/render/sprite';
import { CLEAR, INK, PAPER, Raster } from '../src/render/raster';
import { validOpening } from '../src/world/wishes';
import { screenCells } from '../src/smart/picture';

const drawing = (shapes: Shape[], h = 100): Drawing => ({ h, shapes });

describe('the shape format', () => {
  it('accepts every kind of shape and fill, rounded to a tenth', () => {
    const d = validDrawing({
      h: 80,
      shapes: [
        { e: [50, 40, 30, 20, 15], f: 'dark' },
        { r: [10, 10, 20, 20.04], f: 'hatch', edge: false },
        { p: [[0, 0], [10, 0], [5, 9]], f: 'checker' },
        { l: [[0, 0], [99, 79]], f: 'dark' },
        { l: [[0, 70], [50, 70]], w: 6, f: 'dots' },
        { d: [3, 3] },
        { r: [40, 50, 20, 30], f: 'door' },
        { r: [5, 50, 20, 20], f: 'clear' },
        { r: [60, 5, 20, 10], f: 'lines' },
      ],
    });
    expect(d).not.toBeNull();
    expect(d!.h).toBe(80);
    expect(d!.shapes[1].r).toEqual([10, 10, 20, 20]);
    expect(d!.shapes[1].edge).toBe(false);
    expect(d!.shapes[4].w).toBe(6);
    // A list on its own is a drawing in the square box; a fill named the way the prototype named it is read as the fill it means.
    expect(validDrawing([{ e: [50, 50, 40, 40], f: 'half' }])).toEqual({ h: 100, shapes: [{ e: [50, 50, 40, 40], f: 'checker' }] });
  });

  it('refuses bad numbers, unknown fills, mixed shapes and too much', () => {
    const ok = { e: [50, 50, 40, 40], f: 'dark' };
    expect(validDrawing([ok])).not.toBeNull();
    expect(validDrawing([{ e: [50, 50, NaN, 40] }])).toBeNull();
    expect(validDrawing([{ e: [50, 50, Infinity, 40] }])).toBeNull();
    expect(validDrawing([{ e: [50, 50, -4, 40] }])).toBeNull();
    expect(validDrawing([{ r: [1e6, 0, 10, 10] }])).toBeNull();
    expect(validDrawing([{ r: [0, 0, 10] }])).toBeNull();
    expect(validDrawing([{ e: [50, 50, 40, 40], f: 'sparkly' }])).toBeNull();
    expect(validDrawing([{ e: [50, 50, 40, 40], r: [0, 0, 10, 10] }])).toBeNull();
    expect(validDrawing([{ l: [[0, 0], [9, 9]], f: 'hatch' }, ok])).toBeNull();
    expect(validDrawing([{ l: [[0, 0], [9, 9]], w: 90 }, ok])).toBeNull();
    expect(validDrawing([{ p: [[0, 0], [9, 9]] }, ok])).toBeNull();
    expect(validDrawing([{ d: ['5', 5] }, ok])).toBeNull();
    expect(validDrawing({ h: 5, shapes: [ok] })).toBeNull();
    expect(validDrawing({ h: 300, shapes: [ok] })).toBeNull();
    expect(validDrawing(Array.from({ length: DRAWING_LIMITS.shapes + 1 }, () => ok))).toBeNull();
    // Too many points in all, though every shape is small.
    const poly = { p: Array.from({ length: 20 }, (_, i) => [i, i % 2]) };
    expect(validDrawing(Array.from({ length: 11 }, () => poly))).toBeNull();
    // Nothing but lines, or nothing but a doorway, is not a thing.
    expect(validDrawing([{ l: [[0, 0], [9, 9]] }])).toBeNull();
    expect(validDrawing([{ r: [0, 0, 50, 50], f: 'door' }])).toBeNull();
    expect(validDrawing('a castle')).toBeNull();
    expect(validDrawing(null)).toBeNull();
  });
});

describe('rasterising a drawing', () => {
  it('gives every filled shape a light outline, and paints later shapes over earlier ones', () => {
    const rows = rasterise(drawing([{ r: [0, 0, 100, 100], f: 'dark' }]), 8);
    expect(rows).toEqual(['########', '#------#', '#------#', '#------#', '#------#', '#------#', '#------#', '########']);
    const over = rasterise(drawing([{ r: [0, 0, 100, 100], f: 'dark' }, { r: [25, 25, 50, 50], f: 'light' }]), 8);
    expect(over[3]).toBe('#-####-#');
    const under = rasterise(drawing([{ r: [25, 25, 50, 50], f: 'light' }, { r: [0, 0, 100, 100], f: 'dark' }]), 8);
    expect(under[3]).toBe('#------#');
    // Without its outline a dark shape inside another shows as a cut.
    const cut = rasterise(drawing([{ r: [0, 0, 100, 100], f: 'light' }, { r: [25, 25, 50, 50], f: 'dark', edge: false }]), 8);
    expect(cut[3]).toBe('##----##');
  });

  it('makes doorway cells only where asked, and clear cells inside the outline', () => {
    const home = drawing([{ r: [0, 0, 100, 100], f: 'dark' }, { r: [25, 37.5, 50, 62.5], f: 'door' }]);
    expect(rasterise(home, 8).join('')).toContain('o');
    expect(rasterise(home, 8, { doors: false }).join('')).not.toContain('o');
    const tv = drawing([{ r: [0, 0, 100, 100], f: 'dark' }, { r: [20, 20, 60, 60], f: 'clear' }]);
    const rows = rasterise(tv, 10);
    expect(rows[5]).toBe('#-#....#-#');
    expect(screenCells(rows)).toEqual({ x: 3, y: 3, w: 4, h: 4 });
  });

  it('is the same every time, to the pixel', () => {
    const d = drawing([{ r: [10, 30, 80, 60], f: 'dark' }, { e: [50, 30, 30, 22], f: 'light' }, { l: [[20, 80], [80, 80]], f: 'dark' }, { d: [50, 20], f: 'dark' }]);
    const expected = ['...####...', '..###-##..', '.########.', '##########', '#--####--#', '#--------#', '#--------#', '#--------#', '#--------#', '##########'];
    expect(rasterise(d, 12)).toEqual(expected);
    expect(rasterise(JSON.parse(JSON.stringify(d)) as Drawing, 12)).toEqual(expected);
    const pattern = drawing([{ r: [4, 4, 92, 92], f: 'checker' }, { r: [30, 50, 40, 46], f: 'door' }]);
    expect(rasterise(pattern, 12)).toEqual([
      '############',
      '#----------#',
      '#-#-#-#-#--#',
      '#--#-#-#-#-#',
      '#-#-#-#-#--#',
      '#--#-#-#-#-#',
      '#-#-#####--#',
      '#--##oo#-#-#',
      '#-#-#oo##--#',
      '#--##oo#-#-#',
      '#---#oo#---#',
      '############',
    ]);
  });

  it('keeps a symmetrical drawing symmetrical', () => {
    // Patterns of every other pixel cannot mirror exactly in an even width, nor a line down its very middle, so these have neither.
    for (const id of ['anchor', 'frog', 'ring']) {
      const rows = rasterise(ART_BY_ID.get(id)!.art, ART_SIZE[ART_BY_ID.get(id)!.kind], { trim: false });
      for (const r of rows) expect(r, id).toBe([...r].reverse().join(''));
    }
    const mirrored = drawing([
      { p: [[10, 90], [30, 20], [50, 40], [70, 20], [90, 90]], f: 'dark' },
      { l: [[20, 30], [5, 5]] },
      { l: [[80, 30], [95, 5]] },
      { l: [[30, 60], [20, 80], [35, 95]], w: 6, f: 'light' },
      { l: [[70, 60], [80, 80], [65, 95]], w: 6, f: 'light' },
      { e: [35, 50, 6, 4, 30], f: 'dark' },
      { e: [65, 50, 6, 4, -30], f: 'dark' },
    ]);
    for (const size of [13, 16, 24, 31]) for (const r of rasterise(mirrored, size, { trim: false })) expect(r, `${size}`).toBe([...r].reverse().join(''));
  });

  it('draws thin lines one pixel wide and unbroken, with no doubled corners', () => {
    const rows = rasterise(drawing([{ r: [40, 40, 20, 20], f: 'dark' }, { l: [[2, 2], [98, 40], [60, 98], [4, 70], [30, 10]] }]), 32);
    const lit = (x: number, y: number) => rows[y]?.[x] === '#';
    for (let y = 0; y < rows.length; y++)
      for (let x = 0; x < rows[y].length; x++) {
        if (!lit(x, y)) continue;
        // No 2 by 2 block of light anywhere on the line: an L of three with a fourth would be one.
        expect(lit(x + 1, y) && lit(x, y + 1) && lit(x + 1, y + 1)).toBe(false);
      }
  });

  it('takes the nub off a curve and keeps the outline closed', () => {
    const rows = rasterise(drawing([{ e: [50, 50, 40, 40], f: 'dark' }]), 24);
    // The top row of a circle is a run, not a pimple of one or two pixels.
    expect(rows[0].replace(/\./g, '').length).toBeGreaterThan(2);
    // No dark cell touches the outside: the light outline is closed.
    const out = (x: number, y: number) => (rows[y]?.[x] ?? '.') === '.';
    rows.forEach((r, y) => [...r].forEach((c, x) => c === '-' && expect([out(x + 1, y), out(x - 1, y), out(x, y + 1), out(x, y - 1)]).toEqual([false, false, false, false])));
  });

  it('fills a pattern only where the area is big enough, framed by a dark gap', () => {
    const big = rasterise(drawing([{ r: [0, 0, 100, 100], f: 'lines' }]), 12);
    expect(big[1]).toBe('#----------#');
    expect(big[2]).toBe('#-########-#');
    expect(big[3]).toBe('#----------#');
    const small = rasterise(drawing([{ r: [0, 0, 100, 100], f: 'lines' }]), 5);
    expect(small.join('')).not.toMatch(/-#-/);
    expect(small[2]).toBe('#---#');
  });

  it('keeps an eye smaller than a pixel as one pixel', () => {
    const rows = rasterise(drawing([{ r: [0, 0, 100, 100], f: 'light' }, { e: [50, 50, 1, 1], f: 'dark', edge: false }]), 10);
    expect(rows.join('').split('-').length - 1).toBe(1);
  });

  it('sizes a drawing by its longer side', () => {
    expect(rasterSize(drawing([], 50), 24)).toEqual({ w: 24, h: 12 });
    expect(rasterSize(drawing([]), 16)).toEqual({ w: 16, h: 16 });
  });
});

describe('the library', () => {
  it('has about fifty entries with their own ids, words and valid drawings', () => {
    expect(LIBRARY.length).toBeGreaterThanOrEqual(50);
    expect(new Set(LIBRARY.map((e) => e.id)).size).toBe(LIBRARY.length);
    for (const e of LIBRARY) {
      expect(e.id).toMatch(/^[a-z0-9-]+$/);
      expect(e.words.length).toBeGreaterThan(0);
      // A library drawing is one a save would keep as it is.
      expect(validDrawing(e.art), e.id).toEqual(e.art);
      expect(e.art.shapes.length).toBeLessThanOrEqual(30);
    }
  });

  it('rasterises each entry at its kind size, with homes the fish can use and screens the TV can find', () => {
    for (const e of LIBRARY) {
      const rows = rasterise(e.art, ART_SIZE[e.kind], { doors: e.kind === 'decor' });
      expect(Math.max(rows.length, rows[0].length), e.id).toBeLessThanOrEqual(ART_SIZE[e.kind]);
      expect(rows.join('').replace(/\./g, '').length, e.id).toBeGreaterThan(20);
      if (hasDoor(e.art)) expect(validOpening(rows), e.id).toBe(true);
      if (['tv', 'picture-frame', 'poster'].includes(e.id)) {
        const c = screenCells(rows)!;
        expect(c.w * c.h, e.id).toBeGreaterThanOrEqual(30);
      }
    }
    expect(['castle', 'skull', 'shipwreck'].every((id) => hasDoor(ART_BY_ID.get(id)!.art))).toBe(true);
    expect(['tv', 'picture-frame', 'poster'].every((id) => hasClear(ART_BY_ID.get(id)!.art))).toBe(true);
  });

  it('names an entry by its words, and reads an id whatever its case', () => {
    expect(artId('Castle')).toBe('castle');
    expect(artId(' nigiri ')).toBe('nigiri');
    expect(artId('submarine')).toBeNull();
    expect(artId(7)).toBeNull();
    expect(plainWords('Two Strawberries, please!')).toEqual(['two', 'strawberry', 'please']);
    expect(artNamed('would you like some sushi?')?.id).toBe('nigiri');
    expect(artNamed('a living shrimp friend')?.id).toBe('shrimp');
    expect(artNamed('shrimp to eat')?.id).toBe('cooked-shrimp');
    expect(artNamed('a quasar')).toBeNull();
  });

  it('picks examples nearest to the offer, then a fixed set for the page', () => {
    const sushi = examplesFor('a sushi roll', 'food');
    expect(sushi.map((e) => e.id).slice(0, 2)).toEqual(['maki', 'nigiri']);
    expect(sushi).toHaveLength(4);
    expect(new Set(sushi).size).toBe(4);
    expect(examplesFor('a submarine', 'decor').map((e) => e.id)).toEqual(['castle', 'chest', 'crab', 'nigiri']);
    expect(examplesFor('a submarine', null).map((e) => e.id)).toEqual(['castle', 'crab', 'nigiri', 'tv']);
  });

  it('falls back to an entry of the same kind, the one the words name first', () => {
    expect(fallbackArt('a strawberry cake', 'food').id).toBe('strawberry');
    expect(fallbackArt('something tasty', 'food').id).toBe('pellet');
    expect(fallbackArt('a castle', 'thing').kind).toBe('thing');
  });
});

describe('fitting a drawing to what the thing does', () => {
  it('cuts a doorway the fish can use at the foot of a home drawn without one', () => {
    for (const id of ['shell', 'amphora', 'chest', 'sunken-car', 'turtle']) {
      const d = carveDoor(ART_BY_ID.get(id)!.art, ART_SIZE.decor);
      expect(hasDoor(d), id).toBe(true);
      expect(validOpening(rasterise(d, ART_SIZE.decor)), id).toBe(true);
    }
    // One that has a doorway keeps it; one that cannot be a home goes dark.
    const castle = ART_BY_ID.get('castle')!.art;
    expect(carveDoor(castle, 24)).toBe(castle);
    expect(rasterise(withoutDoors(castle), 24).join('')).not.toContain('o');
  });

  it('cuts a clear screen into a TV drawn without one, where the picture pipeline finds it', () => {
    const box = drawing([{ r: [5, 10, 90, 70], f: 'dark' }, { l: [[30, 10], [20, 0]] }]);
    const cut = carveScreen(box, 24);
    expect(hasClear(cut)).toBe(true);
    const rows = rasterise(cut, 24);
    const c = screenCells(rows)!;
    expect(c.w).toBeGreaterThanOrEqual(14);
    expect(c.h).toBeGreaterThanOrEqual(10);
    // Every cell of the screen is clear, and the thing's outline stays round it.
    for (let y = c.y; y < c.y + c.h; y++) for (let x = c.x; x < c.x + c.w; x++) expect(rows[y][x]).toBe('.');
    expect(rows[c.y - 1][c.x]).toBe('#');
    const tv = ART_BY_ID.get('tv')!.art;
    expect(carveScreen(tv, 24)).toBe(tv);
  });
});

describe('drawing the sprite codes', () => {
  it('draws light, dark, a doorway, a checker and dots, and leaves clear cells alone', () => {
    const r = new Raster(12, 4);
    drawRows(r, ['#-o.', '::::', '++++', '++++'], 2, 0, 1);
    expect([r.get(2, 0), r.get(3, 0), r.get(4, 0), r.get(5, 0)]).toEqual([INK, PAPER, PAPER, CLEAR]);
    // The checker and the dots are counted from the sprite's corner, so they sit the same wherever it is drawn.
    expect([r.get(2, 1), r.get(3, 1), r.get(4, 1), r.get(5, 1)]).toEqual([PAPER, INK, PAPER, INK]);
    expect([r.get(2, 2), r.get(3, 2), r.get(4, 2), r.get(5, 2)]).toEqual([INK, PAPER, INK, PAPER]);
    expect([r.get(2, 3), r.get(3, 3), r.get(4, 3), r.get(5, 3)]).toEqual([PAPER, PAPER, PAPER, PAPER]);
    const s = new Raster(12, 4);
    drawRows(s, ['::::'], 3, 1, 1);
    expect(s.get(3, 1)).toBe(INK);
    // Two pixels a cell, and colours swapped as on a pressed button.
    const t = new Raster(4, 2);
    drawRows(t, ['#-'], 0, 0, 2, PAPER, INK);
    expect([t.get(0, 0), t.get(1, 1), t.get(2, 0), t.get(3, 1)]).toEqual([PAPER, PAPER, INK, INK]);
    expect(codePixel('?', 0, 0)).toBeNull();
    expect(['#', '-', ':', '+', 'o'].every(solidCell) && !solidCell('.') && !solidCell(undefined)).toBe(true);
  });

  it('rims a fine drawing with dark, beside its drawn cells only', () => {
    const r = new Raster(6, 5);
    r.clear(INK);
    drawHalo(r, ['.#.', '#-#'], 1, 1);
    // Clear cells beside the drawing, inside and out, go dark; a clear cell touching it only at a corner keeps what is behind it.
    expect([r.get(1, 1), r.get(3, 1), r.get(2, 0), r.get(0, 2), r.get(1, 3), r.get(4, 2)]).toEqual([PAPER, PAPER, PAPER, PAPER, PAPER, PAPER]);
    expect([r.get(0, 0), r.get(4, 0), r.get(2, 1), r.get(5, 4)]).toEqual([INK, INK, INK, INK]);
  });

  it('shrinks a sprite too big for a place, keeping its light', () => {
    const big = Array.from({ length: 24 }, (_, y) => Array.from({ length: 24 }, (_, x) => (x === 0 || y === 0 || x === 23 || y === 23 ? '#' : '-')).join(''));
    const small = fitRows(big, 12);
    expect(small).toHaveLength(12);
    expect(small[0]).toBe('#'.repeat(12));
    expect(small[5]).toBe('#----------#');
    expect(fitRows(['#.#'], 12)).toEqual(['#.#']);
  });

  it('fits a thing to each place: a drawing rasterised there, an old sprite grown by whole pixels', () => {
    const castle = { kind: 'decor' as const, sprite: [], drawing: ART_BY_ID.get('castle')!.art };
    const mini = fitLook(castle, 14);
    expect(mini.px).toBe(1);
    expect(Math.max(mini.rows.length, mini.rows[0].length)).toBeLessThanOrEqual(14);
    expect(rowsWithin(castle, 14)).toBe(mini.rows);
    // Rasters are kept: the same size gives the same rows back.
    expect(drawingRows(castle.drawing, 30, true)).toBe(drawingRows(castle.drawing, 30, true));
    const old = { kind: 'game' as const, sprite: ['.###.', '#####', '.###.'] };
    expect(fitLook(old, 14, 2)).toEqual({ rows: old.sprite, px: 2 });
    expect(fitLook(old, 9, Infinity, true).px).toBe(2);
  });
});

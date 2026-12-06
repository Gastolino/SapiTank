import { describe, expect, it } from 'vitest';
import { advance, createWorld } from '../src/world/world';
import { buyWish, carveDoorRows, judge, recordWish, validOpening } from '../src/world/wishes';
import { migrate } from '../src/world/save';
import type { WishItem, WorldState } from '../src/world/types';
import { buildWishPrompt } from '../src/mind/wish';
import type { WishAsk } from '../src/mind/wish';
import { stubJudge } from '../src/mind/stub';
import { ART_BY_ID, LIBRARY } from '../src/art/library';
import { ART_SIZE, foodArtSize } from '../src/art/look';
import { hasClear, hasDoor, rasterise } from '../src/art/shapes';
import { makeGeom } from '../src/tank/geom';
import { openingCells, openingNeed, wishShape } from '../src/tank/shapes';
import { screenCells } from '../src/smart/picture';
import { screenRect } from '../src/smart/host';
import { TankScene } from '../src/tank/scene';
import { INK, PAPER, Raster } from '../src/render/raster';

const START = Date.UTC(2026, 0, 1, 10);

const open = (): WorldState => {
  const s = createWorld(12, START, 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.fish!.name = 'Pip';
  s.debug.wishesEarly = true;
  return s;
};

const ask = (words: string, page: WishAsk['page'] = null): WishAsk => ({
  words,
  page,
  fish: { stage: 'juvenile', temperament: ['curious', 'greedy', 'shy', 'playful'], now: [], today: 'it has taken nothing new today' },
  owned: [],
  wanted: null,
});

const answer = (over: Record<string, unknown> = {}) => ({ understood: true, safe: true, kind: 'food', take: true, name: 'SUSHI', base: 'SUSHI', ...over });

const BUOY = [
  { p: [[20, 70], [50, 10], [80, 70]], f: 'dark' },
  { r: [10, 66, 80, 12], f: 'light' },
  { l: [[35, 40], [65, 40]], f: 'dark' },
];

describe('how a wished thing looks', () => {
  it('uses the library drawing a valid id names, as it is, at the kind size', () => {
    const j = judge(answer({ art: 'nigiri' }), 'a sushi');
    expect(j.ok).toBe(true);
    if (!j.ok) return;
    expect(j.j.art).toBe('nigiri');
    expect(j.j.drawing).toEqual(ART_BY_ID.get('nigiri')!.art);
    expect(j.j.sprite).toEqual(rasterise(ART_BY_ID.get('nigiri')!.art, ART_SIZE.food));
    // An id in another case is the same id; the drawing of a creature can be food, at food size.
    const shrimp = judge(answer({ art: 'SHRIMP' }), 'a shrimp');
    expect(shrimp.ok && shrimp.j.art).toBe('shrimp');
    expect(shrimp.ok && Math.max(shrimp.j.sprite.length, shrimp.j.sprite[0].length)).toBeLessThanOrEqual(ART_SIZE.food);
  });

  it('uses the shapes a mind drew when it names no library id, and checks them', () => {
    const j = judge(answer({ kind: 'game', name: 'BUOY', art: 'none', h: 80, shapes: BUOY }), 'a buoy');
    expect(j.ok && j.j.art).toBeUndefined();
    expect(j.ok && j.j.drawing?.h).toBe(80);
    expect(j.ok && j.j.drawing?.shapes).toHaveLength(3);
    // An id code does not know is no id: the shapes count.
    const k = judge(answer({ kind: 'game', name: 'BUOY', art: 'buoy', shapes: BUOY }), 'a buoy');
    expect(k.ok && k.j.drawing?.shapes).toHaveLength(3);
  });

  it('falls back to rows, then to a library drawing of the same kind, when the shapes are bad', () => {
    const bad = [{ e: [50, 50, NaN, 4] }];
    const rows = judge(answer({ art: 'none', shapes: bad, sprite: ['.###.', '#-:-#', '.###.'] }), 'a sushi');
    expect(rows.ok && rows.j.drawing).toBeUndefined();
    expect(rows.ok && rows.j.sprite).toEqual(['.###.', '#-:-#', '.###.']);
    const none = judge(answer({ art: 'none', shapes: bad }), 'a sushi');
    expect(none.ok && none.j.art).toBe('nigiri');
    const plain = judge(answer({ name: 'TREAT', art: 7 }), 'something tasty');
    expect(plain.ok && plain.j.art).toBe('pellet');
    const missing = judge(answer({ kind: 'thing', name: 'GADGET' }), 'a gadget');
    expect(missing.ok && ART_BY_ID.get(missing.j.art!)?.kind).toBe('thing');
  });

  it('keeps a doorway only in a decoration, and cuts one into a home drawn without one', () => {
    const castle = judge(answer({ kind: 'decor', name: 'CASTLE', art: 'castle' }), 'a castle');
    expect(castle.ok && validOpening(castle.j.sprite)).toBe(true);
    const hung = judge(answer({ kind: 'thing', name: 'CASTLE', art: 'castle' }), 'a castle');
    expect(hung.ok && hung.j.sprite.join('')).not.toContain('o');
    // A shell is no home unless the mind says it is one; then a doorway is cut at its foot.
    const shell = judge(answer({ kind: 'decor', name: 'SHELL', art: 'shell' }), 'a shell');
    expect(shell.ok && shell.j.sprite.join('')).not.toContain('o');
    const home = judge(answer({ kind: 'decor', name: 'SHELL', art: 'shell', home: true }), 'a shell');
    expect(home.ok && validOpening(home.j.sprite)).toBe(true);
    expect(home.ok && hasDoor(home.j.drawing!)).toBe(true);
    const drawn = judge(answer({ kind: 'decor', name: 'HUT', art: 'none', shapes: [{ r: [5, 20, 90, 80], f: 'dark' }, { p: [[0, 25], [50, 0], [100, 25]], f: 'light' }], home: true }), 'a hut');
    expect(drawn.ok && validOpening(drawn.j.sprite)).toBe(true);
    const rows = judge(answer({ kind: 'decor', name: 'HUT', art: 'none', sprite: ['##########', '#--------#', '#--------#', '#--------#', '#--------#', '#--------#', '#--------#', '##########'], home: true }), 'a hut');
    expect(rows.ok && validOpening(rows.j.sprite)).toBe(true);
    expect(validOpening(carveDoorRows(['##########', '#--------#', '#--------#', '#--------#', '#--------#', '#--------#', '##########'])!)).toBe(true);
    expect(carveDoorRows(['###', '#-#', '###'])).toBeNull();
  });

  it('gives a TV or a picture drawn without a screen a clear one the picture pipeline finds', () => {
    const box = [{ r: [5, 10, 90, 70], f: 'dark' }, { l: [[30, 10], [20, 0]] }];
    const tv = judge(answer({ kind: 'thing', name: 'TV', art: 'none', shapes: box, smart: 'screen' }), 'a tv');
    expect(tv.ok && hasClear(tv.j.drawing!)).toBe(true);
    const c = tv.ok ? screenCells(tv.j.sprite)! : null;
    expect(c!.w * c!.h).toBeGreaterThanOrEqual(100);
    // The library's TV has its own screen, and a thing that is not smart keeps its look.
    const lib = judge(answer({ kind: 'thing', name: 'TV', art: 'tv', smart: 'screen' }), 'a tv');
    expect(lib.ok && lib.j.drawing).toEqual(ART_BY_ID.get('tv')!.art);
    const sign = judge(answer({ kind: 'thing', name: 'BOX', art: 'none', shapes: box, smart: 'none' }), 'a box');
    expect(sign.ok && hasClear(sign.j.drawing!)).toBe(false);
  });

  it('keeps the drawing with the wished thing, and finds the TV screen where the thing stands', () => {
    const s = open();
    const r = recordWish(s, 'a tv', answer({ kind: 'thing', name: 'TV', art: 'tv', smart: 'screen' }), 'claude');
    expect(r.answer).toBe('yes');
    expect(r.item!.drawing).toEqual(ART_BY_ID.get('tv')!.art);
    expect(r.item!.art).toBe('tv');
    expect(r.item!.price).toBeGreaterThanOrEqual(3);
    expect(r.item!.price).toBeLessThanOrEqual(24);
    s.pearls = 100;
    expect(buyWish(s, r.item!.id, 0.5, 1, 0.5).ok).toBe(true);
    const g = makeGeom(225, 160, 22, 7);
    const d = s.decor.find((x) => x.wishId === r.item!.id)!;
    const sh = wishShape(g, d, r.item!, openingNeed(s.fish));
    expect(sh.px).toBe(1);
    const rect = screenRect(g, s, d.id)!;
    expect(rect.w).toBeGreaterThanOrEqual(10);
    // Every pixel of the screen is clear in the rows as drawn.
    for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) expect(sh.rows[y - sh.y0][x - sh.x0]).toBe('.');
  });
});

describe('a home drawn in shapes grows with the fish, crisply', () => {
  it('is rasterised bigger, one pixel a cell, until the fish fits its doorway', () => {
    const s = open();
    const castle = judge(answer({ kind: 'decor', name: 'CASTLE', art: 'castle' }), 'a castle');
    if (!castle.ok) throw new Error('castle');
    const item: WishItem = { id: 900, kind: 'decor', name: 'CASTLE', sprite: castle.j.sprite, drawing: castle.j.drawing, price: 9, asked: 'a castle', t: 0, source: 'offline' };
    const g = makeGeom(225, 160, 22, 7);
    const d = { id: 1, kind: 'wish' as const, fx: 0.5, seed: 900, scale: 1, z: 1, wishId: 900 };
    const small = wishShape(g, d, item, openingNeed(s.fish));
    s.fish!.growth = 20;
    s.fish!.stage = 'adult';
    const need = openingNeed(s.fish);
    const big = wishShape(g, d, item, need);
    expect(small.px).toBe(1);
    expect(big.px).toBe(1);
    expect(big.h).toBeGreaterThan(small.h);
    const o = openingCells(big.rows)!;
    expect(o.h).toBeGreaterThanOrEqual(2 * need.ry);
    expect(validOpening(big.rows)).toBe(true);
    expect(big.hole!.ry).toBeGreaterThanOrEqual(need.ry);
  });

  it('draws an old sprite home as before, two pixels a cell and more for a grown fish', () => {
    const s = open();
    const g = makeGeom(225, 160, 22, 7);
    const old: WishItem = { id: 901, kind: 'decor', name: 'HUT', sprite: ['#####', '#ooo#', '#ooo#', '#ooo#', '#####'], price: 5, asked: 'a hut', t: 0, source: 'claude' };
    const d = { id: 1, kind: 'wish' as const, fx: 0.5, seed: 901, scale: 1, z: 1, wishId: 901 };
    expect(wishShape(g, d, old, null).px).toBe(2);
    expect(wishShape(g, d, old, null).rows).toBe(old.sprite);
    s.fish!.growth = 20;
    expect(wishShape(g, d, old, openingNeed(s.fish)).px).toBeGreaterThan(2);
  });
});

describe('drawn in the tank', () => {
  it('draws a fine thing at the back with a body, its lines whole through the haze, and a dark rim', () => {
    const s = open();
    const r = recordWish(s, 'a crab', answer({ kind: 'decor', name: 'CRAB', art: 'crab' }), 'claude');
    s.pearls = 100;
    s.decor = [];
    expect(buyWish(s, r.item!.id, 0.5, 1).ok).toBe(true);
    const g = makeGeom(225, 160, 22, 7);
    const d = s.decor[0];
    const sh = wishShape(g, d, r.item!, null);
    const ras = new Raster(g.w, g.h);
    new TankScene().drawBackLayer(ras, s, g);
    const at = (i: number, j: number) => ras.get(sh.x0 + i, sh.y0 + j);
    const lit = (i: number, j: number) => sh.rows[j]?.[i] === '#';
    let lines = 0;
    sh.rows.forEach((row, j) =>
      [...row].forEach((c, i) => {
        if (c === '-') expect(at(i, j)).toBe(PAPER);
        const n = [lit(i + 1, j), lit(i - 1, j), lit(i, j + 1), lit(i, j - 1)].filter(Boolean).length;
        if (c === '#' && n <= 2) {
          expect(at(i, j)).toBe(INK);
          lines++;
        }
        if (c === '.' && (lit(i + 1, j) || lit(i - 1, j) || lit(i, j + 1) || lit(i, j - 1))) expect(at(i, j)).toBe(PAPER);
      }),
    );
    expect(lines).toBeGreaterThan(30);
  });
});

describe('the question and the stand-in', () => {
  it('lists the library and the style guide, with examples nearest the offer, and keeps the privacy rules', () => {
    const p = buildWishPrompt(ask('a sushi roll', 'food'));
    for (const e of LIBRARY) expect(p).toContain(`  ${e.id} (${e.kind}): `);
    expect(p).toContain('DRAWING IN SHAPES');
    expect(p).toContain('A solid silhouette with its details cut out');
    const examples = p.split('Examples drawn in this style for this tank:')[1].split('\n').filter((l) => l.startsWith('  ') && l.includes('{"h"'));
    expect(examples.map((l) => l.trim().split(' ')[0])).toEqual(['maki', 'nigiri', 'strawberry', 'cricket']);
    expect(p).not.toMatch(/\d\.\d/);
    expect(p).not.toContain('Pip');
    expect(p.length).toBeLessThan(20_000);
    expect(p.split('\n').filter((l) => l.startsWith('OFFER: '))).toHaveLength(1);
  });

  it('maps an offer to the library by its words, and draws in shapes what is not in it', () => {
    const of = (w: string) => stubJudge(buildWishPrompt(ask(w))) as { art?: string; kind?: string; shapes?: unknown[]; home?: boolean };
    expect(of('would you like some sushi?').art).toBe('nigiri');
    expect(of('do you want shrimp as food').art).toBe('cooked-shrimp');
    expect(of('do you want shrimp as food').kind).toBe('food');
    expect(of('a living shrimp partner').art).toBe('shrimp');
    expect(of('a crab').art).toBe('crab');
    expect(of('a castle').art).toBe('castle');
    expect(of('a castle').home).toBe(true);
    expect(of('a tv').art).toBe('tv');
    expect(of('a banana').art).toBe('none');
    expect(of('a banana').shapes!.length).toBeGreaterThan(0);
    for (const w of ['a banana', 'a submarine', 'a guitar', 'a balloon', 'a music box', 'wind chimes']) {
      const j = judge(stubJudge(buildWishPrompt(ask(w))), w);
      expect(j.ok && !!j.j.drawing && !j.j.art, w).toBe(true);
    }
    const sub = judge(stubJudge(buildWishPrompt(ask('a submarine'))), 'a submarine');
    expect(sub.ok && validOpening(sub.j.sprite)).toBe(true);
  });
});

describe('saves', () => {
  const base = { price: 5, asked: 'x', t: 0, source: 'claude' as const };

  it('load things saved before drawings exactly as they were', () => {
    const s = open();
    const old: WishItem[] = [
      { id: 900, kind: 'decor', name: 'PIRATE SKULL', sprite: ['...######...', '.##########.', '##..####..##', '..#oooooo#..', '..#oooooo#..', '..#oooooo#..', '...######...'], ...base },
      { id: 901, kind: 'food', name: 'HOT DOG', sprite: ['.###.', '#####', '.###.'], ...base },
      { id: 902, kind: 'thing', name: 'TELEVISION', sprite: ['#####', '#...#', '#####'], frame2: ['#####', '#.#.#', '#####'], ...base },
    ];
    s.wishes = JSON.parse(JSON.stringify(old)) as WishItem[];
    const m = migrate(JSON.parse(JSON.stringify(s)) as WorldState);
    for (const [i, w] of m.wishes.entries()) {
      expect(w.sprite).toEqual(old[i].sprite);
      expect(w.frame2).toEqual(old[i].frame2);
      expect(w.drawing).toBeUndefined();
      expect(w.art).toBeUndefined();
    }
    expect(migrate(JSON.parse(JSON.stringify(m)) as WorldState).wishes).toEqual(m.wishes);
  });

  it('keep a drawing that checks out, and drop one that does not, keeping the sprite', () => {
    const s = open();
    const good = ART_BY_ID.get('crab')!.art;
    s.wishes = [
      { id: 910, kind: 'decor', name: 'CRAB', sprite: rasterise(good, 24), drawing: good, art: 'crab', ...base },
      { id: 911, kind: 'decor', name: 'BLOB', sprite: ['###', '#-#', '###'], drawing: { h: 100, shapes: Array.from({ length: 50 }, () => ({ e: [50, 50, 10, 10] })) }, art: '<b>', ...base } as WishItem,
    ];
    const m = migrate(JSON.parse(JSON.stringify(s)) as WorldState);
    expect(m.wishes[0].drawing).toEqual(good);
    expect(m.wishes[0].art).toBe('crab');
    expect(m.wishes[1].drawing).toBeUndefined();
    expect(m.wishes[1].art).toBeUndefined();
    expect(m.wishes[1].sprite).toEqual(['###', '#-#', '###']);
  });
});

describe('a drawn food beside the fish', () => {
  it('falls at 11 pixels beside a fry and grows to the kind\'s size as the fish grows', () => {
    expect(foodArtSize(0)).toBe(11);
    expect(foodArtSize(16)).toBe(ART_SIZE.food);
    expect(foodArtSize(60)).toBe(ART_SIZE.food);
    let last = 0;
    for (let g = 0; g <= 20; g += 0.5) {
      expect(foodArtSize(g)).toBeGreaterThanOrEqual(last);
      last = foodArtSize(g);
    }
  });
});

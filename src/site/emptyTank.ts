/**
 * The tank with no fish in it, for the landing page: the same scene the game
 * draws, with its rocks, plants, snails and bubbles, running behind the page.
 */
import { Raster } from '../render/raster';
import { blitToImageData, paletteFor } from '../render/palette';
import { TankScene } from '../tank/scene';
import { makeGeom } from '../tank/geom';
import { advance, createWorld } from '../world/world';
import { tankTier } from '../world/biology';

export const runEmptyTank = (canvas: HTMLCanvasElement): void => {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const world = createWorld(20261205, Date.now(), -new Date().getTimezoneOffset());
  world.egg = null;
  world.fish = null;
  const scene = new TankScene();
  const raster = new Raster(1, 1);
  const off = document.createElement('canvas');
  const offCtx = off.getContext('2d')!;
  let image = offCtx.createImageData(1, 1);
  let geom = makeGeom(1, 1);
  let scale = 1;
  const palette = paletteFor(0, 0, 0);

  const layout = (): void => {
    const dpr = window.devicePixelRatio || 1;
    const cw = Math.round(window.innerWidth * dpr);
    const ch = Math.round(window.innerHeight * dpr);
    canvas.width = cw;
    canvas.height = ch;
    scale = Math.max(1, Math.round(Math.min(cw, ch) / tankTier(world).short));
    const tw = Math.ceil(cw / scale);
    const th = Math.ceil(ch / scale);
    raster.resize(tw, th);
    off.width = tw;
    off.height = th;
    image = offCtx.createImageData(tw, th);
    geom = makeGeom(tw, th, 0);
  };
  layout();
  window.addEventListener('resize', layout);

  let last = performance.now();
  const frame = (t: number): void => {
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    advance(world, dt, { ownerPresent: true });
    scene.update(dt, world, geom);
    raster.clear();
    scene.drawBackLayer(raster, world, geom);
    scene.drawFrontLayer(raster, world, geom);
    scene.drawForeground(raster, world, geom);
    blitToImageData(raster, image, palette);
    offCtx.putImageData(image, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, 0, 0, raster.w * scale, raster.h * scale);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
};

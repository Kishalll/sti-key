// Turns a still image into a WhatsApp sticker in the browser: 512x512 WebP, under 100 KB,
// cut to the chosen shape with an optional white outline.
import type { Shape } from "./components/ShapeCropper";

const CANVAS = 512;
const OUTLINE_PAD = 14;
const OUTLINE_WIDTH = 10;
const MAX_BYTES = 100 * 1024;

export interface StickerShapeOptions {
  shape: Shape;
  area?: { x: number; y: number; width: number; height: number };
  points?: [number, number][];
  outline: boolean;
}

function canvas2d(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = c.height = CANVAS;
  return [c, c.getContext("2d")!];
}

export async function makeSticker(file: Blob, opts: StickerShapeOptions): Promise<Blob> {
  const image = await createImageBitmap(file);

  // The part of the original that becomes the sticker
  let sx = 0;
  let sy = 0;
  let sw = image.width;
  let sh = image.height;
  if (opts.shape !== "whole" && opts.area) {
    sx = Math.max(0, Math.min(image.width - 1, Math.round(opts.area.x)));
    sy = Math.max(0, Math.min(image.height - 1, Math.round(opts.area.y)));
    sw = Math.min(image.width - sx, Math.max(1, Math.round(opts.area.width)));
    sh = Math.min(image.height - sy, Math.max(1, Math.round(opts.area.height)));
  }

  // Fit it into the square, leaving room for the outline when there is one
  const box = CANVAS - (opts.outline ? OUTLINE_PAD * 2 : 0);
  const scale = Math.min(box / sw, box / sh);
  const w = sw * scale;
  const h = sh * scale;
  const x = (CANVAS - w) / 2;
  const y = (CANVAS - h) / 2;

  const [cut, ctx] = canvas2d();
  ctx.save();
  if (opts.shape === "circle") {
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.clip();
  } else if (opts.shape === "free" && opts.points && opts.points.length >= 3) {
    ctx.beginPath();
    opts.points.forEach(([px, py], i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, x + px * w, y + py * h));
    ctx.closePath();
    ctx.clip();
  }
  ctx.drawImage(image, sx, sy, sw, sh, x, y, w, h);
  ctx.restore();
  image.close();

  let result = cut;
  if (opts.outline) {
    // Stamp the silhouette in a ring around itself, paint that white, put the sticker on top
    const [ring, rctx] = canvas2d();
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 12) {
      rctx.drawImage(cut, Math.cos(a) * OUTLINE_WIDTH, Math.sin(a) * OUTLINE_WIDTH);
    }
    rctx.globalCompositeOperation = "source-in";
    rctx.fillStyle = "#ffffff";
    rctx.fillRect(0, 0, CANVAS, CANVAS);
    rctx.globalCompositeOperation = "source-over";
    rctx.drawImage(cut, 0, 0);
    result = ring;
  }

  for (let quality = 0.85; quality >= 0.2; quality -= 0.15) {
    const blob = await new Promise<Blob | null>((resolve) => result.toBlob(resolve, "image/webp", quality));
    if (!blob || blob.type !== "image/webp") throw new Error("This browser can't make WebP images.");
    if (blob.size <= MAX_BYTES) return blob;
  }
  throw new Error("Couldn't get this image under WhatsApp's 100 KB sticker limit.");
}

// A WebP that already meets WhatsApp's rules is kept byte for byte instead of re-encoded
export async function isReadySticker(blob: Blob): Promise<boolean> {
  if (blob.type !== "image/webp" || blob.size > MAX_BYTES) return false;
  const image = await createImageBitmap(blob);
  const ready = image.width === CANVAS && image.height === CANVAS;
  image.close();
  return ready;
}

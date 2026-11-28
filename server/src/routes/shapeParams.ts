import type { ShapeOptions, StickerShape } from "../services/MediaConverterService.js";

const SHAPES: StickerShape[] = ["whole", "square", "circle", "rect", "free"];

// Shape fields arrive from the panel (JSON body or multipart strings), so check them before use
export function parseShapeParams(body: Record<string, unknown>): ShapeOptions {
  const shape = SHAPES.includes(body.shape as StickerShape) ? (body.shape as StickerShape) : undefined;
  const outline = body.outline === true || body.outline === "true";

  let points: [number, number][] | undefined;
  if (shape === "free") {
    let raw: unknown = body.points;
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch {
        raw = undefined;
      }
    }
    if (Array.isArray(raw) && raw.length >= 3 && raw.length <= 2000) {
      const valid = raw.every(
        (p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && n >= 0 && n <= 1)
      );
      if (valid) points = raw as [number, number][];
    }
    if (!points) throw new Error("Freehand crop needs a closed shape, draw it again");
  }

  return { shape, points, outline };
}

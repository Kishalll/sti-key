import sharp from "sharp";
import ffmpeg from "fluent-ffmpeg";
import fs from "node:fs";
import path from "node:path";

export type StickerShape = "whole" | "square" | "circle" | "rect" | "free";

// What the crop tool picked: an area of the original in pixels, a shape to cut it to,
// lasso points (0..1 inside that area) for freehand, and an optional white outline
export interface ShapeOptions {
  shape?: StickerShape;
  points?: [number, number][];
  outline?: boolean;
}

const CANVAS = 512;
const OUTLINE_PAD = 14;

export interface ProcessStaticOptions extends ShapeOptions {
  input: string | Buffer;
  outputPath?: string;
  mode?: "fit" | "crop";
  cropX?: number;
  cropY?: number;
  cropWidth?: number;
  cropHeight?: number;
}

export interface ProcessAnimatedOptions extends ShapeOptions {
  inputPath: string;
  outputPath: string;
  mode?: "fit" | "crop";
  cropX?: number;
  cropY?: number;
  cropWidth?: number;
  cropHeight?: number;
  startTime?: number;
  duration?: number;
}

export interface MediaProcessResult {
  filePath?: string;
  buffer?: Buffer;
  size: number;
  isAnimated: number;
}

function ffprobeSize(file: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    ffmpeg.ffprobe(file, (err, data) => {
      const video = data?.streams?.find((st) => st.codec_type === "video");
      resolve(err || !video?.width || !video?.height ? { width: CANVAS, height: CANVAS } : { width: video.width, height: video.height });
    });
  });
}

// Where the cropped area lands on the 512 canvas once it's fitted (and inset for an outline)
function layout(width: number, height: number, outline: boolean) {
  const box = CANVAS - (outline ? OUTLINE_PAD * 2 : 0);
  const scale = Math.min(box / width, box / height);
  const w = width * scale;
  const h = height * scale;
  return { box, x: (CANVAS - w) / 2, y: (CANVAS - h) / 2, w, h };
}

// White where the sticker stays, transparent elsewhere. Null when the shape needs no mask
function maskSvg(shape: StickerShape, area: ReturnType<typeof layout>, points?: [number, number][]): Buffer | null {
  let body = "";
  if (shape === "circle") {
    body = `<ellipse cx="${area.x + area.w / 2}" cy="${area.y + area.h / 2}" rx="${area.w / 2}" ry="${area.h / 2}" fill="#fff"/>`;
  } else if (shape === "free" && points && points.length >= 3) {
    const d = points.map(([px, py]) => `${(area.x + px * area.w).toFixed(1)},${(area.y + py * area.h).toFixed(1)}`).join(" ");
    body = `<polygon points="${d}" fill="#fff"/>`;
  } else {
    return null;
  }
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}">${body}</svg>`);
}

export class MediaConverterService {
  public async isAnimated(input: string | Buffer): Promise<boolean> {
    try {
      if (typeof input === "string") {
        const ext = path.extname(input).toLowerCase();
        if ([".mp4", ".webm", ".mov", ".mkv"].includes(ext)) {
          return true;
        }
      }
      const meta = await sharp(input).metadata();
      return (meta.pages ?? 1) > 1;
    } catch {
      return false;
    }
  }

  public async processStaticImage(options: ProcessStaticOptions): Promise<MediaProcessResult> {
    const {
      input,
      outputPath,
      mode = "fit",
      cropX = 0,
      cropY = 0,
      cropWidth,
      cropHeight,
    } = options;

    const meta = await sharp(input).metadata();
    const natWidth = meta.width || CANVAS;
    const natHeight = meta.height || CANVAS;

    // Old callers pass mode "crop" with an area, that's a plain rectangle
    const shape: StickerShape = options.shape ?? (mode === "crop" && cropWidth && cropHeight ? "rect" : "whole");
    const outline = Boolean(options.outline);

    let source = sharp(input);
    let srcW = natWidth;
    let srcH = natHeight;
    if (shape !== "whole" && cropWidth && cropHeight) {
      const left = Math.max(0, Math.min(natWidth - 1, Math.round(cropX)));
      const top = Math.max(0, Math.min(natHeight - 1, Math.round(cropY)));
      srcW = Math.min(natWidth - left, Math.max(1, Math.round(cropWidth)));
      srcH = Math.min(natHeight - top, Math.max(1, Math.round(cropHeight)));
      source = source.extract({ left, top, width: srcW, height: srcH });
    }

    const area = layout(srcW, srcH, outline);
    const fitted = await source
      .resize(area.box, area.box, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .extend({
        top: (CANVAS - area.box) / 2,
        bottom: (CANVAS - area.box) / 2,
        left: (CANVAS - area.box) / 2,
        right: (CANVAS - area.box) / 2,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .ensureAlpha()
      .png()
      .toBuffer();

    const mask = maskSvg(shape, area, options.points);
    let cut = mask ? await sharp(fitted).composite([{ input: mask, blend: "dest-in" }]).png().toBuffer() : fitted;

    if (outline) {
      // Grow the sticker's own silhouette a little and paint it white underneath
      // Sharp runs threshold before blur within one pipeline, so these are two passes
      const blurred = await sharp(cut).extractChannel("alpha").blur(5).png().toBuffer();
      const grown = await sharp(blurred).threshold(8).toColourspace("b-w").png().toBuffer();
      const white = await sharp({ create: { width: CANVAS, height: CANVAS, channels: 3, background: "#ffffff" } })
        .joinChannel(grown)
        .png()
        .toBuffer();
      cut = await sharp(white).composite([{ input: cut }]).png().toBuffer();
    }

    const pipeline = sharp(cut);

    let quality = 80;
    let buffer = await pipeline
      .clone()
      .webp({ quality, alphaQuality: 80, effort: 4 })
      .toBuffer();

    // 100 KB size ceiling enforcement
    while (buffer.length > 102400 && quality > 20) {
      quality -= 15;
      buffer = await pipeline
        .clone()
        .webp({ quality, alphaQuality: 80, effort: 4 })
        .toBuffer();
    }

    if (outputPath) {
      const dir = path.dirname(outputPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      await fs.promises.writeFile(outputPath, buffer);
    }

    return {
      filePath: outputPath,
      buffer,
      size: buffer.length,
      isAnimated: 0,
    };
  }

  public async processAnimatedMedia(options: ProcessAnimatedOptions): Promise<MediaProcessResult> {
    const {
      inputPath,
      outputPath,
      mode = "fit",
      cropX = 0,
      cropY = 0,
      cropWidth,
      cropHeight,
      startTime = 0,
      duration = 5.0,
    } = options;

    const clampedDuration = Math.min(10.0, Math.max(0.5, duration));
    const start = Math.max(0, startTime);
    const targetKbps = Math.floor(3520 / clampedDuration);

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const shape: StickerShape = options.shape ?? (mode === "crop" && cropWidth && cropHeight ? "rect" : "whole");
    const outline = Boolean(options.outline);
    const cropped = shape !== "whole" && cropWidth && cropHeight;
    const meta = await ffprobeSize(inputPath);
    const area = layout(cropped ? cropWidth! : meta.width, cropped ? cropHeight! : meta.height, outline);

    // The shape mask is rendered once and reused for every frame
    const maskBuffer = maskSvg(shape, area, options.points);
    const maskPath = maskBuffer ? `${outputPath}.mask.png` : null;
    if (maskBuffer && maskPath) await sharp(maskBuffer).png().toFile(maskPath);

    const buildFilter = (fps: number): string => {
      const crop = cropped
        ? `,crop=${Math.round(cropWidth!)}:${Math.round(cropHeight!)}:${Math.round(cropX)}:${Math.round(cropY)}`
        : "";
      const parts = [
        `[0:v]fps=${fps}${crop},scale=${area.box}:${area.box}:force_original_aspect_ratio=decrease,format=rgba,` +
          `pad=${CANVAS}:${CANVAS}:(ow-iw)/2:(oh-ih)/2:color=#00000000[base]`,
      ];
      let last = "base";
      if (maskPath) {
        // Keep the frame's own transparency and multiply it with the shape
        parts.push(
          `[1:v]format=rgba,alphaextract[shape]`,
          `[base]split[rgb][alphasrc]`,
          `[alphasrc]alphaextract[alpha]`,
          `[alpha][shape]blend=all_mode=multiply[cutalpha]`,
          `[rgb][cutalpha]alphamerge[cut]`
        );
        last = "cut";
      }
      if (outline) {
        parts.push(
          `[${last}]split[top][silhouette]`,
          `[silhouette]alphaextract,${Array(8).fill("dilation").join(",")}[grown]`,
          `color=c=white:s=${CANVAS}x${CANVAS}:r=${fps}[white]`,
          `[white][grown]alphamerge[ring]`,
          `[ring][top]overlay=shortest=1:format=auto[outlined]`
        );
        last = "outlined";
      }
      parts.push(`[${last}]null[out]`);
      return parts.join(";");
    };

    const runEncoding = (fps: number, quality: number): Promise<void> => {
      return new Promise((resolve, reject) => {
        const cmd = ffmpeg(inputPath).setStartTime(start).setDuration(clampedDuration);
        if (maskPath) cmd.input(maskPath).inputOptions(["-loop 1"]);
        cmd
          .complexFilter(buildFilter(fps), "out")
          .outputOptions([
            "-vcodec libwebp",
            "-an",
            `-r ${fps}`,
            "-loop 0",
            "-compression_level 6",
            `-q:v ${quality}`,
            "-preset default",
            `-b:v ${targetKbps}k`,
            `-t ${clampedDuration}`,
          ])
          .output(outputPath)
          .on("end", () => resolve())
          .on("error", (err) => reject(err))
          .run();
      });
    };

    // Primary pass at 15 fps, quality 50
    await runEncoding(15, 50);

    let stats = await fs.promises.stat(outputPath);

    // Fallback pass if over 500 KB limit
    if (stats.size > 500000) {
      await runEncoding(10, 30);
      stats = await fs.promises.stat(outputPath);
    }

    if (maskPath) await fs.promises.rm(maskPath, { force: true });

    return {
      filePath: outputPath,
      size: stats.size,
      isAnimated: 1,
    };
  }
}

export const mediaConverter = new MediaConverterService();

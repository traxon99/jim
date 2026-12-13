import type { ShareCardSize } from "@jim/core";
import { SHARE_CARD_DIMENSIONS } from "@jim/core";

/** A rectangle in image pixels. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A rounded rectangle on the image, such as the Lifts overlay's frosted panel. */
export interface RoundedRect extends Rect {
  radius: number;
}

/** Something a canvas can draw that knows its own size: a decoded photo. */
export interface SizedImage {
  readonly width: number;
  readonly height: number;
}

/**
 * The part of a `source`-sized picture that fills `target` without stretching
 * (CSS `object-fit: cover`): the middle, trimmed on the long side. Faces sit
 * high in most phone photos, so a tall photo in a shorter frame keeps more of
 * its top than its bottom.
 */
export function coverCrop(
  source: { width: number; height: number },
  target: { width: number; height: number },
): Rect {
  if (source.width <= 0 || source.height <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  const scale = Math.max(target.width / source.width, target.height / source.height);
  const width = target.width / scale;
  const height = target.height / scale;
  return {
    x: (source.width - width) / 2,
    y: (source.height - height) * 0.35,
    width,
    height,
  };
}

/** How many times smaller the photo is drawn before being stretched back over the panel. */
const FROST_SCALE = 24;

function roundedPath(context: CanvasRenderingContext2D, rect: RoundedRect): void {
  const { x, y, width, height, radius } = rect;
  context.beginPath();
  context.moveTo(x + radius, y);
  context.arcTo(x + width, y, x + width, y + height, radius);
  context.arcTo(x + width, y + height, x, y + height, radius);
  context.arcTo(x, y + height, x, y, radius);
  context.arcTo(x, y, x + width, y, radius);
  context.closePath();
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Couldn't make the image."))),
      type,
      quality,
    );
  });
}

async function loadSvg(markup: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.decoding = "async";
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  await image.decode();
  return image;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The workout photo (issue #946): the user's photo, cropped to the card size,
 * with the overlay SVG drawn over it. Drawn on the phone and never uploaded.
 * With no photo the overlay is drawn on a transparent canvas, the sticker to
 * lay over a photo in another app.
 *
 * `frost` is the Lifts panel: the photo under it is drawn tiny and stretched
 * back, a blur every canvas can do (`context.filter` isn't in older Safari),
 * clipped to the panel's rounded corners.
 *
 * A photo is a JPEG (a PNG of one runs to several MB); the sticker stays PNG,
 * which keeps its transparency.
 */
export async function composeShareImage({
  size,
  photo,
  overlay,
  frost,
  fontCss,
}: {
  size: ShareCardSize;
  photo: (CanvasImageSource & SizedImage) | null;
  /** The overlay as standalone SVG markup. */
  overlay: string;
  frost?: RoundedRect | null;
  fontCss: string;
}): Promise<Blob> {
  const { width, height } = SHARE_CARD_DIMENSIONS[size];
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This device can't draw the image.");

  const overlayImage = await loadSvg(overlay);

  const draw = () => {
    context.clearRect(0, 0, width, height);
    if (photo) {
      const crop = coverCrop(photo, { width, height });
      context.drawImage(photo, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
      if (frost) {
        const small = document.createElement("canvas");
        small.width = Math.max(1, Math.round(width / FROST_SCALE));
        small.height = Math.max(1, Math.round(height / FROST_SCALE));
        const smallContext = small.getContext("2d");
        if (smallContext) {
          smallContext.drawImage(canvas, 0, 0, small.width, small.height);
          context.save();
          roundedPath(context, frost);
          context.clip();
          context.imageSmoothingEnabled = true;
          context.imageSmoothingQuality = "high";
          context.drawImage(small, 0, 0, width, height);
          context.restore();
        }
      }
    }
    context.drawImage(overlayImage, 0, 0, width, height);
  };

  draw();
  if (fontCss) {
    // Safari can draw an SVG image before its embedded font is ready; a second
    // pass a moment later has it (as in render.ts).
    await wait(80);
    draw();
  }
  return photo ? toBlob(canvas, "image/jpeg", 0.9) : toBlob(canvas, "image/png");
}

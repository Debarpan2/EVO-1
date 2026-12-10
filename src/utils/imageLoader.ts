/**
 * Shared single-pass browser image decoding and temporary canvas cleanup helpers
 * so multi-layer CV pipelines (DSWD ONNX, Dual-YOLO, Sobel edges, and Gemini compression)
 * never redundantly fetch or decode the same input photo 4-5 times per scan.
 */

export interface DecodedImageSource {
  image: CanvasImageSource;
  naturalWidth: number;
  naturalHeight: number;
  release?: () => void;
}

export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const isExternalHttp =
      /^https?:\/\//i.test(src) &&
      typeof window !== "undefined" &&
      !src.startsWith(window.location.origin);
    if (isExternalHttp) {
      img.crossOrigin = "anonymous";
    }
    img.decoding = "async";

    img.onload = async () => {
      if (typeof img.decode === "function") {
        try {
          await img.decode();
        } catch {
          // Some browsers throw on decode() for certain valid data URLs/SVGs; onload already succeeded.
        }
      }
      resolve(img);
    };
    img.onerror = () => reject(new Error("Could not decode image."));
    img.src = src;
  });
}

/**
 * Decodes an image URL once via HTMLImageElement.decode() (which runs on the browser's
 * off-main-thread image decoder) so subsequent willReadFrequently 2D canvas draws across
 * DSWD ONNX, Dual-YOLO, Sobel, and Gemini compression reuse already-decoded CPU pixels
 * without paying for a redundant createImageBitmap GPU upload/copy.
 */
export async function decodeImageOnce(imageUrl: string): Promise<DecodedImageSource> {
  const img = await loadHtmlImage(imageUrl);
  const naturalWidth = img.naturalWidth || 256;
  const naturalHeight = img.naturalHeight || 256;

  return {
    image: img,
    naturalWidth,
    naturalHeight,
  };
}

export async function resolveDecodedImageSource(
  source: string | DecodedImageSource
): Promise<{ resolved: DecodedImageSource; ownsDecoded: boolean }> {
  if (typeof source === "string") {
    const resolved = await decodeImageOnce(source);
    return { resolved, ownsDecoded: true };
  }
  return { resolved: source, ownsDecoded: false };
}

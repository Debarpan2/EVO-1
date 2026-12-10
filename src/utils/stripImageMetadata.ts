/**
 * Safe client-side image metadata (EXIF / GPS / XMP / IPTC / text comments) removal
 * prior to cloud storage upload.
 *
 * Design guarantees:
 * - Lossless binary segment stripping for standard JPEG (Orientation 1 or absent),
 *   PNG, and WebP so original visual quality, dimensions, and ICC color profiles are preserved.
 * - Automatic browser canvas orientation baking for smartphone JPEGs carrying EXIF
 *   Orientation tags 2..8 so stripped originals stay upright and aligned with bounding boxes.
 * - Never mutates the caller's Blob or affects in-memory Scanner UI previews.
 * - Works identically in browser and Node.js test environments.
 */

export interface StripMetadataResult {
  blob: Blob;
  mimeType: string;
  metadataRemoved: boolean;
  bytesRemoved: number;
  method: "lossless-jpeg" | "lossless-png" | "lossless-webp" | "canvas-reencode" | "passthrough";
}

export interface StripBytesResult {
  bytes: Uint8Array;
  metadataRemoved: boolean;
  bytesRemoved: number;
  orientation: number | null;
  format: "jpeg" | "png" | "webp" | "unknown";
}

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function matchesBytesAt(buf: Uint8Array, offset: number, pattern: Uint8Array | readonly number[]): boolean {
  if (offset < 0 || offset + pattern.length > buf.length) return false;
  for (let i = 0; i < pattern.length; i += 1) {
    if (buf[offset + i] !== pattern[i]) return false;
  }
  return true;
}

function asciiAt(buf: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || offset + length > buf.length) return "";
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(buf[offset + i]);
  }
  return out;
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Reads the EXIF TIFF Orientation tag (0x0112) from a JPEG APP1 Exif payload if present.
 * Returns 1..8 when found, or null if absent/unreadable.
 */
export function readJpegExifOrientation(bytes: Uint8Array): number | null {
  if (bytes.length < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }

  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) break;

    const marker = bytes[offset];
    offset += 1;

    // Start of Scan or End of Image — stop scanning metadata headers
    if (marker === 0xda || marker === 0xd9) break;
    // Standalone markers without length
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    if (offset + 2 > bytes.length) break;
    const segLen = (bytes[offset] << 8) | bytes[offset + 1];
    if (segLen < 2 || offset + segLen > bytes.length) break;

    if (marker === 0xe1 && segLen >= 16) {
      const payloadStart = offset + 2;
      if (asciiAt(bytes, payloadStart, 4) === "Exif" && bytes[payloadStart + 4] === 0x00 && bytes[payloadStart + 5] === 0x00) {
        const tiffStart = payloadStart + 6;
        const segEnd = offset + segLen;
        if (tiffStart + 8 <= segEnd) {
          const endian = asciiAt(bytes, tiffStart, 2);
          const littleEndian = endian === "II";
          const bigEndian = endian === "MM";
          if (littleEndian || bigEndian) {
            const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            const magic = view.getUint16(tiffStart + 2, littleEndian);
            if (magic === 42) {
              const ifd0Rel = view.getUint32(tiffStart + 4, littleEndian);
              const ifd0Start = tiffStart + ifd0Rel;
              if (ifd0Start + 2 <= segEnd) {
                const entryCount = view.getUint16(ifd0Start, littleEndian);
                for (let i = 0; i < entryCount; i += 1) {
                  const entryPos = ifd0Start + 2 + i * 12;
                  if (entryPos + 12 > segEnd) break;
                  const tag = view.getUint16(entryPos, littleEndian);
                  if (tag === 0x0112) {
                    const val = view.getUint16(entryPos + 8, littleEndian);
                    if (val >= 1 && val <= 8) return val;
                  }
                }
              }
            }
          }
        }
      }
    }

    offset += segLen;
  }

  return null;
}

/**
 * Losslessly strips EXIF/XMP (APP1), Picture Info (APP12), IPTC/Photoshop (APP13),
 * comments (COM), and non-ICC APP2 metadata segments from a JPEG byte stream while
 * keeping JFIF (APP0), ICC color profiles (APP2 ICC_PROFILE), Adobe color tags (APP14),
 * quantization/Huffman tables, and entropy-coded pixel data intact.
 */
export function stripJpegMetadata(bytes: Uint8Array): StripBytesResult {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return {
      bytes,
      metadataRemoved: false,
      bytesRemoved: 0,
      orientation: null,
      format: "unknown",
    };
  }

  const orientation = readJpegExifOrientation(bytes);
  const keptChunks: Uint8Array[] = [bytes.subarray(0, 2)];
  let offset = 2;
  let removedBytes = 0;

  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      // Unexpected trailing or raw stream — keep remainder intact so we never corrupt image
      keptChunks.push(bytes.subarray(offset));
      break;
    }

    const markerStart = offset;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) {
      keptChunks.push(bytes.subarray(markerStart));
      break;
    }

    const marker = bytes[offset];
    offset += 1;

    // SOS (0xDA): copy marker + rest of file verbatim (compressed scan data + EOI)
    if (marker === 0xda) {
      keptChunks.push(bytes.subarray(markerStart));
      break;
    }

    // EOI (0xD9) or standalone restart/TEM markers
    if (marker === 0xd9) {
      keptChunks.push(bytes.subarray(markerStart, offset));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      keptChunks.push(bytes.subarray(markerStart, offset));
      continue;
    }

    if (offset + 2 > bytes.length) {
      keptChunks.push(bytes.subarray(markerStart));
      break;
    }

    const segLen = (bytes[offset] << 8) | bytes[offset + 1];
    if (segLen < 2 || offset + segLen > bytes.length) {
      keptChunks.push(bytes.subarray(markerStart));
      break;
    }

    const segEnd = offset + segLen;
    const payloadStart = offset + 2;

    const isApp2IccProfile =
      marker === 0xe2 &&
      segLen >= 14 &&
      asciiAt(bytes, payloadStart, 11) === "ICC_PROFILE" &&
      bytes[payloadStart + 11] === 0x00;

    const shouldStrip =
      marker === 0xe1 || // APP1 (EXIF, GPS, XMP)
      marker === 0xec || // APP12 (Ducky / Picture info)
      marker === 0xed || // APP13 (IPTC / Photoshop)
      marker === 0xfe || // COM (JPEG comment)
      (marker === 0xe2 && !isApp2IccProfile) || // Non-ICC APP2 (FPXR / MPF)
      (marker >= 0xe3 && marker <= 0xeb) || // APP3..APP11 vendor metadata
      marker === 0xef; // APP15 vendor metadata

    if (shouldStrip) {
      removedBytes += segEnd - markerStart;
    } else {
      keptChunks.push(bytes.subarray(markerStart, segEnd));
    }

    offset = segEnd;
  }

  if (removedBytes === 0) {
    return {
      bytes,
      metadataRemoved: false,
      bytesRemoved: 0,
      orientation,
      format: "jpeg",
    };
  }

  return {
    bytes: concatUint8Arrays(keptChunks),
    metadataRemoved: true,
    bytesRemoved: removedBytes,
    orientation,
    format: "jpeg",
  };
}

const PNG_METADATA_CHUNKS = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME"]);

/**
 * Losslessly strips EXIF (`eXIf`), textual metadata (`tEXt`, `iTXt`, `zTXt`), and
 * timestamp (`tIME`) ancillary chunks from a PNG byte stream while preserving all
 * pixel, palette, transparency, gamma, and ICC color chunks intact.
 */
export function stripPngMetadata(bytes: Uint8Array): StripBytesResult {
  if (bytes.length < 24 || !matchesBytesAt(bytes, 0, PNG_SIGNATURE)) {
    return {
      bytes,
      metadataRemoved: false,
      bytesRemoved: 0,
      orientation: null,
      format: "unknown",
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const keptChunks: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;
  let removedBytes = 0;

  while (offset + 12 <= bytes.length) {
    const dataLen = view.getUint32(offset, false);
    const chunkType = asciiAt(bytes, offset + 4, 4);
    const chunkTotalLen = 12 + dataLen;
    if (chunkTotalLen < 12 || offset + chunkTotalLen > bytes.length) {
      // Malformed/truncated chunk — preserve safely instead of corrupting
      keptChunks.push(bytes.subarray(offset));
      break;
    }

    if (PNG_METADATA_CHUNKS.has(chunkType)) {
      removedBytes += chunkTotalLen;
    } else {
      keptChunks.push(bytes.subarray(offset, offset + chunkTotalLen));
    }

    offset += chunkTotalLen;
    if (chunkType === "IEND") {
      break;
    }
  }

  if (removedBytes === 0) {
    return {
      bytes,
      metadataRemoved: false,
      bytesRemoved: 0,
      orientation: null,
      format: "png",
    };
  }

  return {
    bytes: concatUint8Arrays(keptChunks),
    metadataRemoved: true,
    bytesRemoved: removedBytes,
    orientation: null,
    format: "png",
  };
}

/**
 * Losslessly strips `EXIF` and `XMP ` chunks from a RIFF WebP byte stream,
 * clears EXIF/XMP flags in the `VP8X` extended header if present, and updates
 * the RIFF container length header cleanly.
 */
export function stripWebpMetadata(bytes: Uint8Array): StripBytesResult {
  if (
    bytes.length < 20 ||
    asciiAt(bytes, 0, 4) !== "RIFF" ||
    asciiAt(bytes, 8, 4) !== "WEBP"
  ) {
    return {
      bytes,
      metadataRemoved: false,
      bytesRemoved: 0,
      orientation: null,
      format: "unknown",
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const keptChunks: Uint8Array[] = [];
  let offset = 12;
  let removedBytes = 0;

  while (offset + 8 <= bytes.length) {
    const fourCC = asciiAt(bytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const paddedSize = chunkSize + (chunkSize % 2);
    const chunkTotalLen = 8 + paddedSize;
    if (offset + chunkTotalLen > bytes.length) {
      // Handle unpadded final chunk if exact match
      if (offset + 8 + chunkSize === bytes.length) {
        if (fourCC === "EXIF" || fourCC === "XMP ") {
          removedBytes += 8 + chunkSize;
        } else {
          keptChunks.push(bytes.subarray(offset, offset + 8 + chunkSize));
        }
        break;
      }
      keptChunks.push(bytes.subarray(offset));
      break;
    }

    if (fourCC === "EXIF" || fourCC === "XMP ") {
      removedBytes += chunkTotalLen;
    } else if (fourCC === "VP8X" && chunkSize >= 10) {
      const copy = new Uint8Array(bytes.subarray(offset, offset + chunkTotalLen));
      // Clear EXIF (bit 3 = 0x08) and XMP (bit 2 = 0x04) feature flags in VP8X payload byte 0
      copy[8] = copy[8] & ~(0x08 | 0x04);
      keptChunks.push(copy);
    } else {
      keptChunks.push(bytes.subarray(offset, offset + chunkTotalLen));
    }

    offset += chunkTotalLen;
  }

  if (removedBytes === 0) {
    return {
      bytes,
      metadataRemoved: false,
      bytesRemoved: 0,
      orientation: null,
      format: "webp",
    };
  }

  const payload = concatUint8Arrays(keptChunks);
  const out = new Uint8Array(12 + payload.length);
  out.set(bytes.subarray(0, 12), 0);
  out.set(payload, 12);
  // Update RIFF chunk size (total file size - 8)
  const outView = new DataView(out.buffer, out.byteOffset, out.byteLength);
  outView.setUint32(4, out.length - 8, true);

  return {
    bytes: out,
    metadataRemoved: true,
    bytesRemoved: removedBytes,
    orientation: null,
    format: "webp",
  };
}

/**
 * Pure format-detecting binary metadata stripper for JPEG, PNG, and WebP buffers.
 */
export function stripImageMetadataBytes(bytes: Uint8Array): StripBytesResult {
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return stripJpegMetadata(bytes);
  }
  if (bytes.length >= 24 && matchesBytesAt(bytes, 0, PNG_SIGNATURE)) {
    return stripPngMetadata(bytes);
  }
  if (
    bytes.length >= 20 &&
    asciiAt(bytes, 0, 4) === "RIFF" &&
    asciiAt(bytes, 8, 4) === "WEBP"
  ) {
    return stripWebpMetadata(bytes);
  }
  return {
    bytes,
    metadataRemoved: false,
    bytesRemoved: 0,
    orientation: null,
    format: "unknown",
  };
}

async function reencodeBlobViaCanvas(
  blob: Blob,
  preferredMimeType: string
): Promise<{ blob: Blob; mimeType: string } | null> {
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof Image === "undefined") {
    return null;
  }

  const objectUrl = URL.createObjectURL(blob);
  const canvas = document.createElement("canvas");
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.decoding = "async";
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image for EXIF sanitization."));
      el.src = objectUrl;
    });

    const w = img.naturalWidth || 0;
    const h = img.naturalHeight || 0;
    if (w <= 0 || h <= 0) return null;

    // Guard browser canvas max dimension cleanly
    const maxSide = 4096;
    const scale = Math.min(1, maxSide / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const lowerMime = preferredMimeType.toLowerCase().trim();
    const targetMime =
      lowerMime === "image/png"
        ? "image/png"
        : lowerMime === "image/webp"
          ? "image/webp"
          : "image/jpeg";
    const quality = targetMime === "image/png" ? undefined : 0.94;

    const exported = await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((res) => resolve(res), targetMime, quality);
      } catch {
        resolve(null);
      }
    });
    if (!exported || exported.size <= 0) return null;
    return {
      blob: exported,
      mimeType: exported.type || targetMime,
    };
  } catch {
    return null;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Strips EXIF/GPS/XMP/IPTC/comment metadata from an image Blob before cloud upload.
 *
 * - For JPEG with Orientation 1 (or absent), PNG, and WebP: performs lossless binary stripping.
 * - For JPEG with EXIF Orientation 2..8 in the browser: bakes visual orientation via Canvas
 *   so the saved image remains upright and aligned with detection bounding boxes, with zero EXIF.
 * - For other formats (AVIF/HEIC/GIF): re-encodes via browser Canvas when available so
 *   camera/GPS metadata is removed while preserving visual content.
 */
export async function stripImageMetadataBlob(
  blob: Blob,
  resolvedMimeType?: string
): Promise<StripMetadataResult> {
  const effectiveMime = (resolvedMimeType || blob.type || "image/jpeg").toLowerCase().trim();
  const buffer = await blob.arrayBuffer();
  const inputBytes = new Uint8Array(buffer);

  const stripped = stripImageMetadataBytes(inputBytes);

  // Smartphone rotated JPEG (EXIF Orientation 2..8): bake orientation in browser canvas
  // so removing APP1 EXIF never rotates the archived original sideways relative to detections.
  if (
    stripped.format === "jpeg" &&
    stripped.orientation !== null &&
    stripped.orientation !== 1
  ) {
    const baked = await reencodeBlobViaCanvas(blob, "image/jpeg");
    if (baked) {
      return {
        blob: baked.blob,
        mimeType: baked.mimeType,
        metadataRemoved: true,
        bytesRemoved: Math.max(0, inputBytes.length - baked.blob.size),
        method: "canvas-reencode",
      };
    }
  }

  if (stripped.format === "jpeg" || stripped.format === "png" || stripped.format === "webp") {
    const outMime =
      stripped.format === "jpeg"
        ? "image/jpeg"
        : stripped.format === "png"
          ? "image/png"
          : "image/webp";
    const outBlob = stripped.metadataRemoved
      ? new Blob([stripped.bytes as BlobPart], { type: outMime })
      : blob;
    return {
      blob: outBlob,
      mimeType: outMime,
      metadataRemoved: stripped.metadataRemoved,
      bytesRemoved: stripped.bytesRemoved,
      method:
        stripped.format === "jpeg"
          ? "lossless-jpeg"
          : stripped.format === "png"
            ? "lossless-png"
            : "lossless-webp",
    };
  }

  // Fallback for HEIC/AVIF/GIF or other raster formats: canvas re-encode in browser
  const reencoded = await reencodeBlobViaCanvas(blob, effectiveMime);
  if (reencoded) {
    return {
      blob: reencoded.blob,
      mimeType: reencoded.mimeType,
      metadataRemoved: true,
      bytesRemoved: Math.max(0, inputBytes.length - reencoded.blob.size),
      method: "canvas-reencode",
    };
  }

  return {
    blob,
    mimeType: effectiveMime,
    metadataRemoved: false,
    bytesRemoved: 0,
    method: "passthrough",
  };
}

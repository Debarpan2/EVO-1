import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  readJpegExifOrientation,
  stripImageMetadataBlob,
  stripImageMetadataBytes,
  stripJpegMetadata,
  stripPngMetadata,
  stripWebpMetadata,
} from "./stripImageMetadata.ts";

function u16be(v: number): [number, number] {
  return [(v >> 8) & 0xff, v & 0xff];
}

function u32be(v: number): [number, number, number, number] {
  return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}

function u32le(v: number): [number, number, number, number] {
  return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
}

function asciiBytes(str: string): number[] {
  return Array.from(str, (ch) => ch.charCodeAt(0));
}

function buildJpegSegment(marker: number, payload: number[]): number[] {
  const len = payload.length + 2;
  return [0xff, marker, ...u16be(len), ...payload];
}

function buildExifApp1Payload(orientation: number, secretText: string): number[] {
  // Minimal valid little-endian TIFF header with 1 IFD0 entry (tag 0x0112 Orientation) + trailing GPS/device text
  const tiff: number[] = [
    0x49, 0x49, // "II" little-endian
    0x2a, 0x00, // magic 42
    0x08, 0x00, 0x00, 0x00, // IFD0 offset = 8
    0x01, 0x00, // 1 entry
    0x12, 0x01, // Tag 0x0112 (Orientation)
    0x03, 0x00, // Type SHORT (3)
    0x01, 0x00, 0x00, 0x00, // Count = 1
    orientation & 0xff, 0x00, 0x00, 0x00, // Value
    0x00, 0x00, 0x00, 0x00, // Next IFD offset = 0
    ...asciiBytes(secretText),
  ];
  return [...asciiBytes("Exif"), 0x00, 0x00, ...tiff];
}

function buildSyntheticJpegWithExif(orientation = 1): Uint8Array {
  const soi = [0xff, 0xd8];
  const app0 = buildJpegSegment(0xe0, [...asciiBytes("JFIF"), 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const app1Exif = buildJpegSegment(
    0xe1,
    buildExifApp1Payload(orientation, "GPS:23.8103N,90.4125E;iPhone16ProMax;SerialXYZ99")
  );
  const app2Icc = buildJpegSegment(0xe2, [...asciiBytes("ICC_PROFILE"), 0x00, 1, 1, 0xaa, 0xbb]);
  const app13Iptc = buildJpegSegment(0xed, asciiBytes("Photoshop 3.0 PrivateCreatorName"));
  const com = buildJpegSegment(0xfe, asciiBytes("PrivateCameraComment-DoNotUpload"));
  const dqt = buildJpegSegment(0xdb, [0x00, 0x10, 0x11, 0x12]);
  const sosAndScan = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xde, 0xad, 0xbe, 0xef, 0xff, 0xd9];

  return new Uint8Array([
    ...soi,
    ...app0,
    ...app1Exif,
    ...app2Icc,
    ...app13Iptc,
    ...com,
    ...dqt,
    ...sosAndScan,
  ]);
}

function buildPngChunk(type: string, data: number[]): number[] {
  return [...u32be(data.length), ...asciiBytes(type), ...data, 0x11, 0x22, 0x33, 0x44];
}

function buildSyntheticPngWithMetadata(): Uint8Array {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const ihdr = buildPngChunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const exif = buildPngChunk("eXIf", asciiBytes("GPSLatitude=37.7749N;Device=Pixel9Pro"));
  const text = buildPngChunk("tEXt", asciiBytes("Author\0SecretPhotographer"));
  const itxt = buildPngChunk("iTXt", asciiBytes("XML:com.adobe.xmp\0\0\0\0\0<xmp>secret</xmp>"));
  const idat = buildPngChunk("IDAT", [0x78, 0x9c, 0x63, 0x60, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]);
  const iend = buildPngChunk("IEND", []);
  return new Uint8Array([...sig, ...ihdr, ...exif, ...text, ...itxt, ...idat, ...iend]);
}

function buildWebpChunk(fourCC: string, payload: number[]): number[] {
  const padded = payload.length % 2 === 1 ? [...payload, 0x00] : payload;
  return [...asciiBytes(fourCC), ...u32le(payload.length), ...padded];
}

function buildSyntheticWebpWithExif(): Uint8Array {
  // VP8X flags byte: 0x08 (EXIF) | 0x04 (XMP) | 0x10 (Alpha) = 0x1C
  const vp8x = buildWebpChunk("VP8X", [0x1c, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  const vp8 = buildWebpChunk("VP8 ", [0x9d, 0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0xab]);
  const exif = buildWebpChunk("EXIF", asciiBytes("ExifGPS:51.5074N,0.1278W;CameraSecret"));
  const xmp = buildWebpChunk("XMP ", asciiBytes("<x:xmpmeta>PrivateDeviceID</x:xmpmeta>"));
  const body = [...vp8x, ...vp8, ...exif, ...xmp];
  const riffSize = 4 + body.length; // "WEBP" + sub-chunks
  return new Uint8Array([...asciiBytes("RIFF"), ...u32le(riffSize), ...asciiBytes("WEBP"), ...body]);
}

describe("stripImageMetadata — EXIF / GPS / XMP / IPTC removal before cloud storage", () => {
  it("strips APP1 EXIF/GPS, APP13 IPTC, and COM comments from JPEG while preserving JFIF, ICC_PROFILE, DQT, and scan pixels", () => {
    const raw = buildSyntheticJpegWithExif(1);
    assert.equal(readJpegExifOrientation(raw), 1);

    const res = stripJpegMetadata(raw);
    assert.equal(res.format, "jpeg");
    assert.equal(res.metadataRemoved, true);
    assert.ok(res.bytesRemoved > 60);

    const outStr = Buffer.from(res.bytes).toString("latin1");
    assert.equal(outStr.includes("GPS:"), false, "GPS coordinates must be removed");
    assert.equal(outStr.includes("iPhone16ProMax"), false, "Camera model must be removed");
    assert.equal(outStr.includes("PrivateCreatorName"), false, "IPTC APP13 must be removed");
    assert.equal(outStr.includes("PrivateCameraComment"), false, "COM comment must be removed");

    // Visual integrity & color profile preserved
    assert.equal(res.bytes[0], 0xff);
    assert.equal(res.bytes[1], 0xd8);
    assert.equal(outStr.includes("JFIF"), true, "APP0 JFIF preserved");
    assert.equal(outStr.includes("ICC_PROFILE"), true, "APP2 ICC color profile preserved");
    // SOS scan bytes + EOI intact at the tail
    assert.equal(res.bytes[res.bytes.length - 2], 0xff);
    assert.equal(res.bytes[res.bytes.length - 1], 0xd9);
    assert.ok(Buffer.from(res.bytes).includes(Buffer.from([0xde, 0xad, 0xbe, 0xef])));
  });

  it("detects rotated smartphone JPEG EXIF orientation (Orientation=6) accurately", () => {
    const rotated = buildSyntheticJpegWithExif(6);
    assert.equal(readJpegExifOrientation(rotated), 6);

    const res = stripImageMetadataBytes(rotated);
    assert.equal(res.orientation, 6);
    assert.equal(res.metadataRemoved, true);
    assert.equal(Buffer.from(res.bytes).toString("latin1").includes("GPS:"), false);
  });

  it("strips PNG eXIf, tEXt, and iTXt chunks while keeping IHDR, IDAT, and IEND intact", () => {
    const raw = buildSyntheticPngWithMetadata();
    const res = stripPngMetadata(raw);

    assert.equal(res.format, "png");
    assert.equal(res.metadataRemoved, true);
    assert.ok(res.bytesRemoved > 50);

    const outStr = Buffer.from(res.bytes).toString("latin1");
    assert.equal(outStr.includes("GPSLatitude"), false);
    assert.equal(outStr.includes("SecretPhotographer"), false);
    assert.equal(outStr.includes("<xmp>secret</xmp>"), false);
    assert.equal(outStr.includes("IHDR"), true);
    assert.equal(outStr.includes("IDAT"), true);
    assert.equal(outStr.includes("IEND"), true);
  });

  it("strips WebP EXIF and XMP chunks, clears VP8X EXIF/XMP flags, preserves Alpha flag & VP8 data, and updates RIFF size", () => {
    const raw = buildSyntheticWebpWithExif();
    const res = stripWebpMetadata(raw);

    assert.equal(res.format, "webp");
    assert.equal(res.metadataRemoved, true);
    assert.ok(res.bytesRemoved > 40);

    const outStr = Buffer.from(res.bytes).toString("latin1");
    assert.equal(outStr.includes("ExifGPS"), false);
    assert.equal(outStr.includes("PrivateDeviceID"), false);
    assert.equal(outStr.includes("VP8 "), true);
    assert.equal(outStr.includes("VP8X"), true);

    // RIFF header size matches output.length - 8
    const view = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
    assert.equal(view.getUint32(4, true), res.bytes.length - 8);

    // VP8X flags byte at offset 12 + 8 = 20 has EXIF (0x08) & XMP (0x04) cleared, Alpha (0x10) preserved
    assert.equal(res.bytes[20], 0x10);
  });

  it("stripImageMetadataBlob leaves the caller Blob unmodified and returns a clean Blob without EXIF", async () => {
    const raw = buildSyntheticJpegWithExif(1);
    const originalBlob = new Blob([new Uint8Array(raw)], { type: "image/jpeg" });
    const origSize = originalBlob.size;

    const result = await stripImageMetadataBlob(originalBlob, "image/jpeg");
    assert.equal(result.metadataRemoved, true);
    assert.equal(result.method, "lossless-jpeg");
    assert.equal(result.mimeType, "image/jpeg");
    assert.ok(result.blob.size < origSize);
    // Original Blob remains untouched
    assert.equal(originalBlob.size, origSize);

    const cleanBytes = new Uint8Array(await result.blob.arrayBuffer());
    assert.equal(Buffer.from(cleanBytes).toString("latin1").includes("GPS:"), false);
  });

  it("handles empty or non-image buffers safely without throwing", async () => {
    const garbage = new Uint8Array([0x00, 0x01, 0x02, 0x03]);
    const res = stripImageMetadataBytes(garbage);
    assert.equal(res.format, "unknown");
    assert.equal(res.metadataRemoved, false);
    assert.equal(res.bytes.length, 4);

    const blobRes = await stripImageMetadataBlob(new Blob([new Uint8Array(garbage)], { type: "image/jpeg" }), "image/jpeg");
    assert.equal(blobRes.method, "passthrough");
    assert.equal(blobRes.blob.size, 4);
  });
});

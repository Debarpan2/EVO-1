/**
 * Minimal, zero-dependency PKZIP (Store / method 0) archive builder for exporting
 * Ultralytics YOLO datasets (data.yaml, labels/*.txt, manifests, and original images).
 * Runs cleanly in both browser and Node.js runtimes.
 */

export interface ZipEntryInput {
  path: string;
  data: Uint8Array | string;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const textEncoder = new TextEncoder();

export function buildZipArchive(entries: readonly ZipEntryInput[]): Uint8Array {
  const normalized = entries.map((entry) => {
    const cleanPath = entry.path.replace(/^\/+/, "");
    const nameBytes = textEncoder.encode(cleanPath);
    const dataBytes =
      typeof entry.data === "string" ? textEncoder.encode(entry.data) : entry.data;
    return {
      nameBytes,
      dataBytes,
      crc: crc32(dataBytes),
    };
  });

  let localTotalSize = 0;
  let centralTotalSize = 0;
  for (const item of normalized) {
    localTotalSize += 30 + item.nameBytes.length + item.dataBytes.length;
    centralTotalSize += 46 + item.nameBytes.length;
  }

  const totalSize = localTotalSize + centralTotalSize + 22;
  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer);

  const offsets: number[] = [];
  let cursor = 0;

  // Local file headers + file payloads
  for (const item of normalized) {
    offsets.push(cursor);
    view.setUint32(cursor, 0x04034b50, true); // Local file header signature
    view.setUint16(cursor + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(cursor + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(cursor + 8, 0, true); // Compression method 0 (Store)
    view.setUint16(cursor + 10, 0, true); // Mod time
    view.setUint16(cursor + 12, 0, true); // Mod date
    view.setUint32(cursor + 14, item.crc, true); // CRC-32
    view.setUint32(cursor + 18, item.dataBytes.length, true); // Compressed size
    view.setUint32(cursor + 22, item.dataBytes.length, true); // Uncompressed size
    view.setUint16(cursor + 26, item.nameBytes.length, true); // Filename length
    view.setUint16(cursor + 28, 0, true); // Extra length
    cursor += 30;
    output.set(item.nameBytes, cursor);
    cursor += item.nameBytes.length;
    output.set(item.dataBytes, cursor);
    cursor += item.dataBytes.length;
  }

  const centralDirOffset = cursor;

  // Central directory headers
  for (let i = 0; i < normalized.length; i += 1) {
    const item = normalized[i];
    view.setUint32(cursor, 0x02014b50, true); // Central file header signature
    view.setUint16(cursor + 4, 20, true); // Version made by
    view.setUint16(cursor + 6, 20, true); // Version needed
    view.setUint16(cursor + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(cursor + 10, 0, true); // Compression method 0 (Store)
    view.setUint16(cursor + 12, 0, true);
    view.setUint16(cursor + 14, 0, true);
    view.setUint32(cursor + 16, item.crc, true);
    view.setUint32(cursor + 20, item.dataBytes.length, true);
    view.setUint32(cursor + 24, item.dataBytes.length, true);
    view.setUint16(cursor + 28, item.nameBytes.length, true);
    view.setUint16(cursor + 30, 0, true); // Extra
    view.setUint16(cursor + 32, 0, true); // Comment
    view.setUint16(cursor + 34, 0, true); // Disk number start
    view.setUint16(cursor + 36, 0, true); // Internal attrs
    view.setUint32(cursor + 38, 0, true); // External attrs
    view.setUint32(cursor + 42, offsets[i], true); // Relative offset of local header
    cursor += 46;
    output.set(item.nameBytes, cursor);
    cursor += item.nameBytes.length;
  }

  const centralDirSize = cursor - centralDirOffset;

  // End of central directory record
  view.setUint32(cursor, 0x06054b50, true);
  view.setUint16(cursor + 4, 0, true);
  view.setUint16(cursor + 6, 0, true);
  view.setUint16(cursor + 8, normalized.length, true);
  view.setUint16(cursor + 10, normalized.length, true);
  view.setUint32(cursor + 12, centralDirSize, true);
  view.setUint32(cursor + 16, centralDirOffset, true);
  view.setUint16(cursor + 20, 0, true);

  return output;
}

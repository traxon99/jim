import { inflateRawSync } from "node:zlib";

// A workout's heart rate from Garmin's own activity file (issue #972). The
// personal API has no JSON for it: only the FIT file the device recorded, in
// a ZIP. Both formats are read just far enough for heart rate, distance and
// the device's name, which is smaller than Garmin's 1.4 MB SDK.

/** One `record` of a FIT file, in the names Garmin's pushes use. */
export interface FitRecord {
  startTimeInSeconds: number;
  heartRate: number | null;
  totalDistanceInMeters: number | null;
}

export interface FitActivity {
  records: FitRecord[];
  deviceName: string | null;
}

/** Far beyond any real activity; stops a small ZIP unpacking into gigabytes. */
const MAX_FIT_BYTES = 64 * 1024 * 1024;

/** The first .fit file in a ZIP, or null when there isn't one (a manual entry, a GPX upload). */
export function fitFromZip(zip: Uint8Array): Uint8Array | null {
  const data = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  // The end record is last, after a comment of at most 64 KB.
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) return null;
  try {
    let at = data.readUInt32LE(end + 16);
    for (let left = data.readUInt16LE(end + 10); left > 0; left--) {
      if (data.readUInt32LE(at) !== 0x02014b50) return null;
      const method = data.readUInt16LE(at + 10);
      const packed = data.readUInt32LE(at + 20);
      const nameLength = data.readUInt16LE(at + 28);
      const local = data.readUInt32LE(at + 42);
      const name = data.toString("utf8", at + 46, at + 46 + nameLength);
      if (/\.fit$/i.test(name)) {
        const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
        const body = data.subarray(start, start + packed);
        if (method === 0) return body;
        return method === 8 ? inflateRawSync(body, { maxOutputLength: MAX_FIT_BYTES }) : null;
      }
      at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
    }
  } catch {
    // Cut short or not really a ZIP.
  }
  return null;
}

/** Seconds from the Unix epoch to FIT's (1989-12-31). */
const FIT_EPOCH = 631_065_600;
const FILE_ID = 0;
const RECORD = 20;
const DEVICE_INFO = 23;
const TIMESTAMP = 253;

interface Definition {
  message: number;
  littleEndian: boolean;
  fields: { id: number; size: number }[];
  /** Bytes of developer fields after the standard ones. */
  extra: number;
}

/** Reads a FIT file, keeping what came before any damage. */
export function readFit(file: Uint8Array): FitActivity {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const activity: FitActivity = { records: [], deviceName: null };
  try {
    // Files can be chained one after another.
    let start = 0;
    while (start + 12 <= view.byteLength) {
      const header = view.getUint8(start);
      if (view.getUint32(start + 8, false) !== 0x2e464954) break; // ".FIT"
      const end = start + header + view.getUint32(start + 4, true);
      readMessages(view, start + header, Math.min(end, view.byteLength), activity);
      start = end + 2; // the checksum
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return activity;
}

function readMessages(view: DataView, start: number, end: number, activity: FitActivity) {
  const definitions = new Map<number, Definition>();
  let at = start;
  let lastTime = 0;
  while (at < end) {
    const header = view.getUint8(at++);
    const compressed = (header & 0x80) !== 0;
    if (!compressed && header & 0x40) {
      const littleEndian = view.getUint8(at + 1) === 0;
      const definition: Definition = {
        message: view.getUint16(at + 2, littleEndian),
        littleEndian,
        fields: [],
        extra: 0,
      };
      const count = view.getUint8(at + 4);
      at += 5;
      for (let i = 0; i < count; i++, at += 3) {
        definition.fields.push({ id: view.getUint8(at), size: view.getUint8(at + 1) });
      }
      if (header & 0x20) {
        const developer = view.getUint8(at++);
        for (let i = 0; i < developer; i++, at += 3) definition.extra += view.getUint8(at + 1);
      }
      definitions.set(header & 0x0f, definition);
      continue;
    }
    const definition = definitions.get(compressed ? (header >> 5) & 0x03 : header & 0x0f);
    if (!definition) return;
    if (compressed) {
      // Five bits of time, counted on from the last full timestamp.
      const offset = header & 0x1f;
      lastTime += (offset - (lastTime & 0x1f) + 32) & 0x1f;
    }
    let time = compressed ? lastTime : null;
    let heartRate: number | null = null;
    let distance: number | null = null;
    for (const { id, size } of definition.fields) {
      if (id === TIMESTAMP && size === 4) {
        time = view.getUint32(at, definition.littleEndian);
        lastTime = time;
      } else if (definition.message === RECORD && id === 3 && size === 1) {
        heartRate = view.getUint8(at);
      } else if (definition.message === RECORD && id === 5 && size === 4) {
        distance = view.getUint32(at, definition.littleEndian);
      } else if (
        (definition.message === FILE_ID && id === 8) ||
        (definition.message === DEVICE_INFO && id === 27)
      ) {
        activity.deviceName ??= text(view, at, size);
      }
      at += size;
    }
    at += definition.extra;
    if (definition.message === RECORD && time !== null) {
      activity.records.push({
        startTimeInSeconds: time + FIT_EPOCH,
        heartRate: heartRate === 0xff ? null : heartRate,
        totalDistanceInMeters: distance === null || distance === 0xffffffff ? null : distance / 100,
      });
    }
  }
}

function text(view: DataView, at: number, size: number): string | null {
  const bytes = new Uint8Array(view.buffer, view.byteOffset + at, size);
  const stop = bytes.indexOf(0);
  return (
    new TextDecoder()
      .decode(stop < 0 ? bytes : bytes.subarray(0, stop))
      .trim()
      .slice(0, 60) || null
  );
}

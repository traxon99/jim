import { describe, expect, it } from "vitest";
import { fitFromZip, readFit } from "../fit";
import { ACTIVITY_ZIP } from "./activity-zip";

const START = Date.UTC(2026, 11, 23, 23, 0) / 1000;

/** A FIT file around hand-written messages. */
function fit(...messages: number[]) {
  const header = [12, 0x10, 0, 0, messages.length, 0, 0, 0, 0x2e, 0x46, 0x49, 0x54];
  return new Uint8Array([...header, ...messages, 0, 0]);
}

describe("FIT activity files (#972)", () => {
  it("reads heart rate, distance and the device from Garmin's own encoder's file", () => {
    const file = fitFromZip(ACTIVITY_ZIP);
    const { records, deviceName } = readFit(file as Uint8Array);
    expect(deviceName).toBe("CIRQA");
    expect(records).toHaveLength(6);
    expect(records[1]).toEqual({
      startTimeInSeconds: START + 60,
      heartRate: 105,
      totalDistanceInMeters: 12.5,
    });
    expect(records[3]?.heartRate).toBeNull();
  });

  it("reads compressed timestamps, big-endian fields and skips developer fields", () => {
    const { records } = readFit(
      fit(
        // Definition 0: record, big-endian, timestamp + heart rate + one developer field.
        ...[0x60, 0, 1, 0, 20, 2, 253, 4, 0x86, 3, 1, 2, 1, 0, 2, 0],
        ...[0x00, 0, 0, 0, 30, 90, 9, 9],
        // Definition 1: record, heart rate only, for compressed headers.
        ...[0x41, 0, 0, 20, 0, 1, 3, 1, 2],
        // 30 seconds rolls over to 33.
        ...[0x80 | (1 << 5) | 1, 91],
      ),
    );
    expect(records.map((r) => [r.startTimeInSeconds - 631_065_600, r.heartRate])).toEqual([
      [30, 90],
      [33, 91],
    ]);
  });

  it("keeps what came before damage and ignores other files", () => {
    const file = fitFromZip(ACTIVITY_ZIP) as Uint8Array;
    const cut = readFit(file.subarray(0, file.length - 20));
    expect(cut.records.length).toBeGreaterThan(2);
    expect(cut.records.length).toBeLessThan(6);
    expect(fitFromZip(ACTIVITY_ZIP.subarray(0, 40))).toBeNull();
    expect(fitFromZip(new Uint8Array())).toBeNull();
    expect(readFit(new Uint8Array(40)).records).toEqual([]);
  });
});

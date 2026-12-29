import { describe, expect, it } from "vitest";
import { asRecord, asRecordOrParseJson, isRecord } from "./record";

describe("isRecord", () => {
  it("accepts non-null, non-array objects without restricting their prototype", () => {
    expect(isRecord({ key: "value" })).toBe(true);
    expect(isRecord(Object.create(null))).toBe(true);
    expect(isRecord(new Date(0))).toBe(true);
  });

  it("rejects arrays, null, and primitives", () => {
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord("value")).toBe(false);
    expect(isRecord(1)).toBe(false);
  });
});

describe("asRecord", () => {
  it("returns the same object and rejects arrays", () => {
    const value = { key: "value" };
    expect(asRecord(value)).toBe(value);
    expect(asRecord([])).toBeUndefined();
  });
});

describe("asRecordOrParseJson", () => {
  it("accepts both already-decoded and JSON-encoded objects", () => {
    const value = { key: "value" };
    expect(asRecordOrParseJson(value)).toBe(value);
    expect(asRecordOrParseJson(JSON.stringify(value))).toEqual(value);
  });

  it("rejects arrays, malformed JSON, null, and primitives", () => {
    for (const value of [[], "[]", "{", null, "null", undefined, true, "true", 1, "1", '"text"']) {
      expect(asRecordOrParseJson(value)).toBeUndefined();
    }
  });
});

import { describe, expect, it } from "vitest";
import { applyScan, EMPTY_SCAN_STATE, parseScannedCode } from "./injectionVerificationHelpers";

const order = (versionId?: string) =>
  ({ resourceType: "ServiceRequest", id: "3f2a9c01-b7d4-4e5f", meta: { versionId } }) as fhir4.ServiceRequest;
const scan = (raw: string, versionId?: string) =>
  applyScan(EMPTY_SCAN_STATE, raw, { order: order(versionId), patient: undefined, rpNumbers: [1, 2] });

describe("注射ラベルの版の照合", () => {
  it("RP バーコードからオーダー・RP 番号・版を読む", () => {
    expect(parseScannedCode("inj-3f2a9c01b7d4-2-5")).toEqual({
      kind: "injection-rp",
      orderKey: "3F2A9C01B7D4",
      rpNumber: 2,
      version: 5,
    });
    expect(parseScannedCode("99902")).toEqual({ kind: "patient", number: "99902" });
  });

  it("版が同じラベルだけを一致にする", () => {
    expect(scan("INJ-3F2A9C01B7D4-2-5", "5").rpNumbers).toEqual([2]);
    const old = scan("INJ-3F2A9C01B7D4-2-4", "5");
    expect(old.rpNumbers).toEqual([]);
    expect(old.message).toEqual({ text: "指示が変更されています。ラベルを発行し直してください。", error: true });
    expect(scan("INJ-3F2A9C01B7D4-2-10", "9").message?.text).toBe("指示が変更されています。画面を開き直してください。");
  });

  it("版の無いラベルは、変更の無いオーダーでだけ使える", () => {
    expect(scan("INJ-3F2A9C01B7D4-1", "1").rpNumbers).toEqual([1]);
    expect(scan("INJ-3F2A9C01B7D4-1", "2").rpNumbers).toEqual([]);
  });

  it("別のオーダーのラベルは版より先に止める", () => {
    expect(scan("INJ-AAAAAAAAAAAA-1-1", "2").message?.text).toBe("別のオーダーのラベルです。");
  });
});

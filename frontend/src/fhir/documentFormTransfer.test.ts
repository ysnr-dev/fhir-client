import { describe, expect, it } from "vitest";
import {
  appendTransferLines,
  groupTransferRowsByDay,
  sortByReportOrder,
  transferLines,
  transferRowsOfLabResults,
  withoutPartialDay,
  type TransferRow,
} from "./documentFormTransfer";

const lab = (id: string, name: string, at: string, value: number, flag?: string) =>
  ({
    resourceType: "Observation",
    id,
    status: "final",
    code: { text: name, coding: [{ display: name }] },
    effectiveDateTime: at,
    valueQuantity: { value, unit: "U/L" },
    ...(flag && {
      interpretation: [
        { coding: [{ system: "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation", code: flag }] },
      ],
    }),
  }) as fhir4.Observation;

const row = (kind: TransferRow["kind"], id: string, day: string, position: number): TransferRow => ({
  id, kind, day, position, label: id, lines: [id],
});

describe("検査結果の転記", () => {
  const observations = [
    lab("4", "AST", "2026-11-23T08:30:00", 32),
    lab("3", "ALT", "2026-11-23T08:30:00", 48, "H"),
    lab("2", "AST", "2026-10-01T18:00:00", 40),
    lab("1", "AST", "2026-10-01T06:05:00", 90, "H"),
  ];
  const rows = transferRowsOfLabResults(observations);

  it("採血日ごとに束ね、同じ日に繰り返す項目には時刻を添える", () => {
    expect(groupTransferRowsByDay(rows).map((g) => [g.label, ...g.rows.map((r) => r.label)])).toEqual([
      ["2026/11/23", "AST: 32 U/L", "ALT: 48 U/L (H)"],
      ["2026/10/01", "AST(18:00): 40 U/L", "AST(06:05): 90 U/L (H)"],
    ]);
    expect(rows.map((r) => r.abnormal)).toEqual([false, true, false, true]);
  });

  it("同じ時刻の結果は報告書の項目の順、報告書に無いものは最後にする", () => {
    const report = {
      resourceType: "DiagnosticReport",
      id: "r1",
      result: [{ reference: "Observation/3" }, { reference: "Observation/4" }, { reference: "Observation/1" }],
    } as fhir4.DiagnosticReport;
    const extra = lab("5", "CRP", "2026-11-23T08:30:00", 1);
    expect(sortByReportOrder([extra, ...observations], [report]).map((obs) => obs.id)).toEqual(["3", "4", "5", "2", "1"]);
  });

  it("打ち切られた結果からは、途中で切れたいちばん古い日を外す。1 日ぶんだけなら残す", () => {
    expect(withoutPartialDay(observations).map((obs) => obs.id)).toEqual(["4", "3"]);
    expect(withoutPartialDay(observations.slice(0, 2))).toHaveLength(2);
    expect(withoutPartialDay([])).toEqual([]);
  });

  it("日付の古い順に、日ごとに 1 回だけ見出しを付ける", () => {
    expect(transferLines(rows.slice(0, 3), ["lab"])).toEqual([
      "【検査結果 2026/10/01】", "AST(18:00): 40 U/L",
      "【検査結果 2026/11/23】", "AST: 32 U/L", "ALT: 48 U/L (H)",
    ]);
  });
});

describe("transferLines", () => {
  it("選んだ順に関わらず種別の並び、日付の古い順、一覧の順にする。日付の無いものは最後", () => {
    const rows = [
      row("order", "未定", "", 0),
      row("order", "新", "2026-12-01", 1),
      row("condition", "病名2", "", 1),
      row("order", "古", "2026-11-01", 2),
      row("prescription", "処方", "2026-12-20", 0),
      row("condition", "病名1", "", 0),
    ];
    expect(transferLines(rows, ["prescription", "order", "condition"])).toEqual([
      "処方", "古", "新", "未定", "病名1", "病名2",
    ]);
  });
});

describe("appendTransferLines", () => {
  it("複数行の項目は改行、1 行の項目は「、」でつなぎ、見出しの直後には入れない", () => {
    const lines = ["【検査結果 2026/11/23】", "AST: 32", "ALT: 48"];
    expect(appendTransferLines("経過良好", lines, true)).toBe("経過良好\n【検査結果 2026/11/23】\nAST: 32\nALT: 48");
    expect(appendTransferLines("経過良好", lines, false)).toBe("経過良好、【検査結果 2026/11/23】AST: 32、ALT: 48");
    expect(appendTransferLines("", ["糖尿病"], false)).toBe("糖尿病");
  });
});

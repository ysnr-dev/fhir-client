import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentFormField, DocumentFormLayout } from "./documentFormLayout";
import {
  documentFormAuthored,
  documentFormValuesFromResponse,
  previousValuesToCopy,
  staleOptionMessage,
  withoutCopiedValues,
} from "./documentFormQuestionnaire";

function field(id: string, type: DocumentFormField["type"], extra: Partial<DocumentFormField> = {}): DocumentFormField {
  return {
    id, type, label: id, page: 1, x: 0, y: 0, w: 100, h: 20, font_size: 10, align: "left", required: false, ...extra,
  } as DocumentFormField;
}

const layout: DocumentFormLayout = {
  schema_version: 1,
  fields: [
    field("name", "text"),
    field("plan", "textarea"),
    field("kind", "select", { options: ["外来", "入院"] }),
    field("agree", "checkbox"),
    field("visit", "date"),
  ],
};

function response(item: fhir4.QuestionnaireResponseItem[], extra: Partial<fhir4.QuestionnaireResponse> = {}) {
  return { resourceType: "QuestionnaireResponse", status: "completed", item, ...extra } as fhir4.QuestionnaireResponse;
}

describe("documentFormValuesFromResponse", () => {
  it("作成後に種類の変わった項目も、前の値を読む", () => {
    const values = documentFormValuesFromResponse(
      response([
        { linkId: "name", answer: [{ valueCoding: { display: "外来" } }] },
        { linkId: "plan", answer: [{ valueDate: "2026-10-01" }] },
        { linkId: "kind", answer: [{ valueCoding: { display: "往診" } }] },
        { linkId: "visit", answer: [{ valueString: "令和8年10月1日" }] },
      ]),
      layout,
    );
    expect(values).toEqual({ name: "外来", plan: "2026-10-01", kind: "往診", visit: "2026-10-01" });
  });
});

describe("前回値の複写", () => {
  const previous = response([
    { linkId: "name", answer: [{ valueString: "前回の名前" }] },
    { linkId: "plan", answer: [{ valueString: "前回の計画" }] },
    { linkId: "kind", answer: [{ valueCoding: { display: "往診" } }] },
    { linkId: "agree", answer: [{ valueCoding: { display: "agree" } }] },
  ]);

  it("空の項目だけに入れ、選択肢に無い値は写さない", () => {
    expect(Object.keys(previousValuesToCopy(previous, layout, { name: "今回の名前", plan: "" }))).toEqual(["plan", "agree"]);
  });

  it("取消では、複写したあとに書き換えた項目を残す", () => {
    const copied = previousValuesToCopy(previous, layout, { name: "今回の名前" });
    const edited = { name: "今回の名前", ...copied, plan: "書き直した計画" };
    expect(withoutCopiedValues(edited, copied)).toEqual({ name: "今回の名前", plan: "書き直した計画", agree: "" });
  });
});

describe("staleOptionMessage", () => {
  it("選択肢に無い値の残った項目を知らせる", () => {
    expect(staleOptionMessage(layout, { kind: "往診" })).toBe("kindの「往診」は選択肢にありません。選び直してください。");
    expect(staleOptionMessage(layout, { kind: "外来", name: "往診" })).toBeNull();
    expect(staleOptionMessage(layout, {})).toBeNull();
  });
});

describe("documentFormAuthored", () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-12-31T10:20:30+09:00") }));
  afterEach(() => void vi.useRealTimers());

  it("診療日の日付にそろえる", () => {
    expect(documentFormAuthored("2026-12-31")).toBe("2026-12-31T10:20:30+09:00");
    expect(documentFormAuthored("2026-12-01")).toBe("2026-12-01T10:20:00+09:00");
  });

  it("更新では、診療日を変えたときだけ替える", () => {
    const previous = { date: "2026-12-01", response: response([], { authored: "2026-12-01T09:00:00+09:00" }) };
    expect(documentFormAuthored("2026-12-01", previous)).toBe("2026-12-01T09:00:00+09:00");
    expect(documentFormAuthored("2026-12-05", previous)).toBe("2026-12-05T10:20:00+09:00");
  });
});

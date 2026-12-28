import { describe, expect, it } from "vitest";
import type { LabContainer, LabOrderItem, LabSpecimen } from "../api/masterClient";
import type { LabOrderItemLine } from "./labOrderHelpers";
import {
  dropCoveredPanels,
  expandLabPanels,
  labLineOf,
  labPanelFor,
  optionalLabItems,
  removeLabItem,
  resolveLabLines,
  settledPanelCodes,
  unorderableLabLines,
  type LabLineMaster,
  type LabPanelMembers,
} from "./labOrderSelection";

const DAY = "2026-12-28";

const row = (code: string, extra: Partial<LabOrderItem> = {}) =>
  ({
    order_item_code: code,
    name: code,
    short_name: null,
    specimen_code: "250",
    container_code: null,
    kind: "single",
    valid_from: null,
    valid_to: null,
    execution_type: null,
    outsource_organization_id: null,
    ...extra,
  }) as LabOrderItem;

const rows = [
  row("PREOP", { kind: "panel", specimen_code: null }),
  row("CHEM", { kind: "panel", specimen_code: null }),
  row("RENAL", { kind: "panel" }),
  row("TP"),
  row("BUN"),
  row("CA"),
  row("GLU", { specimen_code: "245" }),
  row("GAS", { specimen_code: "223", container_code: "T09" }),
  row("OLD", { valid_to: "2026-12-27" }),
  row("B12", { execution_type: "outsourced" }),
];

const master: LabLineMaster = {
  items: new Map(rows.map((r) => [r.order_item_code, r])),
  specimens: [
    { specimen_code: "250", name: "血清", default_container_code: "T01" },
    { specimen_code: "245", name: "血漿", default_container_code: "T06" },
    { specimen_code: "223", name: "動脈血", default_container_code: "" },
  ] as LabSpecimen[],
  containers: [
    { container_code: "T01", name: "分離剤管" },
    { container_code: "T06", name: "血糖管" },
  ] as LabContainer[],
  settings: { default_organization_id: "lab1" },
  labNames: new Map([["lab1", "検査センター"]]),
};

const members: LabPanelMembers = new Map([
  ["PREOP", [{ code: "CHEM", required: true }, { code: "GAS", required: false }, { code: "OLD", required: true }]],
  ["CHEM", [{ code: "TP", required: true }, { code: "BUN", required: true }, { code: "GLU", required: true }]],
  ["RENAL", [{ code: "BUN", required: true }, { code: "CA", required: true }]],
]);

const pick = (code: string, parentCode = "", extra: Partial<LabOrderItemLine> = {}) => ({
  ...labLineOf(master.items.get(code) ?? row(code), parentCode, master),
  ...extra,
});
const tree = (lines: LabOrderItemLine[]) => lines.map((l) => (l.parentCode ? `${l.parentCode}>${l.code}` : l.code));
const expand = (lines: LabOrderItemLine[], settled = settledPanelCodes(lines)) =>
  expandLabPanels(lines, members, settled, master, DAY).lines;

describe("expandLabPanels", () => {
  it("パネルの中のパネルも末端まで入れ、任意の項目と期限切れの項目は入れない", () => {
    expect(tree(expand([pick("PREOP")]))).toEqual(["PREOP", "PREOP>CHEM", "CHEM>TP", "CHEM>BUN", "CHEM>GLU"]);
  });

  it("単独で選んでいた項目はパネルに寄せ、別のパネルの構成項目は動かさない", () => {
    expect(tree(expand([pick("BUN"), pick("CHEM")]))).toEqual(["CHEM>BUN", "CHEM", "CHEM>TP", "CHEM>GLU"]);
    const chem = expand([pick("CHEM")]);
    expect(tree(expand([...chem, pick("RENAL")]))).toEqual([...tree(chem), "RENAL", "RENAL>CA"]);
  });

  it("構成項目を持つパネルと登録済みのパネルは展開しない(外した項目が復活しない)", () => {
    const edited = [pick("CHEM"), pick("TP", "CHEM")];
    expect(tree(expand(edited))).toEqual(tree(edited));
    expect(tree(expand([pick("CHEM", "", { id: "1" })]))).toEqual(["CHEM"]);
  });

  it("セットの中の展開していないパネルは展開する", () => {
    expect(tree(expand([pick("PREOP"), pick("CHEM", "PREOP")]))).toContain("CHEM>TP");
  });

  it("相互に入れ子のパネルでも止まる", () => {
    const loop: LabPanelMembers = new Map([
      ["CHEM", [{ code: "RENAL", required: true }]],
      ["RENAL", [{ code: "CHEM", required: true }]],
    ]);
    expect(tree(expandLabPanels([pick("CHEM")], loop, new Set(), master, DAY).lines)).toEqual(["CHEM", "CHEM>RENAL"]);
  });
});

describe("removeLabItem", () => {
  it("残っているセットの必須項目は残す", () => {
    const lines = expand([...expand([pick("CHEM")]), pick("RENAL")]);
    expect(tree(removeLabItem(lines, members, "CHEM"))).toEqual(["RENAL>BUN", "RENAL", "RENAL>CA"]);
  });

  it("構成項目を全部外したパネルは一緒に外れる", () => {
    let lines = [pick("PREOP"), pick("CHEM", "PREOP"), pick("TP", "CHEM"), pick("BUN", "CHEM")];
    lines = removeLabItem(lines, members, "TP");
    expect(tree(lines)).toEqual(["PREOP", "PREOP>CHEM", "CHEM>BUN"]);
    expect(removeLabItem(lines, members, "BUN")).toEqual([]);
  });
});

describe("labPanelFor / optionalLabItems", () => {
  it("外した構成項目や任意の項目は、選択中のパネルにぶら下げて足す", () => {
    const lines = expand([pick("PREOP")]);
    expect(labPanelFor(lines, members, "GAS")).toBe("PREOP");
    expect(labPanelFor(lines, members, "CA")).toBe("");
    const options = () => optionalLabItems(lines, members, master.items, DAY);
    expect(options().map((o) => [o.panel.code, o.options.map((i) => i.order_item_code)])).toEqual([["PREOP", ["GAS"]]]);
    lines.push(pick("GAS", "PREOP"));
    expect(options()).toEqual([]);
  });
});

describe("dropCoveredPanels", () => {
  it("構成項目が全部ほかのパネルに入っているパネルを除く", () => {
    const small: LabPanelMembers = new Map([...members, ["RENAL", [{ code: "BUN", required: true }]]]);
    const lines = [...expand([pick("CHEM")]), pick("RENAL")];
    expect(tree(dropCoveredPanels(lines, small))).not.toContain("RENAL");
    expect(tree(dropCoveredPanels([pick("RENAL")], small))).toEqual(["RENAL"]);
  });
});

describe("resolveLabLines", () => {
  it("これから登録する明細だけを今のマスタにそろえる", () => {
    const stale = { specimenCode: "999", specimenName: "旧検体", containerCode: "T99" };
    const [fresh, saved] = resolveLabLines([pick("TP", "", stale), pick("BUN", "", { ...stale, id: "1" })], master);
    expect(fresh).toMatchObject({ specimenCode: "250", specimenName: "血清", containerCode: "T01" });
    expect(saved).toMatchObject(stale);
  });

  it("構成項目は自分の行き先を持ち、外注に出すパネルの構成項目はパネルに従う", () => {
    const [set, tp, b12] = resolveLabLines([pick("CHEM"), pick("TP", "CHEM"), pick("B12", "CHEM")], master);
    expect([set, tp, b12].map((l) => l.outsourceOrganizationId)).toEqual(["", "", "lab1"]);

    const items = new Map(master.items).set("CHEM", row("CHEM", { execution_type: "outsourced" }));
    const [, member] = resolveLabLines([pick("CHEM"), pick("TP", "CHEM")], { ...master, items });
    expect(member.outsourceOrganizationName).toBe("検査センター");
  });

  it("検体や採取管を決めていない構成項目は親のパネルに従う", () => {
    const items = new Map(master.items)
      .set("RENAL", row("RENAL", { container_code: "T06" }))
      .set("CA", row("CA", { specimen_code: null }));
    const [, bun, ca, glu] = resolveLabLines(
      [pick("RENAL"), pick("BUN", "RENAL"), pick("CA", "RENAL"), pick("GLU", "RENAL")],
      { ...master, items },
    );
    expect(bun).toMatchObject({ specimenCode: "250", containerCode: "T06", containerName: "血糖管" });
    expect(ca).toMatchObject({ specimenCode: "250", containerCode: "T06" });
    expect(glu).toMatchObject({ specimenCode: "245", containerCode: "T06" });
  });
});

describe("unorderableLabLines", () => {
  it("期限切れとマスタに無い項目を返し、登録済みの明細は対象にしない", () => {
    const lines = [pick("TP"), pick("OLD"), pick("GONE"), pick("OLD", "", { id: "1" })];
    expect(unorderableLabLines(lines, master.items, DAY).map((l) => l.code)).toEqual(["OLD", "GONE"]);
  });
});

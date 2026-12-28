import { describe, expect, it } from "vitest";
import {
  buildLabOrderBundle,
  emptyLabOrderForm,
  groupBySpecimen,
  labOrderItemRequests,
  labOrderItems,
  type LabOrderItemLine,
  type LabSpecimenGroup,
} from "./labOrderHelpers";
import { labTubeGroups } from "./labSpecimenHelpers";
import { JLAC11_SPECIMEN_SYSTEM } from "./labResultHelpers";

const SERUM = { specimenCode: "250", specimenName: "血清", containerCode: "T01", containerName: "分離剤管" };
const PLASMA = { specimenCode: "245", specimenName: "血漿", containerCode: "T06", containerName: "血糖管" };
const BLOOD = { specimenCode: "212", specimenName: "全血", containerCode: "T03", containerName: "EDTA管" };

const line = (code: string, parentCode = "", extra: Partial<LabOrderItemLine> = {}): LabOrderItemLine => ({
  id: "",
  code,
  name: code,
  shortName: "",
  jlacCode: "",
  jlacCodeSystem: "",
  specimenCode: "",
  specimenName: "",
  containerCode: "",
  containerName: "",
  parentCode,
  outsourceOrganizationId: "",
  outsourceOrganizationName: "",
  ...extra,
});

const nested = [
  line("術前"),
  line("血算", "術前", BLOOD),
  line("WBC", "血算", BLOOD),
  line("生化", "術前"),
  line("TP", "生化", SERUM),
  line("血糖", "生化", PLASMA),
];

const shape = (groups: LabSpecimenGroup[]) =>
  groups.map((g) => [g.specimenCode, g.entries.map((e) => [e.item.code, ...e.members.map((m) => m.code)].join("/"))]);

const tube = (code: string, container = ""): fhir4.Specimen => ({
  resourceType: "Specimen",
  ...(code ? { type: { coding: [{ system: JLAC11_SPECIMEN_SYSTEM, code }] } } : {}),
  ...(container
    ? { container: [{ type: { coding: [{ system: "http://fhir-client.local/CodeSystem/lab-container", code: container }] } }] }
    : {}),
});

describe("groupBySpecimen", () => {
  it("検体がまたがるセットは、管ごとにその管のぶんを並べる", () => {
    expect(shape(groupBySpecimen(nested))).toEqual([
      ["212", ["術前/血算"]],
      ["245", ["術前/血糖"]],
      ["250", ["術前/TP"]],
    ]);
  });

  it("中身が 1 本の管に収まるパネルはばらさない", () => {
    const items = [line("肝機能"), line("AST", "肝機能", SERUM), line("ALT", "肝機能", SERUM)];
    expect(shape(groupBySpecimen(items))).toEqual([["250", ["肝機能/AST/ALT"]]]);
  });

  it("採取管と外注先が違えば別の管にし、採取管の無い項目は同じ検体の管に入れる", () => {
    const items = [
      line("a", "", SERUM),
      line("b", "", { ...SERUM, containerCode: "T10" }),
      line("c", "", { ...SERUM, outsourceOrganizationId: "lab1" }),
      line("d", "", { specimenCode: "250" }),
    ];
    expect(shape(groupBySpecimen(items))).toEqual([["250", ["a", "d"]], ["250", ["b"]], ["250", ["c"]]]);
  });
});

describe("labTubeGroups", () => {
  it("セットを 1 本の管にまとめて発行してあれば、そのまとめ方を保つ", () => {
    expect(shape(labTubeGroups(nested, [tube("")]))).toEqual([["", ["術前/血算/生化"]]]);
  });

  it("未発行と、検体ごとに発行したオーダーは検体ごとの管", () => {
    expect(labTubeGroups(nested, [])).toHaveLength(3);
    expect(labTubeGroups(nested, [tube("212", "T03"), tube("245", "T06"), tube("250", "T01")])).toHaveLength(3);
  });

  it("検体未設定の単独項目の管は、セットの管とみなさない", () => {
    expect(labTubeGroups([...nested, line("他")], [tube("")]).map((g) => g.specimenCode)).toEqual(["212", "245", "250", ""]);
  });
});

describe("入れ子のパネルの保存と読み出し", () => {
  it("親子を段数ぶん basedOn でつなぎ、同じ形に戻る", () => {
    const bundle = buildLabOrderBundle({ ...emptyLabOrderForm(), items: nested }, "p1", {} as never);
    // 上流の採番を模して urn を id に置き換える。
    let json = JSON.stringify(bundle);
    bundle.entry!.forEach((entry, i) => {
      json = json.replaceAll(entry.fullUrl!, `ServiceRequest/${i}`);
    });
    const requests = (JSON.parse(json) as fhir4.Bundle).entry!.map(
      (entry, i) => ({ ...entry.resource, id: String(i) }) as fhir4.ServiceRequest,
    );
    const items = labOrderItems(requests[0], labOrderItemRequests([...requests].reverse(), "0"));
    expect(items.map(({ code, parentCode }) => [code, parentCode])).toEqual(
      nested.map(({ code, parentCode }) => [code, parentCode]),
    );
  });
});

import type { LabContainer, LabOrderItem, LabSpecimen } from "../api/masterClient";
import type { LabOrderItemLine } from "./labOrderHelpers";
import { outsourceOrganizationIdOf, type LabOutsourceSettings } from "./labOutsourceHelpers";
import { releaseItems } from "./orderItemSelection";

// 検体検査オーダーの項目の選択。パネルの中にパネルを入れ子にできるので(術前セット → 生化学セット →
// ナトリウム及びクロール)、選んだパネルは末端まで展開し、段ごとに親を parentCode に持つ。
// 同じ項目は一覧に 1 行しか入れない。

/** パネルの構成項目。required でないもの(任意・条件付き)は、選ばれるまで入れない。 */
export interface LabPanelMember {
  code: string;
  required: boolean;
}

/** パネルコード → 構成項目。入れ子のパネルの分も入っている。 */
export type LabPanelMembers = ReadonlyMap<string, LabPanelMember[]>;

/** 明細に写す値を決めるのに要るマスタと施設設定。 */
export interface LabLineMaster {
  items: ReadonlyMap<string, LabOrderItem>;
  specimens: LabSpecimen[];
  containers: LabContainer[];
  settings: LabOutsourceSettings;
  /** 外注先の Organization.id → 名称。 */
  labNames: ReadonlyMap<string, string>;
}

/** その日にオーダーできる項目か(有効期間内か)。 */
export function isOrderableLabItem(
  item: Pick<LabOrderItem, "valid_from" | "valid_to">,
  day: string,
): boolean {
  return (!item.valid_from || item.valid_from <= day) && (!item.valid_to || item.valid_to >= day);
}

/**
 * マスタの検査オーダー項目を、オーダーに写す 1 行に変換する。採取管は項目の指定が優先で、
 * 無ければ検体マスタの既定採取管を使う(マスタ画面と同じ決め方)。
 */
export function labLineOf(item: LabOrderItem, parentCode: string, master: LabLineMaster): LabOrderItemLine {
  const specimen = master.specimens.find((s) => s.specimen_code === item.specimen_code);
  const containerCode = item.container_code || specimen?.default_container_code || "";
  const organizationId = outsourceOrganizationIdOf(item, master.settings);
  return {
    // 画面で足した項目は登録時に採番されるので、この時点では id を持たない。
    id: "",
    code: item.order_item_code,
    name: item.name,
    shortName: item.short_name ?? "",
    jlacCode: item.jlac_code ?? "",
    jlacCodeSystem: item.jlac_code_system ?? "",
    specimenCode: item.specimen_code ?? "",
    specimenName: specimen?.name ?? "",
    containerCode,
    containerName: master.containers.find((c) => c.container_code === containerCode)?.name ?? "",
    parentCode,
    outsourceOrganizationId: organizationId,
    outsourceOrganizationName: master.labNames.get(organizationId) ?? "",
  };
}

/**
 * これから登録する明細(id なし)を今のマスタの内容にそろえる。オーダーセット・パス・DO から来た
 * 明細も同じ。登録済みの明細(id あり)は、登録したときの写しのまま動かさない。
 *
 * 構成項目は自分の検体・採取管・外注先を持つ。親のパネルに従うのは次のとき。
 * - 検体を決めていない項目 … 親の検体と採取管
 * - 採取管を決めていない項目 … 検体が同じ親に採取管の指定があれば、その採取管
 * - 外注に出すパネルの構成項目 … パネルの外注先
 */
export function resolveLabLines(lines: LabOrderItemLine[], master: LabLineMaster): LabOrderItemLine[] {
  type Resolved = { line: LabOrderItemLine; containerFixed: boolean };
  const lineByCode = new Map(lines.map((line) => [line.code, line]));
  const resolvedByCode = new Map<string, Resolved>();

  function resolve(line: LabOrderItemLine): Resolved {
    const known = resolvedByCode.get(line.code);
    if (known) return known;
    const row = line.id ? undefined : master.items.get(line.code);
    const result: Resolved = {
      line: row ? labLineOf(row, line.parentCode, master) : line,
      containerFixed: Boolean(row?.container_code),
    };
    // 親をたどる前に置く(親子が循環していても止まるように)。
    resolvedByCode.set(line.code, result);
    const parentLine = lineByCode.get(line.parentCode);
    if (!row || !parentLine) return result;

    const parent = resolve(parentLine);
    const ownsContainer = row.specimen_code
      ? result.containerFixed || !parent.containerFixed || parent.line.specimenCode !== row.specimen_code
      : false;
    if (!ownsContainer) {
      const { specimenCode, specimenName, containerCode, containerName } = parent.line;
      result.line = { ...result.line, specimenCode, specimenName, containerCode, containerName };
      result.containerFixed = parent.containerFixed;
    }
    if (parent.line.outsourceOrganizationId) {
      const { outsourceOrganizationId, outsourceOrganizationName } = parent.line;
      result.line = { ...result.line, outsourceOrganizationId, outsourceOrganizationName };
    }
    return result;
  }

  return lines.map((line) => resolve(line).line);
}

/** これから登録する明細のうち、その日にオーダーできないもの(期限切れ・マスタから消えた項目)。 */
export function unorderableLabLines(
  lines: LabOrderItemLine[],
  items: ReadonlyMap<string, LabOrderItem>,
  day: string,
): LabOrderItemLine[] {
  return lines.filter((line) => {
    if (line.id) return false;
    const row = items.get(line.code);
    return !row || !isOrderableLabItem(row, day);
  });
}

/**
 * 最初から入っているパネルのうち、展開を済ませた扱いにするもの。登録済みの明細と、構成項目を
 * 持っているパネル(登録時に外した構成項目が復活しないように)。
 */
export function settledPanelCodes(lines: LabOrderItemLine[]): Set<string> {
  const parents = new Set(lines.map((line) => line.parentCode));
  return new Set(lines.filter((line) => line.id || parents.has(line.code)).map((line) => line.code));
}

/**
 * まだ展開していないパネル(settled に無いもの)に、必須の構成項目を末端まで入れる。
 * 単独で選んでいた項目は、二重に入らないようパネルの構成項目に寄せる。別のパネルの構成項目に
 * なっている項目は、そのパネルに置いたままにする。
 * オーダーできない項目は入れない。expanded は今回展開したパネル。
 */
export function expandLabPanels(
  lines: LabOrderItemLine[],
  members: LabPanelMembers,
  settled: ReadonlySet<string>,
  master: LabLineMaster,
  day: string,
): { lines: LabOrderItemLine[]; expanded: string[] } {
  const next = [...lines];
  const expanded: string[] = [];
  const pending = lines.map((line) => line.code).filter((code) => !settled.has(code));

  for (let i = 0; i < pending.length; i += 1) {
    const panelCode = pending[i];
    const panelMembers = members.get(panelCode);
    if (!panelMembers) continue;
    expanded.push(panelCode);

    for (const member of panelMembers) {
      if (!member.required) continue;
      const index = next.findIndex((line) => line.code === member.code);
      if (index >= 0) {
        if (!next[index].parentCode && !ancestorCodes(next, panelCode).has(member.code)) {
          next[index] = { ...next[index], parentCode: panelCode };
        }
        continue;
      }
      const row = master.items.get(member.code);
      if (!row || !isOrderableLabItem(row, day)) continue;
      next.push(labLineOf(row, panelCode, master));
      pending.push(member.code);
    }
  }

  return { lines: next, expanded };
}

/** 自分自身と、親をたどって届く項目のコード。 */
function ancestorCodes(lines: LabOrderItemLine[], code: string): Set<string> {
  const reached = new Set<string>();
  let current: string | undefined = code;
  while (current && !reached.has(current)) {
    reached.add(current);
    current = lines.find((line) => line.code === current)?.parentCode;
  }
  return reached;
}

/** 項目を足すときの親。選択中のパネルの構成項目ならそのパネル、そうでなければ空(単独)。 */
export function labPanelFor(lines: LabOrderItemLine[], members: LabPanelMembers, code: string): string {
  return lines.find((line) => members.get(line.code)?.some((m) => m.code === code))?.code ?? "";
}

/**
 * 項目を外す。残っているパネルの必須の構成項目はそちらに付け替える。構成項目を全部外したパネルは、
 * 何も依頼しない明細になるので一緒に外す。
 */
export function removeLabItem(
  lines: LabOrderItemLine[],
  members: LabPanelMembers,
  code: string,
): LabOrderItemLine[] {
  const requiredCodesOf = (panel: string) =>
    (members.get(panel) ?? []).filter((m) => m.required).map((m) => m.code);

  let next = lines;
  let target: string | undefined = code;
  while (target) {
    const parentCode: string | undefined = next.find((line) => line.code === target)?.parentCode;
    next = releaseItems(next, [target], requiredCodesOf);
    const emptied =
      parentCode &&
      !next.some((line) => line.parentCode === parentCode) &&
      !requiredCodesOf(parentCode).some((c) => next.some((line) => line.code === c));
    target = emptied ? parentCode : undefined;
  }
  return next;
}

/**
 * 構成項目がすべて別のパネルに入っているパネルを除く。中身の無いパネルを明細に残すと、結果の入力と
 * 会計がマスタの構成で展開し直し、同じ項目を二重に扱うため。登録済みの明細は除かない。
 */
export function dropCoveredPanels(lines: LabOrderItemLine[], members: LabPanelMembers): LabOrderItemLine[] {
  let next = lines;
  for (;;) {
    const codes = new Set(next.map((line) => line.code));
    const parents = new Set(next.map((line) => line.parentCode));
    const kept = next.filter(
      (line) =>
        line.id ||
        parents.has(line.code) ||
        !(members.get(line.code) ?? []).some((m) => m.required && codes.has(m.code)),
    );
    if (kept.length === next.length) return next;
    next = kept;
  }
}

/** 選択中のパネルの構成のうち、まだ選んでいない任意の項目。同じ項目は最初のパネルにだけ出す。 */
export function optionalLabItems(
  lines: LabOrderItemLine[],
  members: LabPanelMembers,
  items: ReadonlyMap<string, LabOrderItem>,
  day: string,
): { panel: LabOrderItemLine; options: LabOrderItem[] }[] {
  const shown = new Set(lines.map((line) => line.code));
  return lines.flatMap((panel) => {
    const options: LabOrderItem[] = [];
    for (const member of members.get(panel.code) ?? []) {
      const row = items.get(member.code);
      if (member.required || shown.has(member.code) || !row || !isOrderableLabItem(row, day)) continue;
      shown.add(member.code);
      options.push(row);
    }
    return options.length > 0 ? [{ panel, options }] : [];
  });
}

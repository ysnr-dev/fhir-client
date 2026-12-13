import { useMemo, useState, type FormEvent } from "react";
import type {
  PerformDatasetDetail,
  PerformDatasetDetailType,
  Medicine,
  MedicalMaterial,
  MedicalProcedure,
} from "../api/masterClient";
import { useLotRequiredCodes } from "../api/masterQueries";
import { useCurrentPractitioner } from "../api/authQueries";
import { toDateTimeInput } from "../fhir/clinicalNoteHelpers";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import type {
  ExamMaterialLine,
  ExamMedicineLine,
  ExamPerformFormValues,
  ExamProcedureLine,
} from "../fhir/examResultHelpers";
import type { CodeOption } from "../fhir/injectionHelpers";
import { duplicateLotIndexes } from "../fhir/lotNumberHelpers";
import { replaceAt } from "../lib/arrays";
import {
  buildDatasetPick,
  dedupeDatasetDetails,
  type DatasetPickProps,
} from "./DatasetPickList";
import { ErrorBanner } from "./ErrorBanner";
import { LotColumnHeading, LotNumberCell } from "./LotNumberCell";
import { MedicalMaterialSearchModal } from "./MedicalMaterialSearchModal";
import { MedicalProcedureSearchModal } from "./MedicalProcedureSearchModal";
import { MedicineSearchModal } from "./MedicineSearchModal";
import { Modal } from "./Modal";
import { RemoveRowButton } from "./RemoveRowButton";

// 生理検査・内視鏡・処置の実施入力。放射線検査(docs/rad-result-design.md)と同じ形。
//
// 送信先を持たない入力欄で、使い道は 2 つ:
// - 部門一覧の「実施」… 部門の *PerformModal が包み、実施記録(Procedure 一式)と
//   Task の完了を 1 つの transaction で登録する。
// - オーダー画面の「即実施」… 入力値だけを受け取り、オーダーの登録と同じ
//   transaction に積む(部門の *OrderForm)。
//
// 初期表示は、オーダーに載っている項目に紐付く実施入力データセットの明細を
// マージしたもの。薬剤も器材も無い実施が件数の大半なので、何も足さずに
// そのまま「登録」で終われるようにしている。
//
// 放射線と違い被曝線量の欄は無い。器材は施設内の器材マスタを挟まず、算定コードである
// 特定保険医療材料を直接選ぶ。薬剤は造影剤に限らないので、造影剤区分では絞らない。

type Adding = "procedure" | "medicine" | "material" | null;

/** 部門ごとの違い。部門の *PerformModal が定数で持つ。 */
export interface ExamPerformInputConfig {
  /** 実施対象の見出し(「検査内容」など)と、項目が無いときの文言。 */
  itemsLabel: string;
  emptyItemsText: string;
  /** 部門の実施入力データセットの hook(`*DatasetHooks`)。 */
  datasetHooks: {
    useLinesForItems: (itemCodes: string[]) => {
      details: PerformDatasetDetail[];
      error: unknown;
      isLoading: boolean;
    };
  };
  routeOptions: CodeOption[];
  routeDisplay: (code: string) => string;
  /** 薬剤のロット番号の欄を出すか(部門の実施記録がロット番号を書くか)。 */
  recordsLotNumber: boolean;
  /** 診療行為の検索で最初に開く章。省くと検索モーダルの既定。 */
  procedureSection?: string;
}

export interface ExamPerformInputProps {
  /** 実施対象の項目。データセット由来の初期明細の取得と、実施対象の表示に使う。 */
  items: { code: string; name: string }[];
  /**
   * 入力済みの内容。即実施で入力し直すときに渡す(データセット由来の初期行では
   * なく、前に入れた内容から始める)。
   */
  initialValues?: ExamPerformFormValues | null;
  submitLabel: string;
  submitting?: boolean;
  submitError?: unknown;
  onSubmit: (values: ExamPerformFormValues) => void;
  onClose: () => void;
}

export function ExamPerformInputModal({
  config,
  items,
  initialValues = null,
  submitLabel,
  submitting = false,
  submitError,
  onSubmit,
  onClose,
}: ExamPerformInputProps & { config: ExamPerformInputConfig }) {
  const { practitionerId, practitioner } = useCurrentPractitioner();

  const itemCodes = useMemo(() => items.map((item) => item.code), [items]);
  const dataset = config.datasetHooks.useLinesForItems(itemCodes);

  const [performedAt, setPerformedAt] = useState(
    () => initialValues?.performedAt ?? toDateTimeInput(new Date()),
  );
  const [comment, setComment] = useState(initialValues?.comment ?? "");
  const [adding, setAdding] = useState<Adding>(null);

  const datasetDetails = useMemo(() => dedupeDatasetDetails(dataset.details), [dataset.details]);

  // データセット由来の初期行。読み込み後に一度だけ作り、以降は画面の編集を優先する
  // (差し替えると入力中の数量が戻ってしまう)。入力済みの内容を渡された場合は、
  // それを最初の編集内容として扱う(データセットで上書きしない)。
  const initial = useMemo(() => initialLines(datasetDetails), [datasetDetails]);
  const [edited, setEdited] = useState<Lines | null>(() =>
    initialValues
      ? {
          procedures: initialValues.procedures,
          medicines: initialValues.medicines,
          materials: initialValues.materials,
        }
      : null,
  );
  const lines = edited ?? initial;

  // ロット番号を記録する薬(薬剤付加情報)。対象の薬が 1 つでもあればロットの列を出す。
  const lotCodes = useLotRequiredCodes(
    config.recordsLotNumber ? lines.medicines.map((line) => line.medicineCode) : [],
  );
  const showLot =
    config.recordsLotNumber &&
    lines.medicines.some((line) => lotCodes.has(line.medicineCode) || line.lotNumber);
  const missingLot = lines.medicines.some(
    (line) => lotCodes.has(line.medicineCode) && !line.lotNumber?.trim(),
  );
  const duplicateLots = duplicateLotIndexes(
    config.recordsLotNumber
      ? lines.medicines.map((line) => ({ code: line.medicineCode, lotNumber: line.lotNumber }))
      : [],
  );

  function patch(next: Partial<Lines>) {
    setEdited({ ...lines, ...next });
  }

  /** データセットの明細を 1 行足す。3 種で同じ形なので 1 つにまとめる。 */
  function addDatasetDetail(detail: PerformDatasetDetail) {
    const next: Lines = {
      procedures: [...lines.procedures],
      medicines: [...lines.medicines],
      materials: [...lines.materials],
    };
    pushDetail(next, detail);
    setEdited(next);
    setAdding(null);
  }

  /**
   * 検索モーダルに渡す「この項目のデータセットに登録されている候補」。初期値OFF で
   * 登録した薬剤・器材は、これが無いと全件検索から名称で探すしかない。
   */
  function datasetPick(type: PerformDatasetDetailType): DatasetPickProps {
    return buildDatasetPick({
      details: datasetDetails,
      type,
      addedCodes: new Set(
        type === "procedure"
          ? lines.procedures.map((line) => line.code)
          : type === "medicine"
            ? lines.medicines.map((line) => line.medicineCode)
            : lines.materials.map((line) => line.code),
      ),
      routeDisplay: config.routeDisplay,
      onAdd: addDatasetDetail,
    });
  }

  const values: ExamPerformFormValues = {
    performedAt,
    performerId: practitionerId ?? "",
    performerName: practitioner ? practitionerDisplayName(practitioner) : "",
    procedures: lines.procedures,
    medicines: lines.medicines,
    materials: lines.materials,
    comment,
  };

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!performedAt) return;
    // 重なった行はロットの欄にエラーを出している。
    if (duplicateLots.size > 0) return;

    onSubmit(values);
  }

  return (
    <Modal title="実施入力" onClose={onClose} className="modal--lab-order-item">
      <form onSubmit={handleSubmit}>
        <div className="lab-order-item__fields">
          <label>
            実施時刻
            <input
              type="datetime-local"
              value={performedAt}
              onChange={(e) => setPerformedAt(e.target.value)}
              required
            />
          </label>
          <label>
            実施者
            <input
              type="text"
              value={values.performerName || "(未設定)"}
              readOnly
              disabled
            />
          </label>
        </div>

        {/* 何の分の実施入力なのか。取り違えると別の患者・別のオーダーに
            実施記録が付くので、入力欄より先に目に入る位置と大きさで出す。 */}
        <p className="rad-perform__items">
          <span className="rad-perform__items-label">{config.itemsLabel}</span>
          {items.map((item) => item.name).join("、") || config.emptyItemsText}
        </p>

        <ErrorBanner error={dataset.error} />

        <section className="lab-order-item__section">
          <div className="lab-order-item__section-head">
            <h3>手技料</h3>
            <button type="button" onClick={() => setAdding("procedure")}>
              診療行為追加
            </button>
          </div>
          <LineTable
            columns={["名称", "コード"]}
            rows={lines.procedures.map((line, index) => ({
              key: `${line.code}-${index}`,
              cells: [line.name, line.code],
              onRemove: () =>
                patch({ procedures: lines.procedures.filter((_, i) => i !== index) }),
            }))}
            emptyText="手技料の追加はありません"
          />
        </section>

        <section className="lab-order-item__section">
          <div className="lab-order-item__section-head">
            <h3>薬剤</h3>
            <button type="button" onClick={() => setAdding("medicine")}>
              薬剤追加
            </button>
          </div>
          <div className="lab-order-item__table-wrap">
            <table className="master-search__table rad-perform__lines">
              <thead>
                <tr>
                  <th>名称</th>
                  <th className="rad-item__compact">使用量</th>
                  <th className="rad-item__compact">経路</th>
                  {showLot && (
                    <th className="rad-item__compact lot-number-column">
                      <LotColumnHeading missing={missingLot} />
                    </th>
                  )}
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {lines.medicines.map((line, index) => (
                  <tr key={`${line.medicineCode}-${index}`}>
                    <td>
                      {line.name}
                      <span className="lab-order-item__code">{line.medicineCode}</span>
                    </td>
                    <td className="rad-item__compact">
                      <input
                        type="number"
                        className="rad-quantity-input"
                        step="0.01"
                        min="0"
                        value={line.dose}
                        onChange={(e) =>
                          patch({
                            medicines: replaceAt(lines.medicines, index, {
                              ...line,
                              dose: e.target.value,
                            }),
                          })
                        }
                      />
                      {/* 医薬品マスタの製剤単位(本・筒・g など)。器材の数量と同じ出し方。 */}
                      {line.unitName}
                    </td>
                    <td className="rad-item__compact">
                      <select
                        className="rad-route-select"
                        value={line.routeCode}
                        onChange={(e) =>
                          patch({
                            medicines: replaceAt(lines.medicines, index, {
                              ...line,
                              routeCode: e.target.value,
                            }),
                          })
                        }
                      >
                        <option value="">未指定</option>
                        {config.routeOptions.map((option) => (
                          <option key={option.code} value={option.code}>
                            {option.display}
                          </option>
                        ))}
                      </select>
                    </td>
                    {showLot && (
                      <td className="rad-item__compact lot-number-column">
                        <LotNumberCell
                          required={lotCodes.has(line.medicineCode)}
                          value={line.lotNumber ?? ""}
                          medicineName={line.name}
                          duplicate={duplicateLots.has(index)}
                          onChange={(lotNumber) =>
                            patch({ medicines: replaceAt(lines.medicines, index, { ...line, lotNumber }) })
                          }
                        />
                      </td>
                    )}
                    <td className="master-search__actions">
                      <RemoveRowButton
                        onClick={() =>
                          patch({ medicines: lines.medicines.filter((_, i) => i !== index) })
                        }
                      />
                    </td>
                  </tr>
                ))}
                {lines.medicines.length === 0 && (
                  <tr>
                    <td colSpan={showLot ? 5 : 4} className="master-search__empty">
                      薬剤の使用はありません
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="lab-order-item__section">
          <div className="lab-order-item__section-head">
            <h3>使用器材</h3>
            <button type="button" onClick={() => setAdding("material")}>
              器材追加
            </button>
          </div>
          <div className="lab-order-item__table-wrap">
            <table className="master-search__table rad-perform__lines">
              <thead>
                <tr>
                  <th>名称</th>
                  <th className="rad-item__compact">数量</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {lines.materials.map((line, index) => (
                  <tr key={`${line.code}-${index}`}>
                    <td>
                      {line.name}
                      {/* code はレセ電算の特定器材コードそのもの。マスタから選ばず
                          名称だけ手入力した行では空になる。 */}
                      <span className="lab-order-item__code">{line.code}</span>
                    </td>
                    <td className="rad-item__compact">
                      <input
                        type="number"
                        className="rad-quantity-input"
                        step="0.01"
                        min="0"
                        value={line.quantity}
                        onChange={(e) =>
                          patch({
                            materials: replaceAt(lines.materials, index, {
                              ...line,
                              quantity: e.target.value,
                            }),
                          })
                        }
                      />
                      {line.unitName}
                    </td>
                    <td className="master-search__actions">
                      <RemoveRowButton
                        onClick={() =>
                          patch({ materials: lines.materials.filter((_, i) => i !== index) })
                        }
                      />
                    </td>
                  </tr>
                ))}
                {lines.materials.length === 0 && (
                  <tr>
                    <td colSpan={3} className="master-search__empty">
                      器材の使用はありません
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <label className="rad-perform__comment">
          実施コメント
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} />
        </label>

        <ErrorBanner error={submitError} reveal />

        <div className="lab-order-item__actions">
          <button type="submit" disabled={submitting || dataset.isLoading}>
            {submitLabel}
          </button>
          <button type="button" onClick={onClose} disabled={submitting}>
            キャンセル
          </button>
        </div>
      </form>

      {adding === "procedure" && (
        <MedicalProcedureSearchModal
          datasetPick={datasetPick("procedure")}
          defaultSection={config.procedureSection}
          on={performedAt.slice(0, 10)}
          onSelect={(p: MedicalProcedure) => {
            setAdding(null);
            patch({
              procedures: [
                ...lines.procedures,
                { code: p.procedure_code, name: p.name ?? p.procedure_code },
              ],
            });
          }}
          onClose={() => setAdding(null)}
        />
      )}
      {adding === "medicine" && (
        <MedicineSearchModal
          title="薬剤を選択"
          datasetPick={datasetPick("medicine")}
          availableOn={performedAt.slice(0, 10)}
          onSelect={(m: Medicine) => {
            setAdding(null);
            patch({
              medicines: [
                ...lines.medicines,
                {
                  medicineCode: m.medicine_code,
                  name: m.name ?? m.medicine_code,
                  yjCode: m.yj_code ?? "",
                  dose: "",
                  unitName: m.unit_name ?? "",
                  routeCode: "",
                },
              ],
            });
          }}
          onClose={() => setAdding(null)}
        />
      )}
      {adding === "material" && (
        <MedicalMaterialSearchModal
          datasetPick={datasetPick("material")}
          on={performedAt.slice(0, 10)}
          onSelect={(m: MedicalMaterial) => {
            setAdding(null);
            patch({
              materials: [
                ...lines.materials,
                {
                  code: m.material_code,
                  name: m.name ?? m.material_code,
                  quantity: "1",
                  unitName: m.unit_name ?? "",
                },
              ],
            });
          }}
          onClose={() => setAdding(null)}
        />
      )}
    </Modal>
  );
}

interface Lines {
  procedures: ExamProcedureLine[];
  medicines: ExamMedicineLine[];
  materials: ExamMaterialLine[];
}

/**
 * 紐付くデータセットのうち「初期値」にしてある明細を初期行にする。初期値でない明細は
 * 出さない(実施入力の「データセット」候補から選んだときだけ足す)。
 */
function initialLines(details: PerformDatasetDetail[]): Lines {
  const lines: Lines = { procedures: [], medicines: [], materials: [] };
  for (const detail of details) {
    if (detail.default_selected) pushDetail(lines, detail);
  }
  return lines;
}

/** データセットの明細 1 件を、対応する種別の明細行として積む。 */
function pushDetail(lines: Lines, detail: PerformDatasetDetail) {
  const name = detail.resolved_name ?? detail.code;

  if (detail.detail_type === "procedure") {
    lines.procedures.push({ code: detail.code, name });
  } else if (detail.detail_type === "medicine") {
    lines.medicines.push({
      medicineCode: detail.code,
      name,
      yjCode: detail.yj_code ?? "",
      dose: detail.default_quantity ?? "",
      unitName: detail.resolved_unit_name ?? "",
      routeCode: detail.route_code ?? "",
    });
  } else {
    lines.materials.push({
      code: detail.code,
      name,
      quantity: detail.default_quantity ?? "",
      unitName: detail.resolved_unit_name ?? "",
    });
  }
}

// 名称とコードだけを並べる表。削除ボタンの付け方を手技料と揃えるために切り出す。
function LineTable({
  columns,
  rows,
  emptyText,
}: {
  columns: string[];
  rows: { key: string; cells: string[]; onRemove: () => void }[];
  emptyText: string;
}) {
  return (
    <div className="lab-order-item__table-wrap">
      <table className="master-search__table rad-perform__lines">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column}>{column}</th>
            ))}
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              {row.cells.map((cell, index) => (
                <td key={index}>{cell}</td>
              ))}
              <td className="master-search__actions">
                <RemoveRowButton onClick={row.onRemove} />
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length + 1} className="master-search__empty">
                {emptyText}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

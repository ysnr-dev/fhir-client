import { CommentCandidates } from "../components/CommentCandidates";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  RadElementNames,
  RadFrequentCode,
  RadItemDetail,
  RadItemPayload,
  RadJj1017Catalog,
  RadJj1017Elements,
} from "../api/masterClient";
import {
  radDatasetHooks,
  useRadItem,
  useRadItemMutations,
  useRadItemSearch,
  useRadJj1017Catalog,
  useRadJj1017Elements,
  useRadSetItemMutations,
  type RadItemFilters,
} from "../api/masterQueries";
import { useQuestionnaireOptions, useScheduleOptions } from "../api/queries";
import { DRL_COLUMN_BY_DOSE } from "../fhir/radDoseHelpers";
import { doseFieldsForModalities, type DoseKey } from "../fhir/radResultHelpers";
import { scheduleSummary } from "../fhir/scheduleHelpers";
import { ErrorBanner } from "../components/ErrorBanner";
import { Modal } from "../components/Modal";
import { RadFrequentCodeSearchModal } from "../components/RadFrequentCodeSearchModal";
import { RadItemSearchModal } from "../components/RadItemSearchModal";
import {
  KIND_LABELS,
  MODALITY_BODY_PART_FLAG,
  renderJj1017CodeOptions,
} from "../components/radItemOptions";
import { TemplateSelect } from "../components/TemplateSelect";
import { questionnaireCanonical } from "../fhir/questionnaireResponseHelpers";
import { TrashIcon } from "../components/icons/TrashIcon";
import { MasterBackLink } from "../components/MasterBackLink";

// 編集フォームの値。input で扱うため全て文字列で持ち、保存時に payload へ変換する。
interface Draft {
  item_code: string;
  name: string;
  short_name: string;
  name_kana: string;
  kind: string;
  // 他の撮影項目と同じオーダーにまとめられるか。false は単独オーダー。
  groupable: boolean;
  generic_extension_code: string;
  valid_from: string;
  valid_to: string;
  receipt_code: string;
  site_comment_code: string;
  display_order: string;
  note: string;
  // 検査目的・特別指示の既定テンプレート(Questionnaire の canonical)。
  purpose_template_canonical: string;
  remarks_template_canonical: string;
  report_findings_template_canonical: string;
  // 実施入力をする項目か。false なら一覧の「実施」でそのまま実施済にする。
  requires_perform_input: boolean;
  // 読影の要否の既定。オーダーで項目ごとに変えられる。
  report_required: boolean;
  // 検査案内に刷る前処置・注意。
  patient_instruction: string;
  // 実施入力の初期明細になるデータセット。1項目1つ。
  dataset_code: string;
  // 予約必須の項目か。true なら検査予約を押さえてからオーダーする(必ず単独)。
  requires_appointment: boolean;
  // 所要時間(分)。予約で消費する枠数の計算に使う。
  duration_minutes: string;
  // 予約を取る先の枠表(FHIR Schedule の id)。予約必須の項目だけが持つ。
  appointment_schedule_id: string;
  // 診断参考レベル(DRL)。線量項目のキー → 値。その項目の種別で出る線量欄のぶんだけ入れる。
  drl: Partial<Record<DoseKey, string>>;
}

const emptyDraft: Draft = {
  item_code: "",
  name: "",
  short_name: "",
  name_kana: "",
  kind: "single",
  groupable: true,
  generic_extension_code: "",
  valid_from: "",
  valid_to: "",
  receipt_code: "",
  site_comment_code: "",
  display_order: "",
  note: "",
  purpose_template_canonical: "",
  remarks_template_canonical: "",
  report_findings_template_canonical: "",
  requires_perform_input: true,
  report_required: true,
  patient_instruction: "",
  dataset_code: "",
  requires_appointment: false,
  duration_minutes: "",
  appointment_schedule_id: "",
  drl: {},
};

// 要素コードは要素名をキーに持つ(列名は保存時に <要素名>_code へ写す)。
type ElementCodes = Record<string, string>;

function toPayload(draft: Draft, elementCodes: ElementCodes, elementNames: string[]): RadItemPayload {
  const payload: RadItemPayload = {
    item_code: draft.item_code,
    name: draft.name,
    short_name: draft.short_name || null,
    name_kana: draft.name_kana || null,
    kind: draft.kind,
    groupable: draft.groupable,
    generic_extension_code: draft.generic_extension_code || null,
    valid_from: draft.valid_from || null,
    valid_to: draft.valid_to || null,
    receipt_code: draft.receipt_code || null,
    site_comment_code: draft.site_comment_code || null,
    display_order: draft.display_order ? Number(draft.display_order) : null,
    note: draft.note || null,
    purpose_template_canonical: draft.purpose_template_canonical || null,
    remarks_template_canonical: draft.remarks_template_canonical || null,
    report_findings_template_canonical: draft.report_findings_template_canonical || null,
    requires_perform_input: draft.requires_perform_input,
    report_required: draft.report_required,
    patient_instruction: draft.patient_instruction.trim() || null,
    // 実施入力をしない項目は初期明細も持たない。
    dataset_code: (draft.requires_perform_input && draft.dataset_code) || null,
    requires_appointment: draft.requires_appointment,
    duration_minutes: draft.duration_minutes ? Number(draft.duration_minutes) : null,
    // 予約枠の紐づけは予約必須の項目だけが持つ(backend 側でも同じ規則で落とす)。
    appointment_schedule_id:
      (draft.requires_appointment && draft.appointment_schedule_id) || null,
  };
  // 種別を変えて欄が出なくなった線量項目の値は残さない。
  const doseKeys = new Set(
    draft.kind === "set" ? [] : doseFieldsForModalities([elementCodes.modality ?? ""]).map((f) => f.key),
  );
  for (const key of Object.keys(DRL_COLUMN_BY_DOSE) as DoseKey[]) {
    const value = doseKeys.has(key) ? draft.drl[key] : "";
    payload[DRL_COLUMN_BY_DOSE[key]] = value ? Number(value) : null;
  }
  for (const element of elementNames) {
    // セットは撮影そのものではないので要素を持たせない。
    const value = draft.kind === "set" ? "" : (elementCodes[element] ?? "");
    (payload as Record<string, unknown>)[`${element}_code`] = value || null;
  }
  return payload;
}

// 要素コードから32桁コードを組み立てる。桁の割り当ては要素APIが返す
// offset/length をそのまま使い、画面側では持たない。
function composeJj1017Code(
  meta: RadJj1017Elements,
  elementCodes: ElementCodes,
  genericExtension: string,
): string {
  const buffer = Array<string>(meta.code_length).fill("0");

  const place = (offset: number, length: number, value: string) => {
    const padded = value.padStart(length, "0").slice(0, length);
    for (let i = 0; i < length; i += 1) buffer[offset + i] = padded[i];
  };

  for (const element of meta.elements) {
    const value = elementCodes[element.element];
    if (value) place(element.offset, element.length, value);
  }
  if (genericExtension) {
    place(meta.generic_extension.offset, meta.generic_extension.length, genericExtension);
  }
  return buffer.join("");
}

export function RadItemPage() {
  const [inputs, setInputs] = useState<RadItemFilters>({});
  const [filters, setFilters] = useState<RadItemFilters>({});
  const [page, setPage] = useState(1);
  // 編集対象の id。"new" は新規作成モーダル。
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [bulkCreating, setBulkCreating] = useState(false);
  const [bulkResult, setBulkResult] = useState<string | null>(null);

  const list = useRadItemSearch(filters, page);
  const catalog = useRadJj1017Catalog();
  const mutations = useRadItemMutations();
  const bulk = mutations.bulkCreateFromFrequent;

  const hasNext = list.data ? page * list.data.per < list.data.total : false;
  const elementNames = list.data?.elements ?? {};

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    setFilters(inputs);
    setPage(1);
  }

  async function handleBulkCreate(codes: RadFrequentCode[]) {
    const result = await bulk.mutateAsync(codes.map((code) => code.id));
    setBulkCreating(false);
    const parts = [`${result.created} 件を作成しました`];
    if (result.skipped.length > 0) parts.push(`登録済みの ${result.skipped.length} 件は作成しませんでした`);
    if (result.errors.length > 0) parts.push(`${result.errors.length} 件は登録できませんでした`);
    setBulkResult(parts.join(" / "));
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>放射線オーダー項目マスタ</h1>
        <div className="page__header-actions">
          <button
            type="button"
            onClick={() => {
              setBulkResult(null);
              setBulkCreating(true);
            }}
          >
            頻用コード表から一括作成
          </button>
          <button type="button" onClick={() => setEditing("new")}>
            項目追加
          </button>
          <MasterBackLink />
        </div>
      </div>

      <form className="patient-search-form" onSubmit={handleSearch}>
        <label>
          名称・略称・カナ
          <input
            type="text"
            value={inputs.name ?? ""}
            onChange={(e) => setInputs({ ...inputs, name: e.target.value })}
          />
        </label>
        <label>
          種別(モダリティ)
          <select
            value={inputs.modalityCode ?? ""}
            onChange={(e) => setInputs({ ...inputs, modalityCode: e.target.value })}
          >
            <option value="">すべて</option>
            {catalog.data?.modality?.map((modality) => (
              <option key={modality.code} value={modality.code}>
                {modality.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          区分
          <select
            value={inputs.kind ?? ""}
            onChange={(e) => setInputs({ ...inputs, kind: e.target.value })}
          >
            <option value="">すべて</option>
            <option value="single">単項目</option>
            <option value="set">セット</option>
          </select>
        </label>
        <label>
          オーダー単位
          <select
            value={inputs.groupable ?? ""}
            onChange={(e) => setInputs({ ...inputs, groupable: e.target.value })}
          >
            <option value="">すべて</option>
            <option value="true">グループ化</option>
            <option value="false">単独</option>
          </select>
        </label>
        <label className="dose-conversion__checkbox">
          <input
            type="checkbox"
            checked={inputs.active ?? false}
            onChange={(e) => setInputs({ ...inputs, active: e.target.checked })}
          />
          有効期間内のみ
        </label>
        <div className="patient-search-form__actions">
          <button type="submit">検索</button>
          <button
            type="button"
            onClick={() => {
              setInputs({});
              setFilters({});
              setPage(1);
            }}
          >
            クリア
          </button>
        </div>
      </form>

      <ErrorBanner error={list.error} />
      <ErrorBanner error={bulk.error} />
      {bulkResult && (
        <p className="master-import-form__success" role="status">
          {bulkResult}
        </p>
      )}

      <table className="master-search__table">
        <thead>
          <tr>
            <th>コード</th>
            <th>名称</th>
            <th>略称</th>
            <th>種別</th>
            <th>部位</th>
            <th className="rad-item__compact">区分</th>
            <th className="rad-frequent__code">JJ1017-32</th>
            <th className="rad-item__compact">有効期間</th>
          </tr>
        </thead>
        <tbody>
          {list.data?.items.map((item) => (
            <tr key={item.id} onClick={() => setEditing(item.id)} className="master-search__row">
              <td>{item.item_code}</td>
              <td>{item.name}</td>
              <td>{item.short_name}</td>
              <td>
                {item.modality_code
                  ? (elementNames.modality?.[item.modality_code] ?? item.modality_code)
                  : ""}
              </td>
              <td>
                {item.body_part_code
                  ? (elementNames.body_part?.[item.body_part_code] ?? item.body_part_code)
                  : ""}
              </td>
              <td className="rad-item__compact">
                {KIND_LABELS[item.kind] ?? item.kind}
                {/* 単独オーダーは 1 オーダー 1 撮影項目になる。既定(グループ化)は
                    印を出さず、例外だけを目立たせる。予約必須も同じ扱い。 */}
                {!item.groupable && <span className="dose-conversion__badge">単独</span>}
                {item.requires_appointment && (
                  <span className="dose-conversion__badge">予約</span>
                )}
              </td>
              <td className="rad-frequent__code">{item.jj1017_code}</td>
              <td className="rad-item__compact">
                {(item.valid_from || item.valid_to) && `${item.valid_from ?? ""}〜${item.valid_to ?? ""}`}
              </td>
            </tr>
          ))}
          {list.data && list.data.items.length === 0 && (
            <tr>
              <td colSpan={8} className="master-search__empty">
                放射線オーダー項目がありません
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="master-search__pager">
        <button type="button" onClick={() => setPage((p) => p - 1)} disabled={page <= 1 || list.isFetching}>
          前へ
        </button>
        <span>
          {page} ページ目 (全 {list.data?.total ?? 0} 件)
        </span>
        <button type="button" onClick={() => setPage((p) => p + 1)} disabled={!hasNext || list.isFetching}>
          次へ
        </button>
      </div>

      {editing !== null && (
        <ItemEditModal itemId={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}

      {bulkCreating && (
        <RadFrequentCodeSearchModal
          multiple
          pending={bulk.isPending}
          onConfirm={handleBulkCreate}
          onClose={() => setBulkCreating(false)}
        />
      )}
    </div>
  );
}

interface ItemEditModalProps {
  // null は新規作成。
  itemId: number | null;
  onClose: () => void;
}

function ItemEditModal({ itemId, onClose }: ItemEditModalProps) {
  const detail = useRadItem(itemId);
  const meta = useRadJj1017Elements();
  const catalog = useRadJj1017Catalog();
  const mutations = useRadItemMutations();
  // 予約必須の項目に紐づける枠表の候補。検査予約の枠表だけを出す。
  const { schedules: examSchedules } = useScheduleOptions({ scheduleType: "exam" });
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [elementCodes, setElementCodes] = useState<ElementCodes>({});
  const [searchingFrequent, setSearchingFrequent] = useState(false);

  const elementNames = useMemo(
    () => meta.data?.elements.map((element) => element.element) ?? [],
    [meta.data],
  );

  useEffect(() => {
    if (!detail.data) return;
    const d = detail.data;
    setDraft({
      item_code: d.item_code,
      name: d.name,
      short_name: d.short_name ?? "",
      name_kana: d.name_kana ?? "",
      kind: d.kind,
      groupable: d.groupable,
      generic_extension_code: d.generic_extension_code ?? "",
      valid_from: d.valid_from ?? "",
      valid_to: d.valid_to ?? "",
      receipt_code: d.receipt_code ?? "",
      site_comment_code: d.site_comment_code ?? "",
      display_order: d.display_order === null ? "" : String(d.display_order),
      note: d.note ?? "",
      purpose_template_canonical: d.purpose_template_canonical ?? "",
      remarks_template_canonical: d.remarks_template_canonical ?? "",
      report_findings_template_canonical: d.report_findings_template_canonical ?? "",
      requires_perform_input: d.requires_perform_input,
      report_required: d.report_required,
      patient_instruction: d.patient_instruction ?? "",
      dataset_code: d.dataset_code ?? "",
      requires_appointment: d.requires_appointment,
      duration_minutes: d.duration_minutes === null ? "" : String(d.duration_minutes),
      appointment_schedule_id: d.appointment_schedule_id ?? "",
      drl: Object.fromEntries(
        (Object.keys(DRL_COLUMN_BY_DOSE) as DoseKey[]).flatMap((key) => {
          const value = d[DRL_COLUMN_BY_DOSE[key]];
          // 小数の列は "13.0" の形で届くので、末尾の 0 を落として入力欄に出す。
          return value == null ? [] : [[key, String(Number(value))]];
        }),
      ),
    });
    setElementCodes(readElementCodes(d));
  }, [detail.data]);

  // 頻用コードを選んだら、その32桁コードの中身をそのまま要素として写す。
  // 名称は空のときだけ埋める(手で付けた名前を上書きしない)。
  function handleSelectFrequent(code: RadFrequentCode) {
    if (!meta.data) return;
    setSearchingFrequent(false);
    const next: ElementCodes = {};
    for (const element of meta.data.elements) {
      const value = code.jj1017_code.slice(element.offset, element.offset + element.length);
      if (value !== "0".repeat(element.length)) next[element.element] = value;
    }
    const generic = code.jj1017_code.slice(
      meta.data.generic_extension.offset,
      meta.data.generic_extension.offset + meta.data.generic_extension.length,
    );
    setElementCodes(next);
    setDraft((prev) => ({
      ...prev,
      name: prev.name || code.name,
      generic_extension_code: generic === "00" ? "" : generic,
    }));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!draft.name) return;

    const payload = toPayload(draft, elementCodes, elementNames);
    if (itemId === null) {
      await mutations.create.mutateAsync(payload);
      onClose();
    } else {
      await mutations.update.mutateAsync({ id: itemId, payload });
    }
  }

  async function handleDelete() {
    if (itemId === null || !detail.data) return;
    const message =
      detail.data.kind === "set"
        ? `${detail.data.name} を削除しますか？（セット構成も削除されます）`
        : `${detail.data.name} を削除しますか？`;
    if (!window.confirm(message)) return;

    await mutations.remove.mutateAsync(itemId);
    onClose();
  }

  const saving = mutations.create.isPending || mutations.update.isPending;
  const isSet = draft.kind === "set";
  // 診断参考レベルの欄は、この項目の種別で実施入力に出る線量項目のぶんだけ出す。
  const drlFields = isSet ? [] : doseFieldsForModalities([elementCodes.modality ?? ""]);
  const preview = meta.data
    ? composeJj1017Code(meta.data, elementCodes, draft.generic_extension_code)
    : "";

  return (
    <Modal
      title={itemId === null ? "放射線オーダー項目を追加" : "放射線オーダー項目を編集"}
      onClose={onClose}
      className="modal--lab-order-item"
    >
      <form onSubmit={handleSubmit}>
        <div className="lab-order-item__fields">
          <label>
            項目コード
            <input
              type="text"
              value={draft.item_code}
              onChange={(e) => setDraft({ ...draft, item_code: e.target.value })}
              placeholder={itemId === null ? "空欄なら自動採番" : undefined}
              disabled={itemId !== null}
            />
          </label>
          <label>
            名称
            <input
              type="text"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              required
            />
          </label>
          <label>
            略称
            <input
              type="text"
              value={draft.short_name}
              onChange={(e) => setDraft({ ...draft, short_name: e.target.value })}
            />
          </label>
          <label>
            カナ(検索用)
            <input
              type="text"
              value={draft.name_kana}
              onChange={(e) => setDraft({ ...draft, name_kana: e.target.value })}
            />
          </label>
          <label>
            区分
            <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })}>
              <option value="single">単項目</option>
              <option value="set">セット</option>
            </select>
          </label>
          {/* CT・MRI など 1 撮影に時間を要する項目は、撮影室の枠を 1 件ずつ押さえる
              必要があるため単独にする。オーダー画面では他の項目と一緒に選べるが、
              登録時にこの項目だけの別オーダーへ分けられる。
              予約必須の項目は予約(枠)ごとにオーダーが立つので単独に固定する。 */}
          <label>
            オーダー単位
            <select
              value={draft.groupable ? "true" : "false"}
              onChange={(e) => setDraft({ ...draft, groupable: e.target.value === "true" })}
              disabled={draft.requires_appointment}
            >
              <option value="true">グループ化(他の項目と同一オーダー可)</option>
              <option value="false">単独(1オーダー1撮影項目)</option>
            </select>
          </label>
          <label>
            予約
            <select
              value={draft.requires_appointment ? "true" : "false"}
              onChange={(e) => {
                const requiresAppointment = e.target.value === "true";
                // 予約必須は必ず単独オーダー(backend でも検証される)。
                setDraft({
                  ...draft,
                  requires_appointment: requiresAppointment,
                  groupable: requiresAppointment ? false : draft.groupable,
                });
              }}
            >
              <option value="false">不要</option>
              <option value="true">必須</option>
            </select>
          </label>
          <label>
            所要時間(分)
            <input
              type="number"
              min={1}
              step={1}
              value={draft.duration_minutes}
              onChange={(e) => setDraft({ ...draft, duration_minutes: e.target.value })}
              placeholder="未設定は1枠"
            />
          </label>
          {/* 予約を取る先の枠表。CT の項目なら CT 室の検査予約枠、のように紐づけて
              おくと、オーダー画面の予約モーダルでその枠表が最初から選ばれる。 */}
          <label>
            予約枠
            <select
              value={draft.requires_appointment ? draft.appointment_schedule_id : ""}
              onChange={(e) => setDraft({ ...draft, appointment_schedule_id: e.target.value })}
              disabled={!draft.requires_appointment}
            >
              <option value="">未指定(オーダー時に選ぶ)</option>
              {examSchedules.map((schedule) => (
                <option key={schedule.id} value={schedule.id}>
                  {scheduleSummary(schedule)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="lab-order-item__fields">
          <label>
            有効開始日
            <input
              type="date"
              value={draft.valid_from}
              onChange={(e) => setDraft({ ...draft, valid_from: e.target.value })}
            />
          </label>
          <label>
            有効終了日
            <input
              type="date"
              value={draft.valid_to}
              onChange={(e) => setDraft({ ...draft, valid_to: e.target.value })}
            />
          </label>
          <label>
            レセ電算コード
            <input
              type="text"
              value={draft.receipt_code}
              onChange={(e) => setDraft({ ...draft, receipt_code: e.target.value })}
            />
          </label>
          <label>
            撮影部位コメント(820)
            <input
              type="text"
              inputMode="numeric"
              maxLength={9}
              value={draft.site_comment_code}
              onChange={(e) => setDraft({ ...draft, site_comment_code: e.target.value.trim() })}
              placeholder="820181000"
              list="rad-item-site-comments"
            />
          </label>
          {/* レセ電算コード(撮影料)に関係するコメントを候補にする */}
          <CommentCandidates id="rad-item-site-comments" procedureCodes={[draft.receipt_code]} />
          <label>
            表示順
            <input
              type="number"
              value={draft.display_order}
              onChange={(e) => setDraft({ ...draft, display_order: e.target.value })}
            />
          </label>
          <label>
            備考
            <input
              type="text"
              value={draft.note}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
            />
          </label>
        </div>

        {/* 実施入力をしない項目(撮影して終わりのもの)は、一覧の「実施」で
            そのまま実施済になる。初期明細も持たないのでデータセットは選べない。 */}
        <div className="lab-order-item__fields">
          <label>
            実施入力有無
            <select
              value={draft.requires_perform_input ? "true" : "false"}
              onChange={(e) =>
                setDraft({ ...draft, requires_perform_input: e.target.value === "true" })
              }
            >
              <option value="true">あり</option>
              <option value="false">なし</option>
            </select>
          </label>
          <DatasetSelect
            value={draft.requires_perform_input ? draft.dataset_code : ""}
            savedName={detail.data?.dataset_name ?? null}
            disabled={!draft.requires_perform_input}
            onChange={(dataset_code) => setDraft((prev) => ({ ...prev, dataset_code }))}
          />
          <label>
            読影
            <select
              value={draft.report_required ? "true" : "false"}
              onChange={(e) => setDraft({ ...draft, report_required: e.target.value === "true" })}
            >
              <option value="true">あり</option>
              <option value="false">なし</option>
            </select>
          </label>
        </div>

        <label className="rad-perform__comment">
          検査案内の前処置・注意
          <textarea
            value={draft.patient_instruction}
            onChange={(e) => setDraft({ ...draft, patient_instruction: e.target.value })}
            rows={3}
          />
        </label>

        {drlFields.length > 0 && (
          <div className="lab-order-item__fields">
            {drlFields.map((field) => (
              <label key={field.key}>
                {`診断参考レベル ${field.display}(${field.unit})`}
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={draft.drl[field.key] ?? ""}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, drl: { ...prev.drl, [field.key]: e.target.value } }))
                  }
                />
              </label>
            ))}
          </div>
        )}

        <TemplateDefaults
          purpose={draft.purpose_template_canonical}
          remarks={draft.remarks_template_canonical}
          reportFindings={draft.report_findings_template_canonical}
          onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
        />

        {isSet ? (
          <p className="rad-code__summary">
            セットは撮影そのものではないため JJ1017 の要素を持ちません。構成する単項目を下で登録してください。
          </p>
        ) : (
          <ElementFields
            meta={meta.data}
            catalog={catalog.data}
            elementCodes={elementCodes}
            genericExtension={draft.generic_extension_code}
            preview={preview}
            onChangeElement={(element, value) =>
              setElementCodes((prev) => ({ ...prev, [element]: value }))
            }
            onChangeGenericExtension={(value) =>
              setDraft((prev) => ({ ...prev, generic_extension_code: value }))
            }
          />
        )}

        <ErrorBanner error={detail.error ?? meta.error ?? catalog.error} />
        <ErrorBanner error={mutations.create.error ?? mutations.update.error ?? mutations.remove.error} />

        <div className="lab-order-item__actions">
          <button type="submit" disabled={saving}>
            保存
          </button>
          {!isSet && (
            <button type="button" onClick={() => setSearchingFrequent(true)}>
              頻用コード表から検索
            </button>
          )}
          {itemId !== null && (
            <button type="button" onClick={handleDelete} disabled={mutations.remove.isPending}>
              削除
            </button>
          )}
        </div>
      </form>

      {itemId !== null && isSet && detail.data && (
        <SetItemsEditor
          setItemCode={detail.data.item_code}
          setItems={detail.data.set_items}
          elements={detail.data.elements}
        />
      )}

      {searchingFrequent && (
        <RadFrequentCodeSearchModal
          onSelect={handleSelectFrequent}
          onClose={() => setSearchingFrequent(false)}
        />
      )}
    </Modal>
  );
}

// 保存済みの <要素名>_code 列を、要素名をキーにした形へ読み替える。
function readElementCodes(item: RadItemDetail): ElementCodes {
  const source = item as unknown as Record<string, string | null>;
  const codes: ElementCodes = {};
  for (const [key, value] of Object.entries(source)) {
    if (!key.endsWith("_code") || key === "jj1017_code" || key === "item_code") continue;
    if (key === "receipt_code" || key === "site_comment_code" || key === "generic_extension_code") continue;
    if (key === "dataset_code") continue;
    if (value) codes[key.slice(0, -"_code".length)] = value;
  }
  return codes;
}

// オーダー画面の「検査目的」「特別指示」と、読影レポートの「所見」を記入するときに
// 最初から選ばれているテンプレート。撮影項目ごとに決めておくもので、記入時に別のものへ変えられる。
function TemplateDefaults({
  purpose,
  remarks,
  reportFindings,
  onChange,
}: {
  purpose: string;
  remarks: string;
  reportFindings: string;
  onChange: (patch: {
    purpose_template_canonical?: string;
    remarks_template_canonical?: string;
    report_findings_template_canonical?: string;
  }) => void;
}) {
  const templates = useQuestionnaireOptions({ status: "active" });

  // マスタは canonical で持ち、TemplateSelect は Questionnaire.id で扱うので変換する。
  const idOf = (canonical: string) =>
    templates.questionnaires.find((q) => questionnaireCanonical(q) === canonical)?.id ?? "";
  const canonicalOf = (id: string) => {
    const questionnaire = templates.questionnaires.find((q) => q.id === id);
    return questionnaire ? questionnaireCanonical(questionnaire) : "";
  };

  return (
    <section className="lab-order-item__section">
      <div className="lab-order-item__section-head">
        <h3>既定のテンプレート</h3>
      </div>
      <ErrorBanner error={templates.error} />
      <div className="rad-item__templates">
        <TemplateSelect
          label="検査目的"
          questionnaires={templates.questionnaires}
          value={idOf(purpose)}
          onChange={(id) => onChange({ purpose_template_canonical: canonicalOf(id) })}
        />
        <TemplateSelect
          label="特別指示"
          questionnaires={templates.questionnaires}
          value={idOf(remarks)}
          onChange={(id) => onChange({ remarks_template_canonical: canonicalOf(id) })}
        />
        <TemplateSelect
          label="読影所見"
          questionnaires={templates.questionnaires}
          value={idOf(reportFindings)}
          onChange={(id) => onChange({ report_findings_template_canonical: canonicalOf(id) })}
        />
      </div>
    </section>
  );
}

interface ElementFieldsProps {
  meta: RadJj1017Elements | undefined;
  catalog: RadJj1017Catalog | undefined;
  elementCodes: ElementCodes;
  genericExtension: string;
  preview: string;
  onChangeElement: (element: string, value: string) => void;
  onChangeGenericExtension: (value: string) => void;
}

// JJ1017 の各要素を部品コードマスタから選ぶ。選んだ内容から組み上がる32桁コードを
// その場に出して、保存前に何が送られるか分かるようにする。
function ElementFields({
  meta,
  catalog,
  elementCodes,
  genericExtension,
  preview,
  onChangeElement,
  onChangeGenericExtension,
}: ElementFieldsProps) {
  const modalityCode = elementCodes.modality ?? "";
  const bodyPartFlag = MODALITY_BODY_PART_FLAG[modalityCode];

  return (
    <section className="lab-order-item__section">
      <div className="lab-order-item__section-head">
        <h3>JJ1017 の要素</h3>
        <code className="rad-item__preview">{preview}</code>
      </div>

      <div className="lab-order-item__fields">
        {meta?.elements.map((element) => (
          <label key={element.element}>
            {element.label}
            <select
              value={elementCodes[element.element] ?? ""}
              onChange={(e) => onChangeElement(element.element, e.target.value)}
            >
              <option value="">未設定</option>
              {renderJj1017CodeOptions(
                catalog?.[element.element] ?? [],
                element.element === "body_part" ? bodyPartFlag : undefined,
              )}
            </select>
          </label>
        ))}
        <label>
          拡張(汎用)
          <input
            type="text"
            value={genericExtension}
            onChange={(e) => onChangeGenericExtension(e.target.value.toUpperCase())}
            maxLength={meta?.generic_extension.length ?? 2}
            placeholder="00"
          />
        </label>
      </div>
    </section>
  );
}

// 実施入力の初期明細になるデータセット。1項目に1つで、実施入力モーダルは
// オーダーに載っている撮影項目のデータセットの明細をまとめて初期表示する。
function DatasetSelect({
  value,
  savedName,
  disabled,
  onChange,
}: {
  value: string;
  /** 保存済みの選択に対する名称。運用期間切れなどで候補に出ないときの表示に使う。 */
  savedName: string | null;
  disabled: boolean;
  onChange: (datasetCode: string) => void;
}) {
  const datasets = radDatasetHooks.useOptions();
  const options = datasets.data?.items ?? [];
  const missing = value && !options.some((dataset) => dataset.dataset_code === value);

  return (
    <label>
      実施入力データセット
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">なし</option>
        {missing && (
          <option value={value}>
            {savedName ?? value}({value})
          </option>
        )}
        {options.map((dataset) => (
          <option key={dataset.id} value={dataset.dataset_code}>
            {dataset.name}({dataset.dataset_code})
          </option>
        ))}
      </select>
    </label>
  );
}

interface SetItemsEditorProps {
  setItemCode: string;
  setItems: RadItemDetail["set_items"];
  /** 構成項目の種別(モダリティ)・部位の名称。詳細APIが構成項目の分も添えて返す。 */
  elements: RadElementNames;
}

function SetItemsEditor({ setItemCode, setItems, elements }: SetItemsEditorProps) {
  const mutations = useRadSetItemMutations();
  const [adding, setAdding] = useState(false);
  // 目当ての項目が分かっているときはその場で足せるよう、打った語を名称・モダリティ・
  // 部位のどれにも当てる。一覧を見ながら探すときは「項目追加」の検索モーダルを使う。
  const [query, setQuery] = useState("");
  const searching = query.trim().length > 0;
  const candidates = useRadItemSearch({ keyword: query }, 1, searching);

  // 自分自身と既に入っている項目は選べない(モーダル側で印を付ける)。
  const excludeCodes = [setItemCode, ...setItems.map((m) => m.member_item_code)];
  const excluded = new Set(excludeCodes);

  async function handleAdd(memberItemCode: string) {
    setAdding(false);
    setQuery("");
    await mutations.create.mutateAsync({
      set_item_code: setItemCode,
      member_item_code: memberItemCode,
    });
  }

  return (
    <section className="lab-order-item__section">
      <div className="lab-order-item__section-head">
        <h3>セット構成</h3>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="名称・モダリティ・部位で検索"
        />
        <button type="button" onClick={() => setAdding(true)}>
          項目追加
        </button>
      </div>

      {searching && (
        <ul className="lab-order-item__candidates">
          {candidates.data?.items
            .filter((item) => !excluded.has(item.item_code))
            .map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => handleAdd(item.item_code)}>
                  {item.name}
                  <span className="lab-order-item__code">{item.item_code}</span>
                </button>
              </li>
            ))}
        </ul>
      )}

      <ErrorBanner error={mutations.create.error ?? mutations.remove.error} />

      <div className="lab-order-item__table-wrap">
        <table className="master-search__table">
          <thead>
            <tr>
              <th>構成項目</th>
              <th>コード</th>
              <th>種別</th>
              <th>部位</th>
              <th className="rad-frequent__code">JJ1017-32</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {setItems.map((member) => (
              <tr key={member.id}>
                <td>{member.member_name ?? member.member_item_code}</td>
                <td>{member.member_item_code}</td>
                <td>
                  {member.member_modality_code
                    ? (elements.modality?.[member.member_modality_code] ??
                      member.member_modality_code)
                    : ""}
                </td>
                <td>
                  {member.member_body_part_code
                    ? (elements.body_part?.[member.member_body_part_code] ??
                      member.member_body_part_code)
                    : ""}
                </td>
                <td className="rad-frequent__code">{member.member_jj1017_code}</td>
                <td className="master-search__actions">
                  <button
                    type="button"
                    className="rp-card__icon-button"
                    onClick={() => mutations.remove.mutate(member.id)}
                    title="頻用コードを削除"
                    aria-label="頻用コードを削除"
                  >
                    <TrashIcon />
                  </button>
                </td>
              </tr>
            ))}
            {setItems.length === 0 && (
              <tr>
                <td colSpan={6} className="master-search__empty">
                  構成項目がありません。名称で検索するか「項目追加」から選んでください。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {adding && (
        <RadItemSearchModal
          title="セットに追加する項目を選択"
          excludeCodes={excludeCodes}
          onSelect={(item) => handleAdd(item.item_code)}
          onClose={() => setAdding(false)}
        />
      )}
    </section>
  );
}

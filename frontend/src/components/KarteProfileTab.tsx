import { useEffect, useState } from "react";
import { FhirError } from "../api/fhirClient";
import { useCurrentPractitioner } from "../api/authQueries";
import { usePatientCautions } from "../api/masterQueries";
import {
  useBloodType,
  useCoverage,
  useCoverages,
  useCreateCoverage,
  useCreateFlag,
  useDeleteInfection,
  useFlag,
  useFlagSearch,
  useManualInfections,
  usePatient,
  usePregnancy,
  useSaveBloodType,
  useSaveInfection,
  useSavePregnancy,
  useUpdateCoverage,
  useUpdateFlag,
  useUpdatePatient,
} from "../api/queries";
import {
  buildInfectionObservation,
  parseInfectionForm,
  type InfectionFormValues,
} from "../fhir/infectionHelpers";
import { today } from "../lib/dates";
import { InfectionForm } from "./InfectionForm";
import { PatientInfectionSection } from "./PatientInfectionSection";
import { PatientAdverseEventSection } from "./PatientAdverseEventSection";
import { ImmunizationSection } from "./ImmunizationSection";
import { LineDrainSection } from "./LineDrainSection";
import { HealthMaintenanceSection } from "./HealthMaintenanceSection";
import { EncounterHistorySection } from "./EncounterHistorySection";
import { ReferralSection } from "./ReferralSection";
import {
  buildPregnancyObservations,
  parsePregnancyForm,
  summarizePregnancy,
  type PregnancyFormValues,
} from "../fhir/pregnancyHelpers";
import { PregnancyForm } from "./PregnancyForm";
import {
  buildBloodTypeObservations,
  parseBloodTypeForm,
  type BloodTypeFormValues,
} from "../fhir/bloodTypeHelpers";
import { BloodTypeForm } from "./BloodTypeForm";
import { IrregularAntibodyForm, TransplantBloodTypeForm } from "./TransfusionProfileForms";
import { PatientBodySection } from "./PatientBodySection";
import type { PatientCaution } from "../api/masterClient";
import { buildFlag, parseFlagForm, type FlagFormValues } from "../fhir/flagHelpers";
import {
  buildPatient,
  isPatientMismatch,
  parsePatient,
  type PatientFormValues,
} from "../fhir/patientHelpers";
import { PatientForm } from "./PatientForm";
import {
  buildCoverage,
  coverageKindOf,
  coverageKindTitle,
  currentCopayPercent,
  emptyCoverageForm,
  insuranceChoices,
  parseCoverageForm,
  type CoverageFormValues,
  type CoverageKind,
} from "../fhir/coverageFormHelpers";
import { isImportedCoverage } from "../fhir/coverageHelpers";
import { CoverageForm } from "./CoverageForm";
import { ErrorBanner } from "./ErrorBanner";
import { KarteCoverageSection } from "./KarteCoverageSection";
import { FlagDetailPanel } from "./FlagDetailPanel";
import { FlagForm } from "./FlagForm";
import { FlagTable } from "./FlagTable";
import { Pagination } from "./Pagination";
import { PatientBasicSection } from "./PatientBasicSection";
import { useEditSnapshot } from "../hooks/useEditSnapshot";
import { resourcesOfType } from "../fhir/shared";

/**
 * カルテ画面の「プロファイル」タブ。時系列ではなく、患者の「現在の状態」を
 * 区画ごとに読む。区画はタブで切り替え、一度に一つだけ出す。
 *
 * URL の view は区画ごとの接頭辞つき("caution:<flagId>")。後から足す区画が
 * 別の接頭辞を使えるようにして、ID の取り違えを防ぐ。
 */

const CAUTION_VIEW_PREFIX = "caution:";

const SECTIONS = [
  { key: "basic", label: "基本情報" },
  { key: "coverage", label: "保険・公費" },
  { key: "encounters", label: "受診歴" },
  { key: "referrals", label: "紹介" },
  { key: "body", label: "身体情報" },
  { key: "infection", label: "感染症" },
  { key: "adverse", label: "有害事象" },
  { key: "device", label: "留置物" },
  { key: "maintenance", label: "定期検査" },
  { key: "immunization", label: "予防接種歴" },
  { key: "caution", label: "診療上の注意" },
] as const;

type SectionKey = (typeof SECTIONS)[number]["key"];

type Mode =
  | { kind: "list" }
  | { kind: "detail"; flagId: string }
  | { kind: "create" }
  | { kind: "edit"; flagId: string }
  | { kind: "edit-patient" }
  | { kind: "edit-blood-type" }
  | { kind: "edit-pregnancy" }
  | { kind: "edit-antibody" }
  | { kind: "edit-transplant" }
  | { kind: "create-infection" }
  | { kind: "edit-infection"; observationId: string }
  | { kind: "create-coverage"; coverageKind: CoverageKind; parentId?: string }
  | { kind: "edit-coverage"; coverageId: string; coverageKind: CoverageKind };

// 入力途中のフォームは URL に載せない(復元しても入力内容は戻らないため)ので、
// 登録・編集はこのコンポーネントの状態で持つ(karteUrl.ts 冒頭の方針)。
type FormMode =
  | Extract<
      Mode,
      | { kind: "create" }
      | { kind: "edit" }
      | { kind: "edit-patient" }
      | { kind: "edit-blood-type" }
      | { kind: "edit-pregnancy" }
      | { kind: "edit-antibody" }
      | { kind: "edit-transplant" }
      | { kind: "create-infection" }
      | { kind: "edit-infection" }
      | { kind: "create-coverage" }
      | { kind: "edit-coverage" }
    >
  | null;

const MODE_TITLES: Record<Mode["kind"], string> = {
  list: "プロファイル",
  detail: "注意の詳細",
  create: "注意の登録",
  edit: "注意の編集",
  "edit-patient": "患者情報の編集",
  "edit-blood-type": "血液型の申告",
  "edit-pregnancy": "妊娠・授乳",
  "edit-antibody": "不規則抗体の特異性",
  "edit-transplant": "造血幹細胞移植後の血液型",
  "create-infection": "感染症の登録",
  "edit-infection": "感染症の編集",
  "create-coverage": "の登録",
  "edit-coverage": "の編集",
};

/** 保険・公費は何の証を扱っているかを見出しに出す。 */
function modeTitle(mode: Mode): string {
  const title = MODE_TITLES[mode.kind];
  return mode.kind === "create-coverage" || mode.kind === "edit-coverage"
    ? `${coverageKindTitle(mode.coverageKind)}${title}`
    : title;
}

interface KarteProfileTabProps {
  patientId: string;
  /** URL から渡される表示対象。空なら区画の一覧。 */
  view: string;
  onViewChange: (view: string | null) => void;
  /** カルテのタイムラインでその日を開く。 */
  onOpenDay: (day: string) => void;
  /** 留置物の編集を右ペインで開く。右ペインの無い場所(患者ドロワー)では渡さない。 */
  onEditLineDrain?: (procedureId: string) => void;
  onEditImmunization?: (immunizationId: string) => void;
}

export function KarteProfileTab({
  patientId,
  view,
  onViewChange,
  onOpenDay,
  onEditLineDrain,
  onEditImmunization,
}: KarteProfileTabProps) {
  const [form, setForm] = useState<FormMode>(null);
  // 詳細やフォームから戻ったときに元の区画を開いたままにするため、ここで持つ。
  const [section, setSection] = useState<SectionKey>(() =>
    view.startsWith(CAUTION_VIEW_PREFIX) ? "caution" : "basic",
  );

  // 保険・公費の区画で開いているタブ(保険 / 医療扶助)。登録・編集から戻っても同じタブを開く。
  const [coverageKind, setCoverageKind] = useState<CoverageKind>("insurance");

  // 戻る・進むで表示対象が変わったら、開いていたフォームは畳む。
  useEffect(() => setForm(null), [view]);

  const viewedFlagId = view.startsWith(CAUTION_VIEW_PREFIX)
    ? view.slice(CAUTION_VIEW_PREFIX.length)
    : "";
  const mode: Mode = form ?? (viewedFlagId ? { kind: "detail", flagId: viewedFlagId } : { kind: "list" });

  function backToList() {
    setForm(null);
    onViewChange(null);
  }

  if (mode.kind !== "list") {
    return (
      <div className="karte-tabpanel">
        <div className="karte-tabpanel__header">
          <h3>{modeTitle(mode)}</h3>
          <div className="karte-tabpanel__actions">
            {mode.kind === "detail" && (
              <button type="button" onClick={() => setForm({ kind: "edit", flagId: mode.flagId })}>
                編集
              </button>
            )}
            <button type="button" onClick={backToList}>
              ← 一覧に戻る
            </button>
          </div>
        </div>
        {mode.kind === "detail" ? (
          <FlagDetailPanel patientId={patientId} flagId={mode.flagId} onEnded={backToList} />
        ) : mode.kind === "create" ? (
          <CreateForm patientId={patientId} onSaved={backToList} />
        ) : mode.kind === "edit-patient" ? (
          <PatientEditForm patientId={patientId} onSaved={backToList} />
        ) : mode.kind === "edit-blood-type" ? (
          <BloodTypeEditForm patientId={patientId} onSaved={backToList} />
        ) : mode.kind === "edit-pregnancy" ? (
          <PregnancyEditForm patientId={patientId} onSaved={backToList} />
        ) : mode.kind === "edit-antibody" ? (
          <IrregularAntibodyForm patientId={patientId} onSaved={backToList} />
        ) : mode.kind === "edit-transplant" ? (
          <TransplantBloodTypeForm patientId={patientId} onSaved={backToList} />
        ) : mode.kind === "create-infection" ? (
          <InfectionEditForm patientId={patientId} onSaved={backToList} />
        ) : mode.kind === "edit-infection" ? (
          <InfectionEditForm
            patientId={patientId}
            observationId={mode.observationId}
            onSaved={backToList}
          />
        ) : mode.kind === "create-coverage" ? (
          <CoverageCreateForm
            patientId={patientId}
            coverageKind={mode.coverageKind}
            parentId={mode.parentId}
            onSaved={backToList}
          />
        ) : mode.kind === "edit-coverage" ? (
          <CoverageEditForm patientId={patientId} coverageId={mode.coverageId} onSaved={backToList} />
        ) : (
          <EditForm patientId={patientId} flagId={mode.flagId} onSaved={backToList} />
        )}
      </div>
    );
  }

  return (
    <div className="karte-tabpanel karte-profile">
      <div className="order-select__tabs karte-profile__tabs" role="tablist" aria-label="プロファイルの区画">
        {SECTIONS.map((s) => (
          <button
            key={s.key}
            type="button"
            role="tab"
            aria-selected={section === s.key}
            className={section === s.key ? "order-select__tab is-active" : "order-select__tab"}
            onClick={() => setSection(s.key)}
          >
            {s.label}
          </button>
        ))}
      </div>

      {section === "basic" ? (
        <PatientBasicSection
          patientId={patientId}
          onEdit={() => setForm({ kind: "edit-patient" })}
        />
      ) : section === "coverage" ? (
        <KarteCoverageSection
          patientId={patientId}
          kind={coverageKind}
          onKindChange={setCoverageKind}
          onCreate={(kind, parentId) => setForm({ kind: "create-coverage", coverageKind: kind, parentId })}
          onEdit={(coverageId, kind) => setForm({ kind: "edit-coverage", coverageId, coverageKind: kind })}
        />
      ) : section === "encounters" ? (
        <EncounterHistorySection patientId={patientId} onOpenDay={onOpenDay} />
      ) : section === "referrals" ? (
        <ReferralSection patientId={patientId} />
      ) : section === "body" ? (
        <PatientBodySection
          patientId={patientId}
          onEditBloodType={() => setForm({ kind: "edit-blood-type" })}
          onEditPregnancy={() => setForm({ kind: "edit-pregnancy" })}
          onEditAntibody={() => setForm({ kind: "edit-antibody" })}
          onEditTransplant={() => setForm({ kind: "edit-transplant" })}
        />
      ) : section === "infection" ? (
        <PatientInfectionSection
          patientId={patientId}
          onAdd={() => setForm({ kind: "create-infection" })}
          onEdit={(observationId) => setForm({ kind: "edit-infection", observationId })}
        />
      ) : section === "adverse" ? (
        <PatientAdverseEventSection patientId={patientId} />
      ) : section === "device" ? (
        <LineDrainSection patientId={patientId} onEdit={onEditLineDrain} />
      ) : section === "maintenance" ? (
        <HealthMaintenanceSection patientId={patientId} />
      ) : section === "immunization" ? (
        <ImmunizationSection patientId={patientId} onEdit={onEditImmunization} />
      ) : (
        <CautionSection
          patientId={patientId}
          onView={(flagId) => onViewChange(`${CAUTION_VIEW_PREFIX}${flagId}`)}
          onCreate={() => setForm({ kind: "create" })}
          onEdit={(flagId) => setForm({ kind: "edit", flagId })}
        />
      )}
    </div>
  );
}

interface CautionSectionProps {
  patientId: string;
  onView: (flagId: string) => void;
  onCreate: () => void;
  onEdit: (flagId: string) => void;
}

// 注意の区画。既定は有効なものだけを出し、終了したものは選んだときだけ足す。
function CautionSection({ patientId, onView, onCreate, onEdit }: CautionSectionProps) {
  const [offset, setOffset] = useState(0);
  const [activeOnly, setActiveOnly] = useState(true);
  const cautions = usePatientCautions();

  const { bundle, total, count, hasPrevious, hasNext, isLoading, error } = useFlagSearch(
    patientId,
    offset,
    activeOnly,
  );
  const flags =
    resourcesOfType<fhir4.Flag>(bundle, "Flag");
  const cautionsByCode = new Map<string, PatientCaution>(
    (cautions.data?.items ?? []).map((c) => [c.code, c]),
  );

  function handleActiveOnlyChange(next: boolean) {
    setActiveOnly(next);
    setOffset(0);
  }

  return (
    <section className="karte-profile__section">
      <div className="karte-tabpanel__header">
        <h3>診療上の注意</h3>
        <div className="karte-tabpanel__actions">
          <label className="profile-tab__toggle">
            <input
              type="checkbox"
              checked={!activeOnly}
              onChange={(e) => handleActiveOnlyChange(!e.target.checked)}
            />
            終了したものも表示
          </label>
          <button type="button" onClick={onCreate}>
            新規登録
          </button>
        </div>
      </div>

      <ErrorBanner error={error ?? cautions.error} />

      {isLoading ? (
        <p>読み込み中...</p>
      ) : (
        <>
          <FlagTable
            flags={flags}
            cautionsByCode={cautionsByCode}
            onView={onView}
            onEdit={onEdit}
          />
          <Pagination
            offset={offset}
            count={count}
            total={total}
            hasPrevious={hasPrevious}
            hasNext={hasNext}
            onPrevious={() => setOffset((o) => Math.max(0, o - count))}
            onNext={() => setOffset((o) => o + count)}
          />
        </>
      )}
    </section>
  );
}

function CreateForm({ patientId, onSaved }: { patientId: string; onSaved: () => void }) {
  const createFlag = useCreateFlag();
  const cautions = usePatientCautions();
  const { practitionerId } = useCurrentPractitioner();

  function handleSubmit(values: FlagFormValues) {
    createFlag.mutate(
      buildFlag(values, patientId, cautions.data?.items ?? [], practitionerId),
      { onSuccess: onSaved },
    );
  }

  return (
    <FlagForm
      onSubmit={handleSubmit}
      submitting={createFlag.isPending}
      submitError={createFlag.error}
    />
  );
}

function EditForm({
  patientId,
  flagId,
  onSaved,
}: {
  patientId: string;
  flagId: string;
  onSaved: () => void;
}) {
  const { data: result, isLoading, error: loadError } = useEditSnapshot(useFlag(flagId), flagId);
  const updateFlag = useUpdateFlag();
  const cautions = usePatientCautions();
  const { practitionerId } = useCurrentPractitioner();
  const [conflict, setConflict] = useState(false);

  const flag = result?.data;
  // 別患者の注意を更新すると subject が書き換わり、付け替わってしまう。
  const patientMismatch = isPatientMismatch(patientId, flag?.subject);
  const error =
    loadError ?? (patientMismatch ? new Error("指定された注意は別の患者のものです。") : undefined);

  function handleSubmit(values: FlagFormValues) {
    if (!result?.etag || patientMismatch) return;
    setConflict(false);
    updateFlag.mutate(
      {
        flag: buildFlag(values, patientId, cautions.data?.items ?? [], practitionerId, flagId),
        etag: result.etag,
      },
      {
        onSuccess: onSaved,
        onError: (err) => {
          if (err instanceof FhirError && err.status === 412) setConflict(true);
        },
      },
    );
  }

  return (
    <>
      <ErrorBanner error={error} />

      {conflict && (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">
            この注意は他の操作によって更新されています。画面を再読込してから再度編集してください。
          </p>
        </div>
      )}

      {isLoading ? (
        <p>読み込み中...</p>
      ) : (
        flag &&
        !patientMismatch && (
          <FlagForm
            initialValues={parseFlagForm(flag)}
            onSubmit={handleSubmit}
            submitting={updateFlag.isPending}
            submitError={conflict ? undefined : updateFlag.error}
            submitLabel="更新"
            editing
          />
        )
      )}
    </>
  );
}

/**
 * 患者情報の編集。患者編集画面へ遷移せずタブの中で開く(カルテを見ている
 * ところから離れずに連絡先やかかりつけ医を直せるようにするため)。
 * 楽観ロックと競合時の扱いは患者編集画面と同じ。
 */
function PatientEditForm({ patientId, onSaved }: { patientId: string; onSaved: () => void }) {
  const { data: result, isLoading, error: loadError } = useEditSnapshot(usePatient(patientId), patientId);
  const updatePatient = useUpdatePatient();
  const [conflict, setConflict] = useState(false);

  function handleSubmit(values: PatientFormValues) {
    if (!result?.etag) return;
    setConflict(false);
    updatePatient.mutate(
      { patient: buildPatient(values, patientId), etag: result.etag },
      {
        onSuccess: onSaved,
        onError: (err) => {
          if (err instanceof FhirError && err.status === 412) setConflict(true);
        },
      },
    );
  }

  return (
    <>
      <ErrorBanner error={loadError} />

      {conflict && (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">
            この患者情報は他の操作によって更新されています。画面を再読込してから再度編集してください。
          </p>
        </div>
      )}

      {isLoading ? (
        <p>読み込み中...</p>
      ) : (
        result && (
          <PatientForm
            initialValues={parsePatient(result.data)}
            onSubmit={handleSubmit}
            submitting={updatePatient.isPending}
            submitError={conflict ? undefined : updatePatient.error}
            submitLabel="更新"
          />
        )
      )}
    </>
  );
}

/**
 * 血液型の申告(本人・家族の申告 / 他院からの情報)の登録・編集。検査で確定した型は
 * 検査結果から読むので、ここでは扱わない。ABO と RhD は別リソースなので、保存は
 * transaction でまとめて送る(useSaveBloodType)。既に登録があればその id を引き継いで
 * 更新し、履歴を増やさない(「いつ確認したか」は確認日で持つ)。
 */
function BloodTypeEditForm({ patientId, onSaved }: { patientId: string; onSaved: () => void }) {
  const { observations, summary, isLoading, error } = useBloodType(patientId);
  const saveBloodType = useSaveBloodType();

  function handleSubmit(values: BloodTypeFormValues) {
    saveBloodType.mutate(
      buildBloodTypeObservations(values, patientId, {
        aboId: summary?.aboId || undefined,
        rhdId: summary?.rhdId || undefined,
      }),
      { onSuccess: onSaved },
    );
  }

  return (
    <>
      <ErrorBanner error={error} />

      {isLoading ? (
        <p>読み込み中...</p>
      ) : (
        <BloodTypeForm
          initialValues={parseBloodTypeForm(observations)}
          onSubmit={handleSubmit}
          submitting={saveBloodType.isPending}
          submitError={saveBloodType.error}
        />
      )}
    </>
  );
}

/**
 * 妊娠・授乳の登録・編集。血液型と同じく、既に登録があればその id を
 * 引き継いで更新する(「いつ時点の状態か」は確認日で持つ)。
 */
function PregnancyEditForm({ patientId, onSaved }: { patientId: string; onSaved: () => void }) {
  const { observations, isLoading, error } = usePregnancy(patientId);
  const savePregnancy = useSavePregnancy();

  const summary = summarizePregnancy(observations);

  function handleSubmit(values: PregnancyFormValues) {
    savePregnancy.mutate(
      buildPregnancyObservations(values, patientId, {
        pregnancyId: summary?.pregnancyId || undefined,
        lactationId: summary?.lactationId || undefined,
      }),
      { onSuccess: onSaved },
    );
  }

  return (
    <>
      <ErrorBanner error={error} />

      {isLoading ? (
        <p>読み込み中...</p>
      ) : (
        <PregnancyForm
          initialValues={parsePregnancyForm(observations)}
          onSubmit={handleSubmit}
          submitting={savePregnancy.isPending}
          submitError={savePregnancy.error}
        />
      )}
    </>
  );
}

/**
 * 手入力の感染症。`observationId` があれば編集、無ければ新規。
 * 検査結果由来の行はここに来ない(正本は検査結果側なので編集させない)。
 */
function InfectionEditForm({
  patientId,
  observationId,
  onSaved,
}: {
  patientId: string;
  observationId?: string;
  onSaved: () => void;
}) {
  const { observations, isLoading, error } = useManualInfections(patientId);
  const saveInfection = useSaveInfection();
  const deleteInfection = useDeleteInfection();

  const target = observationId ? observations.find((o) => o.id === observationId) : undefined;

  function handleSubmit(values: InfectionFormValues) {
    saveInfection.mutate(
      { observation: buildInfectionObservation(values, patientId, observationId) },
      { onSuccess: onSaved },
    );
  }

  function handleDelete() {
    if (!observationId || !target) return;
    if (!window.confirm("この感染症の記録を削除します。よろしいですか?")) return;

    deleteInfection.mutate(observationId, { onSuccess: onSaved });
  }

  return (
    <>
      <ErrorBanner error={error} />

      {isLoading ? (
        <p>読み込み中...</p>
      ) : (
        <InfectionForm
          initialValues={target ? parseInfectionForm(target) : undefined}
          onSubmit={handleSubmit}
          submitting={saveInfection.isPending}
          submitError={saveInfection.error ?? deleteInfection.error}
          onDelete={observationId ? handleDelete : undefined}
          deleting={deleteInfection.isPending}
        />
      )}
    </>
  );
}

function CoverageCreateForm({
  patientId,
  coverageKind,
  parentId,
  onSaved,
}: {
  patientId: string;
  coverageKind: CoverageKind;
  /** 証を足す先の保険。 */
  parentId?: string;
  onSaved: () => void;
}) {
  const createCoverage = useCreateCoverage();
  // 生年月日は医療費助成の制度を年齢で絞るのに使うので、読み終えてからフォームを出す。
  const { data: patient, isLoading } = usePatient(patientId);
  const { coverages } = useCoverages(patientId);

  function handleSubmit(values: CoverageFormValues) {
    createCoverage.mutate(buildCoverage(values, patientId, coverageKind), { onSuccess: onSaved });
  }

  if (isLoading) return <p>読み込み中...</p>;

  return (
    <CoverageForm
      kind={coverageKind}
      initialValues={{ ...emptyCoverageForm, parentId: parentId ?? "" }}
      birthDate={patient?.data.birthDate}
      insuranceOptions={insuranceChoices(coverages, today())}
      insuranceCopay={currentCopayPercent(coverages, today())}
      otherCoverages={coverages}
      onSubmit={handleSubmit}
      submitting={createCoverage.isPending}
      submitError={createCoverage.error}
    />
  );
}

/**
 * 保険・公費の編集。レセコンから取り込んだ保険は、資格確認の項目だけを書き換える
 * (ほかの項目はレセコンが正本で、再取込のたびに上書きされる)。
 */
function CoverageEditForm({
  patientId,
  coverageId,
  onSaved,
}: {
  patientId: string;
  coverageId: string;
  onSaved: () => void;
}) {
  const { data: result, isLoading, error: loadError } = useEditSnapshot(useCoverage(coverageId), coverageId);
  const updateCoverage = useUpdateCoverage();
  const { data: patient, isLoading: patientLoading } = usePatient(patientId);
  const { coverages } = useCoverages(patientId);
  const [conflict, setConflict] = useState(false);

  const coverage = result?.data;
  // 別患者の保険を更新すると beneficiary が書き換わり、付け替わってしまう。
  const patientMismatch = isPatientMismatch(patientId, coverage?.beneficiary);
  const error =
    loadError ?? (patientMismatch ? new Error("指定された保険は別の患者のものです。") : undefined);

  function handleSubmit(values: CoverageFormValues) {
    if (!coverage || !result?.etag || patientMismatch) return;
    setConflict(false);
    updateCoverage.mutate(
      { coverage: buildCoverage(values, patientId, coverageKindOf(coverage), coverage), etag: result.etag },
      {
        onSuccess: onSaved,
        onError: (err) => {
          if (err instanceof FhirError && err.status === 412) setConflict(true);
        },
      },
    );
  }

  return (
    <>
      <ErrorBanner error={error} />

      {conflict && (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">
            この保険は他の操作によって更新されています。画面を再読込してから再度編集してください。
          </p>
        </div>
      )}

      {isLoading || patientLoading ? (
        <p>読み込み中...</p>
      ) : (
        coverage &&
        !patientMismatch && (
          <CoverageForm
            kind={coverageKindOf(coverage)}
            initialValues={parseCoverageForm(coverage)}
            onSubmit={handleSubmit}
            submitting={updateCoverage.isPending}
            submitError={conflict ? undefined : updateCoverage.error}
            submitLabel="更新"
            editing
            imported={isImportedCoverage(coverage)}
            birthDate={patient?.data.birthDate}
            insuranceOptions={insuranceChoices(coverages, today())}
            insuranceCopay={currentCopayPercent(coverages, today())}
            otherCoverages={coverages.filter((other) => other.id !== coverageId)}
          />
        )
      )}
    </>
  );
}

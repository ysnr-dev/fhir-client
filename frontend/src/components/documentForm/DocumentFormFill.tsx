import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import {
  CHECKED_VALUE,
  fieldStyle,
  fieldsOnPage,
  pageOf,
  problemFields,
  problemText,
  pxPerPt,
  type DocumentFormField,
  type DocumentFormLayout,
  type DocumentFormPageMeta,
  type DocumentFormProblem,
  type DocumentFormValues,
} from "../../fhir/documentFormLayout";
import { isStaleOption } from "../../fhir/documentFormQuestionnaire";
import { isCalculated, withCheck } from "../../fhir/documentFormRules";
import { appendTransferLines } from "../../fhir/documentFormTransfer";
import { useEscapeClose } from "../../hooks/useEscapeClose";
import { useKarteFullscreenTop } from "../../hooks/useKarteFullscreenTop";
import { DocumentFormPage } from "./DocumentFormPage";
import { OrderTransferModal } from "./OrderTransferModal";

// 様式の見た目のまま入力する画面。ページ画像の上に、デザイナで置いた位置に入力欄を重ねる。
// 幅はペインに合わせて縮め(zoom)、最大化では右ペイン全体(ボタン列の上まで)、全画面では画面幅いっぱいに広げる。

const inputId = (fieldId: string) => `document-form-input-${fieldId}`;

// 紙の縮尺に関わらず、あふれの表示を画面で読める大きさにする(画面の px)。
const PROBLEM_FONT_SIZE = 12;

type FillView = "normal" | "maximized" | "fullscreen";

export function DocumentFormFill({
  patientId,
  layout,
  pages,
  imageUrlOf,
  values,
  onChange,
  problems,
  actions,
  notice,
}: {
  patientId: string;
  layout: DocumentFormLayout;
  pages: DocumentFormPageMeta[];
  imageUrlOf: (pageNumber: number) => string;
  values: DocumentFormValues;
  onChange: (values: DocumentFormValues) => void;
  /** PDF にすると紙に出し切れない項目。 */
  problems: DocumentFormProblem[];
  /** ツールバーの右端に置くもの(作成 / 更新ボタン)。全画面でも押せるようにここに置く。 */
  actions?: ReactNode;
  /** ツールバーの下に出す知らせ(保存時の検証・エラー)。最大化・全画面でも見えるようにここに置く。 */
  notice?: ReactNode;
}) {
  const [currentPage, setCurrentPage] = useState(1);
  const [view, setView] = useState<FillView>("normal");
  const fullscreen = view === "fullscreen";
  const [transferTarget, setTransferTarget] = useState<DocumentFormField | null>(null);
  const [zoom, setZoom] = useState(0.5);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fullscreenTop = useKarteFullscreenTop(rootRef, fullscreen);
  useEscapeClose(() => setView("normal"), view !== "normal");

  const page = pageOf(pages, currentPage) ?? pages[0];
  const troubled = useMemo(() => problemFields(layout, problems, values), [layout, problems, values]);
  const lastJumpedId = useRef<string | null>(null);

  /** 押すたびに、直す必要のある次の項目へ移る(最後まで行ったら先頭に戻る)。 */
  function jumpToProblem() {
    const index = troubled.findIndex((field) => field.id === lastJumpedId.current);
    const next = troubled[(index + 1) % troubled.length];
    lastJumpedId.current = next.id;
    // 別のページの入力欄は、そのページを描いてからでないと無い。
    flushSync(() => setCurrentPage(next.page));
    document.getElementById(inputId(next.id))?.focus();
  }

  // 幅に合わせる。自動化環境では ResizeObserver が発火しないので、初回は同期で測る。
  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (!container || !page) return;
    const measure = () => {
      const width = container.clientWidth - 2;
      if (width > 0) setZoom(Math.min(1.5, width / page.width_px));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [page, view]);

  useEffect(() => {
    if (!pages.some((p) => p.page_number === currentPage)) setCurrentPage(1);
  }, [pages, currentPage]);

  function setValue(id: string, value: string) {
    onChange({ ...values, [id]: value });
  }

  function appendLines(field: DocumentFormField, lines: string[]) {
    setValue(field.id, appendTransferLines(values[field.id] ?? "", lines, field.type === "textarea"));
  }

  if (!page) return null;
  const scale = pxPerPt(page);

  return (
    <div
      ref={rootRef}
      className={`document-form-fill${view === "normal" ? "" : ` document-form-fill--${view}`}`}
      style={fullscreen ? { top: fullscreenTop } : undefined}
    >
      <div className="document-form-fill__toolbar">
        {pages.length > 1 && (
          <>
            <button
              type="button"
              className="rp-card__compact-button"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => p - 1)}
              title="前のページ"
              aria-label="前のページ"
            >
              ‹
            </button>
            <span>
              {currentPage} / {pages.length}
            </span>
            <button
              type="button"
              className="rp-card__compact-button"
              disabled={currentPage >= pages.length}
              onClick={() => setCurrentPage((p) => p + 1)}
              title="次のページ"
              aria-label="次のページ"
            >
              ›
            </button>
          </>
        )}
        {!fullscreen && (
          <button
            type="button"
            className="rp-card__compact-button"
            onClick={() => setView(view === "maximized" ? "normal" : "maximized")}
          >
            {view === "maximized" ? "元に戻す" : "最大化"}
          </button>
        )}
        <button
          type="button"
          className="rp-card__compact-button"
          onClick={() => setView(fullscreen ? "normal" : "fullscreen")}
        >
          {fullscreen ? "全画面終了" : "全画面"}
        </button>
        {troubled.length > 0 && (
          <button
            type="button"
            className="rp-card__compact-button document-form-fill__problems"
            title="要修正の項目へ移動"
            onClick={jumpToProblem}
          >
            要修正 {troubled.length}
          </button>
        )}
        <div className="document-form-fill__actions">{actions}</div>
      </div>
      {notice}
      <div ref={scrollRef} className="document-form-fill__scroll">
        <DocumentFormPage page={page} imageUrl={imageUrlOf(page.page_number)} zoom={zoom}>
          {fieldsOnPage(layout, page.page_number).map((field) => (
            <FieldInput
              key={field.id}
              field={field}
              value={values[field.id] ?? ""}
              fontSize={field.font_size * scale}
              problem={troubled.includes(field) ? problems.find((item) => item.link_id === field.id) : undefined}
              problemFontSize={PROBLEM_FONT_SIZE / zoom}
              calculated={isCalculated(layout, field, values)}
              onChange={(value) =>
                field.type === "checkbox"
                  ? onChange(withCheck(layout, values, field, value === CHECKED_VALUE))
                  : setValue(field.id, value)
              }
              onTransfer={() => setTransferTarget(field)}
            />
          ))}
        </DocumentFormPage>
      </div>
      {transferTarget && (
        <OrderTransferModal
          patientId={patientId}
          kinds={transferTarget.transfer_kinds ?? []}
          onAppend={(lines) => appendLines(transferTarget, lines)}
          onClose={() => setTransferTarget(null)}
        />
      )}
    </div>
  );
}

function FieldInput({
  field,
  value,
  fontSize,
  problem,
  problemFontSize,
  calculated,
  onChange,
  onTransfer,
}: {
  field: DocumentFormField;
  value: string;
  fontSize: number;
  problem?: DocumentFormProblem;
  problemFontSize: number;
  /** 計算で入った値で、手では直せない。 */
  calculated: boolean;
  onChange: (value: string) => void;
  onTransfer: () => void;
}) {
  // 箱(外側)が位置と大きさを持ち、入力欄は箱いっぱいに広げる(CSS の inset: 0)。
  const style = { fontSize, textAlign: field.align } as const;
  const className = `document-form-input document-form-input--${field.type}${problem ? " document-form-input--problem" : ""}${
    calculated ? " document-form-input--calculated" : ""
  }`;
  const id = inputId(field.id);
  const invalid = problem ? { "aria-invalid": true, "aria-describedby": `${id}-problem` } : undefined;
  const transferable =
    !calculated && (field.type === "text" || field.type === "textarea") && (field.transfer_kinds?.length ?? 0) > 0;

  return (
    <div
      className={`document-form-input__box${field.mask ? " document-form-input__box--mask" : ""}`}
      style={fieldStyle(field)}
    >
      {field.type === "textarea" ? (
        <textarea
          id={id}
          {...invalid}
          className={className}
          style={style}
          value={value}
          title={field.label}
          aria-label={field.label}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : field.type === "image" ? (
        value ? (
          <img className={className} src={value} alt={field.label} title={field.label} />
        ) : (
          <div className={className} role="img" aria-label={field.label} title={field.label} />
        )
      ) : field.type === "select" ? (
        <select
          id={id}
          {...invalid}
          className={className}
          style={style}
          value={value}
          title={field.label}
          aria-label={field.label}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value=""></option>
          {isStaleOption(field, value) && <option value={value}>{value}</option>}
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ) : field.type === "checkbox" ? (
        <input
          type="checkbox"
          className={className}
          checked={value === CHECKED_VALUE}
          title={field.label}
          aria-label={field.label}
          onChange={(e) => onChange(e.target.checked ? CHECKED_VALUE : "")}
        />
      ) : (
        <input
          id={id}
          {...invalid}
          type={field.type === "date" ? "date" : "text"}
          readOnly={calculated}
          className={className}
          style={style}
          value={value}
          title={field.label}
          aria-label={field.label}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {problem && (
        <span id={`${id}-problem`} className="document-form-input__problem" style={{ fontSize: problemFontSize }}>
          {problemText(problem)}
        </span>
      )}
      {transferable && (
        <button
          type="button"
          className="document-form-input__transfer"
          title={`${field.label}に転記`}
          aria-label={`${field.label}に転記`}
          onClick={onTransfer}
        >
          転記
        </button>
      )}
    </div>
  );
}

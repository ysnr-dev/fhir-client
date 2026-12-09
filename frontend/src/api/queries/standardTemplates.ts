import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createDocumentTemplate,
  createFileCategory,
  createQuestionnaireCategory,
  createReportLayout,
  fetchStandardTemplate,
  fetchStandardTemplates,
  fetchFileCategories,
  fetchQuestionnaireCategories,
  type StandardTemplateCategory,
  type StandardTemplateSummary,
} from "../adminClient";
import {
  DOCUMENT_TEMPLATES_KEY,
  FILE_CATEGORIES_KEY,
  QUESTIONNAIRE_CATEGORIES_KEY,
  REPORT_LAYOUTS_KEY,
} from "../adminQueries";
import { questionnaireCanonical } from "../../fhir/questionnaireResponseHelpers";
import { searchAllPages } from "./core";
import { importDocumentFormText } from "./documentForms";
import { importQuestionnaireText } from "./patientProfile";

// 標準テンプレート(backend の db/seed_data/templates)の一覧と取込(docs/features/templates.md
// 「標準テンプレートの取込」)。取込は画面のインポートと同じ処理を通す。

const CATEGORY_EXTENSION_URL = "http://fhir-client.local/StructureDefinition/questionnaire-template-category";

export function useStandardTemplates() {
  return useQuery({
    queryKey: ["admin", "standard_templates"],
    queryFn: fetchStandardTemplates,
    retry: false,
    staleTime: Infinity,
  });
}

/**
 * 標準テンプレートの url のうち、上流に版を問わず 1 つでもあるもの(`urls`)と、上流にある版の canonical(`canonicals`)。
 * 施設で直した版があれば標準の版は取り込まない(同じ url の別の版が並ぶと選択肢が二重になる)。
 */
export function useImportedQuestionnaires(urls: string[]) {
  return useQuery({
    queryKey: ["Questionnaire", "search", "standard", urls],
    enabled: urls.length > 0,
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("url", urls.map((url) => url.replaceAll(",", "\\,")).join(","));
      params.set("_elements", "url,version");
      const { matches } = await searchAllPages<fhir4.Questionnaire>("Questionnaire", params, {
        page: 500,
        maxPages: 4,
        strict: true,
        complete: true,
      });
      return {
        urls: new Set(matches.flatMap((q) => (q.url ? [q.url] : []))),
        canonicals: new Set(matches.flatMap((q) => (q.url ? [questionnaireCanonical(q)] : []))),
      };
    },
  });
}

export interface StandardImportOutcome {
  key: string;
  ok: boolean;
  /** 失敗の理由、または取り込めたうえで知らせること(帳票レイアウトの登録など)。 */
  message: string;
}

interface CategoryRecord {
  id: number;
  code: string;
  name: string;
}

/** 標準側のカテゴリを code、無ければ名称で引き当て、どちらも無ければ同じ code で作る。 */
async function ensureCategory<T extends CategoryRecord>(
  categories: T[],
  wanted: StandardTemplateCategory,
  create: (payload: { code: string; name: string }) => Promise<T>,
): Promise<T> {
  const found = categories.find((c) => c.code === wanted.code) ?? categories.find((c) => c.name === wanted.name);
  if (found) return found;
  const created = await create({ code: wanted.code, name: wanted.name });
  categories.push(created);
  return created;
}

/** テンプレートのカテゴリ拡張を、取り込み先のカテゴリの code と名称に書き換える。 */
function withCategory(questionnaire: fhir4.Questionnaire, category: CategoryRecord): fhir4.Questionnaire {
  return {
    ...questionnaire,
    extension: (questionnaire.extension ?? []).map((extension) =>
      extension.url === CATEGORY_EXTENSION_URL && extension.valueCoding
        ? { ...extension, valueCoding: { ...extension.valueCoding, code: category.code, display: category.name } }
        : extension,
    ),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 選んだ標準テンプレートを 1 件ずつ取り込む。1 件の失敗で止めず、結果を件ごとに返す。
 * 様式と Word は無効で入れる(様式のインポートと同じ。中身を確かめてから有効にする)。
 * `layoutOnlyKeys` のテンプレートは上流に同じ版があるので、帳票レイアウトだけをその版に登録する。
 */
export function useImportStandardTemplates() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      items,
      layoutOnlyKeys,
      onProgress,
    }: {
      items: StandardTemplateSummary[];
      layoutOnlyKeys?: Set<string>;
      onProgress?: (outcomes: StandardImportOutcome[]) => void;
    }): Promise<StandardImportOutcome[]> => {
      const [questionnaireCategories, fileCategories] = await Promise.all([
        fetchQuestionnaireCategories(),
        fetchFileCategories(),
      ]);
      const outcomes: StandardImportOutcome[] = [];
      for (const item of items) {
        try {
          const payload = await fetchStandardTemplate(item.key);
          let message = "";
          if (payload.kind === "questionnaire" && layoutOnlyKeys?.has(item.key)) {
            if (!payload.reportLayout) throw new Error("帳票レイアウトがありません");
            await createReportLayout({
              name: payload.reportLayout.name,
              questionnaire_url: payload.questionnaire.url ?? "",
              questionnaire_version: payload.questionnaire.version ?? "",
              tlf: payload.reportLayout.tlf,
              mapping: payload.reportLayout.mapping,
            });
            message = "帳票レイアウトを登録しました";
          } else if (payload.kind === "questionnaire") {
            let questionnaire = payload.questionnaire;
            if (item.category) {
              const category = await ensureCategory(questionnaireCategories, item.category, createQuestionnaireCategory);
              questionnaire = withCategory(questionnaire, category);
            }
            // 帳票レイアウトがあればエクスポートと同じ包みの形、無ければ素の Questionnaire で渡す
            // (包みの形でレイアウトが無いとインポートは「レイアウトの形式が不正」と警告する)。
            const result = await importQuestionnaireText(
              JSON.stringify(
                payload.reportLayout ? { questionnaire, reportLayout: payload.reportLayout } : questionnaire,
              ),
            );
            if (result.layoutError) message = `帳票レイアウトの登録に失敗しました: ${result.layoutError}`;
            else if (result.layoutWarning) message = result.layoutWarning;
            else if (result.layoutStatus !== "none") message = "帳票レイアウトも登録しました";
          } else {
            const category = item.category
              ? await ensureCategory(fileCategories, item.category, createFileCategory)
              : undefined;
            if (payload.kind === "form") {
              await importDocumentFormText(JSON.stringify(payload.form));
            } else {
              await createDocumentTemplate({
                kind: "office",
                name: payload.name,
                file_category_id: category?.id ?? null,
                file_name: payload.file_name,
                content_type: payload.content_type,
                file_data: payload.file_data,
                active: false,
              });
            }
          }
          outcomes.push({ key: item.key, ok: true, message });
        } catch (error) {
          outcomes.push({ key: item.key, ok: false, message: errorMessage(error) });
        }
        onProgress?.([...outcomes]);
      }
      return outcomes;
    },
    retry: false,
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["Questionnaire", "search"] });
      queryClient.invalidateQueries({ queryKey: DOCUMENT_TEMPLATES_KEY });
      queryClient.invalidateQueries({ queryKey: REPORT_LAYOUTS_KEY });
      queryClient.invalidateQueries({ queryKey: QUESTIONNAIRE_CATEGORIES_KEY });
      queryClient.invalidateQueries({ queryKey: FILE_CATEGORIES_KEY });
    },
  });
}

import { useQuery } from "@tanstack/react-query";
import { nationalCandidate, regionalCandidates, type PublicExpenseCandidate } from "../../fhir/publicExpenseMaster";
import { lookupNationalPublicExpenses, lookupRegionalPublicExpenses } from "../masterClient";

// ---- 国公費マスタ・地単公費マスタ ----

/** 引くマスタ。公費は国公費マスタ、医療費助成は地単公費マスタ。 */
export type PublicExpenseMaster = "national" | "regional";

export interface PublicExpenseCandidateParams {
  master: PublicExpenseMaster;
  payerNumber: string;
  /** 制度が有効かを見る日(YYYY-MM-DD)。 */
  on: string;
  /** 患者の生年月日。地単公費の年齢の条件に使う。 */
  birthDate?: string;
  /** 患者の医療保険の負担割合(%)。国公費の本人負担割合は保険の負担割合ごとに決まっている。 */
  insuranceCopay?: number;
}

const PAYER_NUMBER = /^\d{8}$/;

/** 公費負担者番号として引ける形(8 桁の数字)か。 */
export function isPayerNumber(value: string): boolean {
  return PAYER_NUMBER.test(value.trim());
}

/**
 * 公費負担者番号に当たる制度を、登録フォームに入れる値に読み替えて返す。
 * 入力した時点で引いて反映する(fetchQuery)のと、選択肢に出す(useQuery)のとで同じ結果を使う。
 */
export function publicExpenseCandidatesQuery({
  master,
  payerNumber,
  on,
  birthDate,
  insuranceCopay,
}: PublicExpenseCandidateParams) {
  const number = payerNumber.trim();
  return {
    queryKey: ["master", "public_expenses", master, number, on, birthDate ?? "", insuranceCopay ?? null],
    queryFn: async (): Promise<PublicExpenseCandidate[]> => {
      if (master === "national") {
        const rows = await lookupNationalPublicExpenses({ payerNumber: number, on });
        return rows.map((row) => nationalCandidate(row, number, insuranceCopay));
      }
      const rows = await lookupRegionalPublicExpenses({ payerNumber: number, on, birthDate });
      return regionalCandidates(rows);
    },
    staleTime: 5 * 60 * 1000,
  };
}

export function usePublicExpenseCandidates(params: PublicExpenseCandidateParams | null) {
  return useQuery({
    ...publicExpenseCandidatesQuery(params ?? { master: "national", payerNumber: "", on: "" }),
    enabled: params !== null && isPayerNumber(params.payerNumber),
  });
}

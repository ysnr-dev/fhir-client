import { useQuery } from "@tanstack/react-query";
import { nationalCandidate, regionalCandidates, type PublicExpenseCandidate } from "../../fhir/publicExpenseMaster";
import { lookupNationalPublicExpenses, lookupRegionalPublicExpenses } from "../masterClient";

// ---- 国公費マスタ・地単公費マスタ ----

export interface PublicExpenseCandidateParams {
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
 * 公費負担者番号に当たる制度を、登録フォームに入れる値に読み替えて返す。国公費マスタの制度を先に、
 * 地単公費マスタの制度をあとに並べる。国の制度の番号(更生医療・小児慢性など)には自治体が自己負担を
 * 助成する行が地単公費マスタにもあるので、公費・医療費助成のどちらで登録しても両方を候補にする。
 * 入力した時点で引いて反映する(fetchQuery)のと、選択肢に出す(useQuery)のとで同じ結果を使う。
 */
export function publicExpenseCandidatesQuery({
  payerNumber,
  on,
  birthDate,
  insuranceCopay,
}: PublicExpenseCandidateParams) {
  const number = payerNumber.trim();
  return {
    queryKey: ["master", "public_expenses", number, on, birthDate ?? "", insuranceCopay ?? null],
    queryFn: async (): Promise<PublicExpenseCandidate[]> => {
      const [national, regional] = await Promise.all([
        lookupNationalPublicExpenses({ payerNumber: number, on }),
        lookupRegionalPublicExpenses({ payerNumber: number, on, birthDate }),
      ]);
      return [
        ...national.map((row) => nationalCandidate(row, number, insuranceCopay)),
        ...regionalCandidates(regional),
      ];
    },
    staleTime: 5 * 60 * 1000,
  };
}

export function usePublicExpenseCandidates(params: PublicExpenseCandidateParams | null) {
  return useQuery({
    ...publicExpenseCandidatesQuery(params ?? { payerNumber: "", on: "" }),
    enabled: params !== null && isPayerNumber(params.payerNumber),
  });
}

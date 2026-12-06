import { useState } from "react";
import type { VaccineType } from "../api/masterClient";
import { useVaccineHotCodes, useVaccineProductMutations, vaccineTypeHooks } from "../api/masterQueries";
import { ErrorBanner } from "../components/ErrorBanner";
import { TrashIcon } from "../components/icons/TrashIcon";
import { Modal } from "../components/Modal";
import { VACCINE_PROGRAM_OPTIONS, VACCINE_ROUTE_OPTIONS } from "../fhir/immunizationHelpers";
import { SimpleMasterPage } from "./RadiotherapyMasterPages";

// 予防接種のワクチン種類マスタ(docs/immunization-design.md §3)。接種区分・経路・接種量は登録フォームの初期値。
// 行の「製品」で、その種類で採用している製品を HOT コードマスタから選んで足す。

export function VaccineTypePage() {
  return (
    <SimpleMasterPage<VaccineType>
      title="ワクチン種類マスタ"
      itemLabel="種類"
      hooks={vaccineTypeHooks}
      defaults={{ program: null, route: null, dose_ml: null, doses: null, seasonal: false, interval_days: null, live: false, age_from_months: null, age_to_months: null }}
      fields={[
        { key: "program", label: "接種区分", type: "select", options: VACCINE_PROGRAM_OPTIONS, optional: true, column: true, compact: true },
        { key: "route", label: "経路", type: "select", options: VACCINE_ROUTE_OPTIONS, optional: true, column: true, compact: true },
        { key: "dose_ml", label: "接種量(mL)", type: "text", column: true, compact: true },
        { key: "doses", label: "標準回数", type: "text", column: true, compact: true },
        { key: "interval_days", label: "間隔(日)", type: "text", column: true, compact: true },
        { key: "age_from_months", label: "開始月齢", type: "text", column: true, compact: true },
        { key: "age_to_months", label: "終了月齢", type: "text", column: true, compact: true },
        { key: "seasonal", label: "毎年接種", type: "checkbox", column: true, compact: true },
        { key: "live", label: "注射生ワクチン", type: "checkbox", column: true, compact: true },
      ]}
      rowAction={{
        label: "製品",
        render: (record, onClose) => <VaccineProductModal type={record} onClose={onClose} />,
      }}
    />
  );
}

function VaccineProductModal({ type, onClose }: { type: VaccineType; onClose: () => void }) {
  const [input, setInput] = useState("");
  const [keyword, setKeyword] = useState<string | null>(null);
  const candidates = useVaccineHotCodes(keyword ?? "");
  const mutations = useVaccineProductMutations();
  const adopted = new Set(type.products.map((p) => `${p.hot_code}|${p.name}`));

  return (
    <Modal title={`${type.name} の製品`} onClose={onClose} className="modal--lab-order-item">
      <ErrorBanner error={mutations.add.error ?? mutations.remove.error ?? candidates.error} />
      {type.products.length === 0 ? (
        <p className="master-search__empty">採用している製品がありません</p>
      ) : (
        <ul className="vaccine-product__list">
          {type.products.map((product) => (
            <li key={product.id} className="vaccine-product__item">
              <span className="vaccine-product__name">{product.name}</span>
              <span className="vaccine-product__meta">{product.manufacturer}</span>
              <span className="vaccine-product__meta">{product.hot_code}</span>
              <button
                type="button"
                className="rp-card__icon-button"
                title="製品を削除"
                aria-label="製品を削除"
                disabled={mutations.remove.isPending}
                onClick={() => mutations.remove.mutate(product.id)}
              >
                <TrashIcon />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="master-search__form vaccine-product__search">
        <input
          type="search"
          aria-label="販売名"
          placeholder="販売名"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") setKeyword(input.trim());
          }}
        />
        <button type="button" onClick={() => setKeyword(input.trim())}>
          検索
        </button>
      </div>
      {keyword !== null && (
        <ul className="vaccine-product__list">
          {candidates.data?.items.map((item) => (
            <li key={item.id} className="vaccine-product__item">
              <span className="vaccine-product__name">{item.sales_name}</span>
              <span className="vaccine-product__meta">{item.standard_unit}</span>
              <span className="vaccine-product__meta">{item.manufacturer}</span>
              <button
                type="button"
                className="rp-card__compact-button"
                disabled={mutations.add.isPending || adopted.has(`${item.hot_code}|${item.sales_name}`)}
                onClick={() =>
                  mutations.add.mutate({
                    vaccine_type_id: type.id,
                    hot_code: item.hot_code,
                    name: item.sales_name,
                    manufacturer: item.manufacturer,
                  })
                }
              >
                追加
              </button>
            </li>
          ))}
          {candidates.data && candidates.data.items.length === 0 && (
            <li className="master-search__empty">該当する製品がありません</li>
          )}
        </ul>
      )}
    </Modal>
  );
}

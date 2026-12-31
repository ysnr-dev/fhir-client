class AddCheckOptionsToMasterRegimenLabCriteria < ActiveRecord::Migration[8.0]
  # 適応基準の引き当てと判定の条件(docs/chemo-regimen-design.md §8.37)。
  #   result_item_code … 検査結果項目マスタのコード。JLAC11 の無い項目と、同じ分析物の定性・定量を引き分ける
  #   expected_result  … 定性の基準(negative / positive)。下限・上限とは一緒に持たない
  #   valid_days       … 投与日の何日前までの結果を使うか。空は既定の 7 日
  def change
    change_table :master_regimen_lab_criteria, bulk: true do |t|
      t.string :result_item_code
      t.string :expected_result
      t.integer :valid_days
    end
  end
end

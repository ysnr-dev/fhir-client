class AddDoseTableToMasterRegimenDrugs < ActiveRecord::Migration[8.0]
  # 内服の用量表(docs/chemo-regimen-design.md §8.35)。算出基準が table の薬剤だけが持つ。
  # {"levels": [{"name": "標準", "rows": [{"under": 1.36, "dose": 1200}, …, {"under": null, "dose": 2100}]}, …]}
  #   levels … 減量の段階。先頭が標準量で、段階ごとに体表面積の区切りが違ってよい
  #   under  … 体表面積の上限(m²、この値は含まない)。最後の行は null(上限なし)
  #   dose   … 1 回量(dose_unit の単位)。0 はその区分ではこの規格を使わない
  def change
    add_column :master_regimen_drugs, :dose_table, :jsonb
  end
end

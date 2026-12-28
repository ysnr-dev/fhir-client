class FillMasterLabResultItemDefaults < ActiveRecord::Migration[8.0]
  # 派生したままの結果項目(数値型で単位も選択肢も無い)に、同梱のデータ型・単位・選択肢を入れる
  # (Master::LabResultItemDefaults)。単位が空のまま作られたチャート定義の行にも単位を写す。
  # 施設で直した結果項目・チャート定義の値には触らない。
  def up
    Master::LabResultItem.reset_column_information
    ChartDefinition.reset_column_information
    result = Master::LabResultItemDefaults.fill!
    say "master_lab_result_items: filled #{result.filled}, kept #{result.kept}", true
    say "chart_definitions: filled #{ChartDefinitionPresets.fill_missing_lab_units!}", true
  end

  def down
    # 施設で直した結果項目を戻さない。
  end
end

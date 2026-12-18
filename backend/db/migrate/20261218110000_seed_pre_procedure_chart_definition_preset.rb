class SeedPreProcedureChartDefinitionPreset < ActiveRecord::Migration[8.0]
  # 院内共通チャート「歯科処置前チェック」の初期投入(docs/drug-group-design.md §9.2)。薬剤の行は薬剤群
  # (SeedDrugGroups の見本の「抗血栓薬」「骨吸収抑制薬」)を指す。同梱の JSON を丸ごと読み、同じ名前の
  # 院内共通の定義は上書きしないので、既存の定義には触れず 1 件だけ増える。
  def up
    say_with_time "seed pre-procedure chart_definitions preset" do
      ChartDefinition.reset_column_information
      Master::LabResultItem.reset_column_information
      Master::Medicine.reset_column_information
      Master::DrugGroup.reset_column_information
      result = ChartDefinitionPresets.load!(Rails.root.join("db/seed_data/chart_definition_presets.json"))
      say "created #{result.created}, kept #{result.kept}", true
      say "skipped items: #{result.skipped_items.join(', ')}", true if result.skipped_items.any?
      result.created
    end
  end

  def down
    # 施設で直した定義を消さない。
  end
end

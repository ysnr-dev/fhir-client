class ReplaceMedicineAdoptionWithAdoptedFlag < ActiveRecord::Migration[8.0]
  # 薬剤付加情報の採用区分(adoption)を、院内採用(adopted)の真偽値に置き換える。採用・仮採用は院内採用、
  # 院外専用・採用外・未設定は印なし(既定)。施設設定「処方のチェック」は、未設定の薬を採用外とする設定を、
  # 院内採用薬でない薬を警告する設定(check_adoption)に写す。
  def up
    execute(<<~SQL.squish)
      UPDATE master_medicine_attributes
         SET settings = (settings - 'adoption') || CASE
               WHEN settings->>'adoption' IN ('adopted', 'provisional') THEN '{"adopted": true}'::jsonb
               ELSE '{}'::jsonb
             END
       WHERE settings ? 'adoption'
    SQL

    rename_check_setting("unset_adoption_as_not_adopted", "check_adoption")
  end

  def down
    execute(<<~SQL.squish)
      UPDATE master_medicine_attributes
         SET settings = (settings - 'adopted') || CASE
               WHEN settings->>'adopted' = 'true' THEN '{"adoption": "adopted"}'::jsonb
               ELSE '{}'::jsonb
             END
       WHERE settings ? 'adopted'
    SQL

    rename_check_setting("check_adoption", "unset_adoption_as_not_adopted")
  end

  private

  def rename_check_setting(from, to)
    execute(<<~SQL.squish)
      UPDATE facility_settings
         SET settings = jsonb_set(
               settings #- '{prescription_check,#{from}}',
               '{prescription_check,#{to}}',
               COALESCE(settings #> '{prescription_check,#{from}}', 'false'::jsonb)
             )
       WHERE settings ? 'prescription_check'
    SQL
  end
end

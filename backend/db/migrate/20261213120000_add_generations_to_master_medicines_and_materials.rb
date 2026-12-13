# 医薬品マスタ・特定器材マスタを適用開始日で区切った世代として持つ(docs/medical-procedure-versioning-design.md §10)。
# 既存の行は配布の変更年月日・廃止年月日から 1 世代目にする。
class AddGenerationsToMasterMedicinesAndMaterials < ActiveRecord::Migration[8.1]
  TABLES = { master_medicines: :medicine_code, master_medical_materials: :material_code }.freeze
  DAY = "'^(19|20)[0-9]{2}(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])$'".freeze

  def up
    TABLES.each do |table, code|
      add_column table, :valid_from, :date
      add_column table, :valid_to, :date

      execute <<~SQL.squish
        UPDATE #{table} SET
          valid_from = CASE WHEN changed_on ~ #{DAY} THEN to_date(changed_on, 'YYYYMMDD') ELSE DATE '1900-01-01' END,
          valid_to = CASE WHEN abolished_on ~ #{DAY} AND changed_on ~ #{DAY} AND abolished_on >= changed_on
                          THEN to_date(abolished_on, 'YYYYMMDD') END
      SQL

      change_column_null table, :valid_from, false
      remove_index table, code
      add_index table, [code, :valid_from], unique: true, name: "index_#{table}_on_code_and_valid_from"
    end
  end

  def down
    TABLES.each do |table, code|
      execute <<~SQL.squish
        DELETE FROM #{table} a USING #{table} b WHERE a.#{code} = b.#{code} AND a.valid_from < b.valid_from
      SQL
      remove_index table, name: "index_#{table}_on_code_and_valid_from"
      add_index table, code, unique: true
      remove_column table, :valid_to
      remove_column table, :valid_from
    end
  end
end

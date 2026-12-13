# 医科診療行為マスタを適用開始日で区切った世代として持つ(docs/medical-procedure-versioning-design.md)。
# 既存の行は配布の変更年月日・廃止年月日から 1 世代目にする。
class AddGenerationsToMasterMedicalProcedures < ActiveRecord::Migration[8.1]
  def up
    add_column :master_medical_procedures, :valid_from, :date
    add_column :master_medical_procedures, :valid_to, :date

    execute <<~SQL.squish
      UPDATE master_medical_procedures SET
        valid_from = CASE WHEN changed_on ~ '^(19|20)[0-9]{2}(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])$'
                          THEN to_date(changed_on, 'YYYYMMDD') ELSE DATE '1900-01-01' END,
        valid_to = CASE WHEN abolished_on ~ '^(19|20)[0-9]{2}(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])$'
                        THEN to_date(abolished_on, 'YYYYMMDD') END
    SQL

    change_column_null :master_medical_procedures, :valid_from, false
    remove_index :master_medical_procedures, :procedure_code
    add_index :master_medical_procedures, %i[procedure_code valid_from], unique: true,
              name: "index_master_medical_procedures_on_code_and_valid_from"

    create_table :master_import_files do |t|
      t.string :master, null: false
      t.string :filename, null: false
      t.date :file_date, null: false
      t.date :edition, null: false
      t.jsonb :counts, null: false, default: {}
      t.datetime :imported_at, null: false
      t.timestamps
    end
    add_index :master_import_files, %i[master edition file_date]
  end

  def down
    drop_table :master_import_files

    execute <<~SQL.squish
      DELETE FROM master_medical_procedures a USING master_medical_procedures b
      WHERE a.procedure_code = b.procedure_code AND a.valid_from < b.valid_from
    SQL
    remove_index :master_medical_procedures, name: "index_master_medical_procedures_on_code_and_valid_from"
    add_index :master_medical_procedures, :procedure_code, unique: true
    remove_column :master_medical_procedures, :valid_to
    remove_column :master_medical_procedures, :valid_from
  end
end

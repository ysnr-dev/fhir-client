class CreateMasterMedicalDeviceCodes < ActiveRecord::Migration[8.0]
  # 医療機器標準コードマスタ(docs/implant-device-design.md §1.5)。30 万行を超えるので、引くのに使う列だけを持つ。
  # 配布は表 1・表 2 に分かれ、表ごとに入れ替えるので、主キーは GTIN と表の番号の組。
  def change
    create_table :master_medical_device_codes, primary_key: %i[gtin list_number] do |t|
      t.string :gtin, null: false
      t.integer :list_number, limit: 2, null: false
      t.string :name, null: false
      t.string :manufacturer
      t.string :jmdn_code
      t.string :material_codes, array: true, null: false, default: []
      t.date :confirmed_on
    end
  end
end

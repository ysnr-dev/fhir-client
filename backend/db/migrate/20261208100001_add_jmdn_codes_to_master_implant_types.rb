require "csv"

class AddJmdnCodesToMasterImplantTypes < ActiveRecord::Migration[8.0]
  # 植込み機器の種別に当たる JMDN コード(カンマ区切り)。初期値は db/seed_data/implant_types.csv
  # (本番は seed を流せないので migration で入れる)。
  def up
    add_column :master_implant_types, :jmdn_codes, :string

    path = Rails.root.join("db/seed_data/implant_types.csv")
    return unless File.exist?(path)

    table = Class.new(ActiveRecord::Base) { self.table_name = "master_implant_types" }
    table.reset_column_information
    CSV.foreach(path, headers: true) do |row|
      codes = row["jmdn_codes"].to_s.scan(/\d{8}/).join(",")
      table.where(code: row["code"].to_s.strip).update_all(jmdn_codes: codes) if codes.present?
    end
  end

  def down
    remove_column :master_implant_types, :jmdn_codes
  end
end

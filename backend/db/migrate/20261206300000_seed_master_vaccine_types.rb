require "csv"

class SeedMasterVaccineTypes < ActiveRecord::Migration[8.0]
  # ワクチン種類の初期値(db/seed_data/vaccine_types.csv)を入れる(本番は seed を流せないので migration で入れる)。
  # 同じ code の行がある環境では、その行を残す。
  def up
    path = Rails.root.join("db/seed_data/vaccine_types.csv")
    return unless File.exist?(path)

    now = Time.current
    rows = CSV.foreach(path, headers: true).filter_map do |row|
      code = row["code"].to_s.strip
      next if code.blank?

      {
        code: code,
        name: row["name"].to_s.strip,
        program: row["program"].to_s.strip.presence,
        route: row["route"].to_s.strip.presence,
        seasonal: row["seasonal"].to_s.strip == "true",
        live: row["live"].to_s.strip == "true",
        display_order: row["display_order"].to_s.strip.presence&.to_i,
        enabled: true,
        created_at: now,
        updated_at: now
      }
    end
    table = Class.new(ActiveRecord::Base) { self.table_name = "master_vaccine_types" }
    table.insert_all(rows, unique_by: :code) if rows.any?
  end

  def down; end
end

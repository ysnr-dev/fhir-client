require "csv"

class SeedOncologyManagementFeeItems < ActiveRecord::Migration[8.0]
  # 外来腫瘍化学療法診療料のうち医師が登録するもの(投与以外の治療管理・連携充実加算・がん薬物療法体制充実加算。
  # docs/receipt-billing-design.md §5-1)。本番は seed が走らないので migration に畳む。
  # 同じ項目コードがあれば上書きしない(何度実行しても同じ)。
  CODES = %w[MM0240 MM0250 MM0260 MM0270 MM0280].freeze

  def up
    say_with_time "seed master_management_fee_items (oncology)" do
      Master::ManagementFeeItem.reset_column_information
      rows = CSV.read(Rails.root.join("db/seed_data/management_fee_items.csv"), headers: true)
                .select { |row| CODES.include?(row["item_code"]) }
      rows.count do |row|
        next false if Master::ManagementFeeItem.exists?(item_code: row["item_code"])

        Master::ManagementFeeItem.create!(
          item_code: row["item_code"], name: row["name"], receipt_code: row["receipt_code"],
          addition_codes: row["addition_codes"].to_s.split("|"),
          inpatient: row["inpatient"] == "1", outpatient: row["outpatient"] == "1",
          monthly_limit: row["monthly_limit"].presence&.to_i, display_order: row["display_order"].to_i
        )
      end
    end
  end

  def down
    # 施設で直した項目を消さない。
  end
end

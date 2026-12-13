# 細菌検査の医事送信(docs/receipt-billing-backlog.md B-16)。
# 検査項目に「送り方」、検体種別に細菌培養同定検査(D018)の材料別のコードを持たせ、
# 既存の行には初期値を入れる。
class AddBillingColumnsToMicroMasters < ActiveRecord::Migration[8.0]
  # seed の検査項目(item_code と名称が初期値のままの行だけ埋める)。
  SEED_ITEMS = {
    "1" => ["塗抹・鏡検", "smear", "160057710"],
    "2" => ["培養・同定", "culture", nil],
    "3" => ["薬剤感受性", "susceptibility", nil],
    "4" => ["嫌気性菌培養", "anaerobic", nil],
    "5" => ["真菌培養", "fungal", nil],
    "6" => ["抗酸菌塗抹", "afb-smear", nil],
    "7" => ["抗酸菌培養", "afb-culture", nil],
    "8" => ["血液培養（好気ボトル）", "culture", nil],
    "9" => ["血液培養（嫌気ボトル）", "anaerobic", nil]
  }.freeze

  class MicroOrderItem < ActiveRecord::Base
    self.table_name = "master_micro_order_items"
  end

  class MicroSpecimenType < ActiveRecord::Base
    self.table_name = "master_micro_specimen_types"
  end

  def up
    add_column :master_micro_order_items, :billing_method, :string
    add_column :master_micro_specimen_types, :culture_receipt_code, :string

    MicroOrderItem.reset_column_information
    MicroSpecimenType.reset_column_information

    SEED_ITEMS.each do |item_code, (name, method, receipt_code)|
      item = MicroOrderItem.find_by(item_code: item_code, name: name)
      next if item.nil?

      attributes = { billing_method: method }
      attributes[:receipt_code] = receipt_code if receipt_code && item.receipt_code.blank?
      item.update_columns(attributes)
    end

    MicroSpecimenType.find_each do |type|
      code = Master::MicroSpecimenType.default_culture_receipt_code(type.name, type.category)
      type.update_columns(culture_receipt_code: code)
    end
  end

  def down
    remove_column :master_micro_specimen_types, :culture_receipt_code
    remove_column :master_micro_order_items, :billing_method
  end
end

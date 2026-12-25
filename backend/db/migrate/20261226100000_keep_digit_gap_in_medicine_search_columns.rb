# 医薬品の検索用の名称で、数字にはさまれた空白(「錠１０　１０ｍｇ」)を残す。
class KeepDigitGapInMedicineSearchColumns < ActiveRecord::Migration[8.1]
  class Medicine < ActiveRecord::Base
    self.table_name = "master_medicines"
  end

  GAP = "[0-9][[:space:]・]+[0-9]".freeze

  def up
    rewrite(:normalize_medicine_name)
  end

  def down
    rewrite(:normalize)
  end

  private

  def rewrite(normalizer)
    Medicine.where("normalize(name, NFKC) ~ :gap OR normalize(generic_name_description, NFKC) ~ :gap", gap: GAP)
            .find_each do |row|
      row.update_columns(
        search_name: Master::SearchNormalizer.public_send(normalizer, row.name),
        search_generic: Master::SearchNormalizer.public_send(normalizer, row.generic_name_description)
      )
    end
  end
end

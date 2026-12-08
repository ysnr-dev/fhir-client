module Master
  # 医療機器標準コードマスタ(MEDIS-DC。docs/implant-device-design.md §1.5)。GTIN から製品名・製造販売業者・
  # JMDN コード・特定器材コードを引く参照表で、MRI 対応は持たない。取込で表(list_number)ごとに入れ替える。
  class MedicalDeviceCode < ApplicationRecord
    self.table_name = "master_medical_device_codes"

    # GTIN に当たる製品。特定器材コードは、有効なものが 1 つに決まるときだけ入れる
    # (使い方で区分が変わる製品は、材料を人が選ぶ)。
    def self.product_for(gtin)
      rows = where(gtin: gtin).order(confirmed_on: :desc, list_number: :asc).to_a
      return if rows.empty?

      codes = Master::MedicalMaterial.active.where(material_code: rows.flat_map(&:material_codes)).distinct.pluck(:material_code)
      {
        name: rows.first.name,
        manufacturer: rows.first.manufacturer,
        implant_type_code: Master::ImplantType.for_jmdn(rows.first.jmdn_code)&.code,
        material_code: codes.one? ? codes.first : nil
      }
    end
  end
end

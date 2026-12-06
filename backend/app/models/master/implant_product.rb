module Master
  # 院内の植込み機器の製品台帳(docs/implant-device-design.md §1.3)。GTIN ごとに製品名・MRI 対応などを覚え、
  # 次に同じ GTIN を読んだときの初期値にする。植込み機器の登録のたびに upsert で作るか更新する。
  class ImplantProduct < ApplicationRecord
    self.table_name = "master_implant_products"

    validates :gtin, presence: true, uniqueness: true, format: { with: /\A\d{14}\z/ }
    validates :name, presence: true
    validates :mri_safety, inclusion: { in: Master::ImplantType::MRI_SAFETIES }, allow_nil: true

    before_validation do
      self.mri_safety = mri_safety.presence
      %i[manufacturer model_number implant_type_code mri_condition material_code].each do |column|
        self[column] = self[column].presence
      end
    end
  end
end

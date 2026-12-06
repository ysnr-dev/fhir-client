module Master
  # ワクチン種類ごとの採用製品(docs/immunization-design.md §3.2)。HOT コードマスタは販売を終えた製品を
  # 見分けられないので、登録フォームの選択肢は施設がここに載せた製品だけにする。name・manufacturer は
  # HOT マスタの写し。HOT9 は元のマスタで一意ではない(同じコードを複数の製品が持つ)ので、販売名と組で見分ける。
  class VaccineProduct < ApplicationRecord
    self.table_name = "master_vaccine_products"

    belongs_to :vaccine_type, class_name: "Master::VaccineType", inverse_of: :products

    validates :hot_code, presence: true, uniqueness: { scope: %i[vaccine_type_id name] }
    validates :name, presence: true
  end
end

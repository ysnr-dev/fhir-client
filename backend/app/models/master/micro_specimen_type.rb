module Master
  # 細菌検査オーダーの検体種別(JANIS 材料コード)。取込は official のみ
  # 入れ替え、施設追加分(source=local)は温存する。
  #
  # culture_receipt_code は細菌培養同定検査(D018)の材料別のレセプト電算コード。
  # 標準コードでも施設で直せる列で、取込ではコードをキーに引き継ぐ。
  class MicroSpecimenType < ApplicationRecord
    self.table_name = "master_micro_specimen_types"

    validates :code, presence: true, uniqueness: true
    validates :name, presence: true
    validates :culture_receipt_code, format: { with: /\A\d{9}\z/, message: "は 9 桁の数字で入力してください" },
                                     allow_blank: true
    include Master::OfficialSource

    before_save :set_search_columns

    # D018 の材料の区分ごとのコード(令和 8 年度の医科診療行為マスタ)。
    CULTURE_CODES = {
      oral: "160058210", airway: "160144410", respiratory: "160144510",
      digestive: "160058310", urinary: "160058410", genital: "160144610",
      blood: "160058610", puncture: "160144710", other: "160058710"
    }.freeze
    BLOOD_CULTURE_CODE = CULTURE_CODES[:blood]

    # 材料の系統と名称から D018 の区分を決める初期値。穿刺液は胸水・腹水・髄液・関節液だけで
    # (D018 の通知)、骨髄液・心嚢水などはその他の部位になる。
    def self.default_culture_receipt_code(name, category)
      name = name.to_s
      key =
        case category.to_s
        when /呼吸器/
          if name.include?("口腔") then :oral
          elsif name.match?(/咽頭|鼻腔/) then :airway
          else :respiratory
          end
        when /泌尿器|生殖器/ then name.include?("膣") ? :genital : :urinary
        when /消化/ then :digestive
        when /血液|穿刺/
          if name.match?(/静脈血|動脈血/) then :blood
          elsif name.match?(/\A(髄液|胸水|腹水|関節液)\z/) then :puncture
          else :other
          end
        else :other
        end
      CULTURE_CODES[key]
    end

    private

    def set_search_columns
      self.search_name = SearchNormalizer.normalize([name, category].compact.join)
    end
  end
end

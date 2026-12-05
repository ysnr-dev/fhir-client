module Master
  # 薬剤付加情報。医薬品マスタ(レセプト電算)に無い、施設独自の薬剤の設定を 1 薬 1 行で持つ
  # (docs/lot-number-design.md)。
  #
  # 項目は settings(jsonb)に入れる。**項目を足すときに書くのは下の ATTRIBUTES だけ**で、検証・API の
  # 定義・画面の列はこの表から回る(施設設定 FacilitySettings::SETTINGS と同じ作り)。
  class MedicineAttribute < ApplicationRecord
    self.table_name = "master_medicine_attributes"

    # 抗菌薬の薬効分類(薬価基準コードの上 4 桁 = 薬効分類番号の前方一致)。frontend の
    # fhir/antimicrobialHelpers.ts の ANTIMICROBIAL_YAKKO_PREFIXES と同じ値。
    ANTIMICROBIAL_YAKKO_PREFIXES = %w[61 622 624].freeze
    ANTIMICROBIAL_CATEGORIES = %w[none notify approve].freeze
    DDD_UNITS = %w[g mg MU].freeze
    DATE = { pattern: /\A\d{4}-\d{2}-\d{2}\z/, label: "日付(YYYY-MM-DD)", strict: true }.freeze
    MEDICINE_CODE = { pattern: /\A\d{9}\z/, label: "医薬品コード", strict: true }.freeze
    # 診療科コード(SS-MIX2 の 2〜3 桁。院内で足した科は英字を含む)。
    DEPARTMENT_CODE = { pattern: /\A[0-9A-Z]{2,3}\z/, label: "診療科コード", strict: true }.freeze

    def self.antimicrobial?(medicine)
      code = medicine&.yakka_code.to_s
      ANTIMICROBIAL_YAKKO_PREFIXES.any? { |prefix| code.start_with?(prefix) }
    end

    # 内用薬(剤形区分 1)。粉砕・分割は内用薬だけの性質。
    def self.oral?(medicine) = medicine&.dosage_form == "1"

    # 項目の表。
    #   label:      画面の列名
    #   type:       画面の入力の種類(boolean / enum / quantity / number / date / medicine / usage / departments)
    #   shape:      値の形(JsonShape の葉)
    #   default:    行に値が無いときの既定。医薬品マスタの行を受け取って決める
    #   applicable: その薬に設定できるか(省略は全薬)。偽の薬に値を保存すると 422
    ATTRIBUTES = {
      # 特定生物由来製品などのロット番号を実施時に記録する薬。医薬品マスタの「生物学的製剤」の印が
      # ある薬は既定で対象(印は特定生物由来製品を区別しないので、施設がこの項目で足し引きする)。
      "lot_required" => {
        label: "ロット管理",
        type: "boolean",
        shape: :boolean,
        default: ->(medicine) { medicine&.biological_product_flag == "1" }
      },
      # 特定抗菌薬の区分(docs/antimicrobial-stewardship-design.md)。届出制・許可制の薬は処方・注射で
      # 警告を出し、依頼医に届出の通知を送る。
      "antimicrobial_category" => {
        label: "特定抗菌薬",
        type: "enum",
        options: [
          { value: "none", label: "-" },
          { value: "notify", label: "届出制" },
          { value: "approve", label: "許可制" }
        ],
        shape: { enum: ANTIMICROBIAL_CATEGORIES },
        default: ->(_medicine) { "none" },
        applicable: ->(medicine) { antimicrobial?(medicine) }
      },
      # 1 日規定用量(WHO の DDD)。抗菌薬使用密度(AUD)の分母に使う。
      "ddd" => {
        label: "DDD",
        type: "quantity",
        units: DDD_UNITS,
        shape: { fields: { "value" => :number, "unit" => { enum: DDD_UNITS } }, required: %w[value unit] },
        default: ->(_medicine) {},
        applicable: ->(medicine) { antimicrobial?(medicine) }
      },
      # 院内採用薬。院内で調剤するオーダー(入院・外来の院内処方・注射)に採用薬でない薬を使うと警告する
      # (施設設定で有効にする)。院外処方は採用を問わない。
      "adopted" => {
        label: "院内採用",
        type: "boolean",
        shape: :boolean,
        default: ->(_medicine) { false }
      },
      # 採用中止日。この日から院内採用薬でなくなる(検索の「採用薬」に出さず、院内のオーダーで警告する)。
      "discontinued_on" => {
        label: "採用中止日",
        type: "date",
        shape: DATE,
        default: ->(_medicine) {}
      },
      # 代替薬(医薬品コード)。採用中止日か医薬品の廃止日を過ぎた薬を DO・セットから展開したときに置き換える。
      "substitute_code" => {
        label: "代替薬",
        type: "medicine",
        shape: MEDICINE_CODE,
        default: ->(_medicine) {}
      },
      # 用量の初期値(薬価算定単位での 1 回量。全量で処方する用法では全量)。処方で薬を選んだときに用量欄へ入れる。
      "default_dose" => {
        label: "用量の初期値",
        type: "number",
        shape: :number,
        default: ->(_medicine) {}
      },
      # 用法の初期値(用法コード)。処方で薬を選んだとき、用法の決まっていない RP に入れる。
      "default_usage_code" => {
        label: "用法の初期値",
        type: "usage",
        shape: :text,
        default: ->(_medicine) {}
      },
      # 粉砕できない薬(徐放錠・腸溶錠など)。調剤指示の粉砕と照合する。
      "no_crush" => {
        label: "粉砕不可",
        type: "boolean",
        shape: :boolean,
        default: ->(_medicine) { false },
        applicable: ->(medicine) { oral?(medicine) }
      },
      # 割れない薬(割線の無い錠剤など)。端数の用量と照合する。
      "no_split" => {
        label: "分割不可",
        type: "boolean",
        shape: :boolean,
        default: ->(_medicine) { false },
        applicable: ->(medicine) { oral?(medicine) }
      },
      # 処方・注射できる診療科(空ならすべての科)。それ以外の科のオーダーで警告する。
      "departments" => {
        label: "処方できる診療科",
        type: "departments",
        shape: { list: DEPARTMENT_CODE, unique: true },
        default: ->(_medicine) { [] }
      }
    }.freeze

    SHAPE = { fields: ATTRIBUTES.transform_values { |a| a[:shape] } }.freeze

    validates :medicine_code, presence: true, uniqueness: true
    validate :settings_shape
    validate :settings_applicable
    validate :substitute_exists
    validate :default_dose_and_usage

    before_validation :drop_blank_settings

    # 行(無ければ nil)と医薬品マスタの行から、項目ごとの実効値。
    def self.effective(record, medicine)
      ATTRIBUTES.to_h do |key, attribute|
        stored = record&.settings&.dig(key)
        [key, stored.nil? ? attribute[:default].call(medicine) : stored]
      end
    end

    # その日(YYYY-MM-DD)に院内採用薬か。採用中止日からは採用薬でない。
    def self.adopted_on?(settings, day)
      return false unless settings.is_a?(Hash) && settings["adopted"] == true

      discontinued_on = settings["discontinued_on"]
      discontinued_on.blank? || day < discontinued_on
    end

    # 画面が列を組み立てるための項目の定義。
    def self.definitions
      ATTRIBUTES.map do |key, attribute|
        { key: key, label: attribute[:label], type: attribute[:type] }
          .merge(attribute.slice(:options, :units))
      end
    end

    # 項目ごとに、その薬に設定できるか。
    def self.applicable(medicine)
      ATTRIBUTES.to_h { |key, attribute| [key, attribute[:applicable] ? attribute[:applicable].call(medicine) : true] }
    end

    private

    # 画面の「未設定」(null・空の並び)は保存しない(既定に戻す)。
    def drop_blank_settings
      self.settings = (settings.is_a?(Hash) ? settings : {}).reject { |_key, value| value.nil? || value == [] }
    end

    def settings_shape
      JsonShape.errors(SHAPE, settings, "settings").each { |message| errors.add(:settings, message) }
    end

    def substitute_exists
      code = settings.is_a?(Hash) ? settings["substitute_code"] : nil
      return if code.blank?
      return errors.add(:settings, "代替薬 に同じ薬は設定できません") if code == medicine_code

      errors.add(:settings, "代替薬 が医薬品マスタにありません") unless Master::Medicine.exists?(medicine_code: code)
    end

    def default_dose_and_usage
      return unless settings.is_a?(Hash)

      dose = settings["default_dose"]
      errors.add(:settings, "用量の初期値 は 0 より大きい数で指定してください") if dose.is_a?(Numeric) && dose <= 0
      code = settings["default_usage_code"]
      return if code.blank? || !code.is_a?(String)

      errors.add(:settings, "用法の初期値 が用法マスタにありません") unless Master::MedicineUsage.exists?(usage_code: code)
    end

    def settings_applicable
      return unless settings.is_a?(Hash)

      allowed = self.class.applicable(Master::Medicine.find_by(medicine_code: medicine_code))
      settings.each_key do |key|
        errors.add(:settings, "#{ATTRIBUTES.dig(key, :label)} はこの薬には設定できません") if allowed[key] == false
      end
    end
  end
end

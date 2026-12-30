module Master
  # 投与ステップの中の薬剤 1 件。薬剤マスタを medicine_code で参照する。
  class RegimenDrug < ApplicationRecord
    self.table_name = "master_regimen_drugs"

    # 抗がん剤 / 補液・溶解液 / 制吐剤 / 前投薬 / 支持療法 / その他
    DRUG_ROLES = %w[anticancer fluid antiemetic premedication supportive other].freeze
    # 体表面積(mg/m2) / 体重(mg/kg) / AUC / 固定量(mg/body) / 製剤単位(袋・管…) / 用量表(内服)
    DOSE_BASES = %w[bsa weight auc fixed unit table].freeze

    validates :regimen_code, presence: true
    validates :step_id, presence: true
    validates :drug_role, inclusion: { in: DRUG_ROLES }
    validates :medicine_code, presence: true
    validates :dose_basis, inclusion: { in: DOSE_BASES }
    validates :dose_value, numericality: { greater_than: 0 }, allow_nil: true
    validates :dose_max, numericality: { greater_than: 0 }, allow_nil: true
    validate :dose_max_not_below_dose_value
    validate :dose_table_is_readable

    before_validation :clear_unused_dose_columns

    scope :in_display_order, -> { order(Arel.sql("display_order NULLS LAST")).order(:id) }

    # 薬剤マスタの名称・薬価算定単位・剤形・YJ コードを添える。FK が無いので
    # LEFT JOIN(参照先が未取込・削除済みでも行は出す)。
    scope :with_names, lambda {
      joins(Master::Medicine.left_join_resolved("master_regimen_drugs.medicine_code"))
        .select(
          "master_regimen_drugs.*",
          "master_medicines.name AS resolved_name",
          "master_medicines.unit_name AS resolved_unit_name",
          "master_medicines.dosage_form AS dosage_form",
          # 経過措置・削除済みの医薬品は、承認と適用で警告に使う(§8.17)。
          "master_medicines.abolished_on AS abolished_on",
          "master_medicines.transitional_measure_on AS transitional_measure_on",
          # YJ コードの無い薬剤(HOT コードに無い統一名収載品など)の成分判定に使う(§8.23)。
          "master_medicines.yakka_code AS yakka_code",
          "(SELECT hc.individual_medicine_code FROM master_hot_codes hc " \
          "WHERE hc.receipt_code_1 = master_medicines.medicine_code " \
          "AND hc.individual_medicine_code <> '' LIMIT 1) AS yj_code",
        )
    }

    def dose_table?
      dose_basis == "table"
    end

    # 内服の用量表。用量表で量を決めない薬剤は nil。
    def table
      dose_table? ? RegimenDoseTable.new(dose_table) : nil
    end

    # 同じ成分の規格違いをまとめるキー(YJ コードか薬価基準コードの上 7 桁)。with_names で読んだ行だけが使う。
    def ingredient_key
      code = yj_code.presence || yakka_code.to_s
      code.length >= 7 ? code[0, 7] : medicine_code
    end

    private

    # 用量表と基準値はどちらか一方だけを持つ。
    def clear_unused_dose_columns
      if dose_table?
        self.dose_value = nil
        self.dose_max = nil
      else
        self.dose_table = nil
      end
    end

    def dose_table_is_readable
      errors.add(:dose_table, "の形が正しくありません") if dose_table.present? && RegimenDoseTable.malformed?(dose_table)
    end

    def dose_max_not_below_dose_value
      return if dose_value.blank? || dose_max.blank? || dose_max >= dose_value

      errors.add(:dose_max, "は基準値以上にしてください")
    end
  end
end

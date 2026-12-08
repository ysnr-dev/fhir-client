module Master
  # 植込み機器の種別マスタ(docs/implant-device-design.md §3)。kind は表示の区分、
  # default_mri_safety は製品台帳に無い製品を登録するときの MRI 対応の初期値。
  # jmdn_codes は種別に当たる JMDN コード(カンマ区切り)で、医療機器標準コードマスタで引いた製品の種別を決める。
  class ImplantType < ApplicationRecord
    self.table_name = "master_implant_types"

    KINDS = %w[cardiac-rhythm cardiovascular orthopedic neuro sensory other].freeze
    MRI_SAFETIES = %w[safe conditional unsafe unknown].freeze

    validates :code, presence: true, uniqueness: true, format: { with: /\A[a-z0-9][a-z0-9-]*\z/ }
    validates :name, presence: true
    validates :kind, inclusion: { in: KINDS }
    validates :default_mri_safety, inclusion: { in: MRI_SAFETIES }, allow_nil: true

    before_validation do
      self.default_mri_safety = default_mri_safety.presence
      self.jmdn_codes = jmdn_codes.to_s.scan(/\d+/).uniq.join(",").presence
    end
    validates :jmdn_codes, format: { with: /\A\d{8}(,\d{8})*\z/ }, allow_nil: true

    # JMDN コードに当たる有効な種別(無ければ nil)。
    def self.for_jmdn(jmdn_code)
      return if jmdn_code.blank?

      where(enabled: true).where("? = ANY(string_to_array(jmdn_codes, ','))", jmdn_code)
                          .order(Arel.sql("display_order NULLS LAST"), :id).first
    end
  end
end

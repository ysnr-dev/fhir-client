module Master
  # 植込み機器の種別マスタ(docs/implant-device-design.md §3)。kind は表示の区分、
  # default_mri_safety は製品台帳に無い製品を登録するときの MRI 対応の初期値。
  class ImplantType < ApplicationRecord
    self.table_name = "master_implant_types"

    KINDS = %w[cardiac-rhythm cardiovascular orthopedic neuro sensory other].freeze
    MRI_SAFETIES = %w[safe conditional unsafe unknown].freeze

    validates :code, presence: true, uniqueness: true, format: { with: /\A[a-z0-9][a-z0-9-]*\z/ }
    validates :name, presence: true
    validates :kind, inclusion: { in: KINDS }
    validates :default_mri_safety, inclusion: { in: MRI_SAFETIES }, allow_nil: true

    before_validation { self.default_mri_safety = default_mri_safety.presence }
  end
end

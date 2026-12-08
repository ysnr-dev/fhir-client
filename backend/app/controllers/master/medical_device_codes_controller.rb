module Master
  # 医療機器標準コードマスタの取込(docs/implant-device-design.md §1.5)。引くのは implant_products の lookup から。
  class MedicalDeviceCodesController < BaseController
    include Importable
  end
end

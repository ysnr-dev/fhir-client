module Master
  # 院内の植込み機器の製品台帳(docs/implant-device-design.md §1.3)。一覧・編集はマスタメンテの画面から、
  # 作成と更新は植込み機器の登録から upsert で行う。
  class ImplantProductsController < BaseController
    before_action :set_record, only: %i[show update destroy]

    UPSERT_COLUMNS = %w[name manufacturer model_number implant_type_code mri_safety mri_condition material_code].freeze

    def index
      scope = Master::ImplantProduct.all
      scope = scope.where(gtin: params[:gtin].split(",")) if params[:gtin].present?
      if params[:q].present?
        pattern = "%#{sanitize_like(params[:q].to_s.strip)}%"
        scope = scope.where("gtin ILIKE :p OR name ILIKE :p OR manufacturer ILIKE :p OR model_number ILIKE :p", p: pattern)
      end
      render json: paginate(scope.order(:name), max_per: 500)
    end

    # 読み取った GTIN の製品。院内の製品台帳の値を使い、台帳に無い製品と空の項目は医療機器標準コードマスタで補う。
    # MRI 対応は台帳だけが持つ。in_ledger は台帳にある製品か。
    def lookup
      gtin = params[:gtin].to_s
      ledger = Master::ImplantProduct.find_by(gtin: gtin)
      external = Master::MedicalDeviceCode.product_for(gtin)
      return render json: { item: nil } unless ledger || external

      values = UPSERT_COLUMNS.index_with { |column| ledger&.[](column).presence || external&.[](column.to_sym) }
      render json: { item: { gtin: gtin, in_ledger: ledger.present?, **values.symbolize_keys } }
    end

    # 登録した機器の製品を GTIN ごとに作るか更新する。空の値は既存の値を消さない。
    def upsert
      items = params.permit(items: [:gtin, *UPSERT_COLUMNS]).fetch(:items, [])
      records = []
      Master::ImplantProduct.transaction do
        items.each do |item|
          record = Master::ImplantProduct.find_or_initialize_by(gtin: item[:gtin].to_s.strip)
          UPSERT_COLUMNS.each do |column|
            value = item[column].to_s.strip
            record[column] = value if value.present?
          end
          record.save!
          records << record
        end
      end
      render json: { items: records }
    rescue ActiveRecord::RecordInvalid => e
      render_validation_errors(e.record)
    end

    private

    def set_record
      @record = Master::ImplantProduct.find_by(gtin: params[:id]) || Master::ImplantProduct.find(params[:id])
    end
  end
end

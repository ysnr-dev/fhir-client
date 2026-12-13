module Master
  # 細菌検査オーダーの検体種別(JANIS 材料コード)。配布ファイル由来の
  # 標準コード(source=official)は取込で洗い替えるため、画面から直せるのは
  # 培養のレセプト電算コードだけ(取込で引き継ぐ)。施設追加分(source=local)は自由に書ける。
  class MicroSpecimenTypesController < BaseController
    include OfficialLocalRecords
    include Importable

    before_action :set_record, only: %i[update destroy]

    def index
      scope = Master::MicroSpecimenType.all
      scope = scope.where(category: params[:category]) if params[:category].present?
      scope = scope.where(source: params[:source]) if params[:source].present?
      if params[:name].present?
        scope = flexible_name_match(scope, params[:name], %w[search_name])
      end

      render json: paginate(scope.order(Arel.sql("display_order NULLS LAST")).order(:id))
    end

    def update
      permitted = @record.official? ? record_params.slice("culture_receipt_code") : record_params.except(*protected_record_keys)
      if @record.update(permitted)
        render json: @record
      else
        render_validation_errors(@record)
      end
    end

    private

    def import_result_json(result)
      { imported: result.imported_count, skipped: result.skipped_count }
    end
  end
end

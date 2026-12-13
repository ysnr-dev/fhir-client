module Master
  # 世代を持つ配布マスタ(MasterImport::GenerationImporter)の取込エンドポイント。importer は規約
  # (medicines → MasterImport::MedicineImporter)で引く。基準日のパラメータ on の読み取りも持つ。
  module GenerationImportable
    # 全件ファイルの取込。reset=true は全世代と取込の記録を消してから取り込む(古い年度版から入れ直すとき)。
    def import
      return render json: { error: "file is required" }, status: :unprocessable_content if params[:file].blank?

      result = generation_importer.call(
        params[:file], filename: params[:file].try(:original_filename), reset: params[:reset] == "true"
      )
      render json: { imported: result.imported_count, file_date: result.file_date, edition: result.edition,
                     counts: result.counts, warnings: result.warnings }
    end

    # 取り込んだ全件ファイル(新しい順)。
    def import_files
      files = Master::ImportFile.of(generation_importer.master).order(imported_at: :desc).limit(50)
      render json: { items: files.as_json(only: %i[id filename file_date edition counts imported_at]) }
    end

    private

    def generation_importer
      "MasterImport::#{controller_name.classify}Importer".constantize
    end

    # 基準日(YYYY-MM-DD)。省略・不正は今日。
    def on_date
      @on_date ||= Date.iso8601(params[:on].to_s)
    rescue Date::Error
      @on_date = FacilityClock.today
    end
  end
end

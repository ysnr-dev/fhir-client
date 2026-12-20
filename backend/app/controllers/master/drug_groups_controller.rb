module Master
  # 薬剤群(複数の成分に名前を付けたもの)。画面が全件を読んで手元で引くのでページングしない。
  # docs/drug-group-design.md
  class DrugGroupsController < BaseController
    PREVIEW_LIMIT = 500

    before_action :set_record, only: %i[show update destroy]

    def index
      scope = Master::DrugGroup.all
      params[:q].to_s.split(/[[:space:]]+/).reject(&:empty?).each do |token|
        scope = scope.where(<<~SQL.squish, pattern: "%#{sanitize_like(token)}%")
          name ILIKE :pattern OR code ILIKE :pattern
          OR EXISTS (SELECT 1 FROM jsonb_array_elements(members) m WHERE m->>'name' ILIKE :pattern)
        SQL
      end
      render json: scope.ordered
    end

    # 群を指しているものがあれば消さず、使っている場所を返す。
    def destroy
      blocker = deletion_blocker
      return render json: { errors: [blocker] }, status: :unprocessable_content if blocker

      super
    end

    # 保存前の構成・除外に当たる医薬品(今日の世代。請求用の「（選）」の行は出さない)。
    # ATC の付かない薬の漏れや、広すぎる分類を保存前に確かめるためのもの。
    def preview
      group = Master::DrugGroup.new(entry_params)
      errors = group.entry_errors
      return render json: { errors: errors }, status: :unprocessable_content if errors.any?

      medicines = DrugCodeScope.drug_group(group.member_codes, group.exclude_codes)
                               .merge(Master::Medicine.on(FacilityClock.today))
                               .where("master_medicines.selective_treatment_category IS DISTINCT FROM '2'")
                               .select("master_medicines.*", "#{YJ_CODE_SQL} AS yj_code")
                               .order(:yakka_code, :medicine_code).limit(PREVIEW_LIMIT + 1).to_a
      shown = medicines.first(PREVIEW_LIMIT)
      names = ingredient_names(shown)
      render json: {
        items: shown.map do |medicine|
          { medicine_code: medicine.medicine_code, name: medicine.name,
            yj_code: medicine.yj_code.presence || medicine.yakka_code.presence, ingredients: names[medicine.id] }
        end,
        truncated: medicines.size > PREVIEW_LIMIT
      }
    end

    private

    # YJ コード(個別医薬品コード)は医薬品マスタに無いので、HOT コードマスタをレセプト電算コードで引く。
    YJ_CODE_SQL = "(SELECT hc.individual_medicine_code FROM master_hot_codes hc " \
                  "WHERE hc.receipt_code_1 = master_medicines.medicine_code " \
                  "AND hc.individual_medicine_code <> '' LIMIT 1)".freeze

    def record_params
      params.permit(:code, :name, :note, :display_order, :allergy_check, allergy_cross_groups: []).merge(entry_params)
    end

    # 消せない理由。空なら消せる。患者のアレルギーは上流にあるので、系統で登録したものの件数を問い合わせる
    # (群を消すと、その患者の警告が出なくなる)。
    def deletion_blocker
      references = @record.references
      return "#{references.join('、')}が使っているため削除できません" if references.any?

      count = UpstreamSearchCount.call(
        path: "/AllergyIntolerance", query: { code: "#{Master::DrugGroup::FHIR_SYSTEM}|#{@record.code}" }.to_query
      )
      return "上流 FHIR サーバーに患者のアレルギーでの使用を確認できないため、削除できません" if count.nil?

      "患者のアレルギー(#{count} 件)が使っているため削除できません" if count.positive?
    end

    def entry_params
      params.permit(members: %i[code name], excludes: %i[code name])
    end

    # 医薬品の id => 成分名の並び。成分マスタは上 9 桁 → 上 7 桁の順で引く。載っていない薬は空。
    def ingredient_names(medicines)
      prefixes = medicines.flat_map { |m| [m.yakka_code.to_s[0, 9], m.yakka_code.to_s[0, 7]] }.uniq
      rows = Master::MedicineIngredient.where(code_prefix: prefixes).order(:id).group_by(&:code_prefix)
      medicines.to_h do |medicine|
        code = medicine.yakka_code.to_s
        found = rows[code[0, 9]] || rows[code[0, 7]] || []
        [medicine.id, found.map { |row| row.name_ja.presence || row.name }]
      end
    end
  end
end

module Master
  # インシデント報告(docs/incident-report-design.md)。マスタではなく現場が書く運用データだが、ログイン認証・
  # CSRF・エラー整形を /master の基底と共有するためここに置く(掲示板と同じ理由)。
  #
  # 認可: 報告はログインした人なら誰でも。報告の中身を直す・取り下げるのは、確認される前の本人か
  # administrator(ヘッダ認証の運用ツールも同じ扱い)。確認(review)は一覧を開ける人なら誰でも書ける。
  # 認証なしモード(ADMIN_TOKEN 未設定)は開発の摩擦を無くすためのものなので誰でも直せる。
  class IncidentReportsController < BaseController
    REPORT_FIELDS = %i[occurred_on occurred_time category subcategory level potential_severity patient_id
                       unit_ref unit_name place summary response background prevention].freeze
    REVIEW_FIELDS = %i[status category subcategory level potential_severity review_note
                       external_report external_reported_on].freeze
    STATS_KEYS = %i[month category subcategory level potential_severity unit_name status].freeze

    before_action :set_record, only: %i[show update destroy review]
    before_action :authorize_reporter!, only: %i[update destroy]

    # mine=true で自分の報告だけにする(報告の画面)。from / to は発生日の期間。
    def index
      records = filtered(IncidentReport.ordered)
      records = records.where(reporter_id: current_user&.practitioner_fhir_id) if mine?
      page, per = pagination_params
      render json: {
        total: records.count, page: page, per: per,
        items: records.limit(per).offset((page - 1) * per).map { |r| detail(r) }
      }
    end

    def show
      render json: detail(@record)
    end

    # 報告者はログイン中の本人に固定する(他人の reporter_id を送られても無視する)。
    # administrator は Practitioner を持たないので reporter_id は空のまま、表示名だけ残す。
    def create
      record = IncidentReport.new(report_params)
      record.assign_attributes(params.permit(:reporter_name, :reporter_occupation))
      record.reporter_id = current_user&.practitioner_fhir_id
      record.reporter_name = "管理者" if record.reporter_name.blank? && administrator_session?
      if record.save
        render json: detail(record), status: :created
      else
        render_validation_errors(record)
      end
    end

    def update
      if @record.update(report_params)
        render json: detail(@record)
      else
        render_validation_errors(@record)
      end
    end

    # 医療安全管理者の確認。区分とレベルの修正、所見、医療事故情報の報告の状況を書く。
    def review
      attributes = params.permit(*REVIEW_FIELDS).to_h
      if attributes["status"] == "reviewed"
        attributes.merge!(
          "reviewed_by_id" => current_user&.practitioner_fhir_id,
          "reviewed_by_name" => params[:reviewed_by_name].presence || (administrator_session? ? "管理者" : nil),
          "reviewed_at" => Time.current,
        )
      elsif attributes["status"] == "submitted"
        attributes.merge!("reviewed_by_id" => nil, "reviewed_by_name" => nil, "reviewed_at" => nil)
      end
      if @record.update(attributes)
        render json: detail(@record)
      else
        render_validation_errors(@record)
      end
    end

    # 集計の材料。発生月 × 概要 × 内容 × レベル × 部署 × 状態ごとの件数を返し、画面が表に組む。
    def stats
      month = Arel.sql("to_char(occurred_on, 'YYYY-MM')")
      columns = [month, :category, :subcategory, :level, :potential_severity, :unit_name, :status]
      cells = filtered(IncidentReport.all).group(*columns).count.map do |key, count|
        STATS_KEYS.zip(key).to_h.merge(count: count)
      end
      render json: { cells: cells }
    end

    private

    def model_class = IncidentReport

    def filtered(scope)
      scope = scope.occurred_between(date_param(:from), date_param(:to))
      %i[status category level external_report].each do |key|
        scope = scope.where(key => params[key]) if params[key].present?
      end
      scope = scope.where(unit_ref: params[:unit_ref]) if params[:unit_ref].present?
      scope
    end

    def date_param(key)
      params[key].present? ? Date.iso8601(params[key]) : nil
    rescue Date::Error
      nil
    end

    def mine?
      params[:mine].to_s == "true" && !%i[none header].include?(@user_auth)
    end

    def report_params
      params.permit(*REPORT_FIELDS, factors: [])
    end

    def authorize_reporter!
      return if editable?(@record)

      render json: { error: "forbidden" }, status: :forbidden
    end

    def editable?(record)
      return true if %i[none header].include?(@user_auth) || administrator_session?

      record.status == "submitted" && current_user.present? && record.reporter_id.present? &&
        record.reporter_id == current_user.practitioner_fhir_id
    end

    def detail(record)
      record.as_json(except: %i[reviewed_by_id]).merge("editable" => editable?(record))
    end
  end
end

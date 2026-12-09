require "rails_helper"

RSpec.describe "Master::IncidentReports", type: :request do
  let(:admin_token) { "s3cret-admin-passphrase" }

  def with_admin_token(token = admin_token)
    previous = ENV["ADMIN_TOKEN"]
    token.nil? ? ENV.delete("ADMIN_TOKEN") : ENV["ADMIN_TOKEN"] = token
    yield
  ensure
    previous.nil? ? ENV.delete("ADMIN_TOKEN") : ENV["ADMIN_TOKEN"] = previous
  end

  def login_as(user, password)
    post "/auth/session", params: { login_id: user.login_id, password: password }, as: :json
    JSON.parse(response.body).fetch("csrf_token")
  end

  def json_headers(csrf)
    { "CONTENT_TYPE" => "application/json", "X-CSRF-Token" => csrf }
  end

  def body = JSON.parse(response.body)

  def build(attributes = {})
    IncidentReport.create!({ occurred_on: Date.new(2026, 10, 5), category: "drug", level: "1", summary: "内服の渡し間違い" }
      .merge(attributes))
  end

  describe "POST /master/incident_reports" do
    it "報告を登録する" do
      post "/master/incident_reports",
           params: { occurred_on: "2026-10-05", occurred_time: "09:30", category: "care", subcategory: "fall",
                     level: "2", summary: "トイレで転倒", factors: %w[observation environment], unit_name: "東3階病棟" },
           as: :json
      expect(response).to have_http_status(:created)
      expect(body).to include("category" => "care", "subcategory" => "fall", "level" => "2", "status" => "submitted",
                              "factors" => %w[observation environment], "external_report" => "none",
                              "editable" => true)
    end

    it "レベル 0 は実施されていた場合の影響が要る" do
      post "/master/incident_reports",
           params: { occurred_on: "2026-10-05", category: "drug", level: "0", summary: "調剤の取り違えに気付いた" }, as: :json
      expect(response).to have_http_status(:unprocessable_content)

      post "/master/incident_reports",
           params: { occurred_on: "2026-10-05", category: "drug", level: "0", potential_severity: "minor",
                     summary: "調剤の取り違えに気付いた" }, as: :json
      expect(response).to have_http_status(:created)
      expect(body["potential_severity"]).to eq("minor")
    end

    it "レベル 3b 以上は医療事故情報の報告の候補になる" do
      post "/master/incident_reports",
           params: { occurred_on: "2026-10-05", category: "care", level: "3b", summary: "転倒による骨折" }, as: :json
      expect(body["external_report"]).to eq("target")
    end

    it "概要・レベルが区分に無ければ 422" do
      post "/master/incident_reports",
           params: { occurred_on: "2026-10-05", category: "unknown", level: "9", summary: "x" }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "GET /master/incident_reports" do
    before do
      build(occurred_on: Date.new(2026, 9, 30), summary: "九月")
      build(occurred_on: Date.new(2026, 10, 5), category: "care", subcategory: "fall", level: "2", unit_name: "東3階病棟")
      build(occurred_on: Date.new(2026, 10, 20), level: "0", potential_severity: "minor", unit_name: "東3階病棟")
      build(occurred_on: Date.new(2026, 11, 1), status: "reviewed")
    end

    it "発生日の新しい順に、期間と状態で絞って返す" do
      get "/master/incident_reports", params: { from: "2026-10-01", to: "2026-10-31" }
      expect(body["total"]).to eq(2)
      expect(body["items"].map { |i| i["occurred_on"] }).to eq(%w[2026-10-20 2026-10-05])

      get "/master/incident_reports", params: { status: "reviewed" }
      expect(body["items"].map { |i| i["occurred_on"] }).to eq(%w[2026-11-01])
    end

    it "stats は月 × 概要 × レベル × 部署の件数を返す" do
      get "/master/incident_reports/stats", params: { from: "2026-10-01", to: "2026-10-31" }
      expect(body["cells"]).to contain_exactly(
        { "month" => "2026-10", "category" => "care", "subcategory" => "fall", "level" => "2",
          "potential_severity" => nil, "unit_name" => "東3階病棟", "status" => "submitted", "count" => 1 },
        { "month" => "2026-10", "category" => "drug", "subcategory" => nil, "level" => "0",
          "potential_severity" => "minor", "unit_name" => "東3階病棟", "status" => "submitted", "count" => 1 },
      )
    end
  end

  describe "PATCH /master/incident_reports/:id/review" do
    it "確認済にして所見と区分の修正を書き、報告済には報告日が要る" do
      report = build
      patch "/master/incident_reports/#{report.id}/review",
            params: { status: "reviewed", level: "3b", review_note: "骨折あり", external_report: "target",
                      reviewed_by_name: "安全 花子" }, as: :json
      expect(response).to have_http_status(:ok)
      expect(body).to include("status" => "reviewed", "level" => "3b", "review_note" => "骨折あり",
                              "external_report" => "target", "reviewed_by_name" => "安全 花子")
      expect(body["reviewed_at"]).to be_present

      patch "/master/incident_reports/#{report.id}/review", params: { external_report: "reported" }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
      patch "/master/incident_reports/#{report.id}/review",
            params: { external_report: "reported", external_reported_on: "2026-10-12" }, as: :json
      expect(body).to include("external_report" => "reported", "external_reported_on" => "2026-10-12")
    end
  end

  describe "報告者と認可" do
    let(:tanaka) { User.create!(login_id: "tanaka", password: "password123", practitioner_fhir_id: "prac-1") }
    let(:suzuki) { User.create!(login_id: "suzuki", password: "password123", practitioner_fhir_id: "prac-2") }

    it "報告者はログイン本人で記録し、確認される前の本人だけが直せる" do
      with_admin_token do
        csrf = login_as(tanaka, "password123")
        post "/master/incident_reports",
             params: { occurred_on: "2026-10-05", category: "drug", level: "1", summary: "渡し間違い",
                       reporter_id: "prac-9", reporter_name: "田中", reporter_occupation: "nurse" }.to_json,
             headers: json_headers(csrf)
        expect(body).to include("reporter_id" => "prac-1", "reporter_name" => "田中", "editable" => true)
        id = body["id"]

        patch "/master/incident_reports/#{id}", params: { summary: "渡し間違い(改)" }.to_json, headers: json_headers(csrf)
        expect(body["summary"]).to eq("渡し間違い(改)")

        delete "/auth/session", headers: json_headers(csrf)
        csrf = login_as(suzuki, "password123")
        get "/master/incident_reports", params: { mine: "true" }
        expect(body["total"]).to eq(0)
        patch "/master/incident_reports/#{id}", params: { summary: "書き換え" }.to_json, headers: json_headers(csrf)
        expect(response).to have_http_status(:forbidden)
        patch "/master/incident_reports/#{id}/review", params: { status: "reviewed" }.to_json, headers: json_headers(csrf)
        expect(response).to have_http_status(:ok)

        delete "/auth/session", headers: json_headers(csrf)
        csrf = login_as(tanaka, "password123")
        get "/master/incident_reports", params: { mine: "true" }
        expect(body["items"].map { |i| i["editable"] }).to eq([false])
        delete "/master/incident_reports/#{id}", headers: json_headers(csrf)
        expect(response).to have_http_status(:forbidden)
      end
    end
  end
end

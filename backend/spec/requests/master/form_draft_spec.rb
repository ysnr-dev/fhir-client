require "rails_helper"

RSpec.describe "Master::FormDraft", type: :request do
  let(:admin_token) { "s3cret-admin-passphrase" }
  let(:key) { { form: "clinical-note", patient_id: "pat-1", target_id: "note-1" } }

  def with_admin_token(token = admin_token)
    previous = ENV["ADMIN_TOKEN"]
    ENV["ADMIN_TOKEN"] = token
    yield
  ensure
    previous.nil? ? ENV.delete("ADMIN_TOKEN") : ENV["ADMIN_TOKEN"] = previous
  end

  def login_as(login_id, password)
    post "/auth/session", params: { login_id: login_id, password: password }, as: :json
    { "CONTENT_TYPE" => "application/json", "X-CSRF-Token" => JSON.parse(response.body).fetch("csrf_token") }
  end

  def body = JSON.parse(response.body)

  describe "認証なし(practitioner_id をパラメータで受ける)" do
    let(:mine) { key.merge(practitioner_id: "prac-1") }

    it "無ければ null、PUT で置き換え、DELETE で消える" do
      get "/master/form_draft", params: mine
      expect(response).to have_http_status(:ok)
      expect(body["draft"]).to be_nil

      put "/master/form_draft", params: mine.merge(payload: '{"a":1}', target_version: 'W/"1"'), as: :json
      expect(response).to have_http_status(:ok)
      expect(body["draft"]).not_to have_key("payload")
      put "/master/form_draft", params: mine.merge(payload: '{"a":2}', target_version: 'W/"1"'), as: :json
      expect(FormDraft.count).to eq(1)

      get "/master/form_draft", params: mine
      expect(body["draft"]).to include("payload" => '{"a":2}', "target_version" => 'W/"1"')

      delete "/master/form_draft", params: mine
      expect(response).to have_http_status(:no_content)
      expect(FormDraft.count).to eq(0)
    end

    it "患者・対象・利用者が違えば別の控え" do
      put "/master/form_draft", params: mine.merge(payload: "{}"), as: :json
      [{ patient_id: "pat-2" }, { target_id: "" }, { practitioner_id: "prac-2" }, { form: "other" }].each do |other|
        get "/master/form_draft", params: mine.merge(other)
        expect(body["draft"]).to be_nil
      end
    end

    it "内容は暗号化して持つ" do
      put "/master/form_draft", params: mine.merge(payload: '{"text":"胸痛"}'), as: :json
      raw = FormDraft.connection.select_value("SELECT payload FROM form_drafts")
      expect(raw).not_to include("胸痛")
    end

    it "期限を過ぎた控えは返さず、次の保存で消す" do
      put "/master/form_draft", params: mine.merge(payload: "{}"), as: :json
      FormDraft.update_all(expires_at: 1.minute.ago)
      get "/master/form_draft", params: mine
      expect(body["draft"]).to be_nil

      put "/master/form_draft", params: mine.merge(target_id: "", payload: "{}"), as: :json
      expect(FormDraft.pluck(:target_id)).to eq([""])
    end

    it "form・patient_id が無い、payload が空、form の形が違えば 422" do
      get "/master/form_draft", params: mine.except(:patient_id)
      expect(response).to have_http_status(:unprocessable_content)
      put "/master/form_draft", params: mine.merge(payload: ""), as: :json
      expect(response).to have_http_status(:unprocessable_content)
      put "/master/form_draft", params: mine.merge(form: "Clinical Note", payload: "{}"), as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(FormDraft.count).to eq(0)
    end
  end

  describe "セッションでログイン中" do
    before { User.create!(login_id: "tanaka", password: "password123", practitioner_fhir_id: "prac-1") }

    it "本人の控えに固定し、practitioner_id パラメータは無視する" do
      FormDraft.create!(key.merge(practitioner_id: "prac-2", payload: "{}", expires_at: 1.day.from_now))
      with_admin_token do
        headers = login_as("tanaka", "password123")
        get "/master/form_draft", params: key.merge(practitioner_id: "prac-2")
        expect(body["draft"]).to be_nil
        put "/master/form_draft", params: key.merge(practitioner_id: "prac-2", payload: "{}").to_json, headers: headers
        expect(FormDraft.order(:id).pluck(:practitioner_id)).to eq(%w[prac-2 prac-1])
      end
    end

    it "administrator は 403" do
      with_admin_token do
        login_as("administrator", admin_token)
        get "/master/form_draft", params: key
        expect(response).to have_http_status(:forbidden)
      end
    end
  end
end

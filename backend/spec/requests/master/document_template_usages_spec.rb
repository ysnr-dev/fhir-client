require "rails_helper"

RSpec.describe "Master::DocumentTemplateUsages", type: :request do
  let(:admin_token) { "s3cret-admin-passphrase" }
  let!(:template) { create_template("診断書") }

  def create_template(name)
    DocumentTemplate.create!(kind: "office", name: name, file_name: "#{name}.docx",
                             data: DocumentTemplate::ZIP_SIGNATURE + "x")
  end

  def with_admin_token
    previous = ENV["ADMIN_TOKEN"]
    ENV["ADMIN_TOKEN"] = admin_token
    yield
  ensure
    previous.nil? ? ENV.delete("ADMIN_TOKEN") : ENV["ADMIN_TOKEN"] = previous
  end

  def login_as(login_id, password)
    post "/auth/session", params: { login_id: login_id, password: password }, as: :json
    { "CONTENT_TYPE" => "application/json", "X-CSRF-Token" => JSON.parse(response.body).fetch("csrf_token") }
  end

  def put_usage(code, attributes)
    put "/master/document_template_usages/#{code}", params: { practitioner_id: "prac-1" }.merge(attributes), as: :json
  end

  def body = JSON.parse(response.body)

  describe "認証なし(practitioner_id をパラメータで受ける)" do
    it "頻用と最近を別々に変えられ、本人の分だけを返す" do
      put_usage(template.code, favorite: true)
      expect(response).to have_http_status(:ok)
      expect(body).to eq("template_code" => template.code, "favorite" => true, "used_at" => nil)

      put_usage(template.code, used: true)
      expect(body["favorite"]).to be(true)
      expect(body["used_at"]).to be_present

      put_usage(template.code, favorite: false)
      expect(body["used_at"]).to be_present
      expect(DocumentTemplateUsage.count).to eq(1)

      get "/master/document_template_usages", params: { practitioner_id: "prac-1" }
      expect(body["items"].map { |i| i.slice("template_code", "favorite") })
        .to eq([{ "template_code" => template.code, "favorite" => false }])
      get "/master/document_template_usages", params: { practitioner_id: "prac-2" }
      expect(body["items"]).to eq([])
    end

    it "practitioner_id が無ければ 403、テンプレートが無ければ 404、favorite が真偽値でなければ 422" do
      get "/master/document_template_usages"
      expect(response).to have_http_status(:forbidden)
      put_usage("missing", favorite: true)
      expect(response).to have_http_status(:not_found)
      put_usage(template.code, favorite: "yes")
      expect(response).to have_http_status(:unprocessable_content)
      expect(DocumentTemplateUsage.count).to eq(0)
    end

    it "テンプレートを削除すると一緒に消える" do
      other = create_template("紹介状")
      put_usage(template.code, favorite: true)
      put_usage(other.code, favorite: true)
      template.destroy!
      expect(DocumentTemplateUsage.pluck(:template_code)).to eq([other.code])
    end
  end

  describe "セッションでログイン中" do
    before { User.create!(login_id: "tanaka", password: "password123", practitioner_fhir_id: "prac-1") }

    it "本人に固定し、practitioner_id パラメータは無視する" do
      with_admin_token do
        headers = login_as("tanaka", "password123")
        put "/master/document_template_usages/#{template.code}",
            params: { practitioner_id: "prac-2", favorite: true }.to_json, headers: headers
        expect(DocumentTemplateUsage.pluck(:practitioner_id)).to eq(["prac-1"])
      end
    end

    it "administrator は 403" do
      with_admin_token do
        login_as("administrator", admin_token)
        get "/master/document_template_usages"
        expect(response).to have_http_status(:forbidden)
      end
    end
  end
end

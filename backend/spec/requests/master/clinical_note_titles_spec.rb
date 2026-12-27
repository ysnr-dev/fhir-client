require "rails_helper"

RSpec.describe "Master::ClinicalNoteTitles", type: :request do
  def body
    JSON.parse(response.body)
  end

  it "表示順で返す" do
    Master::ClinicalNoteTitle.create!(title: "看護記録", mode: "free", display_order: 20)
    Master::ClinicalNoteTitle.create!(title: "外来診療録", mode: "soap", display_order: 10)

    get "/master/clinical_note_titles"

    expect(body["items"].map { |i| i["title"] }).to eq(%w[外来診療録 看護記録])
  end

  it "作成・更新・削除できる" do
    post "/master/clinical_note_titles",
         params: { title: "入院時記録", mode: "template",
                   template_canonical: "http://example.org/Questionnaire/admit|1.0.0",
                   role_code: "doctor", display_order: 5 }, as: :json
    expect(response).to have_http_status(:created)
    id = body["id"]

    patch "/master/clinical_note_titles/#{id}", params: { title: "入院時診療録" }, as: :json
    expect(Master::ClinicalNoteTitle.find(id)).to have_attributes(title: "入院時診療録", role_code: "doctor")

    delete "/master/clinical_note_titles/#{id}"
    expect(response).to have_http_status(:no_content)
  end

  it "テンプレート形式は既定テンプレートが必須" do
    post "/master/clinical_note_titles", params: { title: "x", mode: "template" }, as: :json
    expect(response).to have_http_status(:unprocessable_content)

    post "/master/clinical_note_titles", params: { title: "x", mode: "bogus" }, as: :json
    expect(response).to have_http_status(:unprocessable_content)
  end

  it "テンプレート以外では既定テンプレートを持たず、空の職種は NULL で保存する" do
    post "/master/clinical_note_titles",
         params: { title: "経過記録", mode: "soap",
                   template_canonical: "http://example.org/Questionnaire/x|1", role_code: "" }, as: :json

    expect(Master::ClinicalNoteTitle.find(body["id"]))
      .to have_attributes(template_canonical: nil, role_code: nil)
  end

  describe "セクションの並び" do
    def create_title(**params)
      post "/master/clinical_note_titles", params: { title: "初診時記録", mode: "soap", **params }, as: :json
    end

    it "順序どおりに保存し、指定しない更新では変えず、空の並びで消せる" do
      create_title(sections: [
        { code: "61150-9", title: " 主訴 ", initial_text: "" },
        { code: "61149-1", title: "身体所見", initial_text: "体温:\n血圧:" }
      ])
      expect(response).to have_http_status(:created)
      id = body["id"]
      sections = [{ "code" => "61150-9", "title" => "主訴", "initial_text" => "" },
                  { "code" => "61149-1", "title" => "身体所見", "initial_text" => "体温:\n血圧:" }]
      expect(body["sections"]).to eq(sections)

      patch "/master/clinical_note_titles/#{id}", params: { display_order: 3 }, as: :json
      expect(body["sections"]).to eq(sections)

      patch "/master/clinical_note_titles/#{id}", params: { sections: [] }, as: :json
      expect(body["sections"]).to eq([])
    end

    it "省いた見出しと初期文は空で持つ" do
      create_title(sections: [{ code: "51848-0" }])
      expect(body["sections"]).to eq([{ "code" => "51848-0", "title" => "", "initial_text" => "" }])
    end

    it "種別が無い・知らない種別は保存しない" do
      create_title(sections: [{ title: "主訴" }])
      expect(response).to have_http_status(:unprocessable_content)

      create_title(sections: [{ code: "10154-3", title: "主訴" }])
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "自由記載は初期文だけ、テンプレートは何も持たない" do
      rows = [{ code: "61150-9", title: "主訴", initial_text: "説明者:" }]
      create_title(mode: "free", sections: rows)
      expect(body["sections"]).to eq([{ "code" => "77599-9", "title" => "", "initial_text" => "説明者:" }])

      create_title(mode: "template", template_canonical: "http://example.org/Questionnaire/x|1", sections: rows)
      expect(body["sections"]).to eq([])
    end
  end
end

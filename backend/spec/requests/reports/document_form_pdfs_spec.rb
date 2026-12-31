require "rails_helper"

RSpec.describe "Reports::DocumentFormPdfs", type: :request do
  let(:png) do
    Base64.decode64(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
    )
  end

  def create_form!(fields)
    template = DocumentTemplate.new(
      kind: "form", name: "同意書", file_name: "consent.pdf", content_type: "application/pdf",
      questionnaire_url: "http://fhir-client.local/Questionnaire/document-form/x", questionnaire_version: "1",
      layout: { "schema_version" => 1, "fields" => fields }
    )
    template.pages.build(page_number: 1, content_type: "image/png", data: png,
                         width_px: 1240, height_px: 1754, width_pt: 595.28, height_pt: 841.89)
    template.pages.build(page_number: 2, content_type: "image/png", data: png,
                         width_px: 1240, height_px: 1754, width_pt: 595.28, height_pt: 841.89)
    template.save!
    template
  end

  let(:fields) do
    [
      { "id" => "f_name", "type" => "text", "label" => "氏名", "page" => 1,
        "x" => 100, "y" => 200, "w" => 400, "h" => 40, "font_size" => 12, "align" => "left" },
      { "id" => "f_note", "type" => "textarea", "label" => "所見", "page" => 2,
        "x" => 100, "y" => 300, "w" => 1000, "h" => 400, "font_size" => 10.5, "align" => "left" },
      { "id" => "f_check", "type" => "checkbox", "label" => "同意", "page" => 1,
        "x" => 100, "y" => 400, "w" => 30, "h" => 30, "font_size" => 12, "align" => "center" }
    ]
  end

  describe "POST /reports/document_forms/:template_id/pdf" do
    it "draws the given values over the page images" do
      template = create_form!(fields)

      post "/reports/document_forms/#{template.id}/pdf",
           params: { fields: [ { link_id: "f_name", text: "テスト 太郎" }, { link_id: "f_note", text: "経過良好\n次回受診" },
                               { link_id: "f_check", text: "✓" }, { link_id: "unknown", text: "無視" } ] },
           as: :json

      expect(response).to have_http_status(:ok)
      expect(response.content_type).to eq("application/pdf")
      expect(response.headers["Content-Disposition"]).to include("inline")
      expect(response.body[0, 5]).to eq("%PDF-")
      expect(PDF::Inspector::Page.analyze(response.body).pages.size).to eq(2)
      strings = PDF::Inspector::Text.analyze(response.body).strings.join
      expect(strings).to include("テスト 太郎")
      expect(strings).to include("経過良好")
      expect(strings).to include("✓")
      expect(strings).not_to include("無視")
    end

    it "rejects values that would be cut off, naming the field" do
      template = create_form!(fields)
      lines = Array.new(400) { |i| "検査結果 #{i}" }.join("\n")

      post "/reports/document_forms/#{template.id}/pdf",
           params: { fields: [ { link_id: "f_note", text: lines }, { link_id: "f_name", text: "テスト 太郎" } ] }, as: :json

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to match(/\A所見: 枠に入り切りません\(約 \d+ 文字超過\)。\z/)
    end

    it "accepts trailing blank lines that do not fit" do
      template = create_form!(fields)

      post "/reports/document_forms/#{template.id}/pdf",
           params: { fields: [ { link_id: "f_note", text: "経過良好#{"\n" * 300}" } ] }, as: :json

      expect(response).to have_http_status(:ok)
    end

    it "replaces characters without a glyph and rejects the ones that cannot be replaced" do
      template = create_form!(fields)

      post "/reports/document_forms/#{template.id}/pdf",
           params: { fields: [ { link_id: "f_note", text: "MIC ≥ 8 µg/ml" } ] }, as: :json
      expect(response).to have_http_status(:ok)
      expect(PDF::Inspector::Text.analyze(response.body).strings.join).to include("MIC ≧ 8 μg/ml")

      post "/reports/document_forms/#{template.id}/pdf",
           params: { fields: [ { link_id: "f_name", text: "𠮷田 太郎" } ] }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to eq("氏名: 「𠮷」は印字できません。別の文字にしてください。")
    end

    it "paints masked fields white even when they are empty" do
      masked = fields.map { |f| f.merge("mask" => true) }
      template = create_form!(masked)

      post "/reports/document_forms/#{template.id}/pdf",
           params: { fields: [ { link_id: "f_name", text: "テスト 太郎" } ] }, as: :json

      expect(response).to have_http_status(:ok)
      expect(PDF::Inspector::Text.analyze(response.body).strings.join).to include("テスト 太郎")
      rectangles = PDF::Inspector::Graphics::Rectangle.analyze(response.body).rectangles
      expect(rectangles.size).to eq(3)
    end

    it "draws an image field from a data URL and rejects a body that is not an image" do
      image = { "id" => "f_chart", "type" => "image", "label" => "歯式図", "page" => 1,
                "x" => 100, "y" => 500, "w" => 400, "h" => 480, "font_size" => 10, "align" => "left", "mask" => true }
      template = create_form!(fields + [ image ])
      data_url = "data:image/png;base64,#{Base64.strict_encode64(png)}"

      post "/reports/document_forms/#{template.id}/pdf",
           params: { fields: [ { link_id: "f_chart", text: "", image: data_url } ] }, as: :json
      expect(response).to have_http_status(:ok)
      expect(PDF::Inspector::XObject.analyze(response.body).page_xobjects.first.size).to eq(2)

      post "/reports/document_forms/#{template.id}/pdf",
           params: { fields: [ { link_id: "f_chart", text: "", image: Base64.strict_encode64("not an image") } ] }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to include("PNG / JPEG")
    end

    it "returns 404 for an unknown template and 422 for an office template" do
      post "/reports/document_forms/999999/pdf", params: { fields: [] }, as: :json
      expect(response).to have_http_status(:not_found)

      office = DocumentTemplate.create!(name: "診断書", file_name: "a.docx", data: "PK\x03\x04docx".b)
      post "/reports/document_forms/#{office.id}/pdf", params: { fields: [] }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to eq("not_form_template")
    end
  end
  describe "POST /reports/document_forms/:template_id/check" do
    def check(template, values)
      post "/reports/document_forms/#{template.id}/check",
           params: { fields: values.map { |id, text| { link_id: id, text: text } } }, as: :json
    end

    it "reports the fields whose text would not fit or cannot be printed" do
      template = create_form!(fields)

      check(template, "f_name" => "𠮷田 👍", "f_note" => "検査結果\n" * 400, "f_check" => "✓")

      expect(response).to have_http_status(:ok)
      name, note = response.parsed_body["problems"]
      expect(name).to eq("link_id" => "f_name", "overflow" => nil, "missing" => [ "𠮷", "👍" ])
      expect(note).to include("link_id" => "f_note", "missing" => [])
      expect(note["overflow"]).to be_between(1, 2_000)
      expect(response.parsed_body["problems"].size).to eq(2)
    end

    it "agrees with the PDF at the boundary" do
      template = create_form!(fields)
      fits = (1..2_000).bsearch do |n|
        check(template, "f_name" => "あ" * n)
        response.parsed_body["problems"].any?
      end - 1

      [ [ fits, :ok ], [ fits + 1, :unprocessable_content ] ].each do |length, status|
        post "/reports/document_forms/#{template.id}/pdf",
             params: { fields: [ { link_id: "f_name", text: "あ" * length } ] }, as: :json
        expect(response).to have_http_status(status)
      end
      expect(fits).to be > 10
    end

    it "counts text beyond the measured length as overflow" do
      template = create_form!(fields)

      check(template, "f_note" => "あ" * 20_000)

      expect(response.parsed_body["problems"].first["overflow"]).to be_between(15_000, 20_000)
    end

    it "returns no problem for empty values, unknown fields and values that fit" do
      template = create_form!(fields)

      check(template, "f_name" => "テスト 太郎", "f_note" => "", "unknown" => "𠮷")
      expect(response.parsed_body).to eq("problems" => [])
    end

    it "rejects an office template" do
      office = DocumentTemplate.create!(name: "診断書", file_name: "a.docx", data: "PK\x03\x04docx".b)

      check(office, {})
      expect(response).to have_http_status(:unprocessable_content)
    end
  end
end

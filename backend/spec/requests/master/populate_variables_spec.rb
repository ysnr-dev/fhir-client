require "rails_helper"

RSpec.describe "Master::PopulateVariables", type: :request do
  def with_admin_token(token)
    previous = ENV["ADMIN_TOKEN"]
    token.nil? ? ENV.delete("ADMIN_TOKEN") : ENV["ADMIN_TOKEN"] = token
    yield
  ensure
    previous.nil? ? ENV.delete("ADMIN_TOKEN") : ENV["ADMIN_TOKEN"] = previous
  end

  let(:answer) do
    { code: "smokingStatus", name: "喫煙", kind: "answer", scope: "patient", attr: "value",
      questionnaire_url: "http://fhir-client.local/Questionnaire/social-history", link_id: "smoking" }
  end
  let(:formula) { { code: "elderly", name: "高齢", kind: "expression", expression: "%age >= 75" } }

  it "lists variables in display order and filters by enabled" do
    Master::PopulateVariable.create!(answer.merge(display_order: 20))
    Master::PopulateVariable.create!(formula.merge(display_order: 10, enabled: false))

    with_admin_token(nil) { get "/master/populate_variables" }
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body["items"].map { |i| i["code"] }).to eq(%w[elderly smokingStatus])

    with_admin_token(nil) { get "/master/populate_variables", params: { enabled: "true" } }
    expect(response.parsed_body["items"].map { |i| i["code"] }).to eq(%w[smokingStatus])
  end

  it "creates both kinds and drops the fields of the other kind" do
    with_admin_token(nil) { post "/master/populate_variables", params: answer.merge(expression: "%age"), as: :json }
    expect(response).to have_http_status(:created)
    expect(response.parsed_body["expression"]).to be_nil

    with_admin_token(nil) { post "/master/populate_variables", params: formula.merge(link_id: "x"), as: :json }
    expect(response).to have_http_status(:created)
    expect(response.parsed_body["link_id"]).to be_nil
  end

  it "keeps the code on update" do
    record = Master::PopulateVariable.create!(formula)
    with_admin_token(nil) do
      patch "/master/populate_variables/#{record.id}", params: { code: "renamed", expression: "%age >= 65" }, as: :json
    end
    expect(response).to have_http_status(:ok)
    expect(record.reload).to have_attributes(code: "elderly", expression: "%age >= 65")
  end

  it "rejects a bad code, a duplicate, an unknown kind and missing fields of the kind" do
    Master::PopulateVariable.create!(formula)
    [
      formula.merge(code: "Bad-Code"),
      formula,
      formula.merge(code: "other", kind: "query"),
      formula.merge(code: "other", expression: ""),
      answer.merge(link_id: ""),
      answer.merge(questionnaire_url: ""),
      answer.merge(scope: "ward"),
      answer.merge(attr: "unit")
    ].each do |body|
      with_admin_token(nil) { post "/master/populate_variables", params: body, as: :json }
      expect(response).to have_http_status(:unprocessable_content), body.inspect
    end
  end
end

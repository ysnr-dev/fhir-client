require "rails_helper"

RSpec.describe "Reports::InjectionPdfs", type: :request do
  let(:report) { instance_double(InjectionReport, generate_order: "%PDF-order", generate_labels: "%PDF-label") }

  { "/reports/injections/pdf" => "%PDF-order", "/reports/injection_labels/pdf" => "%PDF-label" }.each do |path, pdf|
    describe "POST #{path}" do
      it "returns one PDF for the given orders" do
        expect(InjectionReport).to receive(:new).with(%w[o2 o1]).and_return(report)

        post path, params: { order_ids: %w[o2 o1] }, as: :json

        expect(response).to have_http_status(:ok)
        expect(response.media_type).to eq("application/pdf")
        expect(response.body).to eq(pdf)
      end

      it "rejects an empty order list" do
        expect(InjectionReport).not_to receive(:new)

        post path, params: { order_ids: [] }, as: :json

        expect(response).to have_http_status(:bad_request)
      end
    end
  end

  it "returns 422 when an order has nothing to print" do
    allow(report).to receive(:generate_order).and_raise(InjectionReport::NoMedication)
    allow(InjectionReport).to receive(:new).and_return(report)

    post "/reports/injections/pdf", params: { order_ids: %w[o1] }, as: :json

    expect(response).to have_http_status(:unprocessable_content)
    expect(response.parsed_body["error"]).to eq("no_injection_content")
  end
end

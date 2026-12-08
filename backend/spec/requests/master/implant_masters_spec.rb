require "rails_helper"

RSpec.describe "Master implant types and products", type: :request do
  def with_admin_token(token)
    previous = ENV["ADMIN_TOKEN"]
    token.nil? ? ENV.delete("ADMIN_TOKEN") : ENV["ADMIN_TOKEN"] = token
    yield
  ensure
    previous.nil? ? ENV.delete("ADMIN_TOKEN") : ENV["ADMIN_TOKEN"] = previous
  end

  describe "implant types" do
    it "lists in display order, filters by enabled and rejects a bad MRI safety" do
      Master::ImplantType.create!(code: "iol", name: "眼内レンズ", kind: "sensory", default_mri_safety: "safe", display_order: 20)
      Master::ImplantType.create!(code: "old", name: "旧", kind: "other", enabled: false, display_order: 30)
      Master::ImplantType.create!(code: "pacemaker", name: "ペースメーカー", kind: "cardiac-rhythm", display_order: 10)

      with_admin_token(nil) { get "/master/implant_types", params: { enabled: "true" } }
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["items"].map { |i| i["code"] }).to eq(%w[pacemaker iol])

      with_admin_token(nil) do
        post "/master/implant_types", params: { code: "x", name: "x", kind: "other", default_mri_safety: "maybe" }, as: :json
      end
      expect(response).to have_http_status(:unprocessable_content)

      with_admin_token(nil) { patch "/master/implant_types/iol", params: { default_mri_safety: "" }, as: :json }
      expect(response).to have_http_status(:ok)
      expect(Master::ImplantType.find_by(code: "iol").default_mri_safety).to be_nil
    end
  end

  describe "implant products" do
    it "upserts by GTIN without clearing values that come blank" do
      with_admin_token(nil) do
        post "/master/implant_products/upsert",
             params: { items: [{ gtin: "04987654321098", name: "ペースメーカーA", manufacturer: "メーカー", mri_safety: "conditional",
                                 mri_condition: "1.5T のみ" }] },
             as: :json
      end
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["items"].first["gtin"]).to eq("04987654321098")

      with_admin_token(nil) do
        post "/master/implant_products/upsert",
             params: { items: [{ gtin: "04987654321098", name: "ペースメーカーA", manufacturer: "", mri_safety: "unsafe" }] },
             as: :json
      end
      product = Master::ImplantProduct.find_by(gtin: "04987654321098")
      expect(product.manufacturer).to eq("メーカー")
      expect(product.mri_safety).to eq("unsafe")
      expect(product.mri_condition).to eq("1.5T のみ")
      expect(Master::ImplantProduct.count).to eq(1)

      with_admin_token(nil) { get "/master/implant_products/04987654321098" }
      expect(response.parsed_body["name"]).to eq("ペースメーカーA")

      with_admin_token(nil) { get "/master/implant_products", params: { gtin: "04987654321098,00000000000000" } }
      expect(response.parsed_body["items"].size).to eq(1)

      with_admin_token(nil) { get "/master/implant_products", params: { q: "メーカー" } }
      expect(response.parsed_body["items"].size).to eq(1)
    end

    describe "lookup" do
      def lookup(gtin)
        with_admin_token(nil) { get "/master/implant_products/lookup", params: { gtin: gtin } }
        expect(response).to have_http_status(:ok)
        response.parsed_body["item"]
      end

      before do
        Master::ImplantType.create!(code: "pacemaker", name: "ペースメーカー", kind: "cardiac-rhythm", default_mri_safety: "unknown",
                                    jmdn_codes: "12913000 99999999")
        %w[710010065 710010066].each { |code| Master::MedicalMaterial.create!(material_code: code, name: code, abolished_on: "99999999") }
        Master::MedicalMaterial.create!(material_code: "710010067", name: "廃止", abolished_on: "20240531")
        Master::MedicalDeviceCode.create!(gtin: "04987654321098", list_number: 1, name: "外部の製品名", manufacturer: "外部の会社",
                                          jmdn_code: "12913000", material_codes: %w[710010065 710010067])
      end

      it "fills an unknown product from the code master without an MRI safety" do
        expect(lookup("04987654321098")).to include(
          "in_ledger" => false, "name" => "外部の製品名", "manufacturer" => "外部の会社", "implant_type_code" => "pacemaker",
          "material_code" => "710010065", "mri_safety" => nil
        )
        expect(lookup("00000000000000")).to be_nil
      end

      it "leaves the material blank when more than one valid code remains" do
        Master::MedicalDeviceCode.update_all(material_codes: %w[710010065 710010066])
        expect(lookup("04987654321098")["material_code"]).to be_nil
      end

      it "prefers the hospital ledger and only fills its blanks" do
        Master::ImplantProduct.create!(gtin: "04987654321098", name: "院内の製品名", mri_safety: "conditional")
        expect(lookup("04987654321098")).to include(
          "in_ledger" => true, "name" => "院内の製品名", "mri_safety" => "conditional", "manufacturer" => "外部の会社",
          "material_code" => "710010065"
        )
      end
    end

    it "rejects a GTIN that is not 14 digits and saves nothing from the batch" do
      with_admin_token(nil) do
        post "/master/implant_products/upsert",
             params: { items: [{ gtin: "04987654321098", name: "A" }, { gtin: "123", name: "B" }] },
             as: :json
      end
      expect(response).to have_http_status(:unprocessable_content)
      expect(Master::ImplantProduct.count).to eq(0)
    end
  end
end

require "rails_helper"

RSpec.describe "Master drug checks", type: :request do
  def body
    JSON.parse(response.body)
  end

  describe "/master/drug_interactions" do
    let!(:warfarin) do
      Master::DrugInteraction.create!(code_a: "3332001", name_a: "ワルファリン", code_b: "1149", name_b: "その他の解熱鎮痛消炎剤",
                                      severity: "caution", note: "出血傾向")
    end

    it "全件を返し、文字で絞れる" do
      Master::DrugInteraction.create!(code_a: "2190021", name_a: "シルデナフィル", code_b: "2171", name_b: "硝酸薬",
                                      severity: "contraindicated")

      get "/master/drug_interactions"
      expect(body.size).to eq(2)

      get "/master/drug_interactions", params: { q: "ワルファリン" }
      expect(body.map { |r| r["id"] }).to eq([warfarin.id])
    end

    it "向きを入れ替えた同じ組み合わせは登録できない" do
      post "/master/drug_interactions",
           params: { code_a: "1149", name_a: "解熱鎮痛", code_b: "3332001", name_b: "ワルファリン", severity: "caution" },
           as: :json

      expect(response).to have_http_status(:unprocessable_content)
      expect(body["errors"]).to include("同じ組み合わせが登録済みです")
    end

    it "成分の ID(I + 数字)でも登録できる" do
      post "/master/drug_interactions",
           params: { code_a: "i1310149", name_a: "ワルファリン", code_b: "I1112807", name_b: "アスピリン", severity: "caution" },
           as: :json
      expect(response).to have_http_status(:created)
      expect(JSON.parse(response.body)).to include("code_a" => "I1310149", "code_b" => "I1112807")
    end

    it "ATC 分類(2〜4 階層目)でも登録できる" do
      post "/master/drug_interactions",
           params: { code_a: "c10aa", name_a: "スタチン", code_b: "J01FA", name_b: "マクロライド", severity: "caution" },
           as: :json
      expect(response).to have_http_status(:created)
      expect(JSON.parse(response.body)).to include("code_a" => "C10AA", "code_b" => "J01FA")
    end

    it "コードは YJ の先頭 4〜7 桁" do
      post "/master/drug_interactions",
           params: { code_a: "33", name_a: "x", code_b: "1149019F1560", name_b: "y", severity: "caution" }, as: :json

      expect(response).to have_http_status(:unprocessable_content)
    end

    it "薬剤群(G: + 群のコード)でも登録でき、群のコードは小文字のまま持つ" do
      Master::DrugGroup.create!(code: "nsaids", name: "NSAIDs", members: [{ code: "M01A", name: "NSAIDs" }])

      post "/master/drug_interactions",
           params: { code_a: "i1310149", name_a: "ワルファリン", code_b: "g:NSAIDs", name_b: "NSAIDs", severity: "caution" },
           as: :json
      expect(response).to have_http_status(:created), response.body
      expect(body).to include("code_a" => "I1310149", "code_b" => "G:nsaids")
    end

    it "マスタに無い薬剤群は登録できない" do
      post "/master/drug_interactions",
           params: { code_a: "I1310149", name_a: "ワルファリン", code_b: "G:nsaids", name_b: "NSAIDs", severity: "caution" },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["errors"].join).to include("薬剤群 nsaids はありません")
    end
  end

  describe "/master/drug_dose_rules" do
    it "上限つきの規則を登録できる" do
      post "/master/drug_dose_rules",
           params: { code: "1149019", name: "ロキソプロフェン", max_daily_dose: 180, dose_unit: "mg", severity: "caution" },
           as: :json

      expect(response).to have_http_status(:created)
      get "/master/drug_dose_rules"
      expect(body.first).to include("code" => "1149019", "max_daily_dose" => "180.0", "per_kg" => false)
    end

    it "投与速度・濃度の上限を登録でき、濃度には分母が要る" do
      rule = { code: "3319402", name: "塩化カリウム", dosage_form: "4", max_rate: 20, max_concentration: 40,
               dose_unit: "mEq", severity: "contraindicated" }
      post "/master/drug_dose_rules", params: rule, as: :json
      expect(response).to have_http_status(:unprocessable_content)

      post "/master/drug_dose_rules", params: rule.merge(concentration_per: "L"), as: :json
      expect(response).to have_http_status(:created)
      expect(body).to include("max_rate" => "20.0", "max_concentration" => "40.0", "concentration_per" => "L")
    end

    it "体重あたりの投与速度を登録できる" do
      post "/master/drug_dose_rules",
           params: { code: "3319402", name: "塩化カリウム", max_rate: 0.5, dose_unit: "mEq", per_kg: true, severity: "caution" },
           as: :json
      expect(response).to have_http_status(:created)
    end

    it "累積の上限だけの規則を登録できる" do
      post "/master/drug_dose_rules",
           params: { code: "4235402", name: "ドキソルビシン", max_cumulative_dose: 500, dose_unit: "mg",
                     cumulative_per_bsa: true, severity: "contraindicated" },
           as: :json

      expect(response).to have_http_status(:created)
      expect(body).to include("max_cumulative_dose" => "500.0", "cumulative_per_bsa" => true)
    end

    it "体表面積あたりは累積の上限とあわせて指定する" do
      post "/master/drug_dose_rules",
           params: { code: "4235402", name: "ドキソルビシン", max_single_dose: 60, dose_unit: "mg",
                     cumulative_per_bsa: true, severity: "caution" },
           as: :json

      expect(response).to have_http_status(:unprocessable_content)
    end

    it "体重あたりは 1 回量か 1 日量の上限とあわせて指定する" do
      post "/master/drug_dose_rules",
           params: { code: "4235402", name: "ドキソルビシン", max_cumulative_dose: 500, dose_unit: "mg",
                     per_kg: true, severity: "caution" },
           as: :json

      expect(response).to have_http_status(:unprocessable_content)
    end

    it "腎機能の条件は指標としきい値をそろえる" do
      post "/master/drug_dose_rules",
           params: { code: "3969010", name: "メトホルミン", renal_index: "egfr", severity: "contraindicated",
                     message: "eGFR 30 未満は禁忌" },
           as: :json

      expect(response).to have_http_status(:unprocessable_content)
    end

    it "条件も上限も無い規則は登録できない" do
      post "/master/drug_dose_rules",
           params: { code: "3969010", name: "メトホルミン", severity: "caution", message: "注意" }, as: :json

      expect(response).to have_http_status(:unprocessable_content)
    end

    it "投与日数の上限だけの規則は文言なしで登録できる" do
      post "/master/drug_dose_rules",
           params: { code: "1124017", name: "トリアゾラム", max_days: 30, severity: "caution" }, as: :json

      expect(response).to have_http_status(:created)
      expect(body["max_days"]).to eq(30)
    end

    it "上限の無い規則は文言が要る" do
      post "/master/drug_dose_rules",
           params: { code: "3969010", name: "メトホルミン", renal_index: "egfr", renal_below: 30,
                     severity: "contraindicated" },
           as: :json

      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "/master/drug_disease_rules" do
    it "病名の ICD-10 は点を外して大文字にそろえ、同じ薬と病名は 1 件だけ" do
      post "/master/drug_disease_rules",
           params: { code: "2149", name: "β遮断薬", disease_code: "j45.9", disease_name: "喘息", severity: "contraindicated" },
           as: :json
      expect(response).to have_http_status(:created)
      expect(body["disease_code"]).to eq("J459")

      post "/master/drug_disease_rules",
           params: { code: "2149", name: "β遮断薬", disease_code: "J459", disease_name: "喘息", severity: "caution" },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)

      get "/master/drug_disease_rules", params: { q: "喘息" }
      expect(body.size).to eq(1)
    end

    it "薬は薬剤群でも書ける" do
      Master::DrugGroup.create!(code: "nsaids", name: "NSAIDs", members: [{ code: "M01A", name: "NSAIDs" }])

      post "/master/drug_disease_rules",
           params: { code: "G:nsaids", name: "NSAIDs", disease_code: "K25", disease_name: "胃潰瘍", severity: "contraindicated" },
           as: :json
      expect(response).to have_http_status(:created), response.body
      expect(body["code"]).to eq("G:nsaids")

      post "/master/drug_dose_rules",
           params: { code: "G:nsaids", name: "NSAIDs", severity: "caution", max_days: 14 }, as: :json
      expect(response).to have_http_status(:created), response.body
      expect(body["code"]).to eq("G:nsaids")

      post "/master/drug_dose_rules",
           params: { code: "G:unknown", name: "無い群", severity: "caution", max_days: 14 }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "病名は ICD-10 の先頭 3〜5 文字" do
      post "/master/drug_disease_rules",
           params: { code: "2149", name: "β遮断薬", disease_code: "J4", disease_name: "喘息", severity: "caution" },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "/master/drug_incompatibilities" do
    it "登録・検索でき、向きを入れ替えた同じ組み合わせは登録できない" do
      post "/master/drug_incompatibilities",
           params: { code_a: "1132400", name_a: "フェニトイン", code_b: "3231401", name_b: "ブドウ糖",
                     severity: "contraindicated", note: "結晶析出" },
           as: :json
      expect(response).to have_http_status(:created), response.body

      post "/master/drug_incompatibilities",
           params: { code_a: "3231401", name_a: "ブドウ糖", code_b: "1132400", name_b: "フェニトイン", severity: "caution" },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["errors"]).to include("同じ組み合わせが登録済みです")

      get "/master/drug_incompatibilities", params: { q: "フェニトイン" }
      expect(body.map { |r| r["note"] }).to eq(["結晶析出"])
    end
  end

  describe "/master/drug_route_rules" do
    let(:rule) do
      { code: "4240400", name: "ビンクリスチン", routes: %w[IT IM SC], severity: "contraindicated", note: "髄腔内は致死的" }
    end

    it "投与できない経路を並べて登録・更新できる" do
      post "/master/drug_route_rules", params: rule, as: :json
      expect(response).to have_http_status(:created), response.body
      expect(body["routes"]).to eq(%w[IT IM SC])

      patch "/master/drug_route_rules/#{body['id']}", params: { routes: ["IV:one-shot"] }, as: :json
      expect(response).to have_http_status(:ok)
      expect(body["routes"]).to eq(["IV:one-shot"])

      get "/master/drug_route_rules", params: { q: "ビンクリスチン" }
      expect(body.size).to eq(1)
    end

    it "経路が無い・知らない経路・同じ薬と区分の 2 件目は登録できない" do
      [{ routes: [] }, { routes: ["PO"] }].each do |patch|
        post "/master/drug_route_rules", params: rule.merge(patch), as: :json
        expect(response).to have_http_status(:unprocessable_content)
      end

      post "/master/drug_route_rules", params: rule, as: :json
      expect(response).to have_http_status(:created)
      post "/master/drug_route_rules", params: rule.merge(routes: ["IA"]), as: :json
      expect(response).to have_http_status(:unprocessable_content)
      post "/master/drug_route_rules", params: rule.merge(routes: ["IA"], severity: "caution"), as: :json
      expect(response).to have_http_status(:created)
    end
  end
end

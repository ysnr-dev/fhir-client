require "rails_helper"

RSpec.describe "Master drug groups", type: :request do
  def body
    JSON.parse(response.body)
  end

  let(:bisphosphonates) { { code: "M05BA", name: "ビスホスホネート" } }
  let(:denosumab) { { code: "I40222444", name: "デノスマブ" } }

  def create_group(attrs = {})
    Master::DrugGroup.create!({ code: "antiresorptive", name: "骨吸収抑制薬", members: [bisphosphonates, denosumab] }.merge(attrs))
  end

  describe "GET /master/drug_groups" do
    it "表示順で全件を返し、名称・コード・構成の名称で絞れる" do
      create_group(display_order: 20)
      Master::DrugGroup.create!(code: "nsaids", name: "NSAIDs", display_order: 10,
                                members: [{ code: "M01A", name: "抗炎症薬" }])
      Master::DrugGroup.create!(code: "cephem", name: "セフェム系", members: [{ code: "J01DB", name: "第一世代" }])

      get "/master/drug_groups"
      expect(body.map { |g| g["code"] }).to eq(%w[nsaids antiresorptive cephem])

      get "/master/drug_groups", params: { q: "デノスマブ" }
      expect(body.map { |g| g["code"] }).to eq(%w[antiresorptive])

      get "/master/drug_groups", params: { q: "nsa" }
      expect(body.map { |g| g["code"] }).to eq(%w[nsaids])
    end
  end

  describe "POST /master/drug_groups" do
    it "構成・除外を持つ群を登録する(コードは大文字にそろえる)" do
      post "/master/drug_groups",
           params: { code: "antithrombotic", name: "抗血栓薬", members: [{ code: "b01ac", name: "抗血小板薬" }],
                     excludes: [{ code: "1143", name: "解熱鎮痛消炎剤" }], note: "根拠", display_order: 1 },
           as: :json

      expect(response).to have_http_status(:created)
      expect(body).to include("code" => "antithrombotic", "note" => "根拠", "display_order" => 1,
                              "members" => [{ "code" => "B01AC", "name" => "抗血小板薬" }],
                              "excludes" => [{ "code" => "1143", "name" => "解熱鎮痛消炎剤" }])
    end

    it "構成が無い群は登録できない" do
      post "/master/drug_groups", params: { code: "empty", name: "空", members: [] }, as: :json

      expect(response).to have_http_status(:unprocessable_content)
      expect(body["errors"]).to include("構成 は 1 件以上の配列で指定してください")
    end

    it "コードの書式・重複、構成のコードの書式・重複を弾く" do
      create_group

      post "/master/drug_groups", params: { code: "Anti_Resorptive", name: "x", members: [bisphosphonates] }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["errors"]).to eq(["コードは英小文字・数字・ハイフンで入力してください"])

      post "/master/drug_groups", params: { code: "antiresorptive", name: "", members: [bisphosphonates] }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["errors"]).to eq(["コード antiresorptive は登録済みです", "名称を入力してください"])

      post "/master/drug_groups", params: { code: "bad-member", name: "x", members: [{ code: "ABC", name: "x" }] }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["errors"].first).to start_with("構成[0].code")

      post "/master/drug_groups",
           params: { code: "duplicate", name: "x", members: [bisphosphonates, { code: "m05ba", name: "同じ" }] }, as: :json
      expect(body["errors"]).to include("構成[1].code が重複しています")

      post "/master/drug_groups",
           params: { code: "too-many", name: "x", members: Array.new(51) { |i| { code: format("%04d", 1000 + i), name: "x" } } },
           as: :json
      expect(body["errors"]).to include("構成 は 50 件までです")
    end
  end

  describe "PATCH /master/drug_groups/:id" do
    it "名称・構成を変えられるが、コードは変えられない" do
      group = create_group

      patch "/master/drug_groups/#{group.id}", params: { name: "ARA", members: [denosumab], excludes: [] }, as: :json
      expect(response).to have_http_status(:ok)
      expect(group.reload).to have_attributes(name: "ARA", member_codes: ["I40222444"], excludes: [])

      patch "/master/drug_groups/#{group.id}", params: { code: "renamed" }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["errors"]).to eq(["コードは変更できません"])
      expect(group.reload.code).to eq("antiresorptive")
    end
  end

  describe "DELETE /master/drug_groups/:id" do
    it "削除する" do
      group = create_group

      delete "/master/drug_groups/#{group.id}"
      expect(response).to have_http_status(:no_content)
      expect(Master::DrugGroup.exists?(group.id)).to be(false)
    end

    it "警告の規則・変数の式が指している群は消さず、使っている場所を返す" do
      group = create_group
      rule = Master::AdvisoryRule.create!(
        code: "antiresorptive-history", name: "骨吸収抑制薬の投与歴", severity: "info", contexts: %w[patient-view],
        expression: "%medicationHistory.exists(groups contains 'antiresorptive')", message: "投与歴があります"
      )
      Master::AdvisoryRule.create!(
        code: "other", name: "別の群", severity: "info", contexts: %w[patient-view],
        expression: "%activeMedicationGroups contains 'antiresorptive-high'", message: "x"
      )
      variable = Master::PopulateVariable.create!(
        code: "onAntiresorptive", name: "骨吸収抑制薬の内服", kind: "expression",
        expression: "%activeMedicationGroups.exists($this = 'antiresorptive')"
      )

      delete "/master/drug_groups/#{group.id}"
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["errors"]).to eq(["警告の規則「骨吸収抑制薬の投与歴」、変数「骨吸収抑制薬の内服」が使っているため削除できません"])
      expect(Master::DrugGroup.exists?(group.id)).to be(true)

      rule.destroy!
      variable.destroy!
      delete "/master/drug_groups/#{group.id}"
      expect(response).to have_http_status(:no_content)
    end

    it "チャートの薬剤の行に置いている群は消さず、チャートの名前を返す" do
      group = create_group
      drugs = [
        { "key" => "yj7:3332001", "name" => "ワルファリン", "yj7" => "3332001", "codes" => [] },
        { "key" => "group:antiresorptive", "name" => "骨吸収抑制薬", "group" => "antiresorptive" }
      ]
      chart = ChartDefinition.create!(
        scope: "facility", name: "歯科処置前チェック",
        definition: ChartDefinition::DEFAULT_DEFINITION.merge("drugs" => drugs)
      )
      ChartDefinition.create!(
        scope: "facility", name: "別の群",
        definition: ChartDefinition::DEFAULT_DEFINITION.merge(
          "drugs" => [{ "key" => "group:nsaids", "name" => "NSAIDs", "group" => "nsaids" }]
        )
      )

      delete "/master/drug_groups/#{group.id}"
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["errors"]).to eq(["チャート「歯科処置前チェック」が使っているため削除できません"])

      chart.destroy!
      delete "/master/drug_groups/#{group.id}"
      expect(response).to have_http_status(:no_content)
    end

    it "薬剤チェックの規則とデータ抽出の条件が指している群は消さず、使っている場所を返す" do
      group = create_group
      Master::DrugGroup.create!(code: "nsaids", name: "NSAIDs", members: [{ code: "M01A", name: "NSAIDs" }])
      rule_code = "G:antiresorptive"
      interaction = Master::DrugInteraction.create!(code_a: "I1310149", name_a: "ワルファリン", code_b: rule_code,
                                                    name_b: "骨吸収抑制薬", severity: "caution")
      Master::DrugInteraction.create!(code_a: "I1310149", name_a: "ワルファリン", code_b: "G:nsaids", name_b: "NSAIDs",
                                      severity: "caution")
      dose_rule = Master::DrugDoseRule.create!(code: rule_code, name: "骨吸収抑制薬", severity: "caution", max_days: 30)
      disease_rule = Master::DrugDiseaseRule.create!(code: rule_code, name: "骨吸収抑制薬", disease_code: "E835",
                                                     disease_name: "低カルシウム血症", severity: "contraindicated")
      leaf = ->(code) { { "key" => "a", "kind" => "medication", "drug_classes" => [{ "code" => code, "name" => "x" }] } }
      tree = ->(code) { { "schema_version" => 1, "root" => { "op" => "and", "children" => [{ "op" => "or", "children" => [leaf.call(code)] }] } } }
      query = ExtractQuery.create!(scope: "facility", name: "骨吸収抑制薬の処方", definition: tree.call(rule_code))
      ExtractQuery.create!(scope: "facility", name: "NSAIDs の処方", definition: tree.call("G:nsaids"))
      record = ExtractQuery.create!(
        scope: "practitioner", owner_id: "prac-1", name: "投薬の一覧", tab: "medication",
        definition: { "schema_version" => 1, "period" => { "mode" => "relative", "days" => 365 },
                      "drug_classes" => [{ "code" => rule_code }] }
      )

      delete "/master/drug_groups/#{group.id}"
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["errors"]).to eq([
        "薬剤チェックの相互作用「ワルファリン × 骨吸収抑制薬」、薬剤チェックの用量規則「骨吸収抑制薬」、" \
        "薬剤チェックの病名の規則「骨吸収抑制薬 × 低カルシウム血症」、データ抽出の条件「骨吸収抑制薬の処方」、" \
        "データ抽出の条件「投薬の一覧」が使っているため削除できません"
      ])

      [interaction, dose_rule, disease_rule, query, record].each(&:destroy!)
      delete "/master/drug_groups/#{group.id}"
      expect(response).to have_http_status(:no_content)
    end
  end

  describe "同梱の見本(DrugGroupPresets)" do
    it "見本を入れ、同じコードの群は上書きしない" do
      create_group(name: "施設で直した名前")

      path = Rails.root.join("db/seed_data/drug_groups.json")
      codes = JSON.parse(File.read(path)).map { |attrs| attrs["code"] }
      result = DrugGroupPresets.load!(path)

      expect(result.to_h).to eq(created: codes.size - 1, kept: 1)
      expect(Master::DrugGroup.pluck(:code)).to match_array(codes)
      expect(codes).to include("antithrombotic", "antiresorptive", "nsaids", "cephem", "strong-cyp3a-inhibitor")
      expect(Master::DrugGroup.find_by!(code: "antiresorptive").name).to eq("施設で直した名前")
    end
  end

  describe "POST /master/drug_groups/preview" do
    before do
      Master::Medicine.create!(medicine_code: "610000201", name: "アスピリン原末", yakka_code: "1143001X1010")
      Master::Medicine.create!(medicine_code: "610000202", name: "バイアスピリン錠", yakka_code: "3399007H1021")
      Master::Medicine.create!(medicine_code: "610000203", name: "タケルダ配合錠", yakka_code: "3399102F1020")
      Master::Medicine.create!(medicine_code: "610000204", name: "ボノサップ", yakka_code: "6199104X1020")
      Master::Medicine.create!(medicine_code: "610000205", name: "ワーファリン錠", yakka_code: "3332001F1024")
      Master::Medicine.create!(medicine_code: "670000202", name: "バイアスピリン錠（選）", yakka_code: "3399007H1021",
                               selective_treatment_category: "2")
      Master::Medicine.create!(medicine_code: "610000206", name: "終わった世代", yakka_code: "3399007H1099",
                               valid_from: Date.new(2020, 4, 1), valid_to: Date.new(2022, 3, 31))
      ingredient = lambda do |prefix, id, name_ja, atc|
        Master::MedicineIngredient.create!(code_prefix: prefix, ingredient_id: id, name: "x", name_ja: name_ja, atc_codes: atc)
      end
      ingredient.call("1143001", 1112807, "アスピリン", "B01AC06 N02BA01")
      ingredient.call("3399007", 1112807, "アスピリン", "B01AC06 N02BA01")
      ingredient.call("3399102", 1112807, "アスピリン", "B01AC06 N02BA01")
      ingredient.call("3399102", 929887, "ランソプラゾール", "A02BC03")
    end

    def preview(members, excludes = [])
      post "/master/drug_groups/preview", params: { members: members, excludes: excludes }, as: :json
      body
    end

    it "構成に当たる今日の世代の医薬品を、成分の名前を添えて返す" do
      result = preview([{ code: "B01AC", name: "抗血小板薬" }, { code: "3332001", name: "ワルファリン" }])

      expect(result["truncated"]).to be(false)
      expect(result["items"].map { |i| i["medicine_code"] }).to eq(%w[610000201 610000205 610000202 610000203])
      expect(result["items"].last).to include("name" => "タケルダ配合錠", "yj_code" => "3399102F1020",
                                              "ingredients" => %w[アスピリン ランソプラゾール])
      expect(result["items"].second["ingredients"]).to eq([])
    end

    it "除外に当たる薬を外す" do
      result = preview([{ code: "I1112807", name: "アスピリン" }], [{ code: "1143", name: "解熱鎮痛消炎剤" }, { code: "A02BC", name: "PPI" }])

      expect(result["items"].map { |i| i["medicine_code"] }).to eq(%w[610000202])
    end

    it "書式の違う構成は 422" do
      post "/master/drug_groups/preview", params: { members: [{ code: "%", name: "x" }] }, as: :json
      expect(response).to have_http_status(:unprocessable_content)

      post "/master/drug_groups/preview", params: { members: [] }, as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "上限を超えたら truncated を立てる" do
      stub_const("Master::DrugGroupsController::PREVIEW_LIMIT", 2)

      result = preview([{ code: "I1112807", name: "アスピリン" }])
      expect(result["items"].size).to eq(2)
      expect(result["truncated"]).to be(true)
    end
  end
end

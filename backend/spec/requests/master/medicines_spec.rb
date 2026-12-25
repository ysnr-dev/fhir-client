require "rails_helper"

RSpec.describe "Master::Medicines", type: :request do
  def valid_attrs(overrides = {})
    { medicine_code: "999999999", name: "テスト医薬品" }.merge(overrides)
  end

  describe "POST /master/medicines/import" do
    it "imports the uploaded file" do
      file = Rack::Test::UploadedFile.new(Rails.root.join("spec/fixtures/files/medicines_sample.csv"), "text/csv", original_filename: "y_ALL20260319.csv")

      post "/master/medicines/import", params: { file: file }

      expect(response).to have_http_status(:ok)
      expect(JSON.parse(response.body)["imported"]).to eq(3)
      expect(Master::Medicine.count).to eq(3)
    end

    it "returns 422 when file is missing" do
      post "/master/medicines/import", params: {}

      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "GET /master/medicines (表記ゆれ検索)" do
    before do
      Master::Medicine.create!(
        medicine_code: "610000001", name: "ロキソニン錠６０ｍｇ", name_kana: "ﾛｷｿﾆﾝｼﾞｮｳ60MG",
        generic_name_description: "【般】ロキソプロフェンＮａ錠６０ｍｇ"
      )
      Master::Medicine.create!(medicine_code: "610000002", name: "ＰＬ配合顆粒", name_kana: "PLﾊｲｺﾞｳｶﾘｭｳ")
      Master::Medicine.create!(medicine_code: "610000003", name: "アスピリン錠")
    end

    def names_for(query)
      get "/master/medicines", params: { name: query }
      JSON.parse(response.body)["items"].map { |i| i["name"] }
    end

    it "available_on の日にもう使えない薬(廃止・経過措置の期限切れ)を外す" do
      Master::Medicine.find_by!(medicine_code: "610000001").update!(abolished_on: "99999999", transitional_measure_on: "0")
      Master::Medicine.find_by!(medicine_code: "610000002").update!(abolished_on: "20260331")
      Master::Medicine.find_by!(medicine_code: "610000003").update!(abolished_on: "99999999", transitional_measure_on: "20260630")

      codes = lambda do |day|
        get "/master/medicines", params: { available_on: day }
        JSON.parse(response.body)["items"].map { |i| i["medicine_code"] }
      end

      expect(codes.call("2026-03-31")).to contain_exactly("610000001", "610000002", "610000003")
      expect(codes.call("2026-04-01")).to contain_exactly("610000001", "610000003")
      expect(codes.call("2026-07-01")).to contain_exactly("610000001")
      expect(codes.call(nil)).to contain_exactly("610000001", "610000002", "610000003")
    end

    it "一般名検索は available_on の日に使える銘柄が残る一般名だけを返す" do
      medicine = Master::Medicine.find_by!(medicine_code: "610000001")
      medicine.update!(generic_name_code: "1149019F1ZZZ")
      get "/master/medicines", params: { generic: "true", available_on: "2026-04-01" }
      expect(JSON.parse(response.body)["items"].size).to eq(1)

      medicine.update!(abolished_on: "20260331")
      get "/master/medicines", params: { generic: "true", available_on: "2026-04-01" }
      expect(JSON.parse(response.body)["items"]).to be_empty
    end

    it "検索は選定療養の行(（選）)を出さず、医薬品コードの指定では返す" do
      Master::Medicine.find_by!(medicine_code: "610000002").update!(selective_treatment_category: "1")
      Master::Medicine.create!(medicine_code: "670000002", name: "ＰＬ配合顆粒（選）", selective_treatment_category: "2")

      get "/master/medicines", params: { name: "ＰＬ配合" }
      expect(JSON.parse(response.body)["items"].map { |i| i["medicine_code"] }).to eq(["610000002"])

      get "/master/medicines", params: { medicine_code: "670000002" }
      expect(JSON.parse(response.body)["items"].map { |i| i["medicine_code"] }).to eq(["670000002"])
    end

    it "医薬品コードはカンマ区切りで複数指定できる" do
      get "/master/medicines", params: { medicine_code: "610000001,610000003" }

      expect(JSON.parse(response.body)["items"].map { |i| i["medicine_code"] }).to contain_exactly("610000001", "610000003")
    end

    it "ひらがなでカタカナ名にヒットする" do
      expect(names_for("ろきそにん")).to eq(["ロキソニン錠６０ｍｇ"])
    end

    it "全角半角の違いを無視する" do
      expect(names_for("PL配合顆粒")).to eq(["ＰＬ配合顆粒"])
      expect(names_for("ロキソニン60mg")).to eq(["ロキソニン錠６０ｍｇ"])
    end

    it "間の語が抜けていてもトークンの AND 検索でヒットする" do
      expect(names_for("PL顆粒")).to eq(["ＰＬ配合顆粒"])
    end

    it "カナ読み(ひらがな)でもヒットする" do
      expect(names_for("はいごうかりゅう")).to eq(["ＰＬ配合顆粒"])
    end

    it "一般名称でもヒットする" do
      expect(names_for("ロキソプロフェン")).to eq(["ロキソニン錠６０ｍｇ"])
      expect(names_for("ろきそぷろふぇんna")).to eq(["ロキソニン錠６０ｍｇ"])
    end
  end

  describe "GET /master/medicines (並び順と一致のしかた)" do
    def create_medicines(*names, **attrs)
      names.each do |name|
        @code = (@code || 620_000_000) + 1
        Master::Medicine.create!(medicine_code: @code.to_s, name: name, dosage_form: "1", **attrs)
      end
    end

    def names_for(query, params = {})
      get "/master/medicines", params: params.merge(name: query)
      JSON.parse(response.body)["items"].map { |i| i["name"] }
    end

    it "数字は桁の途中では一致させない" do
      create_medicines("プレドニン錠５ｍｇ", "水溶性プレドニン５０ｍｇ", "プレドニン眼軟膏　０．２５％", "プレドニン錠２．５ｍｇ")

      expect(names_for("プレドニン5")).to eq(["プレドニン錠５ｍｇ"])
      expect(names_for("プレドニン2.5")).to eq(["プレドニン錠２．５ｍｇ"])
    end

    it "% の付いた数字は濃度として一致させる" do
      create_medicines("ブドウ糖注５％「Ａ」", "５０％ブドウ糖注射液「Ｂ」", "ブドウ糖注２０％　５ｍＬ")

      expect(names_for("5%ブドウ糖")).to eq(["ブドウ糖注５％「Ａ」"])
    end

    it "販売名の数字と規格の数字が続く薬を、販売名どおりの検索で見つける" do
      create_medicines("トリプタノール錠１０　１０ｍｇ", "トリプタノール錠２５　２５ｍｇ", "ベイスン錠０．２　０．２ｍｇ")

      expect(names_for("トリプタノール錠10")).to eq(["トリプタノール錠１０　１０ｍｇ"])
      expect(names_for("トリプタノール錠１０　１０ｍｇ")).to eq(["トリプタノール錠１０　１０ｍｇ"])
      expect(names_for("ベイスン0.2")).to eq(["ベイスン錠０．２　０．２ｍｇ"])
      expect(names_for("トリプタノール1")).to be_empty
    end

    it "% の直後に数字が続く薬も濃度で見つける" do
      create_medicines("ブドウ糖注２０％　５ｍＬ", "ブドウ糖注５％　２０ｍＬ")

      expect(names_for("ブドウ糖20%")).to eq(["ブドウ糖注２０％　５ｍＬ"])
      expect(names_for("ブドウ糖注5% 20mL")).to eq(["ブドウ糖注５％　２０ｍＬ"])
    end

    it "販売名の数字と規格の数字が続く薬も規格の小さい順に並べる" do
      create_medicines("カルバン錠１００　１００ｍｇ", "カルバン錠５０　５０ｍｇ", "カルバン錠２５　２５ｍｇ")

      expect(names_for("カルバン")).to eq(["カルバン錠２５　２５ｍｇ", "カルバン錠５０　５０ｍｇ", "カルバン錠１００　１００ｍｇ"])
    end

    it "英字の直後に続けた数字も別の語として一致させる" do
      create_medicines("ロサルタンＫ錠５０ｍｇ「Ａ」", "ロサルタンＫ錠２５ｍｇ「Ａ」")

      expect(names_for("ロサルタンK50")).to eq(["ロサルタンＫ錠５０ｍｇ「Ａ」"])
    end

    it "先頭が一致する薬を、途中が一致する薬より先に並べる" do
      create_medicines("エストラサイトカプセル１５６．７ｍｇ", "サイトテック錠２００　２００μｇ", "サイトテック錠１００　１００μｇ")

      expect(names_for("さいと")).to eq(["サイトテック錠１００　１００μｇ", "サイトテック錠２００　２００μｇ", "エストラサイトカプセル１５６．７ｍｇ"])
    end

    it "薬の名前ごとにまとめ、規格の小さい順に並べる" do
      create_medicines("ノルバスク錠１０ｍｇ", "ノルバデックス錠１０ｍｇ", "ノルバスクＯＤ錠２．５ｍｇ", "ノルバスク錠２．５ｍｇ", "ノルバスク錠５ｍｇ")

      expect(names_for("のるば")).to eq(["ノルバスク錠２．５ｍｇ", "ノルバスク錠５ｍｇ", "ノルバスク錠１０ｍｇ", "ノルバスクＯＤ錠２．５ｍｇ", "ノルバデックス錠１０ｍｇ"])
    end

    it "規格は単位をそろえて比べる" do
      create_medicines("セファゾリンＮａ注射用１ｇ", "セファゾリンＮａ注射用５００ｍｇ")

      expect(names_for("セファゾリン")).to eq(["セファゾリンＮａ注射用５００ｍｇ", "セファゾリンＮａ注射用１ｇ"])
    end

    it "配合剤とキットを単剤の後ろに並べる" do
      create_medicines("アムロジピン・アトルバスタチン配合錠", generic_name_description: "【般】アムロジピン５ｍｇ・アトルバスタチン配合錠")
      create_medicines("アムロジピン錠５ｍｇ「Ａ」", generic_name_description: "【般】アムロジピン錠５ｍｇ")

      expect(names_for("アムロジピン5")).to eq(["アムロジピン錠５ｍｇ「Ａ」", "アムロジピン・アトルバスタチン配合錠"])
    end

    it "薬効分類だけの絞り込みも同じ順に並べる" do
      create_medicines("ワーファリン錠５ｍｇ", "ワーファリン錠０．５ｍｇ", yakka_code: "3332001F1")

      expect(names_for(nil, yakko_code: "3332")).to eq(["ワーファリン錠０．５ｍｇ", "ワーファリン錠５ｍｇ"])
    end

    it "記号だけの検索は何も返さない" do
      create_medicines("アスピリン")

      expect(names_for("%")).to be_empty
    end

    context "成分マスタがあるとき" do
      before do
        [["1141400", 1, "アセトアミノフェン"], ["3319501", 2, "塩化カリウム"], ["3319501", 3, "ブドウ糖"], ["3319402", 2, "塩化カリウム"],
         ["4291003", 4, "成分七桁"], ["4291003F1", 5, "成分九桁"]].each do |prefix, id, name|
          Master::MedicineIngredient.create!(code_prefix: prefix, ingredient_id: id, name: "ingredient-#{id}", name_ja: name)
        end
      end

      it "成分名でも一致させる" do
        create_medicines("アセリオ静注液１０００ｍｇバッグ", yakka_code: "1141400A1", dosage_form: "4")

        expect(names_for("あせとあみのふぇん")).to eq(["アセリオ静注液１０００ｍｇバッグ"])
        expect(names_for("アセトアミノフェン500")).to be_empty
      end

      it "成分が 1 つの薬を、複数の成分を持つ薬より先に並べる" do
        create_medicines("Ａ輸液", yakka_code: "3319501A1", dosage_form: "4")
        create_medicines("ＫＣＬ注", yakka_code: "3319402A1", dosage_form: "4")

        expect(names_for("塩化カリウム")).to eq(["ＫＣＬ注", "Ａ輸液"])
      end

      it "上 9 桁の行がある薬は上 7 桁の成分では引かない" do
        create_medicines("九桁の薬", yakka_code: "4291003F1")
        create_medicines("七桁の薬", yakka_code: "4291003F2")

        expect(names_for("成分七桁")).to eq(["七桁の薬"])
        expect(names_for("成分九桁")).to eq(["九桁の薬"])
      end
    end
  end

  describe "GET /master/medicines/codes" do
    before do
      Master::Medicine.create!(medicine_code: "620000101", name: "セファゾリン注", yakka_code: "6132400D1")
      Master::Medicine.create!(medicine_code: "620000102", name: "アモキシシリン", yakka_code: "6131001M1")
      Master::Medicine.create!(medicine_code: "610000103", name: "ハルシオン", yakka_code: "1124007F1")
      Master::Medicine.create!(medicine_code: "610000104", name: "分類なし", yakka_code: "")
    end

    it "YJ コードの先頭 2〜7 桁に当たる医薬品コードを全件返す" do
      get "/master/medicines/codes", params: { yakko_prefix: "61" }
      expect(JSON.parse(response.body)["codes"]).to eq(%w[620000101 620000102])

      get "/master/medicines/codes", params: { yakko_prefix: "6132400" }
      expect(JSON.parse(response.body)["codes"]).to eq(%w[620000101])

      get "/master/medicines/codes", params: { yakko_prefix: "6132,1124" }
      expect(JSON.parse(response.body)["codes"]).to eq(%w[610000103 620000101])
    end

    it "書式の違う指定は無視する(全件を返さない)" do
      get "/master/medicines/codes", params: { yakko_prefix: "6,abc,%" }
      expect(JSON.parse(response.body)["codes"]).to eq([])
    end

    context "成分マスタで引く指定" do
      before do
        Master::Medicine.create!(medicine_code: "610000201", name: "アスピリン原末", yakka_code: "1143001X1010")
        Master::Medicine.create!(medicine_code: "610000202", name: "バイアスピリン錠", yakka_code: "3399007H1021")
        Master::Medicine.create!(medicine_code: "610000203", name: "タケルダ配合錠", yakka_code: "3399102F1020")
        Master::Medicine.create!(medicine_code: "610000204", name: "混合型インスリン", yakka_code: "2492414G1020")
        Master::Medicine.create!(medicine_code: "610000205", name: "速効型インスリン", yakka_code: "2492414G2026")
        ingredient = ->(prefix, id, atc) { Master::MedicineIngredient.create!(code_prefix: prefix, ingredient_id: id, name: "x", atc_codes: atc) }
        ingredient.call("1143001", 1112807, "B01AC06 N02BA01")
        ingredient.call("3399007", 1112807, "B01AC06 N02BA01")
        ingredient.call("3399102", 1112807, "B01AC06 N02BA01")
        ingredient.call("3399102", 929887, "A02BC03")
        ingredient.call("2492414", 1596977, "A10AB01")
        ingredient.call("2492414G1", 1562586, "A10AC01")
      end

      it "成分の ID で、薬効分類の違う薬と配合剤を返す" do
        get "/master/medicines/codes", params: { ingredient_id: "1112807" }
        expect(JSON.parse(response.body)["codes"]).to eq(%w[610000201 610000202 610000203])
      end

      it "ATC 分類の前方一致で返す(2 つ目以降の ATC コードにも当たる)" do
        get "/master/medicines/codes", params: { atc_prefix: "A02BC" }
        expect(JSON.parse(response.body)["codes"]).to eq(%w[610000203])

        get "/master/medicines/codes", params: { atc_prefix: "N02" }
        expect(JSON.parse(response.body)["codes"]).to eq(%w[610000201 610000202 610000203])
      end

      it "上 9 桁の行がある薬は上 7 桁の行で引かない" do
        get "/master/medicines/codes", params: { ingredient_id: "1596977" }
        expect(JSON.parse(response.body)["codes"]).to eq(%w[610000205])

        get "/master/medicines/codes", params: { atc_prefix: "A10AC" }
        expect(JSON.parse(response.body)["codes"]).to eq(%w[610000204])
      end

      it "薬効分類と合わせて指定すると和をとる" do
        get "/master/medicines/codes", params: { yakko_prefix: "1124", ingredient_id: "929887" }
        expect(JSON.parse(response.body)["codes"]).to eq(%w[610000103 610000203])
      end

      it "形式に合わない指定は無視する" do
        get "/master/medicines/codes", params: { atc_prefix: "c10aa,%,I01", ingredient_id: "abc" }
        expect(JSON.parse(response.body)["codes"]).to eq([])
      end

      it "薬剤群は構成に当たり除外に当たらない薬を返し、ほかの指定と和をとる" do
        Master::DrugGroup.create!(code: "aspirin", name: "アスピリン", members: [{ code: "I1112807", name: "アスピリン" }],
                                  excludes: [{ code: "1143", name: "解熱鎮痛消炎剤" }])
        Master::DrugGroup.create!(code: "insulin", name: "インスリン", members: [{ code: "A10A", name: "インスリン" }])

        get "/master/medicines/codes", params: { drug_group: "aspirin" }
        expect(JSON.parse(response.body)["codes"]).to eq(%w[610000202 610000203])

        get "/master/medicines/codes", params: { drug_group: "aspirin,insulin", yakko_prefix: "1124" }
        expect(JSON.parse(response.body)["codes"]).to eq(%w[610000103 610000202 610000203 610000204 610000205])
      end

      it "マスタに無い薬剤群は何にも当たらない" do
        get "/master/medicines/codes", params: { drug_group: "unknown" }
        expect(JSON.parse(response.body)["codes"]).to eq([])
      end
    end
  end

  describe "GET /master/medicines (薬効分類)" do
    before do
      Master::MedicineType.create!(code: "2325", name: "Ｈ２遮断剤")
      Master::MedicineType.create!(code: "2171", name: "冠血管拡張剤")
      # yakka_code(YJコード)の上4桁が薬効分類番号。
      Master::Medicine.create!(medicine_code: "610000010", name: "ガスター錠", yakka_code: "2325001F1020")
      Master::Medicine.create!(medicine_code: "610000011", name: "アダラート錠", yakka_code: "2171014F1234")
      Master::Medicine.create!(medicine_code: "610000012", name: "分類なし薬", yakka_code: "")
    end

    it "レスポンスに薬効分類番号(yakko_code)と名称(yakko_name)を付与する" do
      get "/master/medicines", params: { name: "ガスター" }
      item = JSON.parse(response.body)["items"].first
      expect(item["yakko_code"]).to eq("2325")
      expect(item["yakko_name"]).to eq("Ｈ２遮断剤")
    end

    it "yakko_code(薬効分類番号)の先頭の桁で絞り込む" do
      { "2171" => ["アダラート錠"], "217" => ["アダラート錠"], "171" => [], "2%" => [] }.each do |code, expected|
        get "/master/medicines", params: { yakko_code: code }
        expect(JSON.parse(response.body)["items"].map { |i| i["name"] }).to eq(expected)
      end
    end

    it "yakko_name(薬効名の部分一致)で絞り込む" do
      get "/master/medicines", params: { yakko_name: "遮断" }
      names = JSON.parse(response.body)["items"].map { |i| i["name"] }
      expect(names).to eq(["ガスター錠"])
    end

    it "該当する薬効名が無ければ0件を返す" do
      get "/master/medicines", params: { yakko_name: "存在しない薬効" }
      expect(JSON.parse(response.body)["total"]).to eq(0)
    end
  end

  describe "GET /master/medicines (剤形区分)" do
    before do
      Master::Medicine.create!(medicine_code: "610000020", name: "内用薬A", dosage_form: "1")
      Master::Medicine.create!(medicine_code: "640000021", name: "注射薬B", dosage_form: "4")
      Master::Medicine.create!(medicine_code: "660000022", name: "外用薬C", dosage_form: "6")
    end

    it "dosage_form(剤形区分)の完全一致で絞り込む" do
      get "/master/medicines", params: { dosage_form: "4" }
      names = JSON.parse(response.body)["items"].map { |i| i["name"] }
      expect(names).to eq(["注射薬B"])
    end

    it "dosage_form 未指定なら全剤形を返す" do
      get "/master/medicines"
      expect(JSON.parse(response.body)["total"]).to eq(3)
    end
  end

  describe "GET /master/medicines (同じ成分の薬)" do
    before do
      ["アムロジピン錠５ｍｇ「Ａ」", "アムロジピン錠１０ｍｇ「Ａ」", "アムロジピン錠２．５ｍｇ「Ａ」", "アムロジピン錠５ｍｇ「Ｂ」",
       "ノルバスク錠５ｍｇ"].each_with_index do |name, index|
        generic = name.include?("５ｍｇ") && !name.include?("．")
        Master::Medicine.create!(medicine_code: (610_000_050 + index).to_s, name: name, dosage_form: "1",
                                 yakka_code: "2171022F#{index}010",
                                 generic_name_code: generic ? "2171022F2ZZZ" : "2171022F1ZZZ",
                                 generic_name_description: "【般】アムロジピン錠#{generic ? '５ｍｇ' : '２．５ｍｇ'}")
      end
      Master::Medicine.create!(medicine_code: "610000060", name: "ワーファリン錠５ｍｇ", yakka_code: "3332001F2012")
      Master::Medicine.create!(medicine_code: "610000061", name: "コードの無い薬")
    end

    def names_for(params)
      get "/master/medicines", params: params
      JSON.parse(response.body)["items"].map { |i| i["name"] }
    end

    it "その薬の規格違い、同じ名前の薬、残りの順に返し、その薬自身は出さない" do
      expect(names_for(similar_to: "610000050")).to eq(
        ["アムロジピン錠２．５ｍｇ「Ａ」", "アムロジピン錠１０ｍｇ「Ａ」", "アムロジピン錠５ｍｇ「Ｂ」", "ノルバスク錠５ｍｇ"]
      )
    end

    it "一般名処方コードでも引ける" do
      expect(names_for(similar_to: "2171022F2ZZZ", generic: "true")).to eq(["【般】アムロジピン錠２．５ｍｇ"])
      expect(names_for(similar_to: "2171022F2ZZZ")).to include("ノルバスク錠５ｍｇ")
    end

    it "成分の分からない薬・マスタに無いコードは何も返さない" do
      expect(names_for(similar_to: "610000061")).to eq([])
      expect(names_for(similar_to: "999999999")).to eq([])
    end

    it "一般名の行をコードで引ける" do
      expect(names_for(generic: "true", medicine_code: "2171022F2ZZZ")).to eq(["【般】アムロジピン錠５ｍｇ"])
    end
  end

  describe "GET /master/medicines (採用薬の一覧)" do
    it "条件が無ければ、薬の名前・規格の小さい順に並べる" do
      ["ワーファリン錠５ｍｇ", "アムロジピン錠１０ｍｇ", "アムロジピン錠２．５ｍｇ", "エックスフォージ配合錠"].each_with_index do |name, index|
        code = (610_000_070 + index).to_s
        Master::Medicine.create!(medicine_code: code, name: name, dosage_form: "1")
        Master::MedicineAttribute.create!(medicine_code: code, settings: { "adopted" => true })
      end

      get "/master/medicines", params: { adopted: "true" }
      expect(JSON.parse(response.body)["items"].map { |i| i["name"] }).to eq(
        ["アムロジピン錠２．５ｍｇ", "アムロジピン錠１０ｍｇ", "エックスフォージ配合錠", "ワーファリン錠５ｍｇ"]
      )
    end
  end

  describe "GET /master/medicines (採用薬)" do
    before do
      generic = { generic_name_code: "2325003B2ZZZ", generic_name_description: "【般】ファモチジン散２％" }
      Master::Medicine.create!(medicine_code: "610000040", name: "採用薬A")
      Master::Medicine.create!(medicine_code: "610000041", name: "採用薬B", **generic)
      Master::Medicine.create!(medicine_code: "610000042", name: "採用外薬C", **generic)
      Master::Medicine.create!(medicine_code: "610000043", name: "未設定薬D")
      Master::Medicine.create!(medicine_code: "610000044", name: "行なし薬E",
                               generic_name_code: "1149019F1ZZZ", generic_name_description: "【般】ロキソプロフェン錠")
      { "610000040" => true, "610000041" => true, "610000042" => false }.each do |code, adopted|
        Master::MedicineAttribute.create!(medicine_code: code, settings: { "adopted" => adopted })
      end
      Master::MedicineAttribute.create!(medicine_code: "610000043", settings: { "lot_required" => true })
    end

    def names_for(params)
      get "/master/medicines", params: params
      JSON.parse(response.body)["items"].map { |i| i["name"] }
    end

    it "adopted=true は院内採用の薬だけを返す" do
      expect(names_for(adopted: "true")).to contain_exactly("採用薬A", "採用薬B")
    end

    it "ほかの条件と組み合わせて絞り込む" do
      expect(names_for(adopted: "true", name: "薬B")).to eq(["採用薬B"])
    end

    it "一般名は同じ一般名処方コードの銘柄が採用薬なら返す" do
      expect(names_for(adopted: "true", generic: "true")).to eq(["【般】ファモチジン散２％"])
    end

    it "採用中止日からは採用薬に出さない" do
      Master::MedicineAttribute.find_by(medicine_code: "610000040")
                               .update!(settings: { "adopted" => true, "discontinued_on" => "2026-12-10" })

      expect(names_for(adopted: "true", available_on: "2026-12-09")).to include("採用薬A")
      expect(names_for(adopted: "true", available_on: "2026-12-10")).not_to include("採用薬A")
    end
  end

  describe "GET /master/medicines/substitutes" do
    before do
      Master::Medicine.create!(medicine_code: "610000050", name: "中止薬")
      Master::Medicine.create!(medicine_code: "610000051", name: "廃止薬", abolished_on: "20261130")
      Master::Medicine.create!(medicine_code: "610000052", name: "代替薬")
      Master::Medicine.create!(medicine_code: "610000053", name: "代替なし廃止薬", abolished_on: "20261130")
      Master::MedicineAttribute.create!(medicine_code: "610000050",
                                        settings: { "adopted" => true, "discontinued_on" => "2026-12-10",
                                                    "substitute_code" => "610000051" })
      Master::MedicineAttribute.create!(medicine_code: "610000051", settings: { "substitute_code" => "610000052" })
    end

    def substitutes(params)
      get "/master/medicines/substitutes", params: { medicine_code: "610000050,610000051,610000052,610000053" }.merge(params)
      JSON.parse(response.body).transform_values { |v| [v["reason"], v["medicine"]["name"]] }
    end

    it "廃止日を過ぎた薬を代替薬に置き換える。代替薬の無い薬と使える薬は返さない" do
      expect(substitutes(on: "2026-12-01")).to eq("610000051" => %w[abolished 代替薬])
      expect(substitutes(on: "2026-11-30")).to eq({})
    end

    it "院内のオーダーは採用中止日からも置き換え、代替薬が使えなければその先へたどる" do
      expect(substitutes(on: "2026-12-10", internal: "true"))
        .to eq("610000050" => %w[discontinued 代替薬], "610000051" => %w[abolished 代替薬])
      expect(substitutes(on: "2026-12-09", internal: "true").keys).to eq(["610000051"])
      expect(substitutes(on: "2026-12-10").keys).to eq(["610000051"])
    end

    it "院内採用でない薬は採用中止日が入っていても置き換えない" do
      Master::MedicineAttribute.find_by!(medicine_code: "610000050")
                               .update!(settings: { "discontinued_on" => "2026-12-10", "substitute_code" => "610000052" })
      expect(substitutes(on: "2026-12-10", internal: "true").keys).to eq(["610000051"])
    end
  end

  describe "GET /master/medicines (YJコード付与)" do
    before do
      Master::Medicine.create!(medicine_code: "620003477", name: "ロキソプロフェン錠")
      Master::Medicine.create!(medicine_code: "620000001", name: "HOT無し薬")
      Master::HotCode.create!(
        hot_code: "1234567", receipt_code_1: "620003477",
        individual_medicine_code: "6149003F2038",
      )
    end

    it "HOTコードマスタからレセプト電算コードで個別医薬品コード(yj_code)を付与する" do
      get "/master/medicines", params: { name: "ロキソプロフェン" }
      item = JSON.parse(response.body)["items"].first
      expect(item["yj_code"]).to eq("6149003F2038")
    end

    it "対応するHOTコードが無ければ yj_code は null" do
      get "/master/medicines", params: { name: "HOT無し薬" }
      item = JSON.parse(response.body)["items"].first
      expect(item["yj_code"]).to be_nil
    end

    it "包装単位の換算行があれば、先に登録した単位を package_unit に付与する" do
      Master::MedicineDoseConversion.create!(medicine_code: "620003477", from_unit: "mg", factor: 60,
                                             to_unit: "錠", source: "explicit")
      Master::MedicineDoseConversion.create!(medicine_code: "620003477", from_unit: "シート", factor: 0.1,
                                             to_unit: "錠", source: "manual", kind: "package")
      Master::MedicineDoseConversion.create!(medicine_code: "620003477", from_unit: "箱", factor: 0.01,
                                             to_unit: "錠", source: "manual", kind: "package")

      get "/master/medicines", params: { name: "ロキソプロフェン" }
      expect(JSON.parse(response.body)["items"].first["package_unit"]).to eq("シート")

      get "/master/medicines", params: { name: "HOT無し薬" }
      expect(JSON.parse(response.body)["items"].first["package_unit"]).to be_nil
    end
  end

  describe "GET /master/medicines (一般名検索)" do
    before do
      Master::MedicineType.create!(code: "2325", name: "Ｈ２遮断剤")
      # 同じ一般名処方コードに複数の銘柄がぶら下がる(先発・後発)。
      Master::Medicine.create!(
        medicine_code: "610000030", name: "ガスター散２％", unit_name: "ｇ", dosage_form: "1",
        generic_name_code: "2325003B2ZZZ", generic_name_description: "【般】ファモチジン散２％"
      )
      Master::Medicine.create!(
        medicine_code: "610000031", name: "ファモチジン散２％「サワイ」", unit_name: "ｇ", dosage_form: "1",
        generic_name_code: "2325003B2ZZZ", generic_name_description: "【般】ファモチジン散２％"
      )
      Master::Medicine.create!(
        medicine_code: "610000032", name: "ガスター錠１０ｍｇ", unit_name: "錠", dosage_form: "1",
        generic_name_code: "2325003F1ZZZ", generic_name_description: "【般】ファモチジン錠１０ｍｇ"
      )
      # 一般名処方マスタに載らない薬(注射など)は一般名検索に出さない。
      Master::Medicine.create!(medicine_code: "640000033", name: "一般名なし注", unit_name: "管")
    end

    def generic_items(params = {})
      get "/master/medicines", params: params.merge(generic: "true")
      JSON.parse(response.body)["items"]
    end

    it "一般名処方コードごとに1件へまとめて返す" do
      names = generic_items.map { |i| i["name"] }
      expect(names).to contain_exactly("【般】ファモチジン散２％", "【般】ファモチジン錠１０ｍｇ")
    end

    it "剤形区分と薬効分類番号の先頭の桁で絞り込む" do
      Master::Medicine.create!(
        medicine_code: "660000034", name: "ロキソニンテープ５０ｍｇ", dosage_form: "6",
        generic_name_code: "2649735S2ZZZ", generic_name_description: "【般】ロキソプロフェンＮａテープ５０ｍｇ"
      )
      expect(generic_items(dosage_form: "6").map { |i| i["name"] }).to eq(["【般】ロキソプロフェンＮａテープ５０ｍｇ"])
      expect(generic_items(yakko_code: "264").map { |i| i["name"] }).to eq(["【般】ロキソプロフェンＮａテープ５０ｍｇ"])
    end

    it "medicine_code に一般名処方コードを入れ、generic フラグを立てる" do
      item = generic_items(name: "ファモチジン散").first
      expect(item["medicine_code"]).to eq("2325003B2ZZZ")
      expect(item["name"]).to eq("【般】ファモチジン散２％")
      expect(item["unit_name"]).to eq("ｇ")
      expect(item["generic"]).to be(true)
    end

    it "銘柄に固有の項目(薬価コード・YJコード)は返さない" do
      item = generic_items(name: "ファモチジン散").first
      expect(item["yakka_code"]).to be_nil
      expect(item["yj_code"]).to be_nil
    end

    it "一般名の表記ゆれ検索でヒットする" do
      expect(generic_items(name: "ふぁもちじん").map { |i| i["name"] }).to contain_exactly(
        "【般】ファモチジン散２％", "【般】ファモチジン錠１０ｍｇ"
      )
    end

    it "商品名でも、その銘柄の一般名にヒットする" do
      expect(generic_items(name: "がすたー").map { |i| i["name"] }).to eq(["【般】ファモチジン散２％", "【般】ファモチジン錠１０ｍｇ"])
      expect(generic_items(name: "ガスター10").map { |i| i["name"] }).to eq(["【般】ファモチジン錠１０ｍｇ"])
    end

    it "一般名の記載が無い銘柄の商品名では何も返さない" do
      expect(generic_items(name: "一般名なし注")).to be_empty
    end

    it "一般名処方コードの上4桁で薬効分類を絞り込む" do
      expect(generic_items(yakko_code: "2325").size).to eq(2)
      expect(generic_items(yakko_code: "2171")).to be_empty
    end

    it "薬効名でも絞り込める" do
      expect(generic_items(yakko_name: "遮断").size).to eq(2)
    end

    it "レスポンスに薬効分類番号と名称を付与する" do
      item = generic_items(name: "ファモチジン散").first
      expect(item["yakko_code"]).to eq("2325")
      expect(item["yakko_name"]).to eq("Ｈ２遮断剤")
    end

    it "generic 未指定なら従来どおり銘柄を返す" do
      get "/master/medicines", params: { name: "ガスター" }
      names = JSON.parse(response.body)["items"].map { |i| i["name"] }
      expect(names).to contain_exactly("ガスター散２％", "ガスター錠１０ｍｇ")
    end
  end

  describe "GET /master/medicines (世代)" do
    before do
      Master::Medicine.create!(medicine_code: "610000001", name: "ロキソニン錠６０ｍｇ", price: 10.10,
                               generic_name_code: "1149019F1ZZZ", generic_name_description: "【般】ロキソプロフェンＮａ錠６０ｍｇ",
                               valid_from: "2025-04-01", valid_to: "2026-03-31")
      Master::Medicine.create!(medicine_code: "610000001", name: "ロキソニン錠６０ｍｇ", price: 9.80,
                               generic_name_code: "1149019F1ZZZ", generic_name_description: "【般】ロキソプロフェンＮａ錠６０ｍｇ",
                               valid_from: "2026-04-01")
      Master::Medicine.create!(medicine_code: "610000002", name: "ロキソニン細粒１０％", price: 20.00,
                               valid_from: "2025-04-01", valid_to: "2026-03-31", abolished_on: "20260331")
      Master::Medicine.create!(medicine_code: "610000003", name: "ロキソニンテープ（来年収載）", valid_from: "2099-04-01")
    end

    def prices(params)
      get "/master/medicines", params: params
      JSON.parse(response.body)["items"].to_h { |i| [i["medicine_code"], i["price"]] }
    end

    it "検索は今日の世代だけを 1 コード 1 行で返す(終わった薬・始まっていない薬は出さない)" do
      expect(prices(name: "ロキソニン")).to eq("610000001" => "9.8")
    end

    it "available_on を渡すと、その日の世代を返す" do
      expect(prices(name: "ロキソニン", available_on: "2026-01-10")).to eq("610000001" => "10.1", "610000002" => "20.0")
    end

    it "コード指定は、その日に有効な世代が無い薬も最も近い世代で返す" do
      expect(prices(medicine_code: "610000001,610000002,610000003")).to eq(
        "610000001" => "9.8", "610000002" => "20.0", "610000003" => nil
      )
      expect(prices(medicine_code: "610000001", available_on: "2025-12-01")).to eq("610000001" => "10.1")
    end

    it "一般名検索は世代があっても 1 行にまとめる" do
      get "/master/medicines", params: { generic: "true", name: "ロキソプロフェン" }

      expect(JSON.parse(response.body)["items"].map { |i| i["medicine_code"] }).to eq(["1149019F1ZZZ"])
    end

    it "codes は全世代から重複なく返す" do
      Master::Medicine.where(medicine_code: "610000001").update_all(yakka_code: "1149019F1560")

      get "/master/medicines/codes", params: { yakko_prefix: "1149" }

      expect(JSON.parse(response.body)["codes"]).to eq(["610000001"])
    end

    it "取り込んだ全件ファイルを返す" do
      Master::ImportFile.create!(master: "medicines", filename: "y_ALL20261203.zip", file_date: "2026-12-03",
                                 edition: "2026-04-01", counts: { created: 3 }, imported_at: Time.current)
      Master::ImportFile.create!(master: "medical_procedures", filename: "s_ALL20261201.csv", file_date: "2026-12-01",
                                 edition: "2026-06-01", counts: {}, imported_at: Time.current)

      get "/master/medicines/import_files"

      expect(JSON.parse(response.body)["items"].map { |i| i["filename"] }).to eq(["y_ALL20261203.zip"])
    end
  end

  describe "CRUD" do
    it "creates, reads, updates, lists, and deletes a record" do
      post "/master/medicines", params: valid_attrs, as: :json
      expect(response).to have_http_status(:created)
      id = JSON.parse(response.body)["id"]

      get "/master/medicines/#{id}"
      expect(JSON.parse(response.body)["name"]).to eq("テスト医薬品")

      patch "/master/medicines/#{id}", params: { name: "更新後" }, as: :json
      expect(JSON.parse(response.body)["name"]).to eq("更新後")

      get "/master/medicines", params: { name: "更新後" }
      expect(JSON.parse(response.body)["total"]).to eq(1)

      delete "/master/medicines/#{id}"
      expect(response).to have_http_status(:no_content)
    end

    it "returns 422 when medicine_code is missing" do
      post "/master/medicines", params: { name: "無効" }, as: :json

      expect(response).to have_http_status(:unprocessable_content)
    end

    it "returns 422 for a duplicate medicine_code" do
      post "/master/medicines", params: valid_attrs, as: :json
      post "/master/medicines", params: valid_attrs, as: :json

      expect(response).to have_http_status(:unprocessable_content)
    end
  end
end

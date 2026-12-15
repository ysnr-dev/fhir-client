require "rails_helper"

RSpec.describe Integrations::Orca::MedicalApi do
  let(:date) { "2026-09-20" }
  let(:classes) { [{ "Medical_Class" => "600" }] }

  # 送った電文と返す応答を覚えるだけの日レセ。
  let(:gateway) do
    Class.new do
      attr_reader :calls
      attr_accessor :responses

      def initialize
        @calls = []
        @responses = []
      end

      def post(path, _root, attributes, params: {})
        @calls << { path: path, attributes: attributes, params: params }
        body = @responses.shift || { "Api_Result" => "00", "Medical_Uid" => "uid-#{@calls.length}" }
        Integrations::Orca::Gateway::Result.new(
          api_result: Integrations::Orca::ApiResult.from(body), body: body,
          request_xml: "<xml/>", response_body: "<xml/>"
        )
      end
    end.new
  end

  subject(:api) { described_class.new(gateway) }

  # tmedicalgetv2 の応答。uid を渡さなければ「その日のデータは無い」。
  def listed(uid = :none, patient_id: "00001")
    return { "Api_Result" => "00", "Tmedical_List_Information" => [] } if uid == :none

    { "Api_Result" => "00",
      "Tmedical_List_Information" => [
        { "Patient_Information" => { "Patient_ID" => patient_id }, "Department_Code" => "01", "Medical_Uid" => uid }
      ] }
  end

  def register
    api.register(classes, patient_id: "00001", perform_date: date,
                          department_code: "01", physician_code: "10001",
                          coverage_set_key: "0001")
  end

  # 登録の電文(class=01)。前に一覧の照会や削除が挟まる。
  def registration = gateway.calls.find { |c| c[:params]["class"] == "01" }

  it "registers with class=01 when the day has no data yet" do
    gateway.responses = [listed, { "Api_Result" => "00", "Medical_Uid" => "new-uid" }]

    result = register

    expect(gateway.calls.map { |c| c[:path] }).to eq(%w[/api01rv2/tmedicalgetv2 /api21/medicalmodv2])
    expect(registration[:params]).to eq({ "class" => "01" })
    expect(result.body["Medical_Uid"]).to eq("new-uid")
    expect(result).to be_ok
  end

  # 外来の送り直しは仕様上削除しかできないので、Medical_Uid を日レセから引いて 削除 → 登録 する。
  it "deletes the existing 中途終了データ before registering again" do
    gateway.responses = [
      listed("existing-uid"), listed("existing-uid"),
      { "Api_Result" => "00", "Api_Result_Message" => "削除処理終了" },
      listed,
      { "Api_Result" => "00", "Api_Result_Message" => "登録処理終了", "Medical_Uid" => "new-uid" }
    ]

    result = register

    expect(gateway.calls.map { |c| c[:params]["class"] }).to eq([nil, nil, "02", nil, "01"])
    expect(gateway.calls[2][:attributes]["Medical_Uid"]).to eq("existing-uid")
    expect(result).to be_ok
    expect(result.body["Medical_Uid"]).to eq("new-uid")
  end

  # 日レセが 2 度目の登録を弾くのは保険組合せまで同じときだけ。W02 でゼロのまま登録された分を
  # 残したまま別の組合せで登録すると、同じ受診の中途終了データが 2 つ並ぶ。
  it "removes the data registered with another 保険組合せ instead of leaving it next to the new one" do
    gateway.responses = [
      listed("zero-combination-uid"), listed("zero-combination-uid"), { "Api_Result" => "00" },
      listed,
      { "Api_Result" => "00", "Medical_Uid" => "new-uid" }
    ]

    register

    deletes = gateway.calls.select { |c| c[:params]["class"] == "02" }
    expect(deletes.map { |c| c[:attributes]["Medical_Uid"] }).to eq(%w[zero-combination-uid])
    expect(gateway.calls.last[:params]).to eq({ "class" => "01" })
  end

  # 削除は通ったのに登録が落ちると、医事側にはもう何も無い。それを言わずに
  # 「失敗」とだけ出すと、前のデータが残っていると思われる。
  it "says that the 医事側 data is gone when the registration fails after the delete" do
    gateway.responses = [
      listed("existing-uid"), listed("existing-uid"), { "Api_Result" => "00" },
      listed,
      { "Api_Result" => "13", "Api_Result_Message" => "ドクターコードが未設定です" }
    ]

    result = register

    expect(result).not_to be_ok
    expect(result.api_result.message).to include("消えています")
    expect(result.api_result.message).to include("ドクターコード")
  end

  # W02 は登録したうえでの失敗なので、医事側のデータは消えていない。
  it "does not say the data is gone when the registration went through with W02" do
    gateway.responses = [
      listed("existing-uid"), listed("existing-uid"), { "Api_Result" => "00" },
      listed,
      { "Api_Result" => "00", "Medical_Uid" => "zero-combination-uid",
        "Medical_Message_Information" => { "Medical_Warning_Info" => [
          { "Medical_Warning" => "W02", "Medical_Warning_Message" => "保険組合せをゼロで登録しました" }
        ] } }
    ]

    result = register

    expect(result).not_to be_ok
    expect(result.api_result.message).not_to include("消えています")
  end

  it "reports the error as is when nothing had to be deleted" do
    gateway.responses = [listed, { "Api_Result" => "13", "Api_Result_Message" => "ドクターコードが未設定です" }]

    result = register

    expect(result.api_result.code).to eq("13")
    expect(result.api_result.message).not_to include("消えています")
  end

  it "does not register when the delete itself fails" do
    gateway.responses = [
      listed("existing-uid"), listed("existing-uid"),
      { "Api_Result" => "31", "Api_Result_Message" => "内容が更新されています" }
    ]

    result = register

    expect(gateway.calls.length).to eq(3)
    expect(registration).to be_nil
    expect(result.api_result.code).to eq("31")
  end

  # 外来追加で足した分は別の中途終了データとして残り、先頭を消すと次の分が見えるようになる。
  it "deletes the appended 中途終了データ too before registering again" do
    gateway.responses = [
      listed("first-uid"),
      listed("first-uid"), { "Api_Result" => "00" },
      listed("appended-uid"), { "Api_Result" => "00" },
      listed,
      { "Api_Result" => "00", "Medical_Uid" => "new-uid" }
    ]

    result = register

    deletes = gateway.calls.select { |c| c[:params]["class"] == "02" }
    expect(deletes.map { |c| c[:attributes]["Medical_Uid"] }).to eq(%w[first-uid appended-uid])
    expect(gateway.calls.last[:params]).to eq({ "class" => "01" })
    expect(result).to be_ok
  end

  # 日レセの画面で展開・再保存した分は Medical_Uid が無く API から消せない。その横に登録すると
  # 同じ受診が 2 つになるので送らない。
  it "does not register next to data re-saved on the 日レセ screen" do
    gateway.responses = [listed("")]

    result = register

    expect(registration).to be_nil
    expect(result).not_to be_ok
    expect(result.api_result.message).to include("日レセの画面で開かれた")
  end

  # 保険組合せ番号が不正でも日レセはエラーにせず、ゼロで登録して W02 を返す。
  it "fails when the 日レセ registered a different 保険組合せ than the one sent" do
    gateway.responses = [
      listed,
      { "Api_Result" => "00", "Api_Result_Message" => "登録処理終了",
        "Patient_Information" => { "HealthInsurance_Information" => { "Insurance_Combination_Number" => "0000" } } }
    ]

    result = register

    expect(result).not_to be_ok
    expect(result.api_result.code).to eq("insurance_mismatch")
    expect(result.api_result.message).to include("送信 0001")
  end

  it "accepts the 保険組合せ echoed back with different zero padding" do
    gateway.responses = [
      listed,
      { "Api_Result" => "00",
        "Patient_Information" => { "HealthInsurance_Information" => { "Insurance_Combination_Number" => "1" } } }
    ]

    expect(register).to be_ok
  end

  it "sends the 診療時刻 so the 日レセ can apply 時間外 加算" do
    api.register(classes, patient_id: "00001", perform_date: date, perform_time: "19:45",
                          department_code: "01", physician_code: "10001", coverage_set_key: "0001")

    expect(registration[:attributes]["Perform_Time"]).to eq("19:45:00")
  end

  it "omits Perform_Time when the chart has no 診察開始時刻" do
    register

    expect(registration[:attributes]).not_to have_key("Perform_Time")
  end

  # 別の診療科のデータを消すと、他科の中途終了データを壊す。
  it "leaves an existing 中途終了データ from another 診療科 alone" do
    gateway.responses = [
      { "Api_Result" => "00",
        "Tmedical_List_Information" => [
          { "Patient_Information" => { "Patient_ID" => "00001" },
            "Department_Code" => "02", "Medical_Uid" => "other-department" }
        ] }
    ]

    expect(register).to be_ok
    expect(gateway.calls.none? { |c| c[:params]["class"] == "02" }).to be(true)
  end

  # カルテの患者番号はゼロ埋めなし("2")、日レセは 1009 の連番桁数でゼロ埋めした形
  # ("00002")で返す。そのまま比べると自分が送ったデータを見つけられない。
  it "matches the 中途終了データ although the 日レセ zero-pads the 患者番号" do
    gateway.responses = [
      { "Api_Result" => "00",
        "Tmedical_List_Information" => [
          { "Patient_Information" => { "Patient_ID" => "00002" },
            "Department_Code" => "01", "Medical_Uid" => "padded-uid" }
        ] }
    ]

    uid = api.find_entry(patient_id: "2", perform_date: date, department_code: "01")&.uid

    expect(uid).to eq("padded-uid")
  end

  describe "40 剤を超える送信" do
    let(:many) { Array.new(45) { |i| { "Medical_Class" => "600", "Medical_Class_Name" => "剤#{i}" } } }

    def register_many
      api.register(many, patient_id: "00001", perform_date: date, department_code: "01",
                         physician_code: "10001", coverage_set_key: "0001")
    end

    it "registers the first 40 with class=01 and appends the rest with class=04" do
      register_many

      expect(gateway.calls.map { |c| c[:params]["class"] }).to eq([nil, "01", "04"])
      expect(gateway.calls[1][:attributes]["Diagnosis_Information"]["Medical_Information"].length).to eq(40)
      expect(gateway.calls[2][:attributes]["Diagnosis_Information"]["Medical_Information"].length).to eq(5)
      expect(gateway.calls[2][:attributes]["Request_Number"]).to eq("04")
    end

    it "says how far the registration got when an append fails" do
      gateway.responses = [listed, { "Api_Result" => "00" }, { "Api_Result" => "41", "Api_Result_Message" => "ドクターコードが違います" }]

      result = register_many

      expect(result).not_to be_ok
      expect(result.api_result.message).to include("41 剤目以降")
      expect(result.api_result.message).to include("40 剤までは登録済み")
    end
  end

  describe "#entries" do
    it "lists every 中途終了データ of the day without naming a patient" do
      gateway.responses = [{ "Api_Result" => "00", "Tmedical_List_Information" => [
        { "Patient_Information" => { "Patient_ID" => "00001" }, "Department_Code" => "01", "Medical_Uid" => "u" },
        { "Patient_Information" => { "Patient_ID" => "00002" }, "Department_Code" => "02", "Medical_Uid" => "" }
      ] }]

      entries = api.entries(perform_date: date)

      expect(entries.map(&:patient_id)).to eq(%w[00001 00002])
      expect(entries.map(&:controllable?)).to eq([true, false])
      expect(gateway.calls.last[:attributes]).to eq("Perform_Date" => date)
    end

    it "is empty when the 日レセ has nothing for the day" do
      gateway.responses = [{ "Api_Result" => "13", "Api_Result_Message" => "対象がありません" }]

      expect(api.entries(perform_date: date)).to eq([])
    end
  end

  describe "#find_entry" do
    def entry(row)
      gateway.responses = [{ "Api_Result" => "00", "Tmedical_List_Information" => [row.merge(
        "Patient_Information" => { "Patient_ID" => "00001" }, "Department_Code" => "01"
      )] }]
      api.find_entry(patient_id: "00001", perform_date: date, department_code: "01")
    end

    it "is controllable when the data was registered by the API and is not opened" do
      expect(entry("Medical_Uid" => "u")).to be_controllable
    end

    it "is not controllable while the 日レセ has it opened on screen" do
      expect(entry("Medical_Uid" => "u", "Medical_Mode" => "1")).not_to be_controllable
    end

    it "is not controllable when the 日レセ screen re-saved it (the Medical_Uid is gone)" do
      found = entry("Medical_Uid" => "")

      expect(found).not_to be_nil
      expect(found).not_to be_controllable
    end
  end

  it "sends 外来 and lets the 日レセ price the 診察料" do
    register

    attributes = registration[:attributes]
    expect(attributes["InOut"]).to eq("")
    expect(attributes["Medical_Fee_Auto"]).to eq("Yes")
    expect(attributes["Diagnosis_Information"]["Department_Code"]).to eq("01")
    expect(attributes["Diagnosis_Information"]["HealthInsurance_Information"])
      .to eq({ "Insurance_Combination_Number" => "0001" })
  end

  describe "#cancel" do
    it "deletes with class=02 and includes the 診療科 the 日レセ insists on" do
      gateway.responses = [
        { "Api_Result" => "00",
          "Tmedical_List_Information" => [
            { "Patient_Information" => { "Patient_ID" => "00001" },
              "Department_Code" => "01", "Medical_Uid" => "uid-1" }
          ] },
        { "Api_Result" => "00" }
      ]

      result = api.cancel(patient_id: "00001", perform_date: date, department_code: "01")

      delete = gateway.calls.find { |c| c[:params]["class"] == "02" }
      expect(delete[:attributes]["Medical_Uid"]).to eq("uid-1")
      expect(delete[:attributes]["Diagnosis_Information"]).to eq({ "Department_Code" => "01" })
      expect(gateway.calls.last[:path]).to eq("/api01rv2/tmedicalgetv2")
      expect(result).to be_ok
    end

    it "deletes the 中途終了データ appended with class=04 as well" do
      gateway.responses = [
        listed("first-uid"), { "Api_Result" => "00" },
        listed("appended-uid"), { "Api_Result" => "00" },
        listed
      ]

      result = api.cancel(patient_id: "00001", perform_date: date, department_code: "01")

      deletes = gateway.calls.select { |c| c[:params]["class"] == "02" }
      expect(deletes.map { |c| c[:attributes]["Medical_Uid"] }).to eq(%w[first-uid appended-uid])
      expect(result).to be_ok
    end

    it "says only part is gone when deleting an appended 中途終了データ fails" do
      gateway.responses = [
        listed("first-uid"), { "Api_Result" => "00" },
        listed("appended-uid"), { "Api_Result" => "31", "Api_Result_Message" => "内容が更新されています" }
      ]

      result = api.cancel(patient_id: "00001", perform_date: date, department_code: "01")

      expect(result).not_to be_ok
      expect(result.api_result.code).to eq("31")
      expect(result.api_result.message).to include("一部だけ消えています")
    end

    it "says only part is gone when the rest was re-saved on the 日レセ screen" do
      gateway.responses = [listed("first-uid"), { "Api_Result" => "00" }, listed(nil)]

      result = api.cancel(patient_id: "00001", perform_date: date, department_code: "01")

      expect(gateway.calls.count { |c| c[:params]["class"] == "02" }).to eq(1)
      expect(result).not_to be_ok
      expect(result.api_result.message).to include("日レセの画面で開かれた分")
    end

    it "does nothing when the 日レセ has no 中途終了データ for the day" do
      gateway.responses = [{ "Api_Result" => "00", "Tmedical_List_Information" => [] }]

      expect(api.cancel(patient_id: "00001", perform_date: date, department_code: "01")).to be_nil
      expect(gateway.calls.length).to eq(1)
    end
  end

  # 入院の中途終了データは外来とは別に並ぶ。同じ日の 2 度目の登録が弾かれずに重なるので、
  # 外来と同じく先に消し切ってから登録する。
  describe "入院" do
    def register_inpatient(list = classes)
      api.register(list, patient_id: "00001", perform_date: date, department_code: "01",
                         physician_code: "10001", coverage_set_key: "0001",
                         medical_fee_auto: false, admitted_on: "2026-09-01")
    end

    it "registers with InOut=I and the 入院日, without the 診察料 auto fee" do
      gateway.responses = [listed, { "Api_Result" => "00", "Medical_Uid" => "new-uid" }]

      register_inpatient

      expect(gateway.calls.first[:attributes]).to include("InOut" => "1")
      expect(registration[:attributes]).to include("InOut" => "I", "Admission_Date" => "2026-09-01",
                                                   "Medical_Fee_Auto" => "No")
    end

    it "deletes the day's 入院 data before registering again" do
      gateway.responses = [listed("old-uid"), listed("old-uid"), { "Api_Result" => "00" }, listed,
                           { "Api_Result" => "00", "Medical_Uid" => "new-uid" }]

      register_inpatient

      delete = gateway.calls.find { |c| c[:params]["class"] == "02" }
      expect(delete[:attributes]).to include("InOut" => "I", "Medical_Uid" => "old-uid")
      expect(gateway.calls.select { |c| c[:path] == described_class::LIST_PATH }
                          .map { |c| c[:attributes]["InOut"] }.uniq).to eq(["1"])
    end

    # 外来追加(class=04)は入院に使えない。
    it "sends what exceeds 40 剤 as another 登録 instead of 外来追加" do
      gateway.responses = [listed]

      register_inpatient(Array.new(41) { { "Medical_Class" => "600" } })

      expect(gateway.calls.filter_map { |c| c[:params]["class"] }).to eq(%w[01 01])
    end

    it "cancels the 入院 data only" do
      gateway.responses = [listed("old-uid"), { "Api_Result" => "00" }, listed]

      api.cancel(patient_id: "00001", perform_date: date, department_code: "01", inpatient: true)

      expect(gateway.calls.map { |c| c[:attributes]["InOut"] }).to eq(%w[1 I 1])
    end
  end

  it "does not ask for 入院 data on an 外来 visit" do
    gateway.responses = [listed]

    register

    expect(gateway.calls.first[:attributes]).not_to have_key("InOut")
    expect(registration[:attributes]).to include("InOut" => "")
    expect(registration[:attributes]).not_to have_key("Admission_Date")
  end
end

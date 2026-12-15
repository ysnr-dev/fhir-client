require "rails_helper"

RSpec.describe Integrations::Orca::Adapter do

  let(:config) do
    ExternalSystemConnection::EffectiveConfig.new(
      system_key: "receipt_computer", system_type: "orca", enabled: true,
      base_url: "http://orca.example:8000", username: "ormaster", password: "secret",
      options: { "api_prefix" => "/api" }
    )
  end

  subject(:adapter) { described_class.new(config) }

  def stub_post(body)
    stub_request(:post, %r{http://orca\.example:8000/api/.*})
      .to_return(status: 200, body: body, headers: { "Content-Type" => "application/xml" })
  end

  def xml(**fields)
    inner = fields.map { |k, v| %(<#{k} type="string">#{v}</#{k}>) }.join
    %(<xmlio2><res type="record">#{inner}</res></xmlio2>)
  end

  def stub_path(path, body)
    stub_request(:post, %r{http://orca\.example:8000/api#{Regexp.escape(path)}})
      .to_return(status: 200, body: body, headers: { "Content-Type" => "application/xml" })
  end

  # 中途終了データ一覧(tmedicalgetv2)の 1 行。
  def tmedical_xml(uid:, mode: "", mode2: "")
    %(<xmlio2><res type="record"><Api_Result type="string">00</Api_Result>
      <Tmedical_List_Information type="array"><Tmedical_List_Information_child type="record">
        <Patient_Information type="record"><Patient_ID type="string">00001</Patient_ID></Patient_Information>
        <Department_Code type="string">01</Department_Code>
        <Medical_Uid type="string">#{uid}</Medical_Uid>
        <Medical_Mode type="string">#{mode}</Medical_Mode>
        <Medical_Mode2 type="string">#{mode2}</Medical_Mode2>
      </Tmedical_List_Information_child></Tmedical_List_Information></res></xmlio2>)
  end

  # 受付一覧(acceptlstv2)。会計済みの患者を並べる。
  def acceptlst_xml(*patient_ids)
    rows = patient_ids.map do |id|
      %(<Acceptlst_Information_child type="record"><Patient_ID type="string">#{id}</Patient_ID>
        <Department_Code type="string">01</Department_Code></Acceptlst_Information_child>)
    end.join
    %(<xmlio2><res type="record"><Api_Result type="string">00</Api_Result>
      <Acceptlst_Information type="array">#{rows}</Acceptlst_Information></res></xmlio2>)
  end

  def claim(items)
    Integrations::ReceiptComputer::Records::BillingClaim.new(patient_number: "00001", date: "2026-09-20", department_code: "01",
                     physician_code: "10001", coverage_set_key: "0001", items: items)
  end

  def item(category)
    Integrations::ReceiptComputer::Records::BillingItem.new(category: category, name: "検査",
                    lines: [Integrations::ReceiptComputer::Records::BillingLine.new(code: "160008010", name: "末梢血液一般", quantity: "1")])
  end

  describe "#send_billing" do
    it "reports success as a neutral result" do
      stub_post(xml(Api_Result: "00", Api_Result_Message: "処理終了"))

      result = adapter.send_billing(claim([item(:lab)]))

      expect(result.outcome).to eq(:succeeded)
      expect(result.code).to eq("00")
    end

    # 送った内容の控えが同じ登録かを後で確かめるのに、最初の登録の Medical_Uid を返す。
    it "returns the Medical_Uid of the registration as the registration key" do
      stub_post(xml(Api_Result: "00", Medical_Uid: "uid-9"))

      expect(adapter.send_billing(claim([item(:lab)])).registration_key).to eq("uid-9")
    end

    # レセコンが受理していても、送れなかった項目があれば「そのまま成功」とは言わない。
    it "falls back to a warning when a 剤 could not be mapped" do
      stub_post(xml(Api_Result: "00"))

      result = adapter.send_billing(claim([item(:lab), item(:nursing)]))

      expect(result.outcome).to eq(:warning)
      expect(result.skipped.first[:reason]).to include("診療種別区分")
    end

    # 日レセが黙って落とした明細(M01)は「送れなかった項目」として並べ、成功とは言わない。
    it "lists lines the 日レセ dropped (M01) next to the ones the chart could not send" do
      stub_post(%(<xmlio2><res type="record"><Api_Result type="string">00</Api_Result>
        <Medical_Message_Information type="record"><Medical_Warning_Info type="array">
          <Medical_Warning_Info_child type="record">
            <Medical_Warning type="string">M01</Medical_Warning>
            <Medical_Warning_Message type="string">点数マスタに登録がありません。</Medical_Warning_Message>
            <Medical_Warning_Item_Position type="string">01</Medical_Warning_Item_Position>
            <Medical_Warning_Code type="string">160008010</Medical_Warning_Code>
          </Medical_Warning_Info_child></Medical_Warning_Info></Medical_Message_Information></res></xmlio2>))

      result = adapter.send_billing(claim([item(:lab)]))

      expect(result.outcome).to eq(:warning)
      expect(result.warnings).to be_empty
      expect(result.skipped.first).to include(kind: "医事会計", name: "160008010")
      expect(result.skipped.first[:reason]).to include("取り込まれませんでした")
    end

    # 保険組合せがゼロで登録された(W02)のは登録済みでも失敗として扱う。
    it "fails on W02 and puts the warning text first" do
      stub_post(%(<xmlio2><res type="record"><Api_Result type="string">00</Api_Result>
        <Api_Result_Message type="string">登録処理終了</Api_Result_Message>
        <Medical_Message_Information type="record"><Medical_Warning_Info type="array">
          <Medical_Warning_Info_child type="record">
            <Medical_Warning type="string">W02</Medical_Warning>
            <Medical_Warning_Message type="string">保険組合せをゼロで登録しました</Medical_Warning_Message>
          </Medical_Warning_Info_child></Medical_Warning_Info></Medical_Message_Information></res></xmlio2>))

      result = adapter.send_billing(claim([item(:lab)]))

      expect(result.outcome).to eq(:failed)
      expect(result.message).to start_with("保険組合せをゼロで登録しました")
    end

    # 電文が空になるなら日レセを叩かない。空の Medical_Information はエラーになる。
    it "refuses to send when nothing maps, without calling the レセコン" do
      result = adapter.send_billing(claim([item(:nursing)]))

      expect(result.outcome).to eq(:failed)
      expect(result.code).to eq("no_items")
      expect(WebMock).not_to have_requested(:post, %r{orca\.example})
    end
  end

  describe "#billing_status" do
    def status = adapter.billing_status(patient_number: "00001", date: "2026-09-20", department_code: "01")

    it "is :none when the 日レセ has nothing for the day" do
      stub_path("/api01rv2/acceptlstv2", acceptlst_xml)
      stub_path("/api01rv2/tmedicalgetv2", xml(Api_Result: "00"))

      expect(status.state).to eq(:none)
      expect(status).not_to be_locked
    end

    it "is :sent when the chart's data is there untouched" do
      stub_path("/api01rv2/acceptlstv2", acceptlst_xml)
      stub_path("/api01rv2/tmedicalgetv2", tmedical_xml(uid: "uid-1"))

      expect(status.state).to eq(:sent)
      expect(status.registration_key).to eq("uid-1")
      expect(status).to be_sent
    end

    it "is :opened while the 医事課 has it open on the 日レセ screen" do
      stub_path("/api01rv2/acceptlstv2", acceptlst_xml)
      stub_path("/api01rv2/tmedicalgetv2", tmedical_xml(uid: "uid-1", mode: "1"))

      expect(status.state).to eq(:opened)
      expect(status.message).to include("展開")
      expect(status).to be_locked
    end

    it "is :opened when the 日レセ screen re-saved it and the Medical_Uid is gone" do
      stub_path("/api01rv2/acceptlstv2", acceptlst_xml)
      stub_path("/api01rv2/tmedicalgetv2", tmedical_xml(uid: ""))

      expect(status.state).to eq(:opened)
    end

    # 入院の診療行為は受付を通らないので、受付一覧(会計済み)は引かない。
    it "looks only at the 入院 中途終了データ for an 入院 day" do
      list = stub_path("/api01rv2/tmedicalgetv2", tmedical_xml(uid: "uid-1"))

      status = adapter.billing_status(patient_number: "00001", date: "2026-09-20", department_code: "01",
                                      inpatient: true)

      expect(status.state).to eq(:sent)
      expect(list.with { |request| request.body.include?(%(<InOut type="string">1</InOut>)) }).to have_been_requested
    end

    # 会計済みでも中途終了データが残っていれば、その登録キーを返す(送ったときの控えと同じ登録かを確かめるため)。
    it "is :settled once the 会計 is done, with the 会計結果 and the registration key" do
      stub_path("/api01rv2/acceptlstv2", acceptlst_xml("00001"))
      stub_path("/api01rv2/tmedicalgetv2", tmedical_xml(uid: "uid-1"))
      stub_path("/api01rv2/incomeinfv2", %(<xmlio2><res type="record"><Api_Result type="string">0000</Api_Result>
        <Income_Information type="array"><Income_Information_child type="record">
          <Perform_Date type="string">2026-09-20</Perform_Date><InOut type="string">2</InOut>
          <Invoice_Number type="string">0000053</Invoice_Number><Department_Code type="string">01</Department_Code>
          <Cd_Information type="record"><Ac_Money type="string">1230</Ac_Money><Ic_Money type="string">1230</Ic_Money></Cd_Information>
          <Ac_Point_Information type="record"><Ac_Ttl_Point type="string">410</Ac_Ttl_Point></Ac_Point_Information>
        </Income_Information_child></Income_Information></res></xmlio2>))

      expect(status.state).to eq(:settled)
      expect(status.message).to include("会計済み")
      expect(status.settlements.first).to have_attributes(charge: 1230, paid: 1230, unpaid: 0, points: 410)
      expect(status.registration_key).to eq("uid-1")
    end

    it "lists the state of every 受診 of a day with one call each to 受付一覧 and 中途終了データ一覧" do
      stub_path("/api01rv2/acceptlstv2", acceptlst_xml("00003"))
      stub_path("/api01rv2/tmedicalgetv2", %(<xmlio2><res type="record"><Api_Result type="string">00</Api_Result>
        <Tmedical_List_Information type="array">
          <Tmedical_List_Information_child type="record">
            <Patient_Information type="record"><Patient_ID type="string">00001</Patient_ID></Patient_Information>
            <Department_Code type="string">01</Department_Code><Medical_Uid type="string">u-1</Medical_Uid>
          </Tmedical_List_Information_child>
          <Tmedical_List_Information_child type="record">
            <Patient_Information type="record"><Patient_ID type="string">00002</Patient_ID></Patient_Information>
            <Department_Code type="string">02</Department_Code><Medical_Uid type="string">u-2</Medical_Uid>
            <Medical_Mode type="string">1</Medical_Mode>
          </Tmedical_List_Information_child>
        </Tmedical_List_Information></res></xmlio2>))

      rows = adapter.reception_states(date: "2026-09-20")

      expect(rows.map { |r| [r.patient_number, r.department_code, r.state] })
        .to eq([%w[00003 01 settled], %w[00001 01 sent], %w[00002 02 opened]].map { |n, d, st| [n, d, st.to_sym] })
      expect(WebMock).to have_requested(:post, %r{tmedicalgetv2}).with { |req| !req.body.include?("Patient_ID") }.once
    end

    it "ignores other patients in the 会計済み list" do
      stub_path("/api01rv2/acceptlstv2", acceptlst_xml("00002"))
      stub_path("/api01rv2/tmedicalgetv2", xml(Api_Result: "00"))

      expect(status.state).to eq(:none)
    end
  end

  describe "例外の読み替え" do
    it "turns a connection failure into Unreachable" do
      stub_request(:post, %r{orca\.example}).to_timeout

      expect { adapter.send_billing(claim([item(:lab)])) }
        .to raise_error(Integrations::ReceiptComputer::Unreachable)
    end

    it "turns a non-XML reply into Rejected" do
      stub_request(:post, %r{orca\.example}).to_return(status: 200, body: "<html>login</html>")

      expect { adapter.send_billing(claim([item(:lab)])) }
        .to raise_error(Integrations::ReceiptComputer::Rejected)
    end
  end

  describe "#send_diagnoses" do
    it "names the 病名 and the reason when the 日レセ rejects one" do
      stub_post(%(<xmlio2><res type="record"><Api_Result type="string">E42</Api_Result>
        <Api_Result_Message type="string">登録出来ない病名が存在します。</Api_Result_Message>
        <Disease_Message_Information type="array"><Disease_Message_Information_child type="record">
          <Disease_Result type="string">E31</Disease_Result>
          <Disease_Result_Message type="string">同名の病名が存在します</Disease_Result_Message>
          <Disease_Warning_Info type="record"><Disease_Warning_Name type="string">感冒</Disease_Warning_Name></Disease_Warning_Info>
        </Disease_Message_Information_child></Disease_Message_Information></res></xmlio2>))
      diagnosis = Integrations::ReceiptComputer::Records::Diagnosis.new(name: "感冒", codes: %w[4609008], modifier_codes: {},
                                                                        start_date: "2026-09-04")

      result = adapter.send_diagnoses(patient_number: "00001", date: "2026-09-20", department_code: "01",
                                      coverage_set_key: "0001", diagnoses: [diagnosis])

      expect(result.outcome).to eq(:failed)
      expect(result.message).to eq("登録出来ない病名が存在します。 感冒: 同名の病名が存在します")
    end

    # E40 は「廃止・移行先のある病名が混ざっている」。登録はされるので警告扱い。
    it "treats E40 as a warning rather than a failure" do
      stub_post(xml(Api_Result: "E40", Api_Result_Message: "廃止病名があります"))

      diagnosis = Integrations::ReceiptComputer::Records::Diagnosis.new(name: "感冒", codes: %w[4609008], modifier_codes: {})
      result = adapter.send_diagnoses(patient_number: "00001", date: "2026-09-20",
                                      department_code: "01", coverage_set_key: "0001",
                                      diagnoses: [diagnosis])

      expect(result.outcome).to eq(:warning)
    end

    it "does not call the レセコン when no 病名 has a code" do
      diagnosis = Integrations::ReceiptComputer::Records::Diagnosis.new(name: "手書き病名", codes: [], modifier_codes: {})

      result = adapter.send_diagnoses(patient_number: "00001", date: "2026-09-20",
                                      department_code: "01", coverage_set_key: nil,
                                      diagnoses: [diagnosis])

      expect(result).to be_nil
      expect(WebMock).not_to have_requested(:post, %r{orca\.example})
    end
  end

  describe "#recorded_diagnoses" do
    it "reads the 病名 the 日レセ has, keyed like the chart's 病名" do
      stub_path("/api01rv2/diseasegetv2", %(<xmlio2><res type="record"><Api_Result type="string">00</Api_Result>
        <Information_Overflow type="string">False</Information_Overflow>
        <Disease_Information type="array"><Disease_Information_child type="record">
          <Department_Code type="string">01</Department_Code>
          <Insurance_Combination_Number type="string">0001</Insurance_Combination_Number>
          <Disease_Name type="string">急性上気道炎の疑い</Disease_Name>
          <Disease_Single type="array">
            <Disease_Single_child type="record"><Disease_Single_Code type="string">4659007</Disease_Single_Code></Disease_Single_child>
            <Disease_Single_child type="record"><Disease_Single_Code type="string">ZZZ8002</Disease_Single_Code></Disease_Single_child>
          </Disease_Single>
          <Disease_Category type="string">PD</Disease_Category>
          <Disease_StartDate type="string">2026-12-03</Disease_StartDate>
          <Disease_OutCome type="string">F</Disease_OutCome>
        </Disease_Information_child></Disease_Information></res></xmlio2>))
      chart = Integrations::ReceiptComputer::Records::Diagnosis.new(
        name: "急性上気道炎の疑い", codes: %w[4659007], modifier_codes: { postfix: %w[8002] }, start_date: "2026-12-03"
      )

      records, overflow = adapter.recorded_diagnoses(patient_number: "00002")

      expect(overflow).to be(false)
      expect(records.first.to_h.except(:source)).to eq(
        key: adapter.diagnosis_key(chart), name: "急性上気道炎の疑い", start_date: "2026-12-03", end_date: nil,
        outcome: :resolved, main: true, department_code: "01"
      )
    end

    it "reads 対象病名がありません (21) as no 病名" do
      stub_path("/api01rv2/diseasegetv2", xml(Api_Result: "21", Api_Result_Message: "対象病名がありません"))

      expect(adapter.recorded_diagnoses(patient_number: "00002")).to eq([[], false])
    end
  end

  describe "#write_diagnoses" do
    def recorded(department:, insurance:)
      Integrations::ReceiptComputer::Records::RecordedDiagnosis.new(
        key: "k", source: { "Department_Code" => department, "Insurance_Combination_Number" => insurance,
                            "Disease_Single" => [{ "Disease_Single_Code" => "8830417" }],
                            "Disease_StartDate" => "2026-12-01" }
      )
    end

    let(:diagnosis) do
      Integrations::ReceiptComputer::Records::Diagnosis.new(name: "感冒", codes: %w[4609008], modifier_codes: {},
                                                            start_date: "2026-12-01", main: true)
    end

    # 登録済みの病名は、その病名の保険組合せ・診療科のまま直す(選んだ保険で上書きしない)。
    it "keeps the recorded 保険組合せ and 診療科, and sends one 電文 per 診療科" do
      stub_path("/orca22/diseasev2", xml(Api_Result: "000", Api_Result_Message: "処理実施終了"))

      result = adapter.write_diagnoses(patient_number: "00002", date: "2026-12-12", coverage_set_key: "0001",
                                       updates: [[diagnosis, recorded(department: "02", insurance: "0003")],
                                                 [diagnosis, nil]],
                                       deletions: [recorded(department: "02", insurance: "0003")])

      expect(result.outcome).to eq(:succeeded)
      expect(WebMock).to have_requested(:post, %r{/orca22/diseasev2}).twice
      expect(WebMock).to(have_requested(:post, %r{/orca22/diseasev2}).with do |req|
        req.body.include?("<Department_Code type=\"string\">02</Department_Code>") &&
          req.body.include?("0003") && req.body.include?(">O<") && !req.body.include?("0001")
      end)
      expect(WebMock).to(have_requested(:post, %r{/orca22/diseasev2}).with do |req|
        !req.body.include?("Department_Code") && req.body.include?("0001") && req.body.include?(">PD<")
      end)
    end

    it "does not call the レセコン when there is nothing to write" do
      expect(adapter.write_diagnoses(patient_number: "00002", date: "2026-12-12", coverage_set_key: nil,
                                     updates: [], deletions: [])).to be_nil
      expect(WebMock).not_to have_requested(:post, %r{orca\.example})
    end
  end

  describe "#fetch_patient" do
    # 保険組合せが無い患者。ここで見たいのは患者基本情報だけ。
    def stub_patient(home_address)
      stub_request(:get, %r{http://orca\.example:8000/api/api01rv2/patientgetv2})
        .to_return(status: 200, headers: { "Content-Type" => "application/xml" }, body: <<~XML)
          <xmlio2><patientinfores type="record">
            <Api_Result type="string">00</Api_Result>
            <Patient_Information type="record">
              <Patient_ID type="string">00021</Patient_ID>
              <WholeName type="string">連携　花子</WholeName>
              <WholeName_inKana type="string">レンケイ　ハナコ</WholeName_inKana>
              <BirthDate type="string">1985-03-03</BirthDate>
              <Sex type="string">2</Sex>
              #{home_address}
            </Patient_Information>
          </patientinfores></xmlio2>
        XML
      stub_request(:post, %r{http://orca\.example:8000/api/api01rv2/patientlst6v2})
        .to_return(status: 200, headers: { "Content-Type" => "application/xml" },
                   body: xml(Api_Result: "E20", Api_Result_Message: "対象となる保険組合せが存在しません"))
    end

    # 日レセは項目定義では record の PhoneNumber1 を、実際には文字列で返す。
    it "reads a phone number that comes back as a plain string" do
      stub_patient(<<~XML)
        <Home_Address_Information type="record">
          <Address_ZipCode type="string">1130033</Address_ZipCode>
          <WholeAddress1 type="string">東京都文京区本郷</WholeAddress1>
          <WholeAddress2 type="string">１−２−３</WholeAddress2>
          <PhoneNumber1 type="string">03-1234-5678</PhoneNumber1>
        </Home_Address_Information>
      XML

      patient = adapter.fetch_patient("00021").patient

      expect(patient.family).to eq("連携")
      expect(patient.given).to eq("花子")
      expect(patient.address).to eq("東京都文京区本郷１−２−３")
      expect(patient.phone).to eq("03-1234-5678")
    end

    it "reads a phone number nested under Number" do
      stub_patient(<<~XML)
        <Home_Address_Information type="record">
          <PhoneNumber1 type="record"><Number type="string">03-9999-0000</Number></PhoneNumber1>
        </Home_Address_Information>
      XML

      expect(adapter.fetch_patient("00021").patient.phone).to eq("03-9999-0000")
    end

    it "leaves the phone empty when the patient has no address block" do
      stub_patient("")

      expect(adapter.fetch_patient("00021").patient.phone).to be_nil
    end
  end
end

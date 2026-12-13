require "rails_helper"

RSpec.describe Integrations::Orca::PatientApi do
  # 送った電文と返す応答を覚えるだけの日レセ。
  let(:gateway) do
    Class.new do
      attr_reader :calls
      attr_accessor :responses

      def initialize
        @calls = []
        @responses = []
      end

      def post(path, root, attributes, params: {}, accepted_codes: [])
        @calls << { path: path, root: root, attributes: attributes, params: params }
        body = @responses.shift || { "Api_Result" => "00" }
        Integrations::Orca::Gateway::Result.new(
          api_result: Integrations::Orca::ApiResult.from(body, accepted_codes: accepted_codes), body: body,
          request_xml: "<xml/>", response_body: "<xml/>"
        )
      end
    end.new
  end

  subject(:api) { described_class.new(gateway) }

  def record(**overrides)
    Integrations::ReceiptComputer::Records::PatientRecord.new(
      { family: "採番", given: "検証", family_kana: "サイバン", given_kana: "ケンショウ",
        birth_date: "1975-06-06", gender: "female", postal_code: "113-0021",
        address: "東京都文京区本駒込", phone: "03-0000-0000" }.merge(overrides)
    )
  end

  def patient_info(number)
    { "Patient_ID" => number, "WholeName" => "採番　検証", "WholeName_inKana" => "サイバン　ケンショウ",
      "BirthDate" => "1975-06-06", "Sex" => "2" }
  end

  describe "#register" do
    it "lets the 日レセ number the patient and sends the name with a 全角 space" do
      gateway.responses = [{ "Api_Result" => "00", "Patient_Information" => patient_info("00022") }]

      registered = api.register(record)

      call = gateway.calls.first
      expect(call[:path]).to eq("/orca12/patientmodv2")
      expect(call[:params]).to eq({ "class" => "01" })
      expect(call[:attributes]).to include("Patient_ID" => "*", "WholeName" => "採番　検証",
                                           "WholeName_inKana" => "サイバン　ケンショウ", "Sex" => "2")
      expect(call[:attributes]["Home_Address_Information"])
        .to eq({ "Address_ZipCode" => "1130021", "WholeAddress1" => "東京都文京区本駒込", "PhoneNumber1" => "03-0000-0000" })
      expect(registered.number).to eq("00022")
      expect(registered.gender).to eq("female")
    end

    # 同一患者の警告(K0)でも登録はされている。
    it "accepts the 同一患者 warning because the patient is registered anyway" do
      gateway.responses = [{ "Api_Result" => "K0", "Patient_Information" => patient_info("00023") }]

      expect(api.register(record).number).to eq("00023")
    end

    it "refuses a patient whose 性別 the 日レセ cannot hold" do
      expect { api.register(record(gender: "unknown")) }.to raise_error(Integrations::ReceiptComputer::Rejected)
      expect(gateway.calls).to be_empty
    end
  end

  describe "#search" do
    it "searches by カナ氏名, 生年月日 and 性別" do
      gateway.responses = [{ "Api_Result" => "00", "Patient_Information" => [patient_info("00022"), patient_info("00023")] }]

      found = api.search(record)

      expect(gateway.calls.first[:attributes]).to eq({ "WholeName" => "サイバン　ケンショウ", "Birth_StartDate" => "1975-06-06",
                                                       "Birth_EndDate" => "1975-06-06", "Sex" => "2" })
      expect(found.map(&:number)).to eq(%w[00022 00023])
    end

    it "returns nothing when nobody matches" do
      gateway.responses = [{ "Api_Result" => "20", "Api_Result_Message" => "該当患者が存在しません。" }]

      expect(api.search(record)).to eq([])
    end
  end
end

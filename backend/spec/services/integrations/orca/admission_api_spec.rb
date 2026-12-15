require "rails_helper"

RSpec.describe Integrations::Orca::AdmissionApi do
  let(:gateway) do
    Class.new do
      attr_reader :calls
      attr_accessor :responses

      def initialize
        @calls = []
        @responses = []
      end

      def post(path, root, attributes, params: {})
        @calls << { path: path, root: root, attributes: attributes, params: params }
        response = @responses.size > 1 ? @responses.shift : @responses.first
        Integrations::Orca::Gateway::Result.new(
          api_result: Integrations::Orca::ApiResult.from(response), body: response,
          request_xml: "<xml/>", response_body: "<xml/>"
        )
      end
    end.new
  end

  subject(:api) { described_class.new(gateway) }

  describe "#account" do
    it "posts to hsacctmodv2 and takes the two-digit 00 in Api_Results as success" do
      gateway.responses = [{ "Api_Results" => [{ "Api_Result" => "00", "Api_Result_Message" => "処理終了" }] }]

      result = api.account({ "Request_Number" => "9" })

      expect(gateway.calls.first).to include(path: "/orca31/hsacctmodv2", root: "private_objects")
      expect(result.ok?).to be(true)
    end

    it "fails with the message of Api_Results" do
      gateway.responses = [{ "Api_Results" => [{ "Api_Result" => "0076", "Api_Result_Message" => "入院会計が存在しません" }] }]

      expect(api.account({ "Request_Number" => "2" }).api_result.message).to eq("入院会計が存在しません")
    end
  end

  describe "#modify" do
    it "reads the result from Api_Results, which hsptinfmodv2 returns instead of a top-level Api_Result" do
      gateway.responses = [{ "Api_Results" => [{ "Api_Result" => "0000", "Api_Result_Message" => "処理終了" }] }]

      result = api.modify({ "Request_Number" => "01" })

      expect(gateway.calls.first).to include(path: "/orca31/hsptinfmodv2", root: "private_objects")
      expect(result.ok?).to be(true)
      expect(result.api_result.message).to eq("処理終了")
    end

    it "fails with the first failing row" do
      gateway.responses = [{ "Api_Results" => [{ "Api_Result" => "0000" },
                                               { "Api_Result" => "0028", "Api_Result_Message" => "既に入院中です" }] }]

      result = api.modify({ "Request_Number" => "01" })

      expect(result.ok?).to be(false)
      expect(result.api_result).to have_attributes(code: "0028", message: "既に入院中です")
    end
  end

  describe "#stay" do
    it "returns the 入院歴 of that 入院日" do
      gateway.responses = [{ "Api_Result" => "00",
                             "Hospital_Stay_Infomation" => [{ "Admission_Date" => "2026-12-10",
                                                              "Discharge_Date" => "9999-12-31" }] }]

      stay = api.stay(patient_id: "2", admitted_on: "2026-12-10")

      expect(gateway.calls.first).to include(path: "/api01rv2/hsptinfv2",
                                             attributes: { "Patient_ID" => "2", "Admission_Date" => "2026-12-10" })
      expect(stay["Discharge_Date"]).to eq("9999-12-31")
    end

    it "returns nil when there is no 入院 on that date" do
      gateway.responses = [{ "Api_Result" => "04", "Api_Result_Message" => "指定された入院日の入院情報が存在しません" }]

      expect(api.stay(patient_id: "2", admitted_on: "2026-12-10")).to be_nil
    end

    it "returns nil when the patient has no 入院歴" do
      gateway.responses = [{ "Api_Result" => "00" }]

      expect(api.stay(patient_id: "2", admitted_on: "2026-12-10")).to be_nil
    end

    it "raises for other failures" do
      gateway.responses = [{ "Api_Result" => "02", "Api_Result_Message" => "患者番号の設定に誤りがあります" }]

      expect { api.stay(patient_id: "x", admitted_on: "2026-12-10") }
        .to raise_error(Integrations::Orca::Gateway::InvalidResponse, /患者番号/)
    end
  end

  describe "#stays_on" do
    it "searches the 入院中 and the 退院済み of that day, and treats E0106 as none" do
      gateway.responses = [
        { "Api_Result" => "00000", "Count" => "1", "Result" => [{ "Patient_ID" => "00002" }] },
        { "Api_Result" => "E0106", "Api_Result_Message" => "該当なし" }
      ]

      rows = api.stays_on("2026-12-14")

      expect(rows).to eq([{ "Patient_ID" => "00002" }])
      expect(gateway.calls.map { |c| c[:path] }.uniq).to eq(["/orca36/hsfindv3"])
      expect(gateway.calls.map { |c| c[:root] }.uniq).to eq(["hsfindv3req"])
      expect(gateway.calls.map { |c| c[:attributes]["Patient_Information"] }).to eq([
        { "Admission_Date" => { "Last" => "2026-12-14" }, "State" => "1" },
        { "Admission_Date" => { "Last" => "2026-12-14" }, "Discharge_Date" => { "First" => "2026-12-14" } }
      ])
    end
  end

  describe "#wards" do
    it "lists the 病棟 with their 病室" do
      gateway.responses = [{ "Api_Result" => "00",
                             "Ward_Configuration" => [{ "Ward_Number" => { "Data" => "01" },
                                                        "Ward_Name" => { "Data" => "東３階病棟" },
                                                        "Room_Number" => [{ "Data" => "301" }, { "Data" => "302" }] }] }]

      expect(api.wards(date: "2026-12-14")).to eq([{ number: "01", name: "東３階病棟", rooms: %w[301 302] }])
    end
  end
end

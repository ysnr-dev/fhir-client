require "rails_helper"

RSpec.describe Integrations::ReceiptComputer::CoverageImporter do
  let(:records) { Integrations::ReceiptComputer::Records }
  let(:system) { Integrations::ReceiptComputer::COVERAGE_IDENTIFIER_SYSTEM }

  # 検索は既存の Coverage を返し、transaction は送られた entry を記録する。
  let(:store) do
    Class.new do
      attr_accessor :existing
      attr_reader :searches, :transactions

      def initialize
        @existing = []
        @searches = []
        @transactions = []
      end

      def search(type, params, **)
        @searches << [type, params]
        existing
      end

      def transaction(entries)
        @transactions << entries
        {}
      end
    end.new
  end

  subject(:importer) { described_class.new(store: store) }

  def coverage(key:, kind: :insurance)
    records::CoverageRecord.new(external_key: key, kind: kind, type_code: "060", type_name: "国保",
                                insurer_number: "138057", insurer_name: "国保", relationship: "self",
                                period_start: "2026-04-01", copay_percent: 30)
  end

  def snapshot(*coverages)
    records::PatientSnapshot.new(patient: records::PatientRecord.new(number: "00002"),
                                 coverages: coverages, coverage_sets: [])
  end

  def existing(key, status: "active")
    { "resourceType" => "Coverage", "id" => "cov-#{key}", "status" => status,
      "identifier" => [{ "system" => system, "value" => "00002:#{key}" }] }
  end

  def import(*coverages) = importer.call(snapshot(*coverages), patient_fhir_id: "pat-1")

  it "writes every 保険 as a conditional update on its identifier, in one transaction" do
    counts = import(coverage(key: "ins-1"), coverage(key: "pub-1", kind: :public))

    expect(counts).to eq(imported: 2, cancelled: 0)
    expect(store.transactions.length).to eq(1)
    expect(store.transactions.first.map { |e| e["request"] }).to eq([
      { "method" => "PUT", "url" => "Coverage?identifier=#{CGI.escape("#{system}|00002:ins-1")}" },
      { "method" => "PUT", "url" => "Coverage?identifier=#{CGI.escape("#{system}|00002:pub-1")}" }
    ])
  end

  it "cancels the 保険 the レセコン no longer has, in the same transaction" do
    store.existing = [existing("ins-1"), existing("ins-old")]

    counts = import(coverage(key: "ins-1"))

    expect(counts).to eq(imported: 1, cancelled: 1)
    cancel = store.transactions.first.last
    expect(cancel["request"]).to eq("method" => "PUT", "url" => "Coverage/cov-ins-old")
    expect(cancel["resource"]["status"]).to eq("cancelled")
  end

  # 消す候補は上流で絞る(この連携の identifier を持ち、取消済みでないもの)。
  it "asks the 上流 only for live Coverage of this 連携" do
    import(coverage(key: "ins-1"))

    expect(store.searches).to eq([["Coverage", { "beneficiary" => "Patient/pat-1", "identifier" => "#{system}|",
                                                 "status:not" => "cancelled", "_count" => "100" }]])
  end

  # 資格確認の項目はカルテの持ち物。レセコンの内容で上書きしても消さない。
  it "keeps the 資格確認 extension the カルテ wrote on the 保険 it overwrites" do
    qualification = { "url" => described_class::QUALIFICATION_EXT_URL,
                      "extension" => [{ "url" => "cardClassification", "valueCode" => "01" }] }
    stale = { "url" => "http://example.test/other", "valueString" => "x" }
    store.existing = [existing("ins-1").merge("extension" => [stale, qualification]), existing("pub-1")]

    import(coverage(key: "ins-1"), coverage(key: "pub-1", kind: :public))

    written, untouched = store.transactions.first.map { |e| e["resource"] }
    expect(written["extension"]).to include(qualification)
    expect(written["extension"]).not_to include(stale)
    expect(Array(untouched["extension"]).map { |e| e["url"] }).not_to include(described_class::QUALIFICATION_EXT_URL)
  end

  # カルテで登録した保険は連携の identifier を持たない。取り消しの対象にしない。
  it "leaves the 保険 registered in the カルテ alone" do
    manual = { "resourceType" => "Coverage", "id" => "cov-manual", "status" => "active" }
    store.existing = [manual]

    expect(import(coverage(key: "ins-1"))).to eq(imported: 1, cancelled: 0)
    expect(store.transactions.first.map { |e| e["request"]["url"] }).not_to include("Coverage/cov-manual")
  end

  # 公費は公費負担者番号で画面のタブ(種類)を分ける。法別番号だけでは国と自治体を分けられない。
  it "tells 公費・医療費助成・医療扶助 apart by the 公費負担者番号" do
    Master::RegionalPublicExpense.create!(payer_number: "15136011", valid_from: "19000101", valid_to: "99991231")
    public_record = lambda do |key, number|
      records::CoverageRecord.new(external_key: key, kind: :public, insurer_number: number, recipient_number: "1")
    end

    import(coverage(key: "ins-1"), public_record.call("pub-nat", "15130019"),
           public_record.call("pub-reg", "15136011"), public_record.call("pub-ast", "12131015"))

    kinds = store.transactions.first.map do |entry|
      entry["resource"]["type"]["coding"].find { |c| c["system"].end_with?("/coverage-kind") }["code"]
    end
    expect(kinds).to eq(%w[insurance public-expense medical-subsidy medical-assistance])
  end

  # 国の制度の番号に自治体の助成の行があっても、受給者証は国の公費負担医療。
  it "keeps a 国の制度 number under 公費 even when the 地単公費マスタ also lists it" do
    Master::NationalPublicExpense.create!(law_number: "15", name: "更生医療", agency_unit: "市区町村毎に指定",
                                          agency_numbers: "", program_started_on: "19000101", ends_on: "99991231")
    Master::RegionalPublicExpense.create!(payer_number: "15090087", valid_from: "19000101", valid_to: "99991231")
    record = records::CoverageRecord.new(external_key: "pub-1", kind: :public, insurer_number: "15090087",
                                         recipient_number: "1")

    import(coverage(key: "ins-1"), record)

    kind = store.transactions.first.last["resource"]["type"]["coding"]
                .find { |c| c["system"].end_with?("/coverage-kind") }["code"]
    expect(kind).to eq("public-expense")
  end

  it "sends nothing when there is nothing to write" do
    expect(import).to eq(imported: 0, cancelled: 0)
    expect(store.transactions).to be_empty
  end
end

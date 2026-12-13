require "rails_helper"

RSpec.describe Integrations::ReceiptComputer::PatientResource do
  def record(**overrides)
    Integrations::ReceiptComputer::Records::PatientRecord.new(
      { number: "00002", family: "テスト", given: "太郎",
        family_kana: "テスト", given_kana: "タロウ",
        birth_date: "1990-01-01", gender: "male" }.merge(overrides)
    )
  end

  # レセコンは 1009 の連番桁数でゼロ埋めし、カルテは入力したまま持つ。
  # 桁揃えの違いで同じ患者を二重に作らないようにする。
  describe ".candidate_numbers" do
    it "treats a zero-padded number and its bare form as the same patient" do
      expect(described_class.candidate_numbers("00002")).to eq(%w[00002 2])
      expect(described_class).to be_same_number("00002", "2")
    end

    it "leaves a non-numeric 患者番号 alone" do
      expect(described_class.candidate_numbers("A-01")).to eq(["A-01"])
      expect(described_class).not_to be_same_number("A-01", "01")
    end
  end

  describe ".build" do
    it "writes the 漢字名 and カナ名 as separate name entries" do
      names = described_class.build(record)["name"]

      expect(names.first).to include("family" => "テスト", "text" => "テスト　太郎")
      expect(names.last["extension"].first["valueCode"]).to eq("SYL")
    end

    # ここで番号を振り直すと、カルテ側の参照や検索が一斉にずれる。
    it "keeps the 患者番号 the カルテ already uses when merging into an existing patient" do
      existing = { "resourceType" => "Patient", "id" => "p1",
                   "identifier" => [{ "system" => described_class::IDENTIFIER_SYSTEM, "value" => "2" }] }

      built = described_class.build(record, existing: existing)

      expect(described_class.number_of(built)).to eq("2")
    end

    it "uses the レセコン number for a patient the カルテ does not have yet" do
      expect(described_class.number_of(described_class.build(record))).to eq("00002")
    end

    # レセコンが持たない項目(かかりつけ、注意区分など)はカルテ側で付ける。
    it "leaves elements the レセコン does not own untouched" do
      existing = { "resourceType" => "Patient", "id" => "p1",
                   "identifier" => [{ "system" => described_class::IDENTIFIER_SYSTEM, "value" => "2" }],
                   "generalPractitioner" => [{ "reference" => "Practitioner/x" }] }

      built = described_class.build(record, existing: existing)

      expect(built["generalPractitioner"]).to eq([{ "reference" => "Practitioner/x" }])
    end

    it "keeps identifiers from other systems" do
      existing = { "resourceType" => "Patient",
                   "identifier" => [{ "system" => "urn:other", "value" => "zzz" }] }

      values = described_class.build(record, existing: existing)["identifier"]

      expect(values.last).to eq({ "system" => "urn:other", "value" => "zzz" })
    end
  end
  # 同じ患者番号をカルテとレセコンが別々の人に払い出したときに、別人の情報で上書きしない。
  describe ".identity_differences" do
    def chart_patient(birth_date: "1990-01-01", gender: "male", family_kana: "テスト", given_kana: "タロウ")
      kana = { "use" => "official", "family" => family_kana, "given" => [given_kana],
               "extension" => [{ "url" => described_class::KANA_REPRESENTATION_URL, "valueCode" => "SYL" }] }
      { "resourceType" => "Patient", "birthDate" => birth_date, "gender" => gender,
        "name" => [{ "use" => "official", "family" => "テスト", "given" => ["太郎"] }, kana] }
    end

    it "finds nothing for the same person" do
      expect(described_class.identity_differences(chart_patient, record)).to eq([])
    end

    it "reports a different 生年月日 and 性別" do
      differences = described_class.identity_differences(chart_patient, record(birth_date: "1980-05-05", gender: "female"))

      expect(differences).to eq(%w[生年月日 性別])
    end

    it "treats a change of 姓 alone as the same person" do
      expect(described_class.identity_differences(chart_patient, record(family_kana: "ニチイ"))).to eq([])
    end

    it "reports the カナ氏名 when both 姓 and 名 differ" do
      differences = described_class.identity_differences(chart_patient, record(family_kana: "ニチイ", given_kana: "ハナコ"))

      expect(differences).to eq(["カナ氏名"])
    end

    it "ignores 全角・半角・ひらがな and spaces in the カナ" do
      patient = chart_patient(family_kana: "てすと", given_kana: "ﾀﾛｳ ")

      expect(described_class.identity_differences(patient, record(family_kana: "ニチイ"))).to eq([])
      expect(described_class.identity_differences(patient, record(given_kana: "ハナコ"))).to eq([])
    end

    it "does not compare what one side lacks" do
      patient = chart_patient(gender: "unknown").except("birthDate")
      patient["name"] = patient["name"].first(1)

      differences = described_class.identity_differences(patient, record(birth_date: "1980-05-05", gender: "female",
                                                                          family_kana: "ニチイ", given_kana: "ハナコ"))
      expect(differences).to eq([])
    end
  end
  # カルテから患者を登録するとすぐ通知で取り込み直すので、カルテだけが持つ値を消さない。
  describe ".build over a カルテ patient" do
    let(:chart) do
      {
        "resourceType" => "Patient",
        "identifier" => [{ "system" => described_class::IDENTIFIER_SYSTEM, "value" => "00002" }],
        "name" => [
          { "family" => "テスト", "given" => ["太郎"],
            "extension" => [{ "url" => described_class::KANA_REPRESENTATION_URL, "valueCode" => "IDE" }] },
          { "use" => "maiden", "family" => "旧姓" }
        ],
        "telecom" => [{ "system" => "phone", "value" => "03-1111-1111", "use" => "home" },
                      { "system" => "phone", "value" => "090-0000-0000", "use" => "mobile" },
                      { "system" => "email", "value" => "taro@example.jp" }],
        "address" => [{ "postalCode" => "113-0021", "state" => "東京都", "city" => "文京区", "line" => ["本駒込1-1"],
                        "text" => "東京都文京区本駒込1-1" }]
      }
    end

    it "keeps 旧姓, the mobile phone, the email and the split address" do
      built = described_class.build(record(phone: "03-2222-2222", postal_code: "1130021", address: "東京都文京区本駒込1-1"),
                                    existing: chart)

      expect(built["name"].map { |n| n["use"] }).to eq(["official", "official", "maiden"])
      expect(built["telecom"].map { |t| t["value"] }).to eq(%w[03-2222-2222 090-0000-0000 taro@example.jp])
      expect(built["address"].first["city"]).to eq("文京区")
    end

    it "takes the レセコン address when it differs" do
      built = described_class.build(record(postal_code: "1000001", address: "東京都千代田区千代田1"), existing: chart)

      expect(built["address"]).to eq([{ "use" => "home", "postalCode" => "1000001", "text" => "東京都千代田区千代田1" }])
    end
  end

  describe ".record_of" do
    it "reads a カルテ patient as the neutral 患者情報" do
      patient = {
        "identifier" => [{ "system" => described_class::IDENTIFIER_SYSTEM, "value" => "K3" }],
        "name" => [
          { "family" => "採番", "given" => ["検証"],
            "extension" => [{ "url" => described_class::KANA_REPRESENTATION_URL, "valueCode" => "IDE" }] },
          { "family" => "サイバン", "given" => ["ケンショウ"],
            "extension" => [{ "url" => described_class::KANA_REPRESENTATION_URL, "valueCode" => "SYL" }] },
          { "use" => "nickname", "text" => "さいちゃん" }
        ],
        "birthDate" => "1975-06-06", "gender" => "female",
        "telecom" => [{ "system" => "phone", "value" => "090-0000-0000", "use" => "mobile" }],
        "address" => [{ "postalCode" => "1130021", "state" => "東京都", "city" => "文京区", "line" => ["本駒込"] }]
      }

      record = described_class.record_of(patient)

      expect(record.to_h).to include(number: "K3", family: "採番", given: "検証", family_kana: "サイバン",
                                     given_kana: "ケンショウ", birth_date: "1975-06-06", gender: "female",
                                     postal_code: "1130021", address: "東京都文京区本駒込", phone: "090-0000-0000")
    end
  end
end

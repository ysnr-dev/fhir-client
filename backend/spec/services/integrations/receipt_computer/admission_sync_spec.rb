require "rails_helper"

RSpec.describe Integrations::ReceiptComputer::AdmissionSync do
  let(:records) { Integrations::ReceiptComputer::Records }
  let(:ok) { records::Result.new(outcome: :succeeded, code: "0000", message: "処理終了") }
  let(:snapshot) { nil }
  let(:calls) { [] }
  let(:adapter) do
    double("adapter", system_type: "orca", code_kinds: Integrations::Orca::Adapter::CODE_KINDS).tap do |a|
      allow(a).to receive(:admission) { snapshot }
      allow(a).to receive(:extend_admission_calendar).and_return(ok)
      %i[register_admission correct_admission move_admission cancel_admission_move change_admission_physicians
         discharge cancel_discharge cancel_admission set_admission_leave set_admission_meals].each do |port|
        allow(a).to receive(port) do |**args|
          calls << [port, args]
          ok
        end
      end
    end
  end
  let(:coverages) { [] }
  let(:store) do
    instance_double(Integrations::FhirStore).tap do |s|
      allow(s).to receive(:read).with("Encounter", "e1").and_return({ "id" => "e1" })
      allow(s).to receive(:read).with("Patient", "p1").and_return({ "id" => "p1" })
      allow(s).to receive(:search).with("Coverage", anything, anything) { coverages }
    end
  end
  let(:log) { instance_double(Integrations::EventLog, write: nil) }
  let(:record) { admission }
  let(:builder) { instance_double(Integrations::ReceiptComputer::AdmissionTimelineBuilder) }
  let(:provisional) { false }
  let(:days) { {} }
  let(:daily) { instance_double(Integrations::ReceiptComputer::AdmissionDailyBuilder) }

  subject(:sync) { described_class.new(adapter: adapter, store: store, log: log) }

  before do
    allow(Integrations::ReceiptComputer::AdmissionTimelineBuilder).to receive(:new).and_return(builder)
    allow(builder).to receive(:call) { record }
    allow(Integrations::ReceiptComputer::AdmissionDailyBuilder).to receive(:new).and_return(daily)
    allow(daily).to receive(:call) { days }
    allow(Integrations::ReceiptComputer::PatientRegistrar).to receive(:provisional?) { provisional }
    allow(Integrations::ReceiptComputer::PatientRegistrar).to receive(:receipt_number!).and_return("2")
    { "ward" => { "w1" => "01", "w2" => "02" }, "physician" => { "dr1" => "10001" } }.each do |kind, rows|
      rows.each do |local, code|
        ExternalCodeMapping.create!(system_type: "orca", kind: kind, local_key: local, external_code: code)
      end
    end
  end

  def stay(ward, room, department = "01")
    records::Stay.new(ward: records::Place.new(id: ward, name: "病棟#{ward}"),
                      room: records::Place.new(id: "r#{room}", name: "#{room}号室"),
                      department_code: department, department_name: "科#{department}")
  end

  def admission(moves: [], status: :admitted, discharged_on: nil, initial: stay("w1", "301"), physicians: ["dr1"],
                admitted_on: "2026-12-01")
    records::AdmissionRecord.new(
      encounter_id: "e1", patient_fhir_id: "p1", status: status, admitted_on: admitted_on, initial: initial,
      moves: moves.map { |date, s| records::Move.new(date: date, stay: s) }, physician_ids: physicians,
      discharged_on: discharged_on, discharge_reason: nil
    )
  end

  def place(ward, room, department = "01")
    records::AdmissionPlace.new(ward_code: ward, room_code: room, department_code: department)
  end

  def recorded(place, discharged_on: nil, physicians: ["10001"], coverage: "0001", pending: false)
    records::AdmissionSnapshot.new(patient_number: "2", admitted_on: "2026-12-01", discharged_on: discharged_on,
                                   place: place, physician_codes: physicians, coverage_set_key: coverage,
                                   coverage_pending: pending)
  end

  def coverage(key, name)
    { "class" => [{ "type" => { "coding" => [{ "system" => Integrations::ReceiptComputer::COVERAGE_CLASS_SYSTEM,
                                                "code" => Integrations::ReceiptComputer::BILLING_SET_CODE }] },
                    "value" => key, "name" => name }] }
  end

  def run(**options) = sync.call(encounter_id: "e1", **options)

  def kinds = calls.map(&:first)

  def day(away: false, meals: nil) = records::AdmissionDay.new(away: away, meals: meals)

  context "when the レセコン has no 入院" do
    let(:coverages) { [coverage("0001", "国保 30%")] }

    it "registers, then sends each 移動 and the 退院 in order" do
      allow(builder).to receive(:call).and_return(
        admission(moves: [["2026-12-05", stay("w2", "401")]], status: :discharged, discharged_on: "2026-12-10")
      )

      result = run

      expect(kinds).to eq(%i[register_admission move_admission discharge])
      expect(calls[0].last).to include(patient_number: "2", admitted_on: "2026-12-01", place: place("01", "301"),
                                       physician_codes: ["10001"], coverage_set_key: "0001")
      expect(calls[1].last).to include(date: "2026-12-05", place: place("02", "401"), coverage_set_key: "0001")
      expect(calls[2].last).to include(date: "2026-12-10")
      expect(result).to include(outcome: "succeeded")
      expect(ReceiptAdmissionSubmission.find_by(encounter_id: "e1").places.map { |p| p["room"] }).to eq(%w[301 401])
    end

    it "previews the 入院登録 without asking for the 保険 when one 請求セット applies" do
      expect(sync.preview(encounter_id: "e1")).to include(
        state: "unsent", needs_coverage: false, coverage_sets: [{ key: "0001", label: "国保 30%" }],
        steps: [{ kind: "register", label: "入院登録 12/01 病棟w1 301号室 科01", date: "2026-12-01" }]
      )
    end

    it "stops at the first failure and remembers what went through" do
      allow(builder).to receive(:call).and_return(admission(moves: [["2026-12-05", stay("w2", "401")]]))
      allow(adapter).to receive(:move_admission)
        .and_return(records::Result.new(outcome: :failed, code: "0098", message: "異動日が前回より前です"))

      result = run

      expect(result).to include(outcome: "failed", message: "転科・転棟・転室 12/05 病棟w2 401号室 科01: 異動日が前回より前です")
      expect(ReceiptAdmissionSubmission.find_by(encounter_id: "e1").places.map { |p| p["room"] }).to eq(%w[301])
    end

    context "without a 請求セット" do
      let(:coverages) { [] }

      it "registers with the 仮 保険 and holds the 移動 and the 退院" do
        allow(builder).to receive(:call).and_return(
          admission(moves: [["2026-12-05", stay("w2", "401")]], status: :discharged, discharged_on: "2026-12-10")
        )

        result = run

        expect(kinds).to eq(%i[register_admission])
        expect(calls[0].last).to include(coverage_set_key: nil)
        expect(result[:problems].join).to include("保険が仮のため")
      end

      it "asks for the 保険 in the preview" do
        expect(sync.preview(encounter_id: "e1")).to include(needs_coverage: true, coverage_sets: [])
      end
    end

    it "does not send when the 病棟 is not mapped" do
      allow(builder).to receive(:call).and_return(admission(initial: stay("w9", "901")))

      result = run

      expect(calls).to be_empty
      expect(result).to include(state: "unsent", outcome: "none")
      expect(result[:problems]).to eq(["病棟「病棟w9」が医事会計の病棟番号に対応付けられていません"])
    end

    it "registers without the 担当医 and says so when the 主治医 is not mapped" do
      allow(builder).to receive(:call).and_return(admission(physicians: ["dr9"]))

      result = run

      expect(calls[0].last).to include(physician_codes: [])
      expect(result[:problems].join).to include("主治医が医事会計の医師コードに対応付けられていません")
    end

    it "has nothing to send for an 入院取消" do
      allow(builder).to receive(:call).and_return(admission(status: :cancelled))

      expect(run).to include(state: "synced", outcome: "none")
      expect(calls).to be_empty
    end
  end

  context "when the レセコン has the 入院" do
    let(:snapshot) { recorded(place("01", "301")) }

    it "is synced when nothing differs" do
      expect(run).to include(state: "synced", outcome: "none")
      expect(calls).to be_empty
    end

    it "sends only the 移動 after the place the レセコン is at, with the recorded 保険" do
      allow(builder).to receive(:call).and_return(admission(moves: [["2026-12-05", stay("w2", "401")]]))

      run

      expect(kinds).to eq(%i[move_admission])
      expect(calls[0].last).to include(date: "2026-12-05", place: place("02", "401"), coverage_set_key: "0001",
                                       physician_codes: ["10001"])
    end

    it "keeps the recorded 担当医 on a 移動 when the 主治医 is not mapped" do
      allow(builder).to receive(:call).and_return(admission(moves: [["2026-12-05", stay("w2", "401")]],
                                                            physicians: ["dr9"]))

      run

      expect(calls[0].last).to include(physician_codes: ["10001"])
    end

    it "cancels the last 移動 that the chart took back" do
      ReceiptAdmissionSubmission.record!(
        encounter_id: "e1", patient_fhir_id: "p1", admitted_on: "2026-12-01", discharged_on: nil,
        places: [{ "date" => "2026-12-01", "ward" => "01", "room" => "301", "department" => "01" },
                 { "date" => "2026-12-05", "ward" => "02", "room" => "401", "department" => "01" }]
      )
      allow(adapter).to receive(:admission).and_return(recorded(place("02", "401")), recorded(place("01", "301")))

      result = run

      expect(kinds).to eq(%i[cancel_admission_move])
      expect(result).to include(state: "synced", outcome: "succeeded")
      expect(ReceiptAdmissionSubmission.find_by(encounter_id: "e1").places.size).to eq(1)
    end

    it "corrects the 入院登録 when the place at 入院 was changed before any 移動" do
      ReceiptAdmissionSubmission.record!(
        encounter_id: "e1", patient_fhir_id: "p1", admitted_on: "2026-12-01", discharged_on: nil,
        places: [{ "date" => "2026-12-01", "ward" => "01", "room" => "301", "department" => "01" }]
      )
      allow(builder).to receive(:call).and_return(admission(initial: stay("w1", "302")))

      run

      expect(kinds).to eq(%i[correct_admission])
      expect(calls[0].last).to include(place: place("01", "302"))
    end

    it "changes only the 担当医" do
      allow(adapter).to receive(:admission).and_return(recorded(place("01", "301"), physicians: ["10002"]))

      run

      expect(kinds).to eq(%i[change_admission_physicians])
      expect(calls[0].last).to include(physician_codes: ["10001"])
    end

    it "discharges, and takes a 退院 back" do
      allow(builder).to receive(:call).and_return(admission(status: :discharged, discharged_on: "2026-12-10"))
      run
      expect(kinds).to eq(%i[discharge])

      calls.clear
      allow(builder).to receive(:call).and_return(admission)
      allow(adapter).to receive(:admission).and_return(recorded(place("01", "301"), discharged_on: "2026-12-10"))
      run
      expect(kinds).to eq(%i[cancel_discharge])
    end

    it "cancels the 入院 and forgets what was sent" do
      ReceiptAdmissionSubmission.record!(encounter_id: "e1", patient_fhir_id: "p1", admitted_on: "2026-12-01",
                                         discharged_on: nil, places: [{ "date" => "2026-12-01" }])
      allow(builder).to receive(:call).and_return(admission(status: :cancelled))

      run

      expect(kinds).to eq(%i[cancel_admission])
      expect(ReceiptAdmissionSubmission.find_by(encounter_id: "e1")).to be_nil
    end

    it "does not guess when the place matches no point of the chart, unless told to send the current place" do
      allow(adapter).to receive(:admission).and_return(recorded(place("02", "402")))
      allow(builder).to receive(:call).and_return(admission(moves: [["2026-12-05", stay("w2", "401")]]))

      result = run
      expect(calls).to be_empty
      expect(result).to include(state: "different", ambiguous: true)

      run(mode: "current")
      expect(kinds).to eq(%i[move_admission])
      expect(calls[0].last).to include(place: place("02", "401"))
    end

    it "holds the 移動 while the 保険 is 仮" do
      allow(adapter).to receive(:admission).and_return(recorded(place("01", "301"), coverage: "0999", pending: true))
      expect(run).to include(state: "coverage_pending", outcome: "none")

      allow(builder).to receive(:call).and_return(admission(moves: [["2026-12-05", stay("w2", "401")]]))
      result = run
      expect(calls).to be_empty
      expect(result[:problems].join).to include("保険が仮のため")
    end
  end

  context "with the 外泊 and the 食事 of each day" do
    let(:snapshot) { recorded(place("01", "301")) }
    let(:days) do
      { "2026-12-01" => day(meals: %i[none general general]),
        "2026-12-02" => day(away: true, meals: %i[none none none]),
        "2026-12-03" => day(away: true, meals: %i[none none none]),
        "2026-12-04" => day(meals: %i[none special special]) }
    end

    it "sends the 外泊 as runs of days and every 食事 the first time, after preparing the 入院会計" do
      result = run

      expect(adapter).to have_received(:extend_admission_calendar).with(patient_number: "2", admitted_on: "2026-12-01").once
      expect(kinds).to eq(%i[set_admission_leave set_admission_meals])
      expect(calls[0].last).to include(from: "2026-12-02", to: "2026-12-03", away: true)
      expect(calls[1].last[:meals]).to eq(days.transform_values(&:meals))
      expect(result[:sent].map { |step| step[:label] }).to eq(["外泊 12/02〜12/03", "食事 12/01〜12/04"])
      expect(ReceiptAdmissionSubmission.find_by(encounter_id: "e1").days["2026-12-02"])
        .to eq("away" => true, "meals" => %w[none none none])
    end

    it "sends only the days and the 食事 that changed since the last time" do
      run
      calls.clear
      expect(run).to include(state: "synced", outcome: "none")
      expect(calls).to be_empty

      days["2026-12-03"] = day(meals: %i[none none general])
      run

      expect(kinds).to eq(%i[set_admission_leave set_admission_meals])
      expect(calls[0].last).to include(from: "2026-12-03", to: "2026-12-03", away: false)
      expect(calls[1].last[:meals]).to eq("2026-12-03" => [nil, nil, :general])
    end

    it "leaves the 食事 alone when the 入院 has no 食事オーダー" do
      days.replace("2026-12-01" => day, "2026-12-02" => day(away: true))

      run

      expect(kinds).to eq(%i[set_admission_leave])
    end

    it "sends every day again after the 入院登録, before the 退院" do
      ReceiptAdmissionSubmission.record!(encounter_id: "e1", patient_fhir_id: "p1", admitted_on: "2026-12-01",
                                         discharged_on: nil, places: [], days: { "2026-12-02" => { "away" => true } })
      allow(adapter).to receive(:admission).and_return(nil)
      allow(store).to receive(:search).with("Coverage", anything, anything).and_return([coverage("0001", "国保")])
      allow(builder).to receive(:call).and_return(admission(status: :discharged, discharged_on: "2026-12-04"))

      run

      expect(kinds).to eq(%i[register_admission set_admission_leave set_admission_meals discharge])
    end

    it "remembers only the days that went through" do
      allow(adapter).to receive(:set_admission_meals)
        .and_return(records::Result.new(outcome: :failed, code: "0076", message: "入院会計が存在しません"))

      expect(run).to include(outcome: "failed", message: "食事 12/01〜12/04: 入院会計が存在しません")
      expect(ReceiptAdmissionSubmission.find_by(encounter_id: "e1").days["2026-12-02"]).to eq("away" => true)
    end
  end

  it "does not send for a patient with a 仮番号" do
    allow(Integrations::ReceiptComputer::PatientRegistrar).to receive(:provisional?).and_return(true)

    expect(run).to include(state: "unregistered", outcome: "none")
    expect(calls).to be_empty
  end

  it "does nothing for an encounter that is not an 入院" do
    allow(builder).to receive(:call).and_return(nil)

    expect(run).to include(state: "none", outcome: "none")
  end

  it "stops when the 入院日 was changed after sending" do
    ReceiptAdmissionSubmission.record!(encounter_id: "e1", patient_fhir_id: "p1", admitted_on: "2026-11-30",
                                       discharged_on: nil, places: [{ "date" => "2026-11-30" }])
    allow(adapter).to receive(:admission) { |admitted_on:, **| admitted_on == "2026-11-30" ? recorded(place("01", "301")) : nil }

    result = run

    expect(calls).to be_empty
    expect(result[:problems].join).to include("入院日")
  end
end

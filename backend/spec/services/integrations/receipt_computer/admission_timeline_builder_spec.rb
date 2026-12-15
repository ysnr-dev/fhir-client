require "rails_helper"

RSpec.describe Integrations::ReceiptComputer::AdmissionTimelineBuilder do
  let(:physical) { ->(code) { { "coding" => [{ "system" => described_class::PHYSICAL_TYPE_SYSTEM, "code" => code }] } } }
  let(:locations) do
    [
      { "id" => "w1", "name" => "東3階病棟", "physicalType" => physical.("wa") },
      { "id" => "w2", "name" => "西4階病棟", "physicalType" => physical.("wa") },
      { "id" => "r301", "name" => "301号室", "physicalType" => physical.("ro"), "partOf" => { "reference" => "Location/w1" } },
      { "id" => "r401", "name" => "401号室", "physicalType" => physical.("ro"), "partOf" => { "reference" => "Location/w2" } },
      { "id" => "b1", "physicalType" => physical.("bd"), "partOf" => { "reference" => "Location/r301" } },
      { "id" => "b2", "physicalType" => physical.("bd"), "partOf" => { "reference" => "Location/r301" } },
      { "id" => "b3", "physicalType" => physical.("bd"), "partOf" => { "reference" => "Location/r401" } }
    ]
  end
  let(:organizations) do
    [["d1", "01", "内科"], ["d2", "10", "外科"]].map do |id, code, name|
      { "id" => id, "name" => name,
        "identifier" => [{ "system" => Integrations::ReceiptComputer::Coding::SSMIX2_DEPARTMENT, "value" => code }] }
    end
  end
  let(:store) do
    instance_double(Integrations::FhirStore).tap do |s|
      allow(s).to receive(:search).with("Location", anything).and_return(locations)
      allow(s).to receive(:search).with("Organization", anything).and_return(organizations)
    end
  end

  subject(:builder) { described_class.new(store: store) }

  def location(bed, start, finish: nil, prior_department: nil)
    {
      "location" => { "reference" => "Location/#{bed}" },
      "period" => { "start" => start, "end" => finish }.compact,
      "extension" => prior_department && [{ "url" => described_class::PRIOR_DEPARTMENT_URL,
                                            "valueReference" => { "reference" => "Organization/#{prior_department}" } }]
    }.compact
  end

  def encounter(overrides = {})
    {
      "resourceType" => "Encounter", "id" => "e1", "status" => "in-progress",
      "class" => { "code" => "IMP" },
      "subject" => { "reference" => "Patient/p1" },
      "period" => { "start" => "2026-12-01T10:00:00+09:00" },
      "serviceProvider" => { "reference" => "Organization/d1" },
      "participant" => [
        { "type" => [{ "coding" => [{ "system" => described_class::PARTICIPATION_TYPE_SYSTEM, "code" => "ATND" }] }],
          "individual" => { "reference" => "Practitioner/dr1" } },
        { "type" => [{ "coding" => [{ "system" => "http://example.com", "code" => "nurse" }] }],
          "individual" => { "reference" => "Practitioner/ns1" } }
      ],
      "location" => [location("b1", "2026-12-01")]
    }.merge(overrides)
  end

  it "builds the 入院 with the 病棟・病室・診療科 and the 主治医" do
    record = builder.call(encounter)

    expect(record).to have_attributes(encounter_id: "e1", patient_fhir_id: "p1", status: :admitted,
                                      admitted_on: "2026-12-01", moves: [], physician_ids: ["dr1"],
                                      discharged_on: nil)
    expect(record.initial.ward).to have_attributes(id: "w1", name: "東3階病棟")
    expect(record.initial.room).to have_attributes(id: "r301", name: "301号室")
    expect(record.initial).to have_attributes(department_code: "01", department_name: "内科")
  end

  it "reads the 外出泊 in order, in 日本時間" do
    leave = lambda do |children|
      { "url" => described_class::LEAVE_URL, "extension" => children.map { |url, value| { "url" => url }.merge(value) } }
    end
    record = builder.call(encounter("extension" => [
      leave.({ "start" => { "valueDateTime" => "2026-12-10T09:00:00+09:00" }, "returned" => { "valueBoolean" => false } }),
      leave.({ "start" => { "valueDateTime" => "2026-12-03T23:30:00Z" }, "end" => { "valueDate" => "2026-12-06" },
               "returned" => { "valueBoolean" => true } }),
      leave.({ "reason" => { "valueString" => "開始なし" } })
    ]))

    expect(record.leaves.map(&:to_h)).to eq([
      { start_on: "2026-12-04", end_on: "2026-12-06", returned: true },
      { start_on: "2026-12-10", end_on: nil, returned: false }
    ])
  end

  it "ignores 入院予定 and encounters that are not 入院" do
    expect(builder.call(encounter("status" => "planned"))).to be_nil
    expect(builder.call(encounter("class" => { "code" => "AMB" }))).to be_nil
  end

  it "drops a 転床 within the same 病室" do
    record = builder.call(encounter("location" => [location("b2", "2026-12-03"),
                                                    location("b1", "2026-12-01", finish: "2026-12-03")]))

    expect(record.moves).to be_empty
  end

  it "lists the 転棟 with the 診療科 of each point in time" do
    record = builder.call(encounter(
      "serviceProvider" => { "reference" => "Organization/d2" },
      "location" => [location("b3", "2026-12-05", prior_department: "d1"),
                     location("b1", "2026-12-01", finish: "2026-12-05")]
    ))

    expect(record.initial).to have_attributes(department_code: "01")
    expect(record.moves.size).to eq(1)
    expect(record.moves.first.date).to eq("2026-12-05")
    expect(record.moves.first.stay.ward.id).to eq("w2")
    expect(record.moves.first.stay.department_code).to eq("10")
  end

  it "keeps only the last 移動 of a day and folds the 移動 on the 入院日 into the 入院" do
    record = builder.call(encounter("location" => [
      location("b1", "2026-12-05"),
      location("b3", "2026-12-05", finish: "2026-12-05"),
      location("b3", "2026-12-01", finish: "2026-12-05"),
      location("b1", "2026-12-01", finish: "2026-12-01")
    ]))

    expect(record.initial.room.id).to eq("r401")
    expect(record.moves.map { |m| [m.date, m.stay.room.id] }).to eq([["2026-12-05", "r301"]])
  end

  it "reads the 退院日 and the 退院の理由 of a 退院済み 入院" do
    record = builder.call(encounter(
      "status" => "finished",
      "period" => { "start" => "2026-12-01", "end" => "2026-12-10T11:00:00+09:00" },
      "hospitalization" => { "dischargeDisposition" => {
        "coding" => [{ "system" => described_class::DISCHARGE_DISPOSITION_SYSTEM, "code" => "home" }]
      } }
    ))

    expect(record).to have_attributes(status: :discharged, discharged_on: "2026-12-10", discharge_reason: "home")
  end

  it "marks an 入院取消" do
    expect(builder.call(encounter("status" => "entered-in-error")).status).to eq(:cancelled)
  end
end

require "rails_helper"

RSpec.describe Integrations::ReceiptComputer::AdmissionDailyBuilder do
  let(:records) { Integrations::ReceiptComputer::Records }
  let(:orders) { [] }
  let(:store) do
    instance_double(Integrations::FhirStore).tap do |s|
      allow(s).to receive(:search).with("ServiceRequest", anything, anything) { orders }
    end
  end
  let(:today) { Date.new(2026, 12, 10) }

  subject(:builder) { described_class.new(store: store) }

  before do
    Master::MealDiet.create!(item_code: "G1", name: "常食")
    Master::MealDiet.create!(item_code: "S1", name: "糖尿病食", receipt_meal_class: "special")
    Master::MealDiet.create!(item_code: "L1", name: "経管栄養", receipt_meal_class: "liquid")
    Master::MealDiet.create!(item_code: "NPO", name: "食止め", is_fasting: true)
  end

  def admission(leaves: [], discharged_on: "2026-12-06", status: :discharged)
    records::AdmissionRecord.new(
      encounter_id: "e1", patient_fhir_id: "p1", status: status, admitted_on: "2026-12-01",
      discharged_on: discharged_on,
      leaves: leaves.map { |start_on, end_on, returned| records::Leave.new(start_on: start_on, end_on: end_on, returned: returned) }
    )
  end

  def order(code, from, to = nil, skipped: [], encounter: "e1")
    extensions = skipped.map { |timing| { "url" => described_class::MEAL_SKIPPED_URL, "valueCode" => timing } }
    extensions << { "url" => described_class::MEAL_END_URL, "valueDateTime" => "#{to}:00+09:00" } if to
    { "resourceType" => "ServiceRequest", "occurrenceDateTime" => "#{from}:00+09:00",
      "encounter" => encounter && { "reference" => "Encounter/#{encounter}" },
      "code" => { "coding" => [{ "system" => described_class::MEAL_TYPE_SYSTEM, "code" => code }] },
      "extension" => extensions }.compact
  end

  def call(record) = builder.call(record, today: today)

  it "marks the days spent wholly outside as 外泊, not the day of leaving or of coming back" do
    days = call(admission(leaves: [["2026-12-02", "2026-12-05", true], ["2026-12-06", "2026-12-06", true]]))

    expect(days.keys).to eq(("2026-12-01".."2026-12-06").to_a)
    expect(days.select { |_, day| day.away }.keys).to eq(%w[2026-12-03 2026-12-04])
  end

  it "counts a 外泊 that has not come back up to yesterday, and ignores one that has not started" do
    record = admission(leaves: [["2026-12-07", "2026-12-08", false], ["2026-12-20", nil, false]],
                       discharged_on: nil, status: :admitted)

    expect(call(record).select { |_, day| day.away }.keys).to eq(%w[2026-12-08 2026-12-09])
  end

  it "runs to the end of the month three months ahead while the 入院 goes on" do
    expect(call(admission(discharged_on: nil, status: :admitted)).keys.last).to eq("2027-03-31")
  end

  it "takes the 区分 of each 食事 from the order in effect, with 食止め for a fasting diet, a skipped meal and no order" do
    orders.push(order("G1", "2026-12-01T12:00", "2026-12-02T18:00", skipped: ["lunch"]),
                order("NPO", "2026-12-03T08:00", "2026-12-03T18:00"),
                order("S1", "2026-12-04T08:00"),
                order("L1", "2026-12-05T12:00"),
                order("G1", "2026-12-01T08:00", encounter: "other"))

    meals = call(admission).transform_values(&:meals)

    expect(meals).to eq(
      "2026-12-01" => %i[none none general], "2026-12-02" => %i[general none general],
      "2026-12-03" => %i[none none none], "2026-12-04" => %i[special special special],
      "2026-12-05" => %i[special liquid liquid], "2026-12-06" => %i[liquid liquid liquid]
    )
  end

  it "builds no 食事 for an 入院 without a 食事オーダー" do
    expect(call(admission).values.map(&:meals).uniq).to eq([nil])
  end

  it "builds nothing for a cancelled 入院" do
    expect(call(admission(status: :cancelled))).to eq({})
  end
end

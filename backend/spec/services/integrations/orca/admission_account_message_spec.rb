require "rails_helper"

RSpec.describe Integrations::Orca::AdmissionAccountMessage do
  let(:key) { { patient_id: "2", admitted_on: "2026-11-20" } }
  let(:base) { { "Patient_ID" => "2", "Admission_Date" => "2026-11-20" } }

  it "asks for the 入院会計 to be created" do
    expect(described_class.create(**key)).to eq(base.merge("Request_Number" => "9"))
  end

  it "splits a 外泊 that crosses the month, since the 終了日 must be in the month of the 診療日" do
    messages = described_class.leave(**key, from: "2026-11-29", to: "2026-12-02", away: true)

    expect(messages).to eq([
      base.merge("Request_Number" => "2", "Perform_Date" => "2026-11-29", "End_Date" => "2026-11-30", "Patient_Status" => "01"),
      base.merge("Request_Number" => "2", "Perform_Date" => "2026-12-01", "End_Date" => "2026-12-02", "Patient_Status" => "01")
    ])
  end

  it "puts the days back to 入院中" do
    message = described_class.leave(**key, from: "2026-12-02", to: "2026-12-02", away: false).first

    expect(message).to include("Perform_Date" => "2026-12-02", "End_Date" => "2026-12-02", "Patient_Status" => "00")
  end

  it "groups the days of the same 食事 and 区分, and leaves out the 食事 that do not change" do
    messages = described_class.meals(**key, meals: {
      "2026-12-01" => %i[general general none],
      "2026-12-02" => %i[general special none],
      "2026-12-03" => [:general, nil, nil],
      "2026-12-05" => [:general, nil, :liquid]
    })

    expect(messages.size).to eq(2)
    expect(messages.first).to include("Request_Number" => "4", "Perform_Date" => "2026-12-01")
    expect(messages.flat_map { |m| m["Meal_Information"] }).to eq([
      { "Meal_Time" => "01", "Meal_Type" => "1", "Meal_Dates" => "*/1-3,5" },
      { "Meal_Time" => "02", "Meal_Type" => "1", "Meal_Dates" => "*/1" },
      { "Meal_Time" => "02", "Meal_Type" => "2", "Meal_Dates" => "*/2" },
      { "Meal_Time" => "03", "Meal_Type" => "0", "Meal_Dates" => "*/1-2" },
      { "Meal_Time" => "03", "Meal_Type" => "3", "Meal_Dates" => "*/5" }
    ])
    expect(messages.map { |m| m["Meal_Information"].size }).to eq([3, 2])
  end

  it "sends one message per month" do
    messages = described_class.meals(**key, meals: { "2026-11-30" => [:general, nil, nil], "2026-12-01" => [:general, nil, nil] })

    expect(messages.map { |m| [m["Perform_Date"], m["Meal_Information"].first["Meal_Dates"]] })
      .to eq([["2026-11-30", "*/30"], ["2026-12-01", "*/1"]])
  end
end

require "rails_helper"

RSpec.describe Integrations::Orca::AdmissionMessage do
  let(:place) do
    Integrations::ReceiptComputer::Records::AdmissionPlace.new(ward_code: "01", room_code: "301", department_code: "01")
  end
  let(:key) { { patient_id: "2", admitted_on: "2026-12-10" } }

  it "registers with the chosen 保険組合せ and the default 入院料" do
    message = described_class.register(**key, place: place, physician_codes: ["10001"], coverage_set_key: "0001")

    expect(message).to eq(
      "Request_Number" => "01", "Patient_ID" => "2", "Admission_Date" => "2026-12-10",
      "Ward_Number" => "01", "Room_Number" => "301", "Department_Code" => "01",
      "Doctor_Code" => ["10001"],
      "HealthInsurance_Information" => { "Insurance_Combination_Number" => "0001" },
      "Hospital_Charge_Auto_Set" => "1"
    )
  end

  it "registers with the 仮 保険 when no 請求セット is chosen, and leaves 担当医 out when there is none" do
    message = described_class.register(**key, place: place, physician_codes: [], coverage_set_key: nil)

    expect(message["HealthInsurance_Information"]).to eq("Insurance_Combination_Number_Temporary_Set" => "1")
    expect(message).not_to have_key("Doctor_Code")
  end

  it "sends the 異動日, the 担当医 and the 保険組合せ with a 転科転棟転室" do
    message = described_class.move(**key, date: "2026-12-12", place: place, physician_codes: %w[1 2 3 4],
                                          coverage_set_key: "0001")

    expect(message).to include("Request_Number" => "08", "Update_Date" => "2026-12-12",
                               "Doctor_Code" => %w[1 2 3],
                               "HealthInsurance_Information" => { "Insurance_Combination_Number" => "0001" })
  end

  it "does not send the 保険 with a 訂正" do
    message = described_class.correct(**key, place: place, physician_codes: ["10001"])

    expect(message).to include("Request_Number" => "12", "Room_Number" => "301")
    expect(message).not_to have_key("HealthInsurance_Information")
  end

  it "sends the 退院事由 only when it is mapped" do
    expect(described_class.discharge(**key, date: "2026-12-14", reason_code: nil))
      .to eq("Request_Number" => "02", "Patient_ID" => "2", "Admission_Date" => "2026-12-10",
             "Discharge_Date" => "2026-12-14")
    expect(described_class.discharge(**key, date: "2026-12-14", reason_code: "01")).to include("Discharge_Reason" => "01")
  end

  it "points at the 入院 for the 取消 requests" do
    expect(described_class.simple(described_class::CANCEL_MOVE, **key))
      .to eq("Request_Number" => "09", "Patient_ID" => "2", "Admission_Date" => "2026-12-10")
  end
end

require "rails_helper"

RSpec.describe MasterImport::MedicalDeviceCodeImporter do
  header = "行No.,JANコード,再製造フラグ,商品名,GTIN14,入数,JMDNコード,医事コード,機能区分コード,製造販売企業名,確認日,特定保健医療材料名メモ"

  define_method(:csv) { |*lines| StringIO.new([header, *lines].join("\r\n").encode("CP932")) }

  let(:list1) do
    csv(
      "10000001,4900000000013,0,ＡＢペースメーカー　１２゜Ⅲ,04900000000013,1,12913000,710010065,B00211701,ﾃｽﾄ社,2022/04/01,ペースメーカー",
      "10000002,4900000000013,0,ＡＢペースメーカー,14900000000010,10,12913000,710010065,B00211701,テスト社,2022/04/01,ペースメーカー",
      "10000003,4900000000020,0,注入器用注射針,04900000000020,1,12504003,710010096,B00800802,テスト社,2022/04/01,（調剤）注射針",
      "10000004,4900000000037,0,眼内レンズ,04900000000037,1,35658100,ー,ー,テスト社,2022/04/01,（包括）水晶体再建術",
    )
  end
  let(:list2) do
    csv(
      "20000001,4900000000044,0,旧名,04900000000044,1,37272003,730000002,B00206401,旧社,2022/04/01,脊椎スクリュー",
      "20000002,4900000000044,0,新名,04900000000044,1,37272003,730000001,B00206402,新社,2023/05/01,脊椎プレート",
      "20000003,4900000000044,0,旧名,04900000000044,1,37272003,710000009,B00100702,旧社,2022/04/01,（在宅）",
    )
  end

  it "keeps single-unit medical rows and normalizes widths without breaking symbols" do
    expect(described_class.call(list1).imported_count).to eq(2)
    expect(Master::MedicalDeviceCode.pluck(:gtin)).to contain_exactly("04900000000013", "04900000000037")

    pacemaker = Master::MedicalDeviceCode.find_by(gtin: "04900000000013")
    expect(pacemaker).to have_attributes(name: "ABペースメーカー 12゜Ⅲ", manufacturer: "テスト社", jmdn_code: "12913000",
                                         material_codes: ["710010065"])
    expect(Master::MedicalDeviceCode.find_by(gtin: "04900000000037").material_codes).to eq([])
  end

  it "folds the rows of one GTIN, also across batches, and replaces only the imported list" do
    described_class.call(list1)
    stub_const("MasterImport::CsvImporter::BATCH_SIZE", 1)
    expect(described_class.call(list2).imported_count).to eq(1)
    expect(Master::MedicalDeviceCode.find_by(gtin: "04900000000044"))
      .to have_attributes(name: "新名", manufacturer: "新社", material_codes: %w[730000001 730000002])
    expect(Master::MedicalDeviceCode.count).to eq(3)

    described_class.call(csv("10000009,4900000000051,0,別,04900000000051,1,12913000,710010065,B00211701,社,2022/04/01,メモ"))
    expect(Master::MedicalDeviceCode.pluck(:gtin)).to contain_exactly("04900000000044", "04900000000051")
  end

  it "reads the distributed ZIP as is" do
    Tempfile.create(["list", ".zip"]) do |zip|
      Zip::OutputStream.open(zip.path) do |out|
        out.put_next_entry("CodeMaster_List1.csv")
        out.write(list1.string)
      end
      File.open(zip.path, "rb") { |file| expect(described_class.call(file).imported_count).to eq(2) }
    end
  end

  it "keeps the existing rows when the file is not the code master" do
    described_class.call(list1)
    expect { described_class.call(csv("x,1,0,a,1,1,1,1,1,a,a,a")) }.to raise_error(MasterImport::ImportError)
    expect { described_class.call(csv) }.to raise_error(MasterImport::ImportError)
    expect(Master::MedicalDeviceCode.count).to eq(2)
  end
end

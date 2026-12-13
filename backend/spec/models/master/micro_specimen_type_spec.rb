require "rails_helper"

RSpec.describe Master::MicroSpecimenType do
  describe ".default_culture_receipt_code" do
    def code_for(name, category) = described_class.default_culture_receipt_code(name, category)

    it "splits 口腔・気道・呼吸器 by the 材料名" do
      expect(code_for("口腔内", "口腔・気道・呼吸器")).to eq("160058210")
      expect(code_for("咽頭粘液", "口腔・気道・呼吸器")).to eq("160144410")
      expect(code_for("鼻腔内", "口腔・気道・呼吸器")).to eq("160144410")
      expect(code_for("喀出痰", "口腔・気道・呼吸器")).to eq("160144510")
    end

    it "treats only 胸水・腹水・髄液・関節液 as 穿刺液" do
      expect(code_for("静脈血", "血液・穿刺液")).to eq("160058610")
      expect(code_for("髄液", "血液・穿刺液")).to eq("160144710")
      expect(code_for("骨髄液", "血液・穿刺液")).to eq("160058710")
      expect(code_for("心嚢水", "血液・穿刺液")).to eq("160058710")
    end

    it "splits 泌尿器・生殖器 and maps the rest by 系統" do
      expect(code_for("自然排尿", "泌尿器・生殖器")).to eq("160058410")
      expect(code_for("膣分泌物", "泌尿器・生殖器")).to eq("160144610")
      expect(code_for("胆汁", "消化器")).to eq("160058310")
      expect(code_for("創部", "その他")).to eq("160058710")
      expect(code_for("施設の材料", nil)).to eq("160058710")
    end
  end
end

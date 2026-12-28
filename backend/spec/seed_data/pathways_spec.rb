require "rails_helper"

# 同梱のクリニカルパス(db/seed_data/pathways/*.json)のオーダー雛形。別の環境で適用しても
# 使えるよう、同梱マスタにあるコードだけを指し、上流のリソースの id を持たないこと。
RSpec.describe "db/seed_data/pathways" do
  def self.codes(file, column = "item_code")
    CSV.read(Rails.root.join("db/seed_data", file), headers: true).map { |row| row[column] }
  end

  masters = {
    "rad-order" => ["items", "code", codes("rad_items.csv")],
    "physio-order" => ["items", "code", codes("physio_items.csv")],
    "treatment-order" => ["items", "code", codes("treatment_items.csv")],
    "surgery-order" => ["items", "code", codes("surgery_items.csv")],
    "transfusion-order" => ["products", "productCode", codes("transfusion_products.csv")],
    "lab-order" => ["items", "code", codes("lab_order_items.csv", "order_item_code")]
  }

  Dir[Rails.root.join("db/seed_data/pathways/*.json")].sort.each do |path|
    describe File.basename(path) do
      let(:tasks) do
        JSON.parse(File.read(path))["events"].flat_map { |event| event["oat_units"] }
            .flat_map { |unit| unit["tasks"] }.select { |task| task["order_type"].present? }
      end

      it "同梱マスタにあるコードだけを指す" do
        unknown = tasks.flat_map do |task|
          list, key, known = masters[task["order_type"]]
          next [] if list.nil?

          codes = Array(task["order_values"][list]).map { |line| line[key] }
          (codes - known).map { |code| "#{task['name']}: #{code}" }
        end
        expect(unknown).to be_empty
      end

      it "診療科・医師などの id を持たない" do
        uuid = /\A\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/
        ids = ->(node) do
          case node
          when Hash then node.flat_map { |key, value| key.end_with?("Id") && value.to_s.match?(uuid) ? ["#{key}=#{value}"] : ids.(value) }
          when Array then node.flat_map(&ids)
          else []
          end
        end
        expect(tasks.flat_map { |task| ids.(task["order_values"]) }).to be_empty
      end
    end
  end
end

# This file should contain all the record creation needed to seed the database with its default values.
# The data can then be loaded with the bin/rails db:seed command (or created alongside the database with db:setup).
#
# Examples:
#
#   movies = Movie.create([{ name: "Star Wars" }, { name: "Lord of the Rings" }])
#   Character.create(name: "Luke", movie: movies.first)

# 薬効分類マスタ（日本標準商品分類「87」細分類, 4桁 → 名称）。
# db/seed_data/medicine_types.csv（ヘッダー無し, code,name）から投入する。
# 名称が空の行（一次情報で未確認のコード）はスキップする。
require "csv"

medicine_types_csv = Rails.root.join("db/seed_data/medicine_types.csv")
if File.exist?(medicine_types_csv)
  loaded = 0
  CSV.foreach(medicine_types_csv) do |row|
    code = row[0].to_s.strip
    name = row[1].to_s.strip
    next if code.blank? || name.blank?

    record = Master::MedicineType.find_or_initialize_by(code: code)
    record.name = name
    record.save!
    loaded += 1
  end
  puts "master_medicine_types: seeded #{loaded} rows"
else
  puts "master_medicine_types: #{medicine_types_csv} not found, skipped"
end

# 採取管マスタ。db/seed_data/lab_containers.csv（ヘッダー無し,
# container_code,name,short_name,cap_color,additive,capacity,display_order）から投入する。
# 採取管の呼称・色は施設で変わるため、投入後は画面で直す前提の初期値。
# 既存行は上書きしない（施設で直した内容を消さない）。
containers_csv = Rails.root.join("db/seed_data/lab_containers.csv")
if File.exist?(containers_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(containers_csv) do |row|
    code = row[0].to_s.strip
    name = row[1].to_s.strip
    next if code.blank? || name.blank?

    if Master::LabContainer.exists?(container_code: code)
      skipped += 1
      next
    end

    Master::LabContainer.create!(
      container_code: code,
      name: name,
      short_name: row[2].to_s.strip.presence,
      cap_color: row[3].to_s.strip.presence,
      additive: row[4].to_s.strip.presence,
      capacity: row[5].to_s.strip.presence,
      display_order: row[6].to_s.strip.presence&.to_i
    )
    loaded += 1
  end
  puts "master_lab_containers: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_lab_containers: #{containers_csv} not found, skipped"
end

# 検体 → 既定採取管の紐付け。db/seed_data/lab_specimen_default_containers.csv
# （ヘッダー無し, specimen_code,container_code）から、取込済みの検体マスタに
# 既定採取管を設定する。設定済みの行は上書きしない。検体マスタ未取込の
# コードはスキップされるので、取込後に db:seed を再実行すると反映される。
defaults_csv = Rails.root.join("db/seed_data/lab_specimen_default_containers.csv")
if File.exist?(defaults_csv)
  loaded = 0
  missing = 0
  kept = 0
  CSV.foreach(defaults_csv) do |row|
    specimen_code = row[0].to_s.strip
    container_code = row[1].to_s.strip
    next if specimen_code.blank? || container_code.blank?

    specimen = Master::LabSpecimen.find_by(specimen_code: specimen_code)
    if specimen.nil?
      missing += 1
    elsif specimen.default_container_code.present?
      kept += 1
    else
      specimen.update!(default_container_code: container_code)
      loaded += 1
    end
  end
  puts "master_lab_specimens defaults: set #{loaded} rows (kept #{kept}, specimen not imported #{missing})"
else
  puts "master_lab_specimens defaults: #{defaults_csv} not found, skipped"
end

# 検体検査オーダーのマスタ一式(db/seed_data/lab_order_items.csv /
# lab_panel_items.csv / lab_order_item_layout_cells.csv)。一般病院で日常的に出す
# 検体検査を医科点数表 第2章第3部 第1節 検体検査料(D000〜D015)から拾った初期値。
#   - order_item_code はレセ電算コード(9桁)と同じにしてある(術式・生理検査と同じ理由:
#     施設独自採番とぶつからず、再投入で追加分だけ入る)。1つのレセ電算コードが複数の
#     結果に分かれる包括項目(末梢血液一般検査 → 白血球数・赤血球数…)は「コード-枝番」、
#     レセ電算コードを持たない施設セットは SET-nn。
#   - 名称は点数表の略号(「ＴＰ」「ＢＩＬ／総」)ではなく臨床検査マスターの名称にしてある
#     (docs/lab-order-master-design.md §7 の名称の優先順)。点数表との対応は receipt_code。
#   - jlac_code が入るのは共有項目JLACコードマスタ(JLAC11)の公開分 43+5 項目だけ(§9-1)。
#     JLAC11 の測定法コードは試薬・機器の販売名単位なので(§2)、入れてあるのは
#     「測定法=その他」の代表コードで、施設で使う試薬にあわせて直す前提(§9-3)。
#   - 検体・採取管・院内実施/外注は施設の運用で決まるので、投入後は画面で直す前提。
#     採取管は検体の既定採取管で足りる項目には持たせず、分ける項目(血糖=フッ化管、
#     アンモニア=EDTA管 など)だけに入れてある。
#   - 既存行は上書きしない。パネル構成は行単位、伝票は同名があればマスごとスキップする
#     (施設で直した内容を戻さない)。
lab_order_items_csv = Rails.root.join("db/seed_data/lab_order_items.csv")
if File.exist?(lab_order_items_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(lab_order_items_csv, headers: true) do |row|
    code = row["order_item_code"].to_s.strip
    name = row["name"].to_s.strip
    next if code.blank? || name.blank?

    if Master::LabOrderItem.exists?(order_item_code: code)
      skipped += 1
      next
    end

    Master::LabOrderItem.create!(
      order_item_code: code,
      name: name,
      short_name: row["short_name"].to_s.strip.presence,
      name_kana: row["name_kana"].to_s.strip.presence,
      category: row["category"].to_s.strip.presence,
      specimen_code: row["specimen_code"].to_s.strip.presence,
      container_code: row["container_code"].to_s.strip.presence,
      kind: row["kind"].to_s.strip.presence || "single",
      jlac_code: row["jlac_code"].to_s.strip.presence,
      jlac_code_system: row["jlac_code_system"].to_s.strip.presence,
      execution_type: row["execution_type"].to_s.strip.presence,
      receipt_code: row["receipt_code"].to_s.strip.presence,
      display_order: row["display_order"].to_s.strip.presence&.to_i
    )
    loaded += 1
  end
  puts "master_lab_order_items: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_lab_order_items: #{lab_order_items_csv} not found, skipped"
end

lab_panel_items_csv = Rails.root.join("db/seed_data/lab_panel_items.csv")
if File.exist?(lab_panel_items_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(lab_panel_items_csv, headers: true) do |row|
    panel_code = row["panel_item_code"].to_s.strip
    member_code = row["member_item_code"].to_s.strip
    next if panel_code.blank? || member_code.blank?

    if Master::LabPanelItem.exists?(panel_item_code: panel_code, member_item_code: member_code)
      skipped += 1
      next
    end

    Master::LabPanelItem.create!(
      panel_item_code: panel_code,
      member_item_code: member_code,
      member_type: row["member_type"].to_s.strip.presence || "required",
      display_order: row["display_order"].to_s.strip.presence&.to_i
    )
    loaded += 1
  end
  puts "master_lab_panel_items: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_lab_panel_items: #{lab_panel_items_csv} not found, skipped"
end

# 口腔診査情報標準コード仕様(JDAOES)のコード表。migration でも同じ投入を行う(本番は db:seed が走らない)。
oral_exam_codes = OralExamCodeSeed.load!
puts "master_oral_exam_codes: seeded #{oral_exam_codes.created} rows (kept #{oral_exam_codes.kept})"

# 結果項目と、オーダー項目 → 結果項目の対応。同梱 CSV(多結果項目の分解)を入れてから、
# 単項目オーダー項目 1 件につき同じコードの結果項目を作って 1:1 で対応づける。
# 既存行は上書きしない(migration からも同じ処理を呼ぶ)。
derivation = Master::LabResultItemDerivation.call
puts "master_lab_result_items: csv #{derivation.csv_items} items / #{derivation.csv_mappings} mappings, " \
     "derived #{derivation.created} items / #{derivation.mapped} mappings (kept #{derivation.kept})"

# 基準値を入れる結果項目の単位。1:1 派生で作った結果項目のうち、配布マスタに JLAC が無くて
# 単位が入らなかったものを埋める(基準値は単位が無いと読めないため)。未設定のときだけ入れる。
lab_result_item_units_csv = Rails.root.join("db/seed_data/lab_result_item_units.csv")
if File.exist?(lab_result_item_units_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(lab_result_item_units_csv, headers: true) do |row|
    item = Master::LabResultItem.find_by(result_item_code: row["result_item_code"].to_s.strip)
    if item.nil? || item.display_unit.present?
      skipped += 1
      next
    end

    item.update!(
      display_unit: row["display_unit"].to_s.strip.presence,
      ucum_unit: row["ucum_unit"].to_s.strip.presence
    )
    loaded += 1
  end
  puts "master_lab_result_items(unit): filled #{loaded} rows (kept #{skipped})"
else
  puts "master_lab_result_items(unit): #{lab_result_item_units_csv} not found, skipped"
end

# 結果項目の基準値。JCCLS 共用基準範囲を初期値として同梱する(施設の測定系で値は変わるので、
# 運用前に画面で確認・修正する前提)。同じ項目・性別・年齢帯の行があれば上書きしない。
# 本番の migration からは呼ばない(基準値は施設が決める値のため、初期値の投入は db:seed だけ)。
lab_reference_ranges_csv = Rails.root.join("db/seed_data/lab_reference_ranges.csv")
if File.exist?(lab_reference_ranges_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(lab_reference_ranges_csv, headers: true) do |row|
    code = row["result_item_code"].to_s.strip
    next if code.blank?

    key = {
      result_item_code: code,
      sex: row["sex"].to_s.strip.presence,
      age_from: row["age_from"].to_s.strip.presence&.to_i,
      age_to: row["age_to"].to_s.strip.presence&.to_i,
    }
    panic = {
      panic_lower: row["panic_lower"].to_s.strip.presence,
      panic_upper: row["panic_upper"].to_s.strip.presence,
    }

    existing = Master::LabReferenceRange.find_by(key)
    if existing
      # 既にある行は基準値を上書きしない。パニック値だけは、未設定なら初期値を補う
      # (基準値を先に入れてからパニック値を足したため)。
      fill = panic.reject { |column, value| value.blank? || existing[column].present? }
      existing.update!(fill) if fill.any?
      skipped += 1
      next
    end

    Master::LabReferenceRange.create!(
      key.merge(panic).merge(
        lower_limit: row["lower_limit"].to_s.strip.presence,
        upper_limit: row["upper_limit"].to_s.strip.presence,
        display_order: row["display_order"].to_s.strip.presence&.to_i,
        note: row["note"].to_s.strip.presence
      )
    )
    loaded += 1
  end
  puts "master_lab_reference_ranges: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_lab_reference_ranges: #{lab_reference_ranges_csv} not found, skipped"
end

# 伝票は layout_name ごとに作り、行数・列数はマスの最大位置から決める(部門オーダーと同じ)。
lab_layout_cells_csv = Rails.root.join("db/seed_data/lab_order_item_layout_cells.csv")
if File.exist?(lab_layout_cells_csv)
  cells_by_layout = Hash.new { |hash, key| hash[key] = [] }
  CSV.foreach(lab_layout_cells_csv, headers: true) do |row|
    layout_name = row["layout_name"].to_s.strip
    next if layout_name.blank?

    cells_by_layout[layout_name] << {
      grid_row: row["grid_row"].to_i,
      grid_column: row["grid_column"].to_i,
      cell_type: row["cell_type"].to_s.strip.presence || "item",
      order_item_code: row["order_item_code"].to_s.strip.presence,
      display_name: row["display_name"].to_s.strip.presence
    }
  end

  loaded = 0
  skipped = 0
  cells_by_layout.each_with_index do |(layout_name, cells), index|
    if Master::LabOrderItemLayout.exists?(name: layout_name)
      skipped += 1
      next
    end

    Master::LabOrderItemLayout.transaction do
      layout = Master::LabOrderItemLayout.create!(
        name: layout_name,
        row_count: cells.map { |cell| cell[:grid_row] }.max,
        column_count: cells.map { |cell| cell[:grid_column] }.max,
        display_order: (index + 1) * 10
      )
      cells.each { |cell| Master::LabOrderItemLayoutCell.create!(cell.merge(layout_id: layout.id)) }
    end
    loaded += 1
  end
  puts "master_lab_order_item_layouts: seeded #{loaded} layouts (kept #{skipped})"
else
  puts "master_lab_order_item_layouts: #{lab_layout_cells_csv} not found, skipped"
end

# JJ1017 の部品コードのうち、配布 Excel の別表に無いもの。
# db/seed_data/rad_jj1017_codes.csv（ヘッダー有り）から投入する。
#   - 種別(モダリティ)と左右等は指針本文の表5.2 / 表5.5 にしかコード表が無い
#   - 手元の配布別表は Ver3.3 のため、Ver3.4 で追加されたコードをここで補う
# source=official として入れるので、別表の取込（洗い替え）で消える。
# 別表A を取り込み直したときは db:seed を再実行すること。
# 細菌検査オーダーの独自マスタ3種(検査項目・採取部位・採取方法)。
# いずれも施設で直す前提の初期値なので、既存行は上書きしない。
# 検査項目の receipt_code は塗抹(抗酸菌は蛍光顕微鏡)と抗酸菌培養(液体培地法)だけ。培養は検体種別の
# culture_receipt_code、感受性と培養の加算は施設設定のコードで送るので空。
{
  "micro_order_items" => [Master::MicroOrderItem, :item_code, lambda { |row|
    {
      item_code: row["item_code"].to_s.strip,
      name: row["name"].to_s.strip,
      short_name: row["short_name"].to_s.strip.presence,
      display_order: row["display_order"].to_s.strip.presence&.to_i,
      separate_container: row["separate_container"].to_s.strip == "1",
      billing_method: row["billing_method"].to_s.strip.presence,
      receipt_code: row["receipt_code"].to_s.strip.presence
    }
  }],
  "micro_collection_sites" => [Master::MicroCollectionSite, :code, lambda { |row|
    {
      code: row["code"].to_s.strip,
      name: row["name"].to_s.strip,
      laterality_applicable: row["laterality_applicable"].to_s.strip == "1",
      display_order: row["display_order"].to_s.strip.presence&.to_i
    }
  }],
  "micro_collection_methods" => [Master::MicroCollectionMethod, :code, lambda { |row|
    {
      code: row["code"].to_s.strip,
      name: row["name"].to_s.strip,
      display_order: row["display_order"].to_s.strip.presence&.to_i
    }
  }],
  # 病理検査オーダーのマスタ2種。JAHIS 病理・臨床細胞データ交換規約 Ver.2.1C の
  # 付録-3 サンプルマスタ(LPATHO003 臓器・検査材料 / LPATHO004 採取法)。
  # 臓器は source=official(モデルの既定値)のまま入り、画面からは頻用の印だけを直せる。
  "patho_organs" => [Master::PathoOrgan, :code, lambda { |row|
    {
      code: row["code"].to_s.strip,
      name: row["name"].to_s.strip,
      icd10: row["icd10"].to_s.strip.presence,
      display_order: row["display_order"].to_s.strip.presence&.to_i
    }
  }],
  "patho_collection_methods" => [Master::PathoCollectionMethod, :code, lambda { |row|
    {
      code: row["code"].to_s.strip,
      name: row["name"].to_s.strip,
      display_order: row["display_order"].to_s.strip.presence&.to_i
    }
  }],
  # 指導・管理料の項目(docs/medical-management-order-design.md §2)。施設の規模でコードが分かれる
  # 管理料は 100 床以上 200 床未満の病院のものを入れてある。加算は | 区切り。
  "management_fee_items" => [Master::ManagementFeeItem, :item_code, lambda { |row|
    {
      item_code: row["item_code"].to_s.strip,
      name: row["name"].to_s.strip,
      receipt_code: row["receipt_code"].to_s.strip,
      addition_codes: row["addition_codes"].to_s.split("|").map(&:strip),
      inpatient: row["inpatient"].to_s.strip == "1",
      outpatient: row["outpatient"].to_s.strip == "1",
      monthly_limit: row["monthly_limit"].to_s.strip.presence&.to_i,
      display_order: row["display_order"].to_s.strip.presence&.to_i
    }
  }],
  # 患者の診療上の注意の区分。pictogram が空の行は患者帯に出ない。
  "patient_cautions" => [Master::PatientCaution, :code, lambda { |row|
    {
      code: row["code"].to_s.strip,
      name: row["name"].to_s.strip,
      category: row["category"].to_s.strip,
      pictogram: row["pictogram"].to_s.strip.presence,
      display_order: row["display_order"].to_s.strip.presence&.to_i
    }
  }]
}.each do |basename, (model, key_column, build)|
  csv_path = Rails.root.join("db/seed_data/#{basename}.csv")
  unless File.exist?(csv_path)
    puts "#{model.table_name}: #{csv_path} not found, skipped"
    next
  end

  loaded = 0
  kept = 0
  CSV.foreach(csv_path, headers: true) do |row|
    attrs = build.call(row)
    next if attrs[key_column].blank? || attrs[:name].blank?

    if model.exists?(key_column => attrs[key_column])
      kept += 1
      next
    end

    model.create!(attrs)
    loaded += 1
  end
  puts "#{model.table_name}: seeded #{loaded} rows (kept #{kept})"
end

# 頻用菌(細菌検査オーダーの目的菌欄にチェックボックスで直接並べる菌)の初期セット。
# db/seed_data/micro_frequent_organisms.csv（ヘッダー有り, code,name,category）の
# JANIS 病原体コードに frequent を立てる。name/category は人が読むための欄で、
# 突き合わせはコードだけで行う（名称がずれていれば警告して印は立てる）。
# 菌マスタ(JANIS 配布ファイル)が未取込だとコードが無いのでスキップされる。
# 取込後に db:seed を再実行すると反映される。
# 既に立っている印は触らず、印を消した菌は再実行で戻る（他のマスタと同じく初期値の投入）。
frequent_csv = Rails.root.join("db/seed_data/micro_frequent_organisms.csv")
if File.exist?(frequent_csv)
  marked = 0
  kept = 0
  missing = []
  CSV.foreach(frequent_csv, headers: true) do |row|
    code = row["code"].to_s.strip
    name = row["name"].to_s.strip
    next if code.blank?

    organism = Master::MicroOrganism.find_by(code: code)
    if organism.nil?
      missing << code
      next
    end

    if name.present? && organism.name != name
      puts "master_micro_organisms: code #{code} の菌名が CSV と違います (#{organism.name.inspect})"
    end

    if organism.frequent?
      kept += 1
    else
      organism.update!(frequent: true)
      marked += 1
    end
  end
  puts "master_micro_organisms frequent: marked #{marked} rows " \
       "(kept #{kept}, organism not imported #{missing.size}#{missing.empty? ? '' : ": #{missing.join(', ')}"})"
else
  puts "master_micro_organisms frequent: #{frequent_csv} not found, skipped"
end

# 頻用抗菌薬(細菌検査結果の薬剤感受性欄に直接並べる薬)の初期セット。
# db/seed_data/micro_frequent_antimicrobials.csv（ヘッダー有り, code,name,abbreviation）の
# JANIS 抗菌薬コードに frequent を立てる。name/abbreviation は人が読むための欄で、
# 突き合わせはコードだけで行う（名称がずれていれば警告して印は立てる）。
# 抗菌薬マスタ(JANIS 配布ファイル)が未取込だとコードが無いのでスキップされる。
# 取込後に db:seed を再実行すると反映される。
frequent_drug_csv = Rails.root.join("db/seed_data/micro_frequent_antimicrobials.csv")
if File.exist?(frequent_drug_csv)
  marked = 0
  kept = 0
  missing = []
  CSV.foreach(frequent_drug_csv, headers: true) do |row|
    code = row["code"].to_s.strip
    name = row["name"].to_s.strip
    next if code.blank?

    drug = Master::MicroAntimicrobial.find_by(code: code)
    if drug.nil?
      missing << code
      next
    end

    if name.present? && drug.name != name
      puts "master_micro_antimicrobials: code #{code} の薬剤名が CSV と違います (#{drug.name.inspect})"
    end

    if drug.frequent?
      kept += 1
    else
      drug.update!(frequent: true)
      marked += 1
    end
  end
  puts "master_micro_antimicrobials frequent: marked #{marked} rows " \
       "(kept #{kept}, antimicrobial not imported #{missing.size}#{missing.empty? ? '' : ": #{missing.join(', ')}"})"
else
  puts "master_micro_antimicrobials frequent: #{frequent_drug_csv} not found, skipped"
end

rad_codes_csv = Rails.root.join("db/seed_data/rad_jj1017_codes.csv")
if File.exist?(rad_codes_csv)
  loaded = 0
  # 掲載順は要素ごとの現在の最大値の後ろに積む。Ver3.4 の追加コードが、取込済みの
  # 別表(Ver3.3)の並びの末尾に付くようにするため。
  order_by_element = Master::RadJj1017Code.group(:element).maximum(:display_order)
  order_by_element.default = 0
  CSV.foreach(rad_codes_csv, headers: true) do |row|
    element = row["element"].to_s.strip
    code = row["code"].to_s.strip
    name = row["name"].to_s.strip
    next if element.blank? || code.blank? || name.blank?

    record = Master::RadJj1017Code.find_or_initialize_by(element: element, code: code)
    order_by_element[element] = (order_by_element[element] || 0) + 10 if record.new_record?
    record.assign_attributes(
      name: name,
      name_english: row["name_english"].to_s.strip.presence,
      common_name: row["common_name"].to_s.strip.presence,
      jj_version: row["jj_version"].to_s.strip.presence,
      note: row["note"].to_s.strip.presence,
      source: Master::RadJj1017Code::OFFICIAL,
      display_order: record.display_order || order_by_element[element]
    )
    record.save!
    loaded += 1
  end
  puts "master_rad_jj1017_codes: seeded #{loaded} rows"
else
  puts "master_rad_jj1017_codes: #{rad_codes_csv} not found, skipped"
end

# 放射線検査の器材マスタ(db/seed_data/rad_materials.csv)。施設が採用している製品を
# 登録する台帳なので、ここに入れるのは一般病院で使う代表的な物品の初期値。
# receipt_material_code はレセプト電算の特定器材コードで、算定対象でない物品(留置針・
# 三方活栓など)は空。製品名・メーカー・型番は施設で入れ替える前提なので入れていない。
# 既存行は上書きしない。
rad_materials_csv = Rails.root.join("db/seed_data/rad_materials.csv")
if File.exist?(rad_materials_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(rad_materials_csv, headers: true) do |row|
    code = row["material_code"].to_s.strip
    name = row["name"].to_s.strip
    next if code.blank? || name.blank?

    if Master::RadMaterial.exists?(material_code: code)
      skipped += 1
      next
    end

    Master::RadMaterial.create!(
      material_code: code,
      name: name,
      name_kana: row["name_kana"].to_s.strip.presence,
      unit_name: row["unit_name"].to_s.strip.presence,
      receipt_material_code: row["receipt_material_code"].to_s.strip.presence,
      display_order: row["display_order"].to_s.strip.presence&.to_i
    )
    loaded += 1
  end
  puts "master_rad_materials: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_rad_materials: #{rad_materials_csv} not found, skipped"
end

# 放射線検査の実施入力用データセット(db/seed_data/rad_datasets.csv /
# rad_dataset_details.csv)。実施入力に初期表示する手技料・造影剤・器材の組み合わせで、
# 撮影項目からは master_rad_items.dataset_code で参照する。
#   - 手技(procedure)は点数表 第2章第4部(画像診断)の写真診断・撮影・電子画像管理加算・
#     造影剤注入手技。**CT/MRI の撮影料は装置の列数・テスラ数で点数が変わる**ので、
#     入れてあるのは代表的な区分(CT=64列以上128列未満 / MRI=1.5T以上3T未満)。
#     施設の装置にあわせて画面で差し替える前提。画像診断管理加算は月単位の算定なので入れない。
#   - 造影剤(medicine)は薬価収載の製剤単位。数量は製剤の単位(シリンジなら1筒、散剤ならg)。
#   - 「使ったときだけ足す」明細は初期値OFF(default_selected=0)で候補として並べてある
#     (単純CTの造影剤一式・MRIの造影加算など)。実施入力の「造影剤を追加」等はこの候補から選ぶ。
#   - 明細は参照先マスタ(診療行為・医薬品・器材)の存在を確かめない(未取込でも投入され、
#     取込後に名称が出る)。処置・生理検査のデータセットと同じ扱い。
#   - 既存のデータセットは明細ごとスキップする(施設で直した内容を戻さない)。
rad_datasets_csv = Rails.root.join("db/seed_data/rad_datasets.csv")
rad_dataset_details_csv = Rails.root.join("db/seed_data/rad_dataset_details.csv")
if File.exist?(rad_datasets_csv) && File.exist?(rad_dataset_details_csv)
  details_by_dataset = Hash.new { |hash, key| hash[key] = [] }
  CSV.foreach(rad_dataset_details_csv, headers: true) do |row|
    dataset_code = row["dataset_code"].to_s.strip
    code = row["code"].to_s.strip
    next if dataset_code.blank? || code.blank?

    details_by_dataset[dataset_code] << {
      detail_type: row["detail_type"].to_s.strip,
      code: code,
      default_quantity: row["default_quantity"].to_s.strip.presence,
      route_code: row["route_code"].to_s.strip.presence,
      default_selected: row["default_selected"].to_s.strip != "0",
      display_order: row["display_order"].to_s.strip.presence&.to_i
    }
  end

  loaded = 0
  skipped = 0
  detail_count = 0
  CSV.foreach(rad_datasets_csv, headers: true) do |row|
    code = row["dataset_code"].to_s.strip
    name = row["name"].to_s.strip
    next if code.blank? || name.blank?

    if Master::RadDataset.exists?(dataset_code: code)
      skipped += 1
      next
    end

    Master::RadDataset.transaction do
      Master::RadDataset.create!(
        dataset_code: code,
        name: name,
        name_kana: row["name_kana"].to_s.strip.presence,
        display_order: row["display_order"].to_s.strip.presence&.to_i
      )
      details_by_dataset[code].each do |detail|
        Master::RadDatasetDetail.create!(detail.merge(dataset_code: code))
        detail_count += 1
      end
    end
    loaded += 1
  end
  puts "master_rad_datasets: seeded #{loaded} rows with #{detail_count} details (kept #{skipped})"
else
  puts "master_rad_datasets: #{rad_datasets_csv} or #{rad_dataset_details_csv} not found, skipped"
end

# 放射線オーダーのマスタ一式(db/seed_data/rad_items.csv / rad_set_items.csv /
# rad_item_layout_cells.csv)。一般病院で日常的に出す撮影を、頻用コード表(別表F)の
# 32桁コードを要素に分解して作った初期値。
#   - item_code は数字6桁の連番(画面の自動採番と同じ形)、セットは S00001〜。
#     名称は頻用コード表のコード意味そのままで、現場の呼び名は short_name に置く。
#   - jj1017_code は要素から保存時に合成されるので CSV には持たせない(セットは要素を持たない)。
#   - **単純撮影(種別1、およびポータブルG)はグループ化可・予約不要**、それ以外の
#     モダリティ(CT・MRI・透視・血管撮影・核医学・骨塩定量・乳房)は**単独オーダー・予約必須**。
#     予約必須の項目は単独オーダーでなければならない(Master::RadItem の検証)ので、この2つは連動する。
#     セットの構成にできるのはグループ化可の項目だけなので、セットは単純撮影だけで組んである。
#   - Ver3.3 の頻用コード表に無い種別(F=乳房X線撮影 / G=ポータブル)は、対応する単純撮影の
#     要素を借りて種別だけ差し替えてある(Ver3.4 で新設された種別。db/seed_data/rad_jj1017_codes.csv 参照)。
#   - 所要時間は予約枠を押さえる目安の初期値。予約枠(appointment_schedule_id)は施設ごとに
#     作るものなので入れていない。実施入力のデータセット(dataset_code)は撮影区分ごとに
#     上の rad_datasets.csv のものを割り当ててある(セットは撮影そのものではないので持たない)。
#   - receipt_code は割り当てたデータセットの撮影料(単純撮影・乳房撮影・造影剤使用撮影はデジタル撮影、
#     CT・MRI はデータセットと同じ装置区分)。site_comment_code は撮影部位の選択式コメント(820 系)で、
#     部位が 1 つに決まる単純撮影・CT・MRI だけに入れてある。四肢・肩・股関節は左右などを書き足す
#     830 系になり、胸腹部・全脊椎は部位が 2 つになるので空。
#   - 既存行は上書きしない。セット構成は行単位、伝票は同名があればマスごとスキップする
#     (施設で直した内容を戻さない)。
rad_items_csv = Rails.root.join("db/seed_data/rad_items.csv")
if File.exist?(rad_items_csv)
  # 要素の列は「要素名 + _code」の規則で決まるので、要素が増えてもここは触らずに済む。
  rad_element_columns = Master::RadItem::ELEMENT_COLUMNS.values + [:generic_extension_code]
  loaded = 0
  skipped = 0
  CSV.foreach(rad_items_csv, headers: true) do |row|
    code = row["item_code"].to_s.strip
    name = row["name"].to_s.strip
    next if code.blank? || name.blank?

    if Master::RadItem.exists?(item_code: code)
      skipped += 1
      next
    end

    attrs = {
      item_code: code,
      name: name,
      short_name: row["short_name"].to_s.strip.presence,
      name_kana: row["name_kana"].to_s.strip.presence,
      kind: row["kind"].to_s.strip.presence || "single",
      groupable: row["groupable"].to_s.strip != "0",
      requires_appointment: row["requires_appointment"].to_s.strip == "1",
      requires_perform_input: row["requires_perform_input"].to_s.strip != "0",
      receipt_code: row["receipt_code"].to_s.strip.presence,
      site_comment_code: row["site_comment_code"].to_s.strip.presence,
      dataset_code: row["dataset_code"].to_s.strip.presence,
      duration_minutes: row["duration_minutes"].to_s.strip.presence&.to_i,
      display_order: row["display_order"].to_s.strip.presence&.to_i
    }
    rad_element_columns.each { |column| attrs[column] = row[column.to_s].to_s.strip.presence }
    Master::RadItem.create!(attrs)
    loaded += 1
  end
  puts "master_rad_items: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_rad_items: #{rad_items_csv} not found, skipped"
end

rad_set_items_csv = Rails.root.join("db/seed_data/rad_set_items.csv")
if File.exist?(rad_set_items_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(rad_set_items_csv, headers: true) do |row|
    set_code = row["set_item_code"].to_s.strip
    member_code = row["member_item_code"].to_s.strip
    next if set_code.blank? || member_code.blank?

    if Master::RadSetItem.exists?(set_item_code: set_code, member_item_code: member_code)
      skipped += 1
      next
    end

    Master::RadSetItem.create!(
      set_item_code: set_code,
      member_item_code: member_code,
      display_order: row["display_order"].to_s.strip.presence&.to_i
    )
    loaded += 1
  end
  puts "master_rad_set_items: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_rad_set_items: #{rad_set_items_csv} not found, skipped"
end

# 伝票は layout_name ごとに作り、行数・列数はマスの最大位置から決める(検体検査と同じ)。
rad_layout_cells_csv = Rails.root.join("db/seed_data/rad_item_layout_cells.csv")
if File.exist?(rad_layout_cells_csv)
  cells_by_layout = Hash.new { |hash, key| hash[key] = [] }
  CSV.foreach(rad_layout_cells_csv, headers: true) do |row|
    layout_name = row["layout_name"].to_s.strip
    next if layout_name.blank?

    cells_by_layout[layout_name] << {
      grid_row: row["grid_row"].to_i,
      grid_column: row["grid_column"].to_i,
      cell_type: row["cell_type"].to_s.strip.presence || "item",
      item_code: row["item_code"].to_s.strip.presence,
      display_name: row["display_name"].to_s.strip.presence
    }
  end

  loaded = 0
  skipped = 0
  cells_by_layout.each_with_index do |(layout_name, cells), index|
    if Master::RadItemLayout.exists?(name: layout_name)
      skipped += 1
      next
    end

    Master::RadItemLayout.transaction do
      layout = Master::RadItemLayout.create!(
        name: layout_name,
        row_count: cells.map { |cell| cell[:grid_row] }.max,
        column_count: cells.map { |cell| cell[:grid_column] }.max,
        display_order: (index + 1) * 10
      )
      cells.each { |cell| Master::RadItemLayoutCell.create!(cell.merge(layout_id: layout.id)) }
    end
    loaded += 1
  end
  puts "master_rad_item_layouts: seeded #{loaded} layouts (kept #{skipped})"
else
  puts "master_rad_item_layouts: #{rad_layout_cells_csv} not found, skipped"
end

# 生理検査の検査種別マスタ。db/seed_data/physio_exam_types.csv（ヘッダー無し,
# exam_type_code,name,short_name,name_kana,display_order）から投入する。
# 生理検査は JJ1017 に収載されておらず配布マスタも無いので、放射線のモダリティに
# 当たる分類はここで初期値を用意する。粒度は施設で変わるため、投入後は画面で
# 直す前提。既存行は上書きしない（施設で直した内容を消さない）。
physio_exam_types_csv = Rails.root.join("db/seed_data/physio_exam_types.csv")
if File.exist?(physio_exam_types_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(physio_exam_types_csv) do |row|
    code = row[0].to_s.strip
    name = row[1].to_s.strip
    next if code.blank? || name.blank?

    if Master::PhysioExamType.exists?(exam_type_code: code)
      skipped += 1
      next
    end

    Master::PhysioExamType.create!(
      exam_type_code: code,
      name: name,
      short_name: row[2].to_s.strip.presence,
      name_kana: row[3].to_s.strip.presence,
      display_order: row[4].to_s.strip.presence&.to_i
    )
    loaded += 1
  end
  puts "master_physio_exam_types: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_physio_exam_types: #{physio_exam_types_csv} not found, skipped"
end

# 内視鏡の検査種別マスタ。db/seed_data/endoscopy_exam_types.csv（ヘッダー無し,
# exam_type_code,name,short_name,name_kana,display_order,jed_exam_category）から
# 投入する。JED(Japan Endoscopy Database)の4区分(上部・小腸・下部・ERCP)を
# 初期値とし、JED 対象外の気管支鏡も施設追加の例として含める。粒度は施設で
# 変わるため、投入後は画面で直す前提。既存行は上書きしない（施設で直した内容を
# 消さない）。
endoscopy_exam_types_csv = Rails.root.join("db/seed_data/endoscopy_exam_types.csv")
if File.exist?(endoscopy_exam_types_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(endoscopy_exam_types_csv) do |row|
    code = row[0].to_s.strip
    name = row[1].to_s.strip
    next if code.blank? || name.blank?

    if Master::EndoscopyExamType.exists?(exam_type_code: code)
      skipped += 1
      next
    end

    Master::EndoscopyExamType.create!(
      exam_type_code: code,
      name: name,
      short_name: row[2].to_s.strip.presence,
      name_kana: row[3].to_s.strip.presence,
      display_order: row[4].to_s.strip.presence&.to_i,
      jed_exam_category: row[5].to_s.strip.presence
    )
    loaded += 1
  end
  puts "master_endoscopy_exam_types: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_endoscopy_exam_types: #{endoscopy_exam_types_csv} not found, skipped"
end

# 術式の種別(分類)マスタ。db/seed_data/surgery_categories.csv（ヘッダー無し,
# category_code,parent_code,name,name_kana,display_order）から投入する。
# 医科点数表 第2章第10部 手術 第1節 手術料 の「第1款〜第11款」と、その中の
# 部位区分を初期値とする(親が先に並んでいる前提。子から先に入れると親が無くて
# 落ちる)。分類名は改定で変わりうるうえ、施設によって使う深さも違うので、投入後は
# 画面で直す前提。既存行は上書きしない（施設で直した内容を消さない）。
surgery_categories_csv = Rails.root.join("db/seed_data/surgery_categories.csv")
if File.exist?(surgery_categories_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(surgery_categories_csv) do |row|
    code = row[0].to_s.strip
    name = row[2].to_s.strip
    next if code.blank? || name.blank?

    if Master::SurgeryCategory.exists?(category_code: code)
      skipped += 1
      next
    end

    Master::SurgeryCategory.create!(
      category_code: code,
      parent_code: row[1].to_s.strip.presence,
      name: name,
      name_kana: row[3].to_s.strip.presence,
      display_order: row[4].to_s.strip.presence&.to_i
    )
    loaded += 1
  end
  puts "master_surgery_categories: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_surgery_categories: #{surgery_categories_csv} not found, skipped"
end

# 術式マスタ。db/seed_data/surgery_items.csv（ヘッダー有り）から投入する。
# 一般病院で使う代表的な術式を診療科ごとに拾った初期値で、点数表 K 章の名称・
# レセ電算コードをそのまま使う。item_code はレセ電算コード(9桁)と同じにしてある。
#   - 施設独自採番(000001 のような連番)とぶつからない
#   - 再投入しても同じ行を指すので、追加分だけが入る
# 既定値(所要時間・到達法・体位・麻酔方法)と左右必須は施設の運用で変わるので、
# 投入後は画面で直す前提。既存行は上書きしない（施設で直した内容を消さない）。
# 種別(category_code)は surgery_categories.csv の分類コードを指す。
surgery_items_csv = Rails.root.join("db/seed_data/surgery_items.csv")
if File.exist?(surgery_items_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(surgery_items_csv, headers: true) do |row|
    code = row["item_code"].to_s.strip
    name = row["name"].to_s.strip
    next if code.blank? || name.blank?

    if Master::SurgeryItem.exists?(item_code: code)
      skipped += 1
      next
    end

    Master::SurgeryItem.create!(
      item_code: code,
      name: name,
      short_name: row["short_name"].to_s.strip.presence,
      name_kana: row["name_kana"].to_s.strip.presence,
      receipt_code: row["receipt_code"].to_s.strip.presence,
      category_code: row["category_code"].to_s.strip.presence,
      default_duration_minutes: row["default_duration_minutes"].to_s.strip.presence&.to_i,
      default_approach: row["default_approach"].to_s.strip.presence,
      default_position: row["default_position"].to_s.strip.presence,
      default_anesthesia_methods: row["default_anesthesia_methods"].to_s.strip.presence,
      requires_laterality: row["requires_laterality"].to_s.strip == "1",
      display_order: row["display_order"].to_s.strip.presence&.to_i
    )
    loaded += 1
  end
  puts "master_surgery_items: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_surgery_items: #{surgery_items_csv} not found, skipped"
end

# 部門オーダー(生理検査・処置・内視鏡)の項目マスタ一式を CSV から投入する共通処理。
# いずれも「項目 → セット構成 → 実施入力データセット＋明細 → 伝票レイアウト」の
# 同型 4 テーブルなので、モデルと CSV の接頭辞だけ差し替えて使う。
#
#   #{prefix}_items.csv              (ヘッダー有り) item_code,name,short_name,name_kana,kind,
#                                    [exam_type_code,]receipt_code,dataset_code,
#                                    requires_perform_input,[groupable,requires_appointment,
#                                    duration_minutes,]display_order
#   #{prefix}_set_items.csv          set_item_code,member_item_code,display_order
#   #{prefix}_datasets.csv           dataset_code,name,name_kana,display_order
#   #{prefix}_dataset_details.csv    dataset_code,detail_type,code,[default_quantity,route_code,]
#                                    default_selected,display_order
#   #{prefix}_item_layout_cells.csv  layout_name,grid_row,grid_column,cell_type,item_code,display_name
#
# [ ] の列は部門ごとに有る無しが分かれる(検査種別は生理検査・内視鏡だけ、単独オーダー/予約と
# 薬剤の数量・経路は内視鏡だけ)。CSV に列が無ければモデルの既定値のままにする。
#
# 共通の考え方:
#   - item_code はレセ電算コード(9桁)と同じにしてある(術式マスタと同じ理由: 施設独自採番と
#     ぶつからず、再投入で追加分だけ入る)。1つのレセ電算コードを複数の項目に分ける場合は
#     「コード-枝番」、セットは SET-nn(レセ電算コードを持たない)。内視鏡だけは項目コードを
#     画面の自動採番と同じ数字6桁にしてある(§内視鏡のコメント)。
#   - 実施入力の手技明細はデータセットからしか展開されない(項目の receipt_code は実施時に
#     使わない)ので、項目ごとに自身の手技料を初期値ONで持つデータセットを添える。
#     明細は診療行為マスタの存在を確かめない(未取込でも投入され、取込後に名称が出る)。
#   - 既存行は上書きしない。データセットは明細ごと、レイアウトは同名があればマスごと、
#     セット構成は行単位でスキップする(施設で直した内容を戻さない)。
seed_department_order_masters = lambda do |prefix, models|
  items_csv = Rails.root.join("db/seed_data/#{prefix}_items.csv")
  if File.exist?(items_csv)
    loaded = 0
    skipped = 0
    CSV.foreach(items_csv, headers: true) do |row|
      code = row["item_code"].to_s.strip
      name = row["name"].to_s.strip
      next if code.blank? || name.blank?

      if models[:item].exists?(item_code: code)
        skipped += 1
        next
      end

      attrs = {
        item_code: code,
        name: name,
        short_name: row["short_name"].to_s.strip.presence,
        name_kana: row["name_kana"].to_s.strip.presence,
        kind: row["kind"].to_s.strip.presence || "single",
        receipt_code: row["receipt_code"].to_s.strip.presence,
        dataset_code: row["dataset_code"].to_s.strip.presence,
        requires_perform_input: row["requires_perform_input"].to_s.strip != "0",
        display_order: row["display_order"].to_s.strip.presence&.to_i
      }
      # 検査種別は生理検査・内視鏡だけが持つ(処置の CSV には列が無い)。
      attrs[:exam_type_code] = row["exam_type_code"].to_s.strip.presence if row.include?("exam_type_code")
      # 単独オーダー・予約は内視鏡だけが持つ(生理検査・処置はモデルの既定値のまま)。
      attrs[:groupable] = row["groupable"].to_s.strip != "0" if row.include?("groupable")
      if row.include?("requires_appointment")
        attrs[:requires_appointment] = row["requires_appointment"].to_s.strip == "1"
      end
      if row.include?("duration_minutes")
        attrs[:duration_minutes] = row["duration_minutes"].to_s.strip.presence&.to_i
      end
      models[:item].create!(attrs)
      loaded += 1
    end
    puts "#{models[:item].table_name}: seeded #{loaded} rows (kept #{skipped})"
  else
    puts "#{models[:item].table_name}: #{items_csv} not found, skipped"
  end

  set_items_csv = Rails.root.join("db/seed_data/#{prefix}_set_items.csv")
  if File.exist?(set_items_csv)
    loaded = 0
    skipped = 0
    CSV.foreach(set_items_csv, headers: true) do |row|
      set_code = row["set_item_code"].to_s.strip
      member_code = row["member_item_code"].to_s.strip
      next if set_code.blank? || member_code.blank?

      if models[:set_item].exists?(set_item_code: set_code, member_item_code: member_code)
        skipped += 1
        next
      end

      models[:set_item].create!(
        set_item_code: set_code,
        member_item_code: member_code,
        display_order: row["display_order"].to_s.strip.presence&.to_i
      )
      loaded += 1
    end
    puts "#{models[:set_item].table_name}: seeded #{loaded} rows (kept #{skipped})"
  else
    puts "#{models[:set_item].table_name}: #{set_items_csv} not found, skipped"
  end

  datasets_csv = Rails.root.join("db/seed_data/#{prefix}_datasets.csv")
  details_csv = Rails.root.join("db/seed_data/#{prefix}_dataset_details.csv")
  if File.exist?(datasets_csv) && File.exist?(details_csv)
    details_by_dataset = Hash.new { |h, k| h[k] = [] }
    CSV.foreach(details_csv, headers: true) do |row|
      dataset_code = row["dataset_code"].to_s.strip
      code = row["code"].to_s.strip
      next if dataset_code.blank? || code.blank?

      detail = {
        detail_type: row["detail_type"].to_s.strip,
        code: code,
        default_selected: row["default_selected"].to_s.strip != "0",
        display_order: row["display_order"].to_s.strip.presence&.to_i
      }
      # 数量・経路は薬剤と器材を持つ部門(内視鏡)だけが列に持つ。
      if row.include?("default_quantity")
        detail[:default_quantity] = row["default_quantity"].to_s.strip.presence
      end
      detail[:route_code] = row["route_code"].to_s.strip.presence if row.include?("route_code")
      details_by_dataset[dataset_code] << detail
    end

    loaded = 0
    skipped = 0
    detail_count = 0
    CSV.foreach(datasets_csv, headers: true) do |row|
      code = row["dataset_code"].to_s.strip
      name = row["name"].to_s.strip
      next if code.blank? || name.blank?

      if models[:dataset].exists?(dataset_code: code)
        skipped += 1
        next
      end

      models[:dataset].transaction do
        models[:dataset].create!(
          dataset_code: code,
          name: name,
          name_kana: row["name_kana"].to_s.strip.presence,
          display_order: row["display_order"].to_s.strip.presence&.to_i
        )
        details_by_dataset[code].each do |detail|
          models[:dataset_detail].create!(detail.merge(dataset_code: code))
          detail_count += 1
        end
      end
      loaded += 1
    end
    puts "#{models[:dataset].table_name}: seeded #{loaded} rows with #{detail_count} details (kept #{skipped})"
  else
    puts "#{models[:dataset].table_name}: #{datasets_csv} or #{details_csv} not found, skipped"
  end

  # レイアウトは layout_name ごとに作り、行数・列数はマスの最大位置から決める。
  layout_cells_csv = Rails.root.join("db/seed_data/#{prefix}_item_layout_cells.csv")
  if File.exist?(layout_cells_csv)
    cells_by_layout = Hash.new { |h, k| h[k] = [] }
    CSV.foreach(layout_cells_csv, headers: true) do |row|
      layout_name = row["layout_name"].to_s.strip
      next if layout_name.blank?

      cells_by_layout[layout_name] << {
        grid_row: row["grid_row"].to_i,
        grid_column: row["grid_column"].to_i,
        cell_type: row["cell_type"].to_s.strip.presence || "item",
        item_code: row["item_code"].to_s.strip.presence,
        display_name: row["display_name"].to_s.strip.presence
      }
    end

    loaded = 0
    skipped = 0
    cells_by_layout.each_with_index do |(layout_name, cells), index|
      if models[:layout].exists?(name: layout_name)
        skipped += 1
        next
      end

      models[:layout].transaction do
        layout = models[:layout].create!(
          name: layout_name,
          row_count: cells.map { |c| c[:grid_row] }.max,
          column_count: cells.map { |c| c[:grid_column] }.max,
          display_order: (index + 1) * 10
        )
        cells.each { |cell| models[:layout_cell].create!(cell.merge(layout_id: layout.id)) }
      end
      loaded += 1
    end
    puts "#{models[:layout].table_name}: seeded #{loaded} layouts (kept #{skipped})"
  else
    puts "#{models[:layout].table_name}: #{layout_cells_csv} not found, skipped"
  end
end

# 生理検査オーダーのマスタ一式(db/seed_data/physio_*.csv)。生理検査は JJ1017 のような
# 配布マスタが無いので、一般病院で使う代表的な検査を医科点数表 D 章(生体検査)から
# 拾った初期値。断層撮影法(その他)を頸動脈・甲状腺・乳腺… に分ける等、1 コードを
# 複数項目にした所は枝番。伝票は検査種別ごとに 1 行(左端がラベル)で、マスの表示名は
# 短い略称にしてある(マスは 34px 固定で正式名は折り返して欠ける。処置も同じ)。
seed_department_order_masters.call("physio", {
  item: Master::PhysioItem,
  set_item: Master::PhysioSetItem,
  dataset: Master::PhysioDataset,
  dataset_detail: Master::PhysioDatasetDetail,
  layout: Master::PhysioItemLayout,
  layout_cell: Master::PhysioItemLayoutCell
})

# 処置オーダーのマスタ一式(db/seed_data/treatment_*.csv)。医科点数表 J 章(処置)から
# 病棟・外来で日常的に使う処置を拾った初期値。処置は検査種別を持たないので、
# 伝票のラベル行(創傷・皮膚 / 呼吸器 / 消化器 / 泌尿器 / 整形・固定 / 穿刺・救急 /
# 耳鼻咽喉 / 眼科 / セット)が分類の代わり。面積・部位で点数が分かれる処置は代表的な
# 区分だけ入れてあり、他の区分は施設で足す前提。
seed_department_order_masters.call("treatment", {
  item: Master::TreatmentItem,
  set_item: Master::TreatmentSetItem,
  dataset: Master::TreatmentDataset,
  dataset_detail: Master::TreatmentDatasetDetail,
  layout: Master::TreatmentItemLayout,
  layout_cell: Master::TreatmentItemLayoutCell
})

# 内視鏡オーダーのマスタ一式(db/seed_data/endoscopy_*.csv)。一般病院で日常的に出す
# 内視鏡の検査と治療を、医科点数表 D 章(内視鏡検査 D295〜D325)と K 章(内視鏡的〜の手術)から
# 拾った初期値。検査種別(exam_type_code)は上の endoscopy_exam_types.csv のコード。
#   - **項目コードは画面の自動採番と同じ数字6桁の連番**(セットは S00001〜)。内視鏡は
#     1つのレセ電算コードに経口/経鼻/鎮静下のような運用上の区別がぶら下がり(JED にも
#     オーダー項目のコード体系が無い / docs/endoscopy-order-design.md §1)、レセ電算コードを
#     項目コードにすると枝番だらけになるため。点数表との対応は receipt_code。
#   - **内視鏡室の枠を使う検査・治療は予約必須(=単独オーダー)、その場で行うものは予約不要**。
#     予約不要なのは緊急内視鏡・直腸鏡・肛門鏡・喉頭/鼻咽腔/嚥下内視鏡・膀胱鏡で、
#     セットに入れられるのはこの予約不要の項目だけ(予約必須は単独オーダーになる)。
#     所要時間は予約枠を押さえる目安で、予約枠(appointment_schedule_id)は施設ごとに作る
#     ものなので入れていない。
#   - データセットは検査・治療ごとに 1 つ。手技料に加えて、内視鏡で実際に使う
#     前処置(消泡剤・咽頭麻酔)・鎮痙剤・鎮静剤・拮抗剤・色素・前処置薬と、
#     粘膜下注入材・結紮セット・カプセル・胆道ドレナージ材料を並べてある。
#     **使ったときだけ足すものは初期値OFF**(鎮静剤・生検・色素・前処置薬など)で、
#     実施入力の「薬剤を追加」「器材を追加」はこの候補から開く(§3.1)。
#   - 検査目的・特別指示の既定テンプレートは検査種別ごとに施設で決めるものなので入れない。
seed_department_order_masters.call("endoscopy", {
  item: Master::EndoscopyItem,
  set_item: Master::EndoscopySetItem,
  dataset: Master::EndoscopyDataset,
  dataset_detail: Master::EndoscopyDatasetDetail,
  layout: Master::EndoscopyItemLayout,
  layout_cell: Master::EndoscopyItemLayoutCell
})

# 輸血製剤マスタ。db/seed_data/transfusion_products.csv（ヘッダー有り）から投入する。
# 日赤の血液製剤(赤血球・血漿・血小板)を医薬品マスタの収載単位で拾った初期値で、
# item_code はレセ電算の医薬品コード(9桁)と同じにしてある(術式・生理検査と同じ理由:
# 施設独自採番とぶつからず、再投入で追加分だけ入る)。自己血は薬価収載が無いので
# AUTO-xx。アルブミン等の血漿分画製剤は注射オーダーで扱う前提で入れていない。
# 交差適合試験の要否(requires_crossmatch)は赤血球系と貯血式自己血だけ 1 にしてあるが、
# 運用は施設で決めるので投入後は画面で直す前提。既存行は上書きしない。
transfusion_products_csv = Rails.root.join("db/seed_data/transfusion_products.csv")
if File.exist?(transfusion_products_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(transfusion_products_csv, headers: true) do |row|
    code = row["item_code"].to_s.strip
    name = row["name"].to_s.strip
    next if code.blank? || name.blank?

    if Master::TransfusionProduct.exists?(item_code: code)
      skipped += 1
      next
    end

    Master::TransfusionProduct.create!(
      item_code: code,
      name: name,
      name_kana: row["name_kana"].to_s.strip.presence,
      abbreviation: row["abbreviation"].to_s.strip.presence,
      category: row["category"].to_s.strip.presence || "rbc",
      unit_label: row["unit_label"].to_s.strip.presence || "単位",
      default_units: row["default_units"].to_s.strip.presence&.to_i,
      requires_crossmatch: row["requires_crossmatch"].to_s.strip == "1",
      # 医薬品コードは列が無ければ item_code(seed は医薬品コードと同じ 9 桁)。
      medicine_code: row["medicine_code"].to_s.strip.presence || (code.match?(/\A\d{9}\z/) ? code : nil),
      display_order: row["display_order"].to_s.strip.presence&.to_i
    )
    loaded += 1
  end
  puts "master_transfusion_products: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_transfusion_products: #{transfusion_products_csv} not found, skipped"
end

# 食種の種別(分類)マスタ。db/seed_data/meal_categories.csv（ヘッダー無し,
# category_code,name,name_kana,nutrition_form,display_order）から投入する。
# 参考仕様(名古屋第二赤十字病院「食種選択によるオーダエントリ」§1)の分類にあわせた
# 4 分類を初期値とする。給与形態(nutrition_form)はオーダー画面が入力欄を切り替える
# 判断軸なので、施設が分類名を変えてもこの値は保つ(docs/meal-order-design.md §3.2)。
# 既存行は上書きしない（施設で直した内容を消さない）。
meal_categories_csv = Rails.root.join("db/seed_data/meal_categories.csv")
if File.exist?(meal_categories_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(meal_categories_csv) do |row|
    code = row[0].to_s.strip
    name = row[1].to_s.strip
    next if code.blank? || name.blank?

    if Master::MealCategory.exists?(category_code: code)
      skipped += 1
      next
    end

    Master::MealCategory.create!(
      category_code: code,
      name: name,
      name_kana: row[2].to_s.strip.presence,
      nutrition_form: row[3].to_s.strip.presence || "oral_diet",
      display_order: row[4].to_s.strip.presence&.to_i
    )
    loaded += 1
  end
  puts "master_meal_categories: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_meal_categories: #{meal_categories_csv} not found, skipped"
end

# 食種マスタ。db/seed_data/meal_diets.csv（ヘッダー有り）から投入する。
# 一般病院の約束食事箋にある代表的な食種を並べた初期値で、item_code は SS-MIX2 の
# 給食オーダ(OMD^O03)の例示に寄せた形(A001xx=一般食 / A002xx=特別食 / E001xx=経管 /
# M001xx=調乳 / NPO=食止め)。施設独自採番(000001 のような連番)とぶつからない。
#
# **主成分量は施設の献立で決まるもので、ここの値は代表値にすぎない**。熱量と
# 三大栄養素の整合(蛋白 4 + 脂質 9 + 糖質 4)は取ってあるが、実際の献立の値に
# 栄養課が置き換える前提で投入する。適応・備考も同じく、施設の約束食事箋に
# あわせて画面で直す(docs/meal-order-design.md §3.3)。
# 既存行は上書きしない（施設で直した内容を消さない）。
meal_diets_csv = Rails.root.join("db/seed_data/meal_diets.csv")
if File.exist?(meal_diets_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(meal_diets_csv, headers: true) do |row|
    code = row["item_code"].to_s.strip
    name = row["name"].to_s.strip
    next if code.blank? || name.blank?

    if Master::MealDiet.exists?(item_code: code)
      skipped += 1
      next
    end

    nutrients = Master::MealDiet::NUTRIENT_COLUMNS.index_with do |column|
      row[column].to_s.strip.presence&.to_d
    end

    Master::MealDiet.create!(
      {
        item_code: code,
        name: name,
        name_kana: row["name_kana"].to_s.strip.presence,
        is_fasting: row["is_fasting"].to_s.strip == "true",
        category_code: row["category_code"].to_s.strip.presence,
        receipt_meal_class: row["receipt_meal_class"].to_s.strip.presence || "general",
        indication: row["indication"].to_s.strip.presence,
        display_order: row["display_order"].to_s.strip.presence&.to_i
      }.merge(nutrients)
    )
    loaded += 1
  end
  puts "master_meal_diets: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_meal_diets: #{meal_diets_csv} not found, skipped"
end

# 食事オーダー項目マスタ(主食・副食形態)。db/seed_data/meal_items.csv（ヘッダー有り）
# から投入する。主食は SS-MIX2 の ODS-1=D にあたり、item_code は例示に寄せた 105Axx。
# 副食形態(F0x)は SS-MIX2 に対応する区分が無く、参考仕様 §2 から採った項目。
# 主食の量(米飯180g など)は名称に焼き込む運用(docs/meal-order-design.md §3)。
# 呼び名も刻みの段階数も施設で違うので、投入後は画面で直す前提。
# 既存行は上書きしない（施設で直した内容を消さない）。
meal_items_csv = Rails.root.join("db/seed_data/meal_items.csv")
if File.exist?(meal_items_csv)
  loaded = 0
  skipped = 0
  CSV.foreach(meal_items_csv, headers: true) do |row|
    code = row["item_code"].to_s.strip
    name = row["name"].to_s.strip
    next if code.blank? || name.blank?

    if Master::MealItem.exists?(item_code: code)
      skipped += 1
      next
    end

    Master::MealItem.create!(
      item_code: code,
      name: name,
      name_kana: row["name_kana"].to_s.strip.presence,
      kind: row["kind"].to_s.strip.presence || "staple",
      display_order: row["display_order"].to_s.strip.presence&.to_i
    )
    loaded += 1
  end
  puts "master_meal_items: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_meal_items: #{meal_items_csv} not found, skipped"
end

# パターン食。db/seed_data/meal_patterns.json(1 要素 = 1 パターン、段階は食事オーダーの
# フォーム値の部分集合 + 食数)から投入する。術後食上げと検査前の食事の 2 件で、段階に
# 入れている食種・主食は上の seed のコード。pattern_code の P00001 は英字混じりなので
# 画面の自動採番(数字だけの最大 + 1)とぶつからない(docs/meal-order-design.md §3.5)。
# 既存行は上書きしない(施設で直した内容を消さない)。
meal_patterns_json = Rails.root.join("db/seed_data/meal_patterns.json")
if File.exist?(meal_patterns_json)
  loaded = 0
  skipped = 0
  JSON.parse(File.read(meal_patterns_json)).each do |row|
    if Master::MealPattern.exists?(pattern_code: row["pattern_code"])
      skipped += 1
      next
    end

    Master::MealPattern.create!(
      pattern_code: row["pattern_code"],
      name: row["name"],
      name_kana: row["name_kana"],
      steps: row["steps"],
      display_order: row["display_order"],
      note: row["note"]
    )
    loaded += 1
  end
  puts "master_meal_patterns: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_meal_patterns: #{meal_patterns_json} not found, skipped"
end

# 経過表の水分出納(In/Out)に数える看護観察。db/seed_data/water_balance_items.csv
# （ヘッダー有り, side,manage_no,name）から施設設定(facility_settings.water_balance)に
# 入れる。値は MEDIS の観察名称管理番号で、name は読むための列(投入では使わない)。
#
# 一般病棟の温度板で数える代表的な項目を並べた初期値で、**施設の運用で足し引きする
# 前提**(導尿・膀胱瘻を分けるか、ドレーンをどこまで数えるかは施設で違う。ドレーン
# 排液は 200 件超あるので既定には入れない)。設定画面の「水分出納の対象項目」で直す。
#
# **輸液量(31000014)は入れていない**。点滴は注射の実施記録から mL に換算して IN に
# 足すので(docs/flowsheet-design.md §7.2)、観察としても数えると二重計上になる。
#
# 既に対象項目を選んである施設は上書きしない（施設で直した内容を消さない）。
water_balance_csv = Rails.root.join("db/seed_data/water_balance_items.csv")
if File.exist?(water_balance_csv)
  settings = FacilitySettings.current
  stored = settings.water_balance_with_defaults
  if stored.values.any?(&:present?)
    puts "facility_settings.water_balance: already configured, kept"
  else
    items = FacilitySettings::WATER_BALANCE_KEYS.index_with { [] }
    CSV.foreach(water_balance_csv, headers: true) do |row|
      side = row["side"].to_s.strip
      manage_no = row["manage_no"].to_s.strip
      next if manage_no.blank? || !items.key?(side)

      items[side] << manage_no unless items[side].include?(manage_no)
    end

    settings.update!(water_balance: items)
    puts "facility_settings.water_balance: seeded in #{items['in'].size} / out #{items['out'].size} items"
  end
else
  puts "facility_settings.water_balance: #{water_balance_csv} not found, skipped"
end

# 化学療法レジメンのサンプル(db/seed_data/regimens.csv ほか、いずれもヘッダー有り)。
#
#   regimens.csv                本体。regimen_code は 9000xx(施設の採番 6 桁と分ける。自動採番は 900000 未満で行う)
#   regimen_indications.csv     適応疾患。病名マスタの管理番号 + 表示用の名称・ICD10
#   regimen_steps.csv           投与ステップ。step_no は CSV 内の並び、days は "1,8" のように複数可
#   regimen_drugs.csv           ステップの薬剤(regimen_code + step_no で親を引く)
#   regimen_lab_criteria.csv    適応基準の検査値
#   regimen_adverse_events.csv  想定される副作用(CTCAE 用語 + Grade)
#
# ［決定］レジメンは審査委員会で承認する施設固有のもので、本来は配布する性質のデータでは
# ない(docs/chemo-regimen-design.md §1)。ここに置くのは**開発とデモのためのサンプル**で、
# 状態を「下書き(draft)」で入れる。実際に使う施設は内容を確かめて承認する。
# 既存のレジメン(同じ regimen_code)は上書きしない。
regimens_csv = Rails.root.join("db/seed_data/regimens.csv")
if File.exist?(regimens_csv)
  # 子は親ごとにまとめてから作る(親が既にあれば子も作らない)。
  children = {
    indications: Hash.new { |h, k| h[k] = [] },
    steps: Hash.new { |h, k| h[k] = [] },
    drugs: Hash.new { |h, k| h[k] = [] },
    lab_criteria: Hash.new { |h, k| h[k] = [] },
    adverse_events: Hash.new { |h, k| h[k] = [] }
  }

  %i[indications steps drugs lab_criteria adverse_events].each do |kind|
    path = Rails.root.join("db/seed_data/regimen_#{kind}.csv")
    next unless File.exist?(path)

    CSV.foreach(path, headers: true) do |row|
      code = row["regimen_code"].to_s.strip
      children[kind][code] << row.to_h if code.present?
    end
  end

  loaded = 0
  skipped = 0
  CSV.foreach(regimens_csv, headers: true) do |row|
    code = row["regimen_code"].to_s.strip
    name = row["name"].to_s.strip
    next if code.blank? || name.blank?

    if Master::Regimen.exists?(regimen_code: code)
      skipped += 1
      next
    end

    ActiveRecord::Base.transaction do
      Master::Regimen.create!(
        regimen_code: code,
        name: name,
        short_name: row["short_name"].to_s.strip.presence,
        name_kana: row["name_kana"].to_s.strip.presence,
        purpose: row["purpose"].to_s.strip.presence,
        setting: row["setting"].to_s.strip.presence,
        treatment_days: row["treatment_days"].to_s.strip.presence&.to_i,
        rest_days: row["rest_days"].to_s.strip.presence&.to_i,
        planned_cycles: row["planned_cycles"].to_s.strip.presence&.to_i,
        emetic_risk: row["emetic_risk"].to_s.strip.presence,
        # サンプルなので承認しない。施設が中身を確かめて承認する。
        status: "draft",
        indication_note: row["indication_note"].to_s.strip.presence,
        discontinuation_criteria: row["discontinuation_criteria"].to_s.strip.presence,
        dose_reduction_criteria: row["dose_reduction_criteria"].to_s.strip.presence,
        references_note: row["references_note"].to_s.strip.presence
      )

      children[:indications][code].each_with_index do |item, index|
        Master::RegimenIndication.create!(
          regimen_code: code,
          display_order: index + 1,
          management_number: item["management_number"].to_s.strip,
          name: item["name"].to_s.strip,
          icd10: item["icd10"].to_s.strip.presence
        )
      end

      # ステップは CSV の並びで作り、step_no で薬剤を結ぶ。
      step_ids = {}
      children[:steps][code].each_with_index do |item, index|
        step = Master::RegimenStep.create!(
          regimen_code: code,
          display_order: index + 1,
          name: item["name"].to_s.strip.presence,
          days: item["days"].to_s.split(",").map { |d| d.strip.to_i }.reject(&:zero?),
          usage_type: item["usage_type"].to_s.strip.presence || "drip",
          route_code: item["route_code"].to_s.strip.presence,
          infusion_minutes: item["infusion_minutes"].to_s.strip.presence&.to_i,
          device_note: item["device_note"].to_s.strip.presence,
          usage_code: item["usage_code"].to_s.strip.presence,
          dose_days: item["dose_days"].to_s.strip.presence&.to_i,
          note: item["note"].to_s.strip.presence
        )
        step_ids[item["step_no"].to_s.strip] = step.id
      end

      children[:drugs][code].group_by { |d| d["step_no"].to_s.strip }.each do |step_no, drugs|
        step_id = step_ids[step_no]
        next if step_id.blank?

        drugs.each_with_index do |item, index|
          Master::RegimenDrug.create!(
            regimen_code: code,
            step_id: step_id,
            display_order: index + 1,
            drug_role: item["drug_role"].to_s.strip.presence || "anticancer",
            medicine_code: item["medicine_code"].to_s.strip,
            dose_basis: item["dose_basis"].to_s.strip.presence || "bsa",
            dose_value: item["dose_value"].to_s.strip.presence,
            dose_unit: item["dose_unit"].to_s.strip.presence,
            dose_max: item["dose_max"].to_s.strip.presence,
            note: item["note"].to_s.strip.presence
          )
        end
      end

      children[:lab_criteria][code].each_with_index do |item, index|
        Master::RegimenLabCriterion.create!(
          regimen_code: code,
          display_order: index + 1,
          category: item["category"].to_s.strip.presence || "other",
          analyte_code: item["analyte_code"].to_s.strip.presence,
          item_name: item["item_name"].to_s.strip,
          unit: item["unit"].to_s.strip.presence,
          lower_limit: item["lower_limit"].to_s.strip.presence,
          upper_limit: item["upper_limit"].to_s.strip.presence,
          note: item["note"].to_s.strip.presence
        )
      end

      children[:adverse_events][code].each_with_index do |item, index|
        Master::RegimenAdverseEvent.create!(
          regimen_code: code,
          display_order: index + 1,
          term: item["term"].to_s.strip,
          grade: item["grade"].to_s.strip.presence&.to_i,
          note: item["note"].to_s.strip.presence
        )
      end
    end

    loaded += 1
  end
  puts "master_regimens: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_regimens: #{regimens_csv} not found, skipped"
end

# クリニカルパス(施設パス)のサンプル(db/seed_data/pathways/*.json、1 ファイル = 1 パス)。
#
# フェーズと分岐、4 階層(病日 → OAT ユニット → 観察項目・タスク)とオーダー雛形の jsonb を CSV で表すのは
# 無理があるので、API の payload と同じ形の JSON で置く(docs/clinical-pathway-design.md)。
# レジメンと同じく**開発とデモのためのサンプル**で、状態を「下書き(draft)」で入れる。
# 既存のパス(同じ pathway_code)は上書きしない。uuid キーは JSON の値をそのまま使う。
pathway_files = Dir[Rails.root.join("db/seed_data/pathways/*.json").to_s].sort
if pathway_files.any?
  loaded = 0
  skipped = 0
  pathway_files.each do |path|
    data = JSON.parse(File.read(path))
    code = data["pathway_code"].to_s.strip
    next if code.blank? || data["name"].to_s.strip.blank?

    if Master::Pathway.exists?(pathway_code: code)
      skipped += 1
      next
    end

    ActiveRecord::Base.transaction do
      Master::Pathway.create!(
        pathway_code: code,
        name: data["name"].to_s.strip,
        short_name: data["short_name"].presence,
        name_kana: data["name_kana"].presence,
        version: data["version"].presence,
        department_code: data["department_code"].presence,
        department_name: data["department_name"].presence,
        setting: data["setting"].presence || "inpatient",
        scheduled_days: data["scheduled_days"],
        adaptive_criteria: data["adaptive_criteria"].presence,
        protocol_base: data["protocol_base"].presence,
        standard_path_code: data["standard_path_code"].presence,
        standard_path_name: data["standard_path_name"].presence,
        template_version: data["template_version"].presence,
        status: "draft",
        note: data["note"].presence
      )
      Array(data["indications"]).each_with_index do |item, index|
        Master::PathwayIndication.create!(
          pathway_code: code, display_order: index + 1,
          management_number: item["management_number"].to_s, name: item["name"].to_s, icd10: item["icd10"].presence
        )
      end
      # フェーズを書いていないパスは、全部の病日が入る既定のフェーズを 1 つ作る。
      phases = Array(data["phases"]).presence || [{}]
      phase_keys = phases.each_with_index.map do |phase_data, phase_index|
        phase = Master::PathwayPhase.create!(
          pathway_code: code, display_order: phase_index + 1,
          phase_key: phase_data["phase_key"].presence || SecureRandom.uuid,
          name: phase_data["name"].presence, note: phase_data["note"].presence
        )
        Array(phase_data["branches"]).each_with_index do |branch_data, branch_index|
          Master::PathwayPhaseBranch.create!(
            pathway_code: code, from_phase_key: phase.phase_key, display_order: branch_index + 1,
            to_phase_key: branch_data["to_phase_key"].presence, criteria: branch_data["criteria"].presence
          )
        end
        phase.phase_key
      end
      Array(data["events"]).each_with_index do |event_data, event_index|
        event = Master::PathwayEvent.create!(
          pathway_code: code, display_order: event_index + 1,
          phase_key: event_data["phase_key"].presence || phase_keys.first,
          elapsed_days: event_data["elapsed_days"], path_step: event_data["path_step"] || 1,
          path_step_name: event_data["path_step_name"].presence, title: event_data["title"].presence,
          major_event_name: event_data["major_event_name"].presence,
          major_event_task_key: event_data["major_event_task_key"].presence, note: event_data["note"].presence
        )
        Array(event_data["oat_units"]).each_with_index do |unit_data, unit_index|
          unit = Master::PathwayOatUnit.create!(
            pathway_code: code, event_id: event.id, display_order: unit_index + 1,
            unit_key: unit_data["unit_key"].presence || SecureRandom.uuid,
            name: unit_data["name"].to_s, category: unit_data["category"].presence,
            code_system: unit_data["code_system"].presence, code: unit_data["code"].presence,
            critical: unit_data["critical"] == true, note: unit_data["note"].presence
          )
          assessment_ids = {}
          Array(unit_data["assessments"]).each_with_index do |a, index|
            assessment = Master::PathwayAssessment.create!(
              pathway_code: code, unit_id: unit.id, display_order: index + 1,
              assessment_key: a["assessment_key"].presence || SecureRandom.uuid,
              name: a["name"].to_s, category_code: a["category_code"].presence, category_name: a["category_name"].presence,
              code_system: a["code_system"].presence, code: a["code"].presence, proper_value: a["proper_value"].presence,
              nursing_observation_manage_no: a["nursing_observation_manage_no"].presence, note: a["note"].presence
            )
            assessment_ids[assessment.assessment_key] = assessment.id
          end
          Array(unit_data["tasks"]).each_with_index do |t, index|
            Master::PathwayTask.create!(
              pathway_code: code, unit_id: unit.id, display_order: index + 1,
              assessment_id: t["assessment_key"].presence && assessment_ids[t["assessment_key"]],
              task_key: t["task_key"].presence || SecureRandom.uuid,
              name: t["name"].to_s, category_lv1: t["category_lv1"].to_s, category_lv2: t["category_lv2"].presence,
              code: t["code"].presence, order_type: t["order_type"].presence, order_label: t["order_label"].presence,
              order_values: t["order_values"].is_a?(Hash) ? t["order_values"] : {},
              order_schema_version: t["order_schema_version"], note: t["note"].presence
            )
          end
        end
      end
    end
    loaded += 1
  end
  puts "master_pathways: seeded #{loaded} rows (kept #{skipped})"
else
  puts "master_pathways: no db/seed_data/pathways/*.json, skipped"
end

# 院内共通のオーダーセットのサンプル(db/seed_data/order_sets.json、フォルダとセットの木)。
# values はオーダー登録フォームの入力値そのもので、薬剤・用法・病名などのマスタ行を丸ごと写している
# (クリニカルパスのオーダー雛形と同じ持ち方。docs/order-set-design.md §2)。
# **開発とデモのためのサンプル**で、同じ code のノードは上書きしない。同じ階層に同名のフォルダが
# あればその中へ入れ、同名のセットは入れない。
order_sets_json = Rails.root.join("db/seed_data/order_sets.json")
if File.exist?(order_sets_json)
  loaded = 0
  skipped = 0
  seed_order_set_nodes = lambda do |nodes, parent_id|
    nodes.each_with_index do |node, index|
      existing = OrderSet.find_by(code: node["code"]) ||
                 OrderSet.find_by(scope: "facility", parent_id: parent_id, kind: node["kind"], name: node["name"])
      if node["kind"] == "folder"
        folder = existing || OrderSet.create!(
          code: node["code"], kind: "folder", scope: "facility", parent_id: parent_id,
          name: node["name"], display_order: index + 1
        )
        seed_order_set_nodes.call(Array(node["children"]), folder.id)
      elsif existing
        skipped += 1
      else
        ActiveRecord::Base.transaction do
          set = OrderSet.create!(
            code: node["code"], kind: "set", scope: "facility", parent_id: parent_id,
            name: node["name"], display_order: index + 1
          )
          Array(node["entries"]).each_with_index do |entry, entry_index|
            set.entries.create!(
              order_type: entry["order_type"], label: entry["label"], values: entry["values"],
              schema_version: entry["schema_version"] || 1, display_order: entry_index + 1
            )
          end
        end
        loaded += 1
      end
    end
  end
  seed_order_set_nodes.call(JSON.parse(File.read(order_sets_json)), nil)
  puts "order_sets: seeded #{loaded} sets (kept #{skipped})"
else
  puts "order_sets: #{order_sets_json} not found, skipped"
end

# 放射線治療の施設固有マスタ(docs/radiotherapy-order-design.md §3)。モダリティ・照射技法・
# 休止/中止理由は CSV、治療プロトコル(定型処方)は標的と Phase が入れ子なので JSON。
# 標準コードとの対応(reference_*)は mCODE の値セット(SNOMED CT)を参考に付けたもので、
# オーダーには焼かない。定位照射・全身照射は mCODE の値セットに無いので空。
# 照射技法の receipt_code(体外照射 1 回目)・receipt_code_second(同日 2 回目)・management_receipt_code
# (放射線治療管理料)は照射 1 回ごとに算定する体外照射の技法だけに入れてある。門数で点数が変わるので
# 2 次元照射は対向 2 門、電子線照射は 1 門、全身皮膚電子線照射は 4 門以上の区分。IMRT は同日 2 回目の
# コードが無い。定位照射・全身照射・粒子線・密封小線源は一連につき 1 回、術中照射は体外照射への加算で、
# 照射ごとに送ると重ねて請求になるので空(医事送信では送れない項目として報告される)。
# 治療装置は施設ごとに違うので初期値を持たない(画面から登録する)。既存行は上書きしない。
# 警告の確認理由(docs/advisory-design.md §3.1)・処方監査の介入種別(docs/rx-verification-design.md §4.1)・
# ライン・ドレーン種別(docs/line-drain-design.md §3)・植込み機器の種別(docs/implant-device-design.md §3)・ワクチン種類(docs/immunization-design.md §3.1)も同じ形の CSV。
simple_csv_masters = [
  [Master::RadiotherapyModality, "radiotherapy_modalities.csv", %w[name dose_unit reference_system reference_code]],
  [Master::RadiotherapyTechnique, "radiotherapy_techniques.csv",
   %w[name abbreviation reference_system reference_code receipt_code receipt_code_second management_receipt_code]],
  [Master::RadiotherapyStopReason, "radiotherapy_stop_reasons.csv", %w[name kind]],
  [Master::AdvisoryOverrideReason, "advisory_override_reasons.csv", %w[name]],
  [Master::PharmacistInterventionType, "pharmacist_intervention_types.csv", %w[name]],
  [Master::LineDrainType, "line_drain_types.csv", %w[name kind warn_days]],
  [Master::ImplantType, "implant_types.csv", %w[name kind default_mri_safety jmdn_codes]],
  [Master::VaccineType, "vaccine_types.csv", %w[name program route seasonal live]]
]
simple_csv_masters.each do |model, file, columns|
  path = Rails.root.join("db/seed_data", file)
  next puts "#{model.table_name}: #{path} not found, skipped" unless File.exist?(path)

  loaded = 0
  CSV.foreach(path, headers: true) do |row|
    code = row["code"].to_s.strip
    next if code.blank? || model.exists?(code: code)

    attrs = columns.index_with { |column| row[column].to_s.strip.presence }.compact
    attrs[:modality_codes] = row["modality_codes"].to_s.split("|") if row.headers.include?("modality_codes")
    model.create!(code: code, display_order: row["display_order"].to_s.strip.presence&.to_i, **attrs.symbolize_keys)
    loaded += 1
  end
  puts "#{model.table_name}: seeded #{loaded} rows"
end

# 施設の規則(docs/advisory-design.md §3.6)。記入例なので無効で入れる。出す場所は「|」区切り、
# 定期項目(maintenance)は JSON。既存行は上書きしない。
advisory_rules_csv = Rails.root.join("db/seed_data/advisory_rules.csv")
if File.exist?(advisory_rules_csv)
  loaded = 0
  CSV.foreach(advisory_rules_csv, headers: true) do |row|
    code = row["code"].to_s.strip
    next if code.blank? || Master::AdvisoryRule.exists?(code: code)

    Master::AdvisoryRule.create!(
      code: code,
      name: row["name"],
      enabled: row["enabled"].to_s.strip == "true",
      display_order: row["display_order"].to_s.strip.presence&.to_i,
      severity: row["severity"],
      contexts: row["contexts"].to_s.split("|").map(&:strip).reject(&:empty?),
      expression: row["expression"],
      message: row["message"],
      detail: row["detail"].to_s.strip.presence,
      basis: row["basis"].to_s.strip.presence,
      maintenance: row["maintenance"].to_s.strip.presence && JSON.parse(row["maintenance"])
    )
    loaded += 1
  end
  puts "master_advisory_rules: seeded #{loaded} rows"
else
  puts "master_advisory_rules: #{advisory_rules_csv} not found, skipped"
end

# 薬剤群の見本(docs/drug-group-design.md §2)。同じコードの群があれば上書きしない。
drug_groups_json = Rails.root.join("db/seed_data/drug_groups.json")
if File.exist?(drug_groups_json)
  result = DrugGroupPresets.load!(drug_groups_json)
  puts "master_drug_groups: created #{result.created} (kept #{result.kept})"
else
  puts "master_drug_groups: #{drug_groups_json} not found, skipped"
end

radiotherapy_protocols_json = Rails.root.join("db/seed_data/radiotherapy_protocols.json")
if File.exist?(radiotherapy_protocols_json)
  loaded = 0
  JSON.parse(File.read(radiotherapy_protocols_json)).each do |attrs|
    next if Master::RadiotherapyProtocol.exists?(code: attrs["code"])

    Master::RadiotherapyProtocol.create!(attrs)
    loaded += 1
  end
  puts "master_radiotherapy_protocols: seeded #{loaded} rows"
else
  puts "master_radiotherapy_protocols: #{radiotherapy_protocols_json} not found, skipped"
end

# 疾患別のチャート定義(院内共通)の初期値。db/seed_data/chart_definition_presets.json の項目を
# 検査結果項目・薬剤マスタから引いて作る(ChartDefinitionPresets)。マスタに無い検査項目は落とす。
# 同じ名前の院内共通の定義があれば上書きしない。
chart_presets_json = Rails.root.join("db/seed_data/chart_definition_presets.json")
if File.exist?(chart_presets_json)
  result = ChartDefinitionPresets.load!(chart_presets_json)
  puts "chart_definitions presets: created #{result.created} (kept #{result.kept})"
  puts "  skipped items: #{result.skipped_items.join(', ')}" if result.skipped_items.any?
else
  puts "chart_definitions presets: #{chart_presets_json} not found, skipped"
end

# データ抽出の条件(院内共通)の初期値。db/seed_data/extract_query_presets.json をそのまま入れる
# (ExtractQueryPresets)。同じ名前の院内共通の条件があれば上書きしない。
extract_presets_json = Rails.root.join("db/seed_data/extract_query_presets.json")
if File.exist?(extract_presets_json)
  result = ExtractQueryPresets.load!(extract_presets_json)
  puts "extract_queries presets: created #{result.created} (kept #{result.kept})"
else
  puts "extract_queries presets: #{extract_presets_json} not found, skipped"
end

# ダッシュボードの見本(院内共通)。db/seed_data/dashboard_presets.json の条件の名前を上の条件の code に置き換えて入れる
# (DashboardPresets)。同じ名前の院内共通のダッシュボードがあれば上書きしない。
dashboard_presets_json = Rails.root.join("db/seed_data/dashboard_presets.json")
if File.exist?(dashboard_presets_json)
  result = DashboardPresets.load!(dashboard_presets_json)
  puts "dashboards presets: created #{result.created} (kept #{result.kept})"
  puts "dashboards presets: missing #{result.missing.join(", ")}" if result.missing.any?
else
  puts "dashboards presets: #{dashboard_presets_json} not found, skipped"
end

# 看護計画の用語(看護診断・看護成果・看護介入)と標準看護計画のサンプル(db/seed_data/nursing_care/sample.json)。
# NANDA-I・NIC・NOC はライセンス物なので同梱しない。ここに入れるのは開発とデモのための自作の用語で、
# コードは L で始めて配布データの番号と混ざらないようにしてある(docs/nursing-care-plan-design.md)。
# 用語は領域 → 類 → 用語の順に入れる(親の存在を検証するため)。既存のコードは上書きしない。
# 標準看護計画の看護行為・看護観察は、MEDIS 看護実践用語標準マスターが未取込でコードが無ければ紐付けを外して入れる。
nursing_care_json = Rails.root.join("db/seed_data/nursing_care/sample.json")
if File.exist?(nursing_care_json)
  data = JSON.parse(File.read(nursing_care_json))
  terms_loaded = 0
  %w[domain class term].each do |level|
    data["terms"].select { |attrs| attrs["level"] == level }.each do |attrs|
      next if Master::NursingTerm.exists?(taxonomy: attrs["taxonomy"], code: attrs["code"])

      Master::NursingTerm.create!(attrs)
      terms_loaded += 1
    end
  end
  plans_loaded = 0
  data["standard_plans"].each do |attrs|
    next if Master::NursingStandardPlan.exists?(code: attrs["code"])

    activities = attrs["activities"].map do |row|
      linked = case row["item_kind"]
               when "act" then Master::NursingAct.exists?(code_16: row["code16"])
               when "observation" then Master::NursingObservation.exists?(manage_no: row["manage_no"])
               end
      linked ? row : row.except("item_kind", "code16", "manage_no", "item_name")
    end
    Master::NursingStandardPlan.create!(attrs.merge("activities" => activities))
    plans_loaded += 1
  end
  puts "master_nursing_terms: seeded #{terms_loaded} rows, master_nursing_standard_plans: seeded #{plans_loaded} rows"
else
  puts "master_nursing_terms: #{nursing_care_json} not found, skipped"
end

# チーム医療のチーム(db/seed_data/care_teams.json、docs/care-team-design.md §1)。上流の CareTeam に入れる。
# 種別(category)が同じチームが上流に既にあれば入れない。メンバーは環境ごとの Practitioner を指すので持たせず、
# 管理組織は自院の Organization が設定済みのときだけ付ける。上流に届かなければ飛ばす。
care_teams_json = Rails.root.join("db/seed_data/care_teams.json")
if File.exist?(care_teams_json)
  begin
    gateway = FhirGateway.new
    self_organization_id = FacilitySettings.self_organization_id
    loaded = 0
    kept = 0
    JSON.parse(File.read(care_teams_json)).each do |team|
      coding = team.dig("category", 0, "coding", 0)
      query = URI.encode_www_form(category: "#{coding['system']}|#{coding['code']}", _summary: "count")
      found = gateway.forward(method: :get, path: "/CareTeam", query: query, headers: { "Prefer" => "handling=strict" })
      raise "CareTeam?category=#{coding['code']}: #{found.status}" unless found.success?
      if JSON.parse(found.body)["total"].to_i.positive?
        kept += 1
        next
      end

      team = team.merge("managingOrganization" => [{ "reference" => "Organization/#{self_organization_id}" }]) if self_organization_id
      created = gateway.forward(
        method: :post,
        path: "/CareTeam",
        body: team.to_json,
        headers: { "Content-Type" => "application/fhir+json" }
      )
      raise "CareTeam #{team['name']}: #{created.status} #{created.body}" unless created.success?

      loaded += 1
    end
    puts "CareTeam: seeded #{loaded} teams (kept #{kept})"
  rescue Faraday::Error, RuntimeError => e
    puts "CareTeam: skipped (#{e.message})"
  end
else
  puts "CareTeam: #{care_teams_json} not found, skipped"
end

# 約束処方のサンプル(db/seed_data/promised_prescriptions.json)。**開発とデモのためのサンプル**で、
# 同じ code があれば上書きしない。構成薬は医薬品マスタのレセプト電算コードで持つので、医薬品マスタを
# 取り込んでいない環境では名称が出ない。
promised_prescriptions_json = Rails.root.join("db/seed_data/promised_prescriptions.json")
if File.exist?(promised_prescriptions_json)
  loaded = 0
  JSON.parse(File.read(promised_prescriptions_json)).each_with_index do |row, index|
    next if Master::PromisedPrescription.exists?(code: row["code"])

    Master::PromisedPrescription.create!(
      row.except("items").merge(
        "display_order" => index + 1,
        "items" => row["items"].each_with_index.map do |item, item_index|
          Master::PromisedPrescriptionItem.new(item.merge("display_order" => item_index + 1))
        end
      )
    )
    loaded += 1
  end
  puts "master_promised_prescriptions: seeded #{loaded}"
else
  puts "master_promised_prescriptions: #{promised_prescriptions_json} not found, skipped"
end

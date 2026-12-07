# 特定器材の検索を基本漢字名称にも当てる(収載名に区分名が入らない器材を区分名で引けるようにする)。
class AddSearchBasicNameToMasterMedicalMaterials < ActiveRecord::Migration[8.0]
  class Material < ActiveRecord::Base
    self.table_name = "master_medical_materials"
  end

  def up
    add_column :master_medical_materials, :search_basic_name, :string
    Material.reset_column_information
    Material.where.not(basic_name: [nil, ""]).find_each do |row|
      row.update_columns(search_basic_name: Master::SearchNormalizer.normalize(row.basic_name))
    end
  end

  def down
    remove_column :master_medical_materials, :search_basic_name
  end
end

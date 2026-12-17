# 薬剤群の見本(docs/drug-group-design.md §2)を、同梱の JSON から投入する。
# 同じコードの群があれば触らない(施設で直した内容を戻さない。他のマスタの初期値と同じ)。
class DrugGroupPresets
  Result = Struct.new(:created, :kept, keyword_init: true)

  def self.load!(path)
    result = Result.new(created: 0, kept: 0)
    JSON.parse(File.read(path)).each do |attrs|
      if Master::DrugGroup.exists?(code: attrs["code"])
        result.kept += 1
      else
        Master::DrugGroup.create!(attrs)
        result.created += 1
      end
    end
    result
  end
end

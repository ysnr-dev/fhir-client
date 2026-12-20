# 薬剤群の見本(docs/drug-group-design.md §2)を、同梱の JSON から投入する。
# 同じコードの群があれば触らない(施設で直した内容を戻さない。他のマスタの初期値と同じ)。
class DrugGroupPresets
  Result = Struct.new(:created, :kept, keyword_init: true)

  class << self
    def load!(path)
      presets = read(path)
      created, kept = presets.partition { |attrs| !Master::DrugGroup.exists?(code: attrs["code"]) }
      # 交差に注意する群は並びの後ろの群も指すので、群がそろってから入れる。
      created.each { |attrs| Master::DrugGroup.create!(attrs.except("allergy_cross_groups")) }
      created.each { |attrs| assign_cross_groups!(attrs) }
      Result.new(created: created.size, kept: kept.size)
    end

    # 入っている見本の群のうち、アレルギーの設定がまだ無いものに見本の値を入れる。入れた件数を返す。
    # 施設が「しない」に決めた群を戻さないよう、列を足す migration からだけ呼ぶ。
    def apply_allergy_defaults!(path)
      targets = read(path).select do |attrs|
        attrs.key?("allergy_check") && Master::DrugGroup.exists?(code: attrs["code"], allergy_check: "none")
      end
      targets.each { |attrs| Master::DrugGroup.find_by!(code: attrs["code"]).update!(attrs.slice("allergy_check")) }
      targets.each { |attrs| assign_cross_groups!(attrs) }
      targets.size
    end

    private

    # アレルギーの列を足す前の migration からも呼ばれるので、いまある列だけを渡す。
    def read(path)
      JSON.parse(File.read(path)).map { |attrs| attrs.slice(*Master::DrugGroup.column_names) }
    end

    def assign_cross_groups!(attrs)
      codes = attrs["allergy_cross_groups"]
      return if codes.blank?

      Master::DrugGroup.find_by!(code: attrs["code"])
                       .update!(allergy_cross_groups: codes & Master::DrugGroup.where(code: codes).pluck(:code))
    end
  end
end

module Master
  # 特定器材(特定保険医療材料)。レセプト電算処理システムの特定器材マスター
  # (t_ALL*.csv)の写し。放射線検査の実施入力で使った器材を選ぶために使う。
  # 同じコードの行を世代ごとに持つ(Master::Generational。docs/medical-procedure-versioning-design.md)。
  class MedicalMaterial < ApplicationRecord
    self.table_name = "master_medical_materials"

    # 廃止年月日は「99999999」= 廃止されていない、を表す(レセ電算の慣行)。
    NOT_ABOLISHED = "99999999".freeze

    include Master::Generational

    self.generation_code_column = :material_code

    validates :material_code, presence: true, uniqueness: { scope: :valid_from }

    # 材料価格基準の別表(告示別表番号)。区分の選択肢をこの順にまとめる。0 は別表に属さない器材(酸素・検査用フィルムなど)。
    TABLES = {
      "2" => "検査・処置・手術など",
      "1" => "在宅医療",
      "3" => "フィルム",
      "4" => "歯科の在宅医療",
      "5" => "歯科の処置・手術など",
      "6" => "歯冠修復・欠損補綴",
      "7" => "歯科矯正",
      "8" => "調剤",
      "0" => "その他"
    }.freeze
    # 区分に分けず、別表ごと 1 つの選択肢にする別表。フィルムは大きさごとに区分が分かれ、0 は区分を持たない。
    WHOLE_TABLES = %w[3 0].freeze

    # 告示の区分(別表番号と区分番号の組)ごとの器材。区分の名前は、区分に属する器材の基本漢字名称に
    # 共通する先頭の部分(「・」の区切りまで)にする。配布マスタは区分の名前そのものを持たない。
    # key は「別表番号-区分番号」。別表ごとの選択肢は区分番号を空にする。
    # matched(検索に当たった器材の scope)を渡すと、区分ごとの当たった件数 hits を添える。
    # 数えるのは基準日 on に有効な器材。
    def self.groups(matched = nil, on: FacilityClock.today)
      hits = matched&.reorder(nil)&.group(:notification_table_number, :notification_section_number)&.count
      rows = self.on(on).order(Arel.sql("publication_order NULLS LAST"), :material_code)
                   .pluck(:notification_table_number, :notification_section_number, :basic_name, :name)
      rows.group_by { |table, section, _, _| WHOLE_TABLES.include?(table) ? [table, ""] : [table, section] }
          .map do |(table, section), members|
        table_label = TABLES.fetch(table, "その他")
        label = section.empty? ? table_label : group_label(members.map { |row| row[2].presence || row[3].to_s })
        group = { key: "#{table}-#{section}", table: table, table_label: table_label, label: label, count: members.size }
        next group unless hits

        own = section.empty? ? hits.select { |(t, _), _| t == table } : hits.slice([table, section])
        group.merge(hits: own.values.sum)
      end
          .sort_by.with_index { |group, i| [TABLES.keys.index(group[:key].split("-").first) || TABLES.size, i] }
    end

    def self.group_label(names)
      return names.first if names.size == 1

      segments = names.map { |name| name.split("・") }
      common = segments.first.take_while.with_index { |segment, i| segments.all? { |other| other[i] == segment } }
      common.empty? ? segments.first.first : common.join("・")
    end

    before_save :set_search_columns

    private

    def set_search_columns
      self.search_name = SearchNormalizer.normalize(name)
      self.search_kana = SearchNormalizer.normalize(name_kana)
      self.search_basic_name = SearchNormalizer.normalize(basic_name)
    end
  end
end

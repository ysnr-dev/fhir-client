module Master
  # 医科診療行為。レセプト電算処理システムの医科診療行為マスター(s_ALL*.csv)の写し。
  # 放射線検査の実施入力で手技料(診療行為)を確定するために使う。
  #
  # 同じコードの行を世代ごとに持つ(valid_from 〜 valid_to。docs/medical-procedure-versioning-design.md)。
  # 新しく選ばせるときは on、保存済みのコードを読み解くときは resolved_on / resolve、
  # 他のマスタから結合するときは left_join_resolved を使い、世代を絞らずに引かない。
  #
  # FHIR の Procedure リソースとは別物(こちらは点数表のマスタ)。名前が紛らわしいので
  # テーブル・モデルとも medical_ を付けて区別する。
  class MedicalProcedure < ApplicationRecord
    self.table_name = "master_medical_procedures"

    # 廃止年月日は「99999999」= 廃止されていない、を表す(レセ電算の慣行)。
    NOT_ABOLISHED = "99999999".freeze

    # 開始日の分からない世代の開始日。
    UNKNOWN_START = Date.new(1900, 1, 1)

    # 基準日からの世代の遠さ(日数)。その日に有効な世代は 0。
    DISTANCE_SQL = "CASE WHEN %<t>s.valid_from > CAST(:day AS date) THEN %<t>s.valid_from - CAST(:day AS date) " \
                   "ELSE GREATEST(CAST(:day AS date) - COALESCE(%<t>s.valid_to, CAST(:day AS date)), 0) END".freeze

    before_validation :set_valid_period, on: :create

    validates :procedure_code, presence: true, uniqueness: { scope: :valid_from }
    validates :valid_from, presence: true

    # その日に有効な世代。新しく選ばせるときに使う(始まっていない行・終わった行は出さない)。
    scope :on, lambda { |date = FacilityClock.today|
      where("#{table_name}.valid_from <= ?", date)
        .where("#{table_name}.valid_to IS NULL OR #{table_name}.valid_to >= ?", date)
    }

    # コードごとに 1 世代。その日に有効な世代、無ければ最も近い世代(前なら最初、後なら最後)。
    # 保存済みのコードから名称・点数表コードを戻すときに使う。
    scope :resolved_on, lambda { |date = FacilityClock.today|
      ranked = unscoped.from("#{table_name} g").select("DISTINCT ON (g.procedure_code) g.id")
                       .order(Arel.sql(sanitize_sql_array(
                                         ["g.procedure_code, #{format(DISTANCE_SQL, t: 'g')}, g.valid_from DESC",
                                          { day: date }]
                                       )))
      where(id: ranked)
    }

    before_save :set_search_columns

    # コード => その日の世代。nearest: false にすると、その日に有効な世代が無いコードは返さない
    # (点数を計算に使うとき。近い世代の点数で埋めない)。
    def self.resolve(codes, on: FacilityClock.today, nearest: true)
      codes = Array(codes).compact_blank.uniq
      return {} if codes.empty?

      scope = nearest ? resolved_on(on) : self.on(on)
      scope.where(procedure_code: codes).index_by(&:procedure_code)
    end

    # 同じコードの世代の並びから、その日の世代(無ければ最も近い世代)を選ぶ。実施日がまちまちの
    # 記録をまとめて読み解くとき、世代を 1 回で引いてから日ごとに選ぶのに使う。
    def self.nearest(generations, date)
      generations.min_by { |generation| [generation.days_from(date), -generation.valid_from.jd] }
    end

    # 他のマスタから、コードの世代を 1 行だけ外部結合する SQL(resolved_on と同じ選び方)。
    # 結合した行は master_medical_procedures の名前で参照できる。code_sql は結合元のコード列、
    # condition は結合の追加条件(どちらも固定の SQL 片を渡す)。
    def self.left_join_resolved(code_sql, on: FacilityClock.today, condition: nil)
      sanitize_sql_array([<<~SQL.squish, { day: on }])
        LEFT JOIN LATERAL (
          SELECT g.* FROM #{table_name} g
          WHERE g.procedure_code = #{code_sql}#{" AND #{condition}" if condition}
          ORDER BY #{format(DISTANCE_SQL, t: 'g')}, g.valid_from DESC
          LIMIT 1
        ) #{table_name} ON TRUE
      SQL
    end

    # 配布の日付(YYYYMMDD)を Date にする。日付でない値("99999999"・"0"・空)は nil。
    def self.parse_day(value)
      value = value.to_s
      return nil unless value.match?(/\A(19|20)\d{6}\z/)

      Date.strptime(value, "%Y%m%d")
    rescue Date::Error
      nil
    end

    # 点数表コード(「K0821」「K082-21」「K4073ｲ」)。DPC 様式1 の手術情報などに書く形。
    # 配布マスタの点数表区分番号があればそれを使い、空のときはコード表用番号の
    # 区分番号(3 桁)・枝番(00 は無し)・項番(000 は無し)から組む。区分番号が
    # 000(通則の加算など、特定の区分に属さない行)や章が英字でない行は nil。
    def k_code
      return point_table_section_number if point_table_section_number.present?
      return nil unless code_table_number_alpha.to_s.match?(/\A[A-Z]\z/)
      return nil unless code_table_section.to_s.match?(/\A\d{3}\z/) && code_table_section != "000"

      branch = code_table_branch.to_i
      item = code_table_item.to_i
      "#{code_table_number_alpha}#{code_table_section}#{"-#{branch}" if branch.positive?}#{item if item.positive?}"
    end

    # 基準日からの遠さ(日数)。その日に有効な世代は 0。
    def days_from(date)
      return (valid_from - date).to_i if date < valid_from

      [(date - (valid_to || date)).to_i, 0].max
    end

    # 一覧の応答に点数表コードを添える。
    def serializable_hash(options = nil)
      super.merge("k_code" => k_code)
    end

    private

    # 期間を指定せずに作った行は、配布の変更年月日・廃止年月日から埋める。
    def set_valid_period
      self.valid_from ||= self.class.parse_day(changed_on) || UNKNOWN_START
      self.valid_to ||= self.class.parse_day(abolished_on)
    end

    def set_search_columns
      self.search_name = SearchNormalizer.normalize(name)
      self.search_kana = SearchNormalizer.normalize(name_kana)
    end
  end
end

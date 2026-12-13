module Master
  # 配布マスタの行を、同じコードの世代(valid_from 〜 valid_to)として持つモデルの引き方
  # (docs/medical-procedure-versioning-design.md §5)。include する側は generation_code_column に
  # コードの列を宣言する。
  #
  # 新しく選ばせるときは on、保存済みのコードを読み解くときは resolved_on / resolve、
  # 他のマスタから結合するときは left_join_resolved を使い、世代を絞らずに引かない。
  module Generational
    extend ActiveSupport::Concern

    # 開始日の分からない世代の開始日。
    UNKNOWN_START = Date.new(1900, 1, 1)

    # 基準日からの世代の遠さ(日数)。その日に有効な世代は 0。
    DISTANCE_SQL = "CASE WHEN %<t>s.valid_from > CAST(:day AS date) THEN %<t>s.valid_from - CAST(:day AS date) " \
                   "ELSE GREATEST(CAST(:day AS date) - COALESCE(%<t>s.valid_to, CAST(:day AS date)), 0) END".freeze

    included do
      class_attribute :generation_code_column, instance_accessor: false

      before_validation :set_valid_period, on: :create

      validates :valid_from, presence: true

      # その日に有効な世代。新しく選ばせるときに使う(始まっていない行・終わった行は出さない)。
      scope :on, lambda { |date = FacilityClock.today|
        where("#{table_name}.valid_from <= ?", date)
          .where("#{table_name}.valid_to IS NULL OR #{table_name}.valid_to >= ?", date)
      }

      # コードごとに 1 世代。その日に有効な世代、無ければ最も近い世代(前なら最初、後なら最後)。
      # 保存済みのコードから名称などを戻すときに使う。codes を渡すと、そのコードだけを引く。
      scope :resolved_on, lambda { |date = FacilityClock.today, codes: nil|
        code = generation_code_column
        ranked = unscoped.from("#{table_name} g").select("DISTINCT ON (g.#{code}) g.id")
                         .order(Arel.sql(sanitize_sql_array(
                                           ["g.#{code}, #{format(DISTANCE_SQL, t: 'g')}, g.valid_from DESC", { day: date }]
                                         )))
        ranked = ranked.where("g.#{code} IN (?)", codes) if codes
        where(id: ranked)
      }
    end

    class_methods do
      # コード => その日の世代。nearest: false にすると、その日に有効な世代が無いコードは返さない
      # (値を計算に使うとき。近い世代の値で埋めない)。
      def resolve(codes, on: FacilityClock.today, nearest: true)
        codes = Array(codes).compact_blank.uniq
        return {} if codes.empty?

        scope = nearest ? resolved_on(on, codes: codes) : self.on(on).where(generation_code_column => codes)
        scope.index_by { |row| row[generation_code_column] }
      end

      # コード 1 つの、その日の世代(無ければ最も近い世代)。
      def resolve_one(code, on: FacilityClock.today)
        resolve([code], on: on)[code]
      end

      # 同じコードの世代の並びから、その日の世代(無ければ最も近い世代)を選ぶ。日付がまちまちの
      # 記録をまとめて読み解くとき、世代を 1 回で引いてから日ごとに選ぶのに使う。
      def nearest(generations, date)
        generations.min_by { |generation| [generation.days_from(date), -generation.valid_from.jd] }
      end

      # 他のマスタから、コードの世代を 1 行だけ外部結合する SQL(resolved_on と同じ選び方)。
      # 結合した行はこのモデルのテーブル名で参照できる。code_sql は結合元のコード列、
      # condition は結合の追加条件(どちらも固定の SQL 片を渡す)。
      def left_join_resolved(code_sql, on: FacilityClock.today, condition: nil)
        sanitize_sql_array([<<~SQL.squish, { day: on }])
          LEFT JOIN LATERAL (
            SELECT g.* FROM #{table_name} g
            WHERE g.#{generation_code_column} = #{code_sql}#{" AND #{condition}" if condition}
            ORDER BY #{format(DISTANCE_SQL, t: 'g')}, g.valid_from DESC
            LIMIT 1
          ) #{table_name} ON TRUE
        SQL
      end

      # 配布の日付(YYYYMMDD)を Date にする。日付でない値("99999999"・"0"・空)は nil。
      def parse_day(value)
        value = value.to_s
        return nil unless value.match?(/\A(19|20)\d{6}\z/)

        Date.strptime(value, "%Y%m%d")
      rescue Date::Error
        nil
      end
    end

    # 基準日からの遠さ(日数)。その日に有効な世代は 0。
    def days_from(date)
      return (valid_from - date).to_i if date < valid_from

      [(date - (valid_to || date)).to_i, 0].max
    end

    private

    # 期間を指定せずに作った行は、配布の変更年月日・廃止年月日から埋める。
    def set_valid_period
      self.valid_from ||= self.class.parse_day(changed_on) || UNKNOWN_START
      last_day = self.class.parse_day(abolished_on)
      self.valid_to ||= last_day if last_day && last_day >= valid_from
    end
  end
end

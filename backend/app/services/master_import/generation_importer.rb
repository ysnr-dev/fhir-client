require "zip"

module MasterImport
  # 世代を持つ配布マスタ(Master::Generational)の全件ファイル(CSV / ZIP、ヘッダなし)の取込骨格。
  # 全件削除はせず、行の変更年月日を世代の開始日として手元の世代と突き合わせる
  # (docs/medical-procedure-versioning-design.md §4.2)。1 トランザクションで、列数の合わない行が
  # あれば全体を取り消す。
  #
  # サブクラスは CsvImporter の宣言に加えて次を宣言する:
  #
  #   self.master        = "medical_procedures"          # 取込の記録(master_import_files)の区別
  #   self.code_column   = :procedure_code               # コードの列
  #   self.code_label    = "診療行為コード"              # エラー文に出すコードの呼び名
  #   self.full_filename = /\As_ALL(\d{8})\.(csv|zip)\z/i # 全件ファイルの名前(配布日を 1 つめの括弧で取る)
  #   self.diff_filename = /\As_\d{8}\.csv\z/i            # 改定分ファイルの名前(取り込まない)
  #   self.filename_hint = "s_ALL{YYYYMMDD}.csv / .zip"   # エラー文に出す名前の形
  class GenerationImporter < CsvImporter
    class_attribute :master, instance_accessor: false
    class_attribute :code_column, instance_accessor: false
    class_attribute :code_label, instance_accessor: false
    class_attribute :full_filename, instance_accessor: false
    class_attribute :diff_filename, instance_accessor: false
    class_attribute :filename_hint, instance_accessor: false

    # 直近の更新で動いた印。内容の比較には使わない。
    MARKER_COLUMNS = %w[change_category name_change_flag kana_change_flag].freeze
    COUNT_KEYS = %i[created revised corrected redated closed erased unchanged].freeze
    MAX_WARNINGS = 100
    # 全件ファイルから無くなったコードを、警告に並べる数。
    MAX_LISTED_CODES = 20

    Result = Struct.new(:imported_count, :file_date, :edition, :counts, :warnings, keyword_init: true)

    def self.call(file, filename: nil, reset: false)
      new(file, filename: filename, reset: reset).call
    end

    def initialize(file, filename: nil, reset: false)
      super(file)
      @filename = File.basename((filename.presence || file.try(:original_filename) || file.try(:path)).to_s)
      @reset = reset
      @counts = COUNT_KEYS.index_with { 0 }
      @warnings = []
      @dropped = []
    end

    def call
      @file_date = file_date_from_name
      with_csv_file do
        rows = each_row.to_a
        raise ImportError, "取り込める行がありません" if rows.empty?

        @edition = edition_of(rows)
        ActiveRecord::Base.transaction do
          reset! if @reset
          check_order!
          apply(rows)
          Master::ImportFile.create!(master: config.master, filename: @filename, file_date: @file_date,
                                     edition: @edition, counts: @counts, imported_at: Time.current)
        end
        Result.new(imported_count: rows.size, file_date: @file_date, edition: @edition, counts: @counts,
                   warnings: capped_warnings)
      end
    end

    private

    def config
      self.class
    end

    def model
      config.model
    end

    def code_column
      config.code_column
    end

    def compared_columns
      @compared_columns ||= config.columns.map(&:to_s) - MARKER_COLUMNS
    end

    def file_date_from_name
      if @filename.match?(config.diff_filename)
        raise ImportError, "改定分ファイルは取り込めません。全件ファイル(#{config.filename_hint})を取り込んでください"
      end

      date = model.parse_day(@filename[config.full_filename, 1])
      return date if date

      raise ImportError, "ファイル名から配布日を読めません。配布のままの名前(#{config.filename_hint})で取り込んでください"
    end

    # ZIP は中の CSV を一時ファイルに取り出して読む。
    def with_csv_file
      return yield unless @filename.downcase.end_with?(".zip")

      Tempfile.create([config.master, ".csv"], binmode: true) do |csv|
        Zip::File.open(file.path) do |zip|
          entry = zip.glob("*.csv").first || raise(ImportError, "ZIP の中に CSV がありません")
          csv.write(entry.get_input_stream.read)
        end
        csv.flush
        original = @file
        @file = csv
        begin
          yield
        ensure
          @file = original
        end
      end
    rescue Zip::Error => e
      raise ImportError, "ZIP を開けません: #{e.message}"
    end

    # 配布の日付から世代の期間を添える。
    def row_attrs(attrs, now)
      row = super
      row[:valid_from] = model.parse_day(row[:changed_on]) ||
                         raise(ImportError, "#{config.code_label} #{row[code_column]}: 変更年月日「#{row[:changed_on]}」が日付ではありません")
      row[:valid_to] = model.parse_day(row[:abolished_on])
      row
    end

    # 年度版(改定の施行日)。全件ファイルは改定で作り直され、大半の行の変更年月日が施行日になる。
    def edition_of(rows)
      rows.map { |row| row[:valid_from] }.tally.max_by { |day, count| [count, day] }.first
    end

    def reset!
      model.delete_all
      Master::ImportFile.of(config.master).delete_all
    end

    # 古い年度版・古い配布日のファイルを当てると、新しい世代を古い内容で上書きしてしまう。
    def check_order!
      last = Master::ImportFile.latest(config.master)
      @previous_edition = last&.edition || current_edition
      return if @previous_edition.nil?

      if @edition < @previous_edition
        raise ImportError, "取込済みの年度版(#{@previous_edition} 施行)より古い年度版(#{@edition} 施行)のファイルです。" \
                           "古い年度版から入れ直すときは「入れ直し」を指定してください"
      end
      return unless last && @edition == last.edition && @file_date < last.file_date

      raise ImportError, "取込済みのファイル(#{last.filename})より古い配布日のファイルです"
    end

    # 取込の記録が無いとき(移行の直後)の年度版。手元の世代の開始日の最頻値。
    def current_edition
      model.group(:valid_from).count.max_by { |day, count| [count, day] }&.first
    end

    def apply(rows)
      generations = model.order(:valid_from).group_by { |record| record[code_column] }
      inserts = []
      rows.each { |row| apply_row(row, generations[row[code_column]] || [], inserts) }
      close_missing(generations, rows.to_set { |row| row[code_column] })
      inserts.each_slice(BATCH_SIZE) { |slice| model.insert_all!(slice) }
      warn_dropped
    end

    def apply_row(row, generations, inserts)
      target = generations.last
      start = row[:valid_from]
      # 変更年月日より前に廃止された行は、世代ではなく廃止の知らせ(改定の前に出る全件ファイルに載る)。
      return abolish(target, row[:valid_to]) if row[:valid_to] && row[:valid_to] < start

      if target.nil?
        inserts << row
        return count(:created)
      end

      # 終わっていたコードがまた載った(復活)。終了より後の開始日なら、間を空けて新しい世代にする。
      if target.valid_to && target.valid_to < @file_date && start > target.valid_to
        inserts << row
        return count(:created)
      end
      return overwrite(target, row, :corrected) if start == target.valid_from
      return redate(target, generations[-2], row) if target.valid_from > @file_date

      if start > target.valid_from
        target.update_columns(valid_to: start - 1)
        inserts << row
        return count(:revised)
      end

      add_warning("#{label(row)}: 変更年月日(#{start})が手元の世代の開始日(#{target.valid_from})より前です。開始日は動かさず内容だけ上書きしました")
      overwrite(target, row.merge(valid_from: target.valid_from), :corrected)
    end

    # 廃止の知らせ。手元の最後の世代を廃止年月日で終わらせる。手元に世代の無いコードは取り込まない。
    def abolish(target, last_day)
      return count(:unchanged) if target.nil? || target.valid_from > last_day
      return count(:unchanged) if target.valid_to && target.valid_to <= last_day

      close(target, last_day)
    end

    # 世代を終わらせる。配布の廃止年月日も合わせ、廃止された行として読めるようにする。
    def close(target, last_day)
      target.update_columns(valid_to: last_day, abolished_on: last_day.strftime("%Y%m%d"))
      count(:closed)
    end

    # 世代をその場で上書きする。内容も期間も同じなら何もしない。
    def overwrite(target, row, key)
      candidate = model.new(row.except(:created_at))
      same = compared_columns.all? { |column| candidate[column] == target[column] } &&
             candidate.valid_from == target.valid_from && candidate.valid_to == target.valid_to
      return count(:unchanged) if same

      target.update_columns(row.except(:created_at))
      count(key)
    end

    # まだ始まっていない世代の開始日の付け替え。前の世代の終わりも合わせる。
    def redate(target, previous, row)
      if previous && row[:valid_from] <= previous.valid_from
        add_warning("#{label(row)}: 変更年月日(#{row[:valid_from]})が前の世代の開始日(#{previous.valid_from})以前のため、取り込みませんでした")
        return count(:unchanged)
      end

      previous.update_columns(valid_to: row[:valid_from] - 1) if previous && previous.valid_to == target.valid_from - 1
      overwrite(target, row, :redated)
    end

    # 手元にあって全件に無いコード。始まっていない世代は取り下げ(抹消)、始まっている世代は終わらせる。
    def close_missing(generations, codes)
      new_edition = @previous_edition && @edition > @previous_edition
      generations.each do |code, list|
        target = list.last
        next if codes.include?(code) || target.valid_to

        if target.valid_from > @file_date
          previous = list[-2]
          previous.update_columns(valid_to: nil) if previous && previous.valid_to == target.valid_from - 1
          target.delete
          count(:erased)
        else
          last_day = [new_edition ? @edition - 1 : @file_date - 1, target.valid_from].max
          close(target, last_day)
          @dropped << "#{code} #{target.name}" unless new_edition
        end
      end
    end

    # 同じ年度版の途中で全件ファイルから無くなったコード。廃止日が分からないので、配布日の前日で終わらせている。
    def warn_dropped
      return if @dropped.empty?

      listed = @dropped.first(MAX_LISTED_CODES).join("、")
      rest = @dropped.size > MAX_LISTED_CODES ? " ほか #{@dropped.size - MAX_LISTED_CODES} 件" : ""
      add_warning("全件ファイルから無くなった #{@dropped.size} 件の最終日を、配布日の前日(#{@file_date - 1})にしました: #{listed}#{rest}")
    end

    def count(key)
      @counts[key] += 1
    end

    def add_warning(message)
      @warnings << message
    end

    def label(row)
      "#{row[code_column]} #{row[:name]}"
    end

    def capped_warnings
      return @warnings if @warnings.size <= MAX_WARNINGS

      @warnings.first(MAX_WARNINGS) + ["ほか #{@warnings.size - MAX_WARNINGS} 件"]
    end
  end
end

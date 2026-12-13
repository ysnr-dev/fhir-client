require "zip"

module MasterImport
  # 医科診療行為マスターの全件ファイル(s_ALL{YYYYMMDD}.csv / .zip、ヘッダなし・150 列)を取り込む。
  # 全件削除はせず、行の変更年月日を世代の開始日として手元の世代と突き合わせる
  # (docs/medical-procedure-versioning-design.md §4.2)。1 トランザクションで、列数の合わない行が
  # あれば全体を取り消す。
  #
  # レイアウトは診療報酬情報提供サービスの「ファイルレイアウト」(R08rec3.pdf)
  # 〈医科診療行為マスター〉の項番順。予備(未使用)の項目も落とさず取り込む。
  # 繰り返し項目(施設基準①〜⑩、年齢加算①〜④)は連番を付けて平坦に展開する。
  class MedicalProcedureImporter < CsvImporter
    # 項番 1〜71。
    HEAD_COLUMNS = %i[
      change_category master_type procedure_code
      name_kanji_length name name_kana_length name_kana
      data_standard_code data_standard_name_length data_standard_name
      point_type points
      inpatient_outpatient_category elderly_category
      point_column_outpatient bundled_test reserve1 dpc_category
      hospital_clinic_category image_surgery_support_category
      medical_observation_act_category nursing_addition anesthesia_category
      reserve2 disease_relation_category reserve3
      actual_days days_or_times medicine_relation_category
      increment_calc_type increment_lower_limit increment_upper_limit
      increment_value increment_points increment_error_handling
      max_times max_times_error_handling
      note_addition_code note_addition_serial general_rule_age
      lower_age_limit upper_age_limit time_addition_category
      standard_conformity_category target_facility_standard
      treatment_infant_addition_category very_low_birth_weight_addition_category
      admission_fee_reduction_target donor_aggregation_category
      test_judgment_category test_judgment_group_category degression_target_category
      spinal_evoked_potential_addition_category neck_dissection_addition_category
      auto_suture_addition_category outpatient_management_addition_category
      reserve4 reserve5 name_change_flag kana_change_flag
      lab_test_comment general_rule_addition_target_category
      bundled_degression_category endoscopic_ultrasound_addition_category
      reserve6 point_column_inpatient auto_anastomosis_addition_category
      notification_category_1 notification_category_2
      regional_addition bed_count_category
    ].freeze

    # 項番 72〜81。施設基準コードの 10 回繰り返し。
    FACILITY_STANDARD_COLUMNS = (1..10).map { |i| :"facility_standard_code_#{i}" }.freeze

    # 項番 82〜99。
    MIDDLE_COLUMNS = %i[
      ultrasonic_coagulation_addition_category short_stay_surgery dental_category
      code_table_number_alpha notification_number_alpha
      changed_on abolished_on publication_order
      code_table_chapter code_table_part code_table_section code_table_branch code_table_item
      notification_chapter notification_part notification_section
      notification_branch notification_item
    ].freeze

    # 項番 100〜111。年齢加算の 4 回繰り返し(下限年齢・上限年齢・注加算診療行為コード)。
    AGE_ADDITION_COLUMNS = (1..4).flat_map do |i|
      [:"age_addition_lower_age_#{i}", :"age_addition_upper_age_#{i}",
       :"age_addition_procedure_code_#{i}"]
    end.freeze

    # 項番 112〜137。
    TAIL_COLUMNS = %i[
      reserve7 basic_name
      sinus_endoscope_addition sinus_bone_tissue_resection_addition
      long_anesthesia_management_addition point_table_section_number
      monitoring_addition cryopreserved_tissue_addition
      malignant_tumor_pathology_addition external_fixator_addition
      ultrasonic_cutting_addition laa_closure_addition
      outpatient_infection_control_addition ent_infant_treatment_addition
      ent_pediatric_antimicrobial_addition npwt_device_addition
      nursing_staff_treatment_improvement
      outpatient_home_base_up_1 outpatient_home_base_up_2
      remanufactured_single_use_device_addition
      price_response_category price_response_group_category
      organ_transplant_system_addition endoscopic_surgery_support_device_addition
      remote_e_prescription_addition surgical_care_special_addition
    ].freeze

    # 項番 138〜150。すべて予備(未使用)。
    RESERVED_TAIL_COLUMNS = (8..20).map { |i| :"reserve#{i}" }.freeze

    self.model = Master::MedicalProcedure
    self.columns = (
      HEAD_COLUMNS + FACILITY_STANDARD_COLUMNS + MIDDLE_COLUMNS +
      AGE_ADDITION_COLUMNS + TAIL_COLUMNS + RESERVED_TAIL_COLUMNS
    ).freeze
    self.decimal_columns = %i[points increment_points].freeze
    self.search_columns = { search_name: :name, search_kana: :name_kana }.freeze

    MASTER = "medical_procedures".freeze
    FULL_FILENAME = /\As_ALL(\d{8})\.(csv|zip)\z/i
    DIFF_FILENAME = /\As_\d{8}\.csv\z/i
    # 直近の更新で動いた印。内容の比較には使わない。
    MARKER_COLUMNS = %w[change_category name_change_flag kana_change_flag].freeze
    COMPARED_COLUMNS = (columns.map(&:to_s) - MARKER_COLUMNS).freeze
    COUNT_KEYS = %i[created revised corrected redated closed erased unchanged].freeze
    MAX_WARNINGS = 100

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
          Master::ImportFile.create!(master: MASTER, filename: @filename, file_date: @file_date, edition: @edition,
                                     counts: @counts, imported_at: Time.current)
        end
        Result.new(imported_count: rows.size, file_date: @file_date, edition: @edition, counts: @counts,
                   warnings: capped_warnings)
      end
    end

    private

    def file_date_from_name
      if @filename.match?(DIFF_FILENAME)
        raise ImportError, "改定分ファイルは取り込めません。全件ファイル(s_ALL{YYYYMMDD}.csv / .zip)を取り込んでください"
      end

      date = Master::MedicalProcedure.parse_day(@filename[FULL_FILENAME, 1])
      return date if date

      raise ImportError, "ファイル名から配布日を読めません。配布のままの名前(s_ALL{YYYYMMDD}.csv / .zip)で取り込んでください"
    end

    # ZIP は中の CSV を一時ファイルに取り出して読む。
    def with_csv_file
      return yield unless @filename.downcase.end_with?(".zip")

      Tempfile.create(["medical_procedures", ".csv"], binmode: true) do |csv|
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
      row[:valid_from] = Master::MedicalProcedure.parse_day(row[:changed_on]) ||
                         raise(ImportError, "診療行為コード #{row[:procedure_code]}: 変更年月日「#{row[:changed_on]}」が日付ではありません")
      row[:valid_to] = Master::MedicalProcedure.parse_day(row[:abolished_on])
      row
    end

    # 年度版(改定の施行日)。全件ファイルは改定で作り直され、大半の行の変更年月日が施行日になる。
    def edition_of(rows)
      rows.map { |row| row[:valid_from] }.tally.max_by { |day, count| [count, day] }.first
    end

    def reset!
      Master::MedicalProcedure.delete_all
      Master::ImportFile.of(MASTER).delete_all
    end

    # 古い年度版・古い配布日のファイルを当てると、新しい世代を古い内容で上書きしてしまう。
    def check_order!
      last = Master::ImportFile.latest(MASTER)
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
      Master::MedicalProcedure.group(:valid_from).count.max_by { |day, count| [count, day] }&.first
    end

    def apply(rows)
      generations = Master::MedicalProcedure.order(:valid_from).group_by(&:procedure_code)
      inserts = []
      rows.each { |row| apply_row(row, generations[row[:procedure_code]] || [], inserts) }
      close_missing(generations, rows.to_set { |row| row[:procedure_code] })
      inserts.each_slice(BATCH_SIZE) { |slice| Master::MedicalProcedure.insert_all!(slice) }
    end

    def apply_row(row, generations, inserts)
      target = generations.last
      if target.nil?
        inserts << row
        return count(:created)
      end

      start = row[:valid_from]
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

    # 世代をその場で上書きする。内容も期間も同じなら何もしない。
    def overwrite(target, row, key)
      candidate = Master::MedicalProcedure.new(row.except(:created_at))
      same = COMPARED_COLUMNS.all? { |column| candidate[column] == target[column] } &&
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
          target.update_columns(valid_to: last_day)
          count(:closed)
          next if new_edition

          add_warning("#{code} #{target.name}: 全件ファイルから無くなりました。最終日を配布日の前日(#{last_day})にしました")
        end
      end
    end

    def count(key)
      @counts[key] += 1
    end

    def add_warning(message)
      @warnings << message
    end

    def label(row)
      "#{row[:procedure_code]} #{row[:name]}"
    end

    def capped_warnings
      return @warnings if @warnings.size <= MAX_WARNINGS

      @warnings.first(MAX_WARNINGS) + ["ほか #{@warnings.size - MAX_WARNINGS} 件"]
    end
  end
end

module Integrations
  module Orca
    # 中立の保険病名 ⇔ 日レセの Disease_Information。
    module DiseaseMessage
      # 修飾語のレセ電算コードは日レセでは ZZZ を冠した 7 桁になる。
      MODIFIER_PREFIX = "ZZZ".freeze

      # 中立の転帰 → 日レセの転帰区分(diseasev2 の Disease_OutCome)。継続は空欄。
      # 値は F 治ゆ / D 死亡 / N 不変・R 軽快・S 後遺症残・U 不明・W 悪化(いずれも中止)/ O 削除。
      # カルテの inactive は「もう活動していない病名」で死亡ではないので、中止群の N(不変)に寄せる。
      OUTCOME = { resolved: "F", inactive: "N" }.freeze
      DELETE = "O".freeze

      # 主病フラグ(Disease_Category)。空欄で送ると主病が外れる(実機で確認)。
      MAIN = "PD".freeze

      module_function

      # 送れる病名だけを電文の形にする。コードが無いものは second に返す。
      def build(diagnoses, coverage_set_key)
        sendable, dropped = diagnoses.partition { |d| d.codes.any? }

        children = sendable.map { |entry| child(entry, coverage_set_key) }

        skipped = dropped.map do |entry|
          { kind: "病名", name: entry.name, reason: "レセプト電算コードが無いため送れません" }
        end

        [children, skipped]
      end

      # 病名 1 件。主病でなければ主病フラグを省く(日レセ側で付いていた主病も外れる。
      # 主病名はカルテの印を正とする)。
      def child(entry, coverage_set_key)
        {
          "Disease_Single" => single_codes(entry).map { |code| { "Disease_Single_Code" => code } },
          "Disease_Category" => entry.main ? MAIN : nil,
          "Disease_StartDate" => entry.start_date,
          "Disease_EndDate" => entry.end_date,
          "Disease_OutCome" => OUTCOME[entry.outcome],
          "Insurance_Combination_Number" => coverage_set_key
        }.compact_blank
      end

      # 登録済みの病名を削除する電文。日レセは疑いフラグ・開始日・病名・転帰日・入外区分・
      # 保険組合せ番号などの完全一致で削除対象を探すので、diseasegetv2 が返した値をそのまま写す。
      def deletion(source)
        {
          "Disease_Single" => recorded_codes(source).map { |code| { "Disease_Single_Code" => code } },
          "Disease_InOut" => source["Disease_InOut"],
          "Disease_StartDate" => source["Disease_StartDate"],
          "Disease_EndDate" => source["Disease_EndDate"],
          "Disease_OutCome" => DELETE,
          "Insurance_Combination_Number" => source["Insurance_Combination_Number"]
        }.compact_blank
      end

      # 日レセは 接頭語 → 病名 → 接尾語 の並びで一連病名を組み立てる。
      def single_codes(entry)
        modifiers = entry.modifier_codes || {}
        prefixes = Array(modifiers[:prefix]).map { |c| "#{MODIFIER_PREFIX}#{c}" }
        postfixes = Array(modifiers[:postfix]).map { |c| "#{MODIFIER_PREFIX}#{c}" }
        prefixes + entry.codes + postfixes
      end

      def recorded_codes(source)
        Array.wrap(source["Disease_Single"]).filter_map do |single|
          single["Disease_Single_Code"].presence if single.is_a?(Hash)
        end
      end

      # 同じ病名かを決める値。日レセは病名(コードの並び)と開始日が同じなら同じ病名として
      # 更新する(保険組合せ・転帰が違っても別の病名にはならない。実機で確認)。
      def key(codes, start_date)
        return nil if codes.empty?

        "#{codes.join(',')}@#{start_date}"
      end

      # 日レセの転帰区分 → 中立の転帰。中止群(N R S U W)はカルテの inactive に当たる。
      def outcome_of(code)
        case code.to_s
        when "" then nil
        when "F" then :resolved
        when "D" then :dead
        else :inactive
        end
      end
    end
  end
end

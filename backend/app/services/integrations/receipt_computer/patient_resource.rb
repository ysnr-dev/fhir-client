module Integrations
  module ReceiptComputer
    # 中立の患者情報 → FHIR Patient。
    #
    # レセコンが持たない項目(かかりつけ、注意区分など)はカルテ側で付けるので、
    # 既存のリソースに対しては「レセコンが正本の項目」だけを差し替える。
    module PatientResource
      IDENTIFIER_SYSTEM = "urn:oid:1.2.392.100495.20.3.51".freeze
      KANA_REPRESENTATION_URL = "http://hl7.org/fhir/StructureDefinition/iso21090-EN-representation".freeze

      # レセコンから取り込む要素。これ以外は既存の値をそのまま残す。
      OWNED = %w[identifier name birthDate gender address telecom].freeze

      module_function

      def identifier_query(number) = "#{IDENTIFIER_SYSTEM}|#{number}"

      def number_of(patient)
        identifiers = Array(patient["identifier"])
        # 体系の指定が無い identifier(他システム由来)も患者番号として扱う。
        found = identifiers.find { |i| i["system"] == IDENTIFIER_SYSTEM } ||
                identifiers.find { |i| i["system"].blank? }
        found&.dig("value").presence
      end

      # レセコンとカルテで患者番号の桁揃えが違うことがある(レセコンは 1009 の
      # 連番桁数でゼロ埋めし、カルテは入力したまま持つ)。同じ患者を二重に作らない
      # よう、ゼロ埋めを外した形も同じ番号として扱う。
      def candidate_numbers(number)
        text = number.to_s.strip
        return [text] unless text.match?(/\A\d+\z/)

        [text, text.sub(/\A0+/, "")].uniq.reject(&:empty?)
      end

      def same_number?(a, b)
        candidate_numbers(a).intersect?(candidate_numbers(b))
      end

      # 番号で見つけたカルテの患者とレセコンの患者が同じ人かを、生年月日・性別・カナ氏名で照らす。
      # 違った項目の名前を返す(空なら同じ人とみなす)。片側に無い項目は比べない。
      # カナ氏名は姓と名の両方が違うときだけ別人とみなす(結婚などで姓だけ変わるのは同じ人)。
      def identity_differences(existing, record)
        differences = []
        if existing["birthDate"].present? && record.birth_date.present? && existing["birthDate"] != record.birth_date
          differences << "生年月日"
        end
        if SEXES.include?(existing["gender"]) && SEXES.include?(record.gender) && existing["gender"] != record.gender
          differences << "性別"
        end
        differences << "カナ氏名" if kana_differs?(existing, record)
        differences
      end

      SEXES = %w[male female].freeze

      def kana_differs?(existing, record)
        kana = Array(existing["name"]).find { |name| kana?(name) }
        return false if kana.nil?

        pairs = [[kana["family"], record.family_kana], [Array(kana["given"]).join, record.given_kana]]
        return false if pairs.any? { |chart, receipt| chart.blank? || receipt.blank? }

        pairs.all? { |chart, receipt| normalize_kana(chart) != normalize_kana(receipt) }
      end

      # 全角・半角、ひらがな・カタカナ、空白の違いは同じ読みとして扱う。
      def normalize_kana(text)
        text.unicode_normalize(:nfkc).gsub(/\s/, "").tr("ぁ-ゖ", "ァ-ヶ")
      end

      # existing があれば、その上にレセコン側の値を重ねる。
      def build(record, existing: nil)
        patient = (existing || { "resourceType" => "Patient" }).dup
        patient["resourceType"] = "Patient"
        # 既にカルテに居る患者の番号は書き換えない。桁揃えが違うだけで同じ患者なので、
        # ここで振り直すとカルテ側の参照や検索が一斉にずれる。
        existing_number = existing && number_of(existing)
        patient["identifier"] = merged_identifiers(patient, existing_number.presence || record.number)
        # 旧姓・通称名はカルテだけが持つので残す(レセコンが持つのは本名の漢字とカナ)。
        patient["name"] = names(record) + Array(patient["name"]).reject { |n| real_name?(n) }
        patient["birthDate"] = record.birth_date if record.birth_date.present?
        patient["gender"] = record.gender if record.gender.present?

        address = address_of(record)
        patient["address"] = [address] if address && !same_address?(Array(patient["address"]).first, address)
        telecom = telecom_of(record)
        # レセコンが持つのは自宅の電話だけ。携帯電話・メールはカルテの値を残す。
        patient["telecom"] = telecom + Array(patient["telecom"]).reject { |t| home_phone?(t) } if telecom.any?

        patient["active"] = true
        patient
      end

      # カルテの患者 → 中立の患者情報。レセコンへ患者を登録するときに使う。
      def record_of(patient)
        names = Array(patient["name"]).select { |n| real_name?(n) }
        kana = names.find { |n| kana?(n) }
        kanji = names.find { |n| !kana?(n) }
        address = Array(patient["address"]).first || {}
        phones = Array(patient["telecom"]).select { |t| t["system"] == "phone" }
        phone = phones.find { |t| t["use"] == "home" } || phones.first

        Records::PatientRecord.new(
          number: number_of(patient),
          family: kanji&.dig("family"), given: Array(kanji&.dig("given")).join.presence,
          family_kana: kana&.dig("family"), given_kana: Array(kana&.dig("given")).join.presence,
          birth_date: patient["birthDate"], gender: patient["gender"],
          postal_code: address["postalCode"],
          address: address["text"].presence || [address["state"], address["city"], *Array(address["line"])].compact.join.presence,
          phone: phone&.dig("value")
        )
      end

      # 本名(漢字・カナ)。カルテは use を付けずに表記の拡張で漢字・カナを分け、レセコン由来は official。
      # 旧姓(maiden)・通称名(nickname)は本名ではない。
      def real_name?(name)
        name["use"].nil? || name["use"] == "official"
      end

      def kana?(name)
        Array(name["extension"]).any? { |e| e["url"] == KANA_REPRESENTATION_URL && e["valueCode"] == "SYL" }
      end

      def home_phone?(telecom)
        telecom["system"] == "phone" && telecom["use"] == "home"
      end

      # 郵便番号と住所の文字が同じなら、カルテの住所(都道府県・市区町村・番地に分けた形)を残す。
      def same_address?(existing, address)
        return false if existing.nil?

        text = existing["text"].presence || [existing["state"], existing["city"], *Array(existing["line"])].compact.join
        existing["postalCode"].to_s.delete("^0-9") == address["postalCode"].to_s.delete("^0-9") &&
          text.to_s.gsub(/[\s　]/, "") == address["text"].to_s.gsub(/[\s　]/, "")
      end

      def merged_identifiers(patient, number)
        others = Array(patient["identifier"]).reject do |i|
          i["system"] == IDENTIFIER_SYSTEM || i["system"].blank?
        end
        [{ "system" => IDENTIFIER_SYSTEM, "value" => number }] + others
      end

      def names(record)
        list = []
        kanji = name_entry(record.family, record.given)
        list << kanji if kanji

        kana = name_entry(record.family_kana, record.given_kana)
        if kana
          kana["extension"] = [{ "url" => KANA_REPRESENTATION_URL, "valueCode" => "SYL" }]
          list << kana
        end
        list
      end

      def name_entry(family, given)
        return nil if family.blank? && given.blank?

        entry = { "use" => "official" }
        entry["family"] = family if family.present?
        entry["given"] = [given] if given.present?
        entry["text"] = [family, given].compact_blank.join("　")
        entry
      end

      def address_of(record)
        return nil if record.address.blank? && record.postal_code.blank?

        {
          "use" => "home",
          "postalCode" => record.postal_code.presence,
          "text" => record.address.presence
        }.compact
      end

      def telecom_of(record)
        return [] if record.phone.blank?

        [{ "system" => "phone", "value" => record.phone, "use" => "home" }]
      end
    end
  end
end

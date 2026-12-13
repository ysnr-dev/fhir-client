module Integrations
  module ReceiptComputer
    # 手技コードを項目マスタで引けない種別の、実施記録(またはオーダー)→ 剤の行 の変換。
    #
    # 共通の入口は `call(record, order)`。record は PerformedRecordCollector::Record、
    # order はそのハブが basedOn で指すオーダー(ServiceRequest)。返すのは
    # `[lines, count]`(行の配列と回数)。送れないときは skipped に理由を積んで nil を返す。
    # オーダーの種別は `call(header, details)` で剤(BillingItem。細菌検査は検体ごとの配列)を返す。
    # 1 回の会計の組み立てごとに new する(放射線治療は同じ日の 2 回目を数えるため)。
    # resources は当日のオーダーの検索で一緒に引いたもの(明細・結果)で、細菌検査が使う。
    module Resolvers
      Skipped = BillingClaimBuilder::Skipped

      class Base
        include Records

        def initialize(skipped:, store:, codes: ReceiptCodes.new, resources: [])
          @skipped = skipped
          @store = store
          @codes = codes
          @resources = resources
        end

        private

        attr_reader :skipped, :store, :codes, :resources

        def skip(kind, name, reason)
          skipped << Skipped.new(kind: kind, name: name, reason: reason)
          nil
        end

        def line(code, name, quantity: "1")
          BillingLine.new(code: code, name: name, quantity: quantity, kind: :procedure)
        end

        # コメントの行。文(830)は name に、数値・年月日(84x / 85x)は quantity に載せる。
        # コードの名称はコメントマスタから引く(取り込んでいなければコードのまま)。
        def comment(code, text: nil, value: nil)
          title = Master::Comment.find_by(comment_code: code)&.name.to_s.sub(/；\z/, "")
          BillingLine.new(code: code, kind: :comment,
                          name: text.presence || [title.presence, value].compact.join(" "),
                          quantity: value)
        end

        def date_value(value) = LocalDate.of(value)
      end

      # リハビリ。疾患別区分はオーダーの code、療法の担い手は実施記録の code、
      # 回数は実施単位数(拡張)。同じ日に PT と OT があれば剤が 2 つになる。
      class Rehab < Base
        DISEASE_CATEGORY = "#{Coding::LOCAL}/CodeSystem/rehab-disease-category".freeze
        THERAPY_TYPE = "#{Coding::LOCAL}/CodeSystem/rehab-therapy-type".freeze
        PERFORMED_UNITS_EXT = "#{Coding::LOCAL}/StructureDefinition/rehab-performed-units".freeze
        LABEL = "リハビリ".freeze

        def call(record, order)
          category = Coding.code_of(order&.dig("code"), DISEASE_CATEGORY)
          therapy = Coding.code_of(record.hub["code"], THERAPY_TYPE)
          name = [Coding.label_of(order&.dig("code"), DISEASE_CATEGORY), therapy&.upcase].compact.join(" ")
          return skip(LABEL, name, "オーダーに疾患別リハビリの区分がありません") if category.blank?
          return skip(LABEL, name, "実施記録に療法の種別(PT/OT/ST)がありません") if therapy.blank?

          code = codes.rehab(category, therapy)
          return skip(LABEL, name, "施設設定にリハビリ(#{category} / #{therapy})のレセプト電算コードがありません") if code.nil?

          units = Array(record.hub["extension"]).find { |e| e["url"] == PERFORMED_UNITS_EXT }&.dig("valueInteger")
          [[line(code, name)] + comments(category, order), units.to_i.positive? ? units.to_i.to_s : "1"]
        end

        private

        TARGET_DISEASE_EXT = "#{Coding::LOCAL}/StructureDefinition/rehab-target-disease".freeze
        ONSET_DATE_EXT = "#{Coding::LOCAL}/StructureDefinition/rehab-onset-date".freeze

        # 疾患名と発症年月日。施設設定にコメントコードがあるものだけ、オーダーの値から作る。
        # 値が無ければ送らず、理由を出す(コメントが要るのにオーダーに無い)。
        def comments(category, order)
          lines = []
          if (code = codes.rehab_disease_name_comment(category))
            disease = extension_value(order, TARGET_DISEASE_EXT, "valueString")
            disease.present? ? lines << comment(code, text: disease) : skip(LABEL, "疾患名のコメント", "オーダーに対象疾患名がありません")
          end
          if (code = codes.rehab_onset_date_comment(category))
            onset = extension_value(order, ONSET_DATE_EXT, "valueDate") || extension_value(order, ONSET_DATE_EXT, "valueDateTime")
            onset.present? ? lines << comment(code, value: date_value(onset)) : skip(LABEL, "発症年月日のコメント", "オーダーに起算日がありません")
          end
          lines
        end

        def extension_value(order, url, key)
          Array(order&.dig("extension")).find { |e| e["url"] == url }&.dig(key).presence
        end
      end

      # 栄養食事指導。初回 / 2 回目以降 / 集団 は実施記録の code。
      class NutritionGuidance < Base
        SESSION_TYPE = "#{Coding::LOCAL}/CodeSystem/nutrition-guidance-session-type".freeze
        LABEL = "栄養指導".freeze

        def call(record, _order)
          session = Coding.code_of(record.hub["code"], SESSION_TYPE)
          name = Coding.label_of(record.hub["code"], SESSION_TYPE).presence || LABEL
          return skip(LABEL, name, "実施記録に指導の種別(初回 / 2 回目以降 / 集団)がありません") if session.blank?

          code = codes.nutrition_guidance(session)
          return skip(LABEL, name, "施設設定に栄養食事指導料(#{session})のレセプト電算コードがありません") if code.nil?

          [[line(code, name)], "1"]
        end
      end

      # 放射線治療。照射 1 回(fraction)が 1 ハブで、照射技法(実施記録の code)ごとに
      # 体外照射のコードを照射技法マスタから引く。同じ日の 2 回目は別コード。
      # コースの初回の照射には放射線治療管理料を添える。治療終了サマリーのハブは送らない。
      class Radiotherapy < Base
        PROCEDURE_KIND = "#{Coding::LOCAL}/CodeSystem/radiotherapy-procedure".freeze
        FRACTION = "fraction".freeze
        TECHNIQUE = "#{Coding::LOCAL}/CodeSystem/radiotherapy-technique".freeze
        LABEL = "放射線治療".freeze

        def initialize(**)
          super
          @fractions_today = Hash.new(0)
        end

        def call(record, order)
          return nil unless Coding.code_in_list(record.hub["category"], PROCEDURE_KIND) == FRACTION

          technique_code = Coding.code_of(record.hub["code"], TECHNIQUE)
          name = Coding.label_of(record.hub["code"], TECHNIQUE).presence || LABEL
          return skip(LABEL, name, "照射記録に照射技法がありません") if technique_code.blank?

          technique = Master::RadiotherapyTechnique.find_by(code: technique_code)
          return skip(LABEL, name, "照射技法マスタに #{technique_code} がありません") if technique.nil?

          nth = (@fractions_today[record.order_id] += 1)
          code = nth == 1 ? technique.receipt_code : technique.receipt_code_second
          if code.blank?
            return skip(LABEL, name, "照射技法マスタに体外照射(#{nth == 1 ? '1 回目' : '2 回目'})のレセプト電算コードがありません")
          end

          lines = [line(code, name)]
          if nth == 1 && technique.management_receipt_code.present? && first_of_course?(record)
            lines.unshift(line(technique.management_receipt_code, "放射線治療管理料"))
            lines.insert(1, *site_comments(order))
          end
          [lines, "1"]
        end

        private

        VOLUME_EXT = "#{Coding::LOCAL}/StructureDefinition/radiotherapy-volume".freeze

        # 照射部位のコメント(放射線治療管理料に添える)。治療処方の標的の名称と部位を並べる。
        def site_comments(order)
          code = codes.radiotherapy_site_comment
          return [] if code.nil?

          sites = Array(order&.dig("extension")).select { |e| e["url"] == VOLUME_EXT }.filter_map do |volume|
            parts = volume["extension"] || []
            label = parts.find { |p| p["url"] == "label" }&.dig("valueString")
            site = parts.find { |p| p["url"] == "bodySite" }&.dig("valueCodeableConcept")
            site_name = site&.dig("text").presence || Array(site&.dig("coding")).first&.dig("display")
            [label, site_name].compact_blank.join("：").presence
          end
          if sites.empty?
            skip(LABEL, "照射部位のコメント", "治療処方に標的がありません")
            return []
          end

          [comment(code, text: sites.join("、"))]
        end

        # コースの初回か。その日より前に完了した照射が同じオーダーに無ければ初回。
        # 有無だけ分かればよいので 1 件で切る。
        def first_of_course?(record)
          date = LocalDate.of(record.performed_at)
          store.search("Procedure", {
                         "based-on" => "ServiceRequest/#{record.order_id}",
                         "category" => "#{PROCEDURE_KIND}|#{FRACTION}",
                         "status" => "completed",
                         "date" => "le#{Date.parse(date) - 1}",
                         "_count" => "1"
                       }, limit: 1).none?
        end
      end

      # 輸血。1 回の輸血(ハブ)が 1 剤。手技は保存血液輸血(施設設定のコード)で、最初の
      # 200mL が 1 回目、残りは 2 回目以降を 200mL ごと(1 単位 = 200mL 由来で数える)。
      # 製剤はバッグ(MedicationAdministration)ごとに製剤マスタの医薬品コードを 1 袋。
      # 自己血のように医薬品コードの無い製剤は送れない項目として報告する。
      #
      # 交差適合試験の加算(K920 注 8)は保存血のバッグ 1 本ごと。投与したバッグを製剤番号で
      # 出庫記録のバッグ(MedicationDispense)と結び、交差適合試験の結果(適合・不適合)が
      # 入っているものを数える。加算の種類はオーダーの検査区分で決める。
      class Transfusion < Base
        LABEL = "輸血".freeze
        AUTOLOGOUS = "auto".freeze
        TEST_TYPE = "#{Coding::LOCAL}/CodeSystem/transfusion-test-type".freeze
        LOT_NUMBER_EXT = "#{Coding::LOCAL}/StructureDefinition/transfusion-lot-number".freeze
        PRODUCT_NUMBER = "#{Coding::LOCAL}/IdSystem/blood-product-number".freeze
        CROSSMATCH_EXT = "#{Coding::LOCAL}/StructureDefinition/transfusion-crossmatch".freeze
        CROSSMATCH_RESULT = "#{Coding::LOCAL}/CodeSystem/transfusion-crossmatch".freeze
        DISPENSE_CATEGORY = "#{Coding::LOCAL}/CodeSystem/procedure-category|transfusion-dispense".freeze
        # 試験を行ったとみなす結果(省略・未入力は数えない)。
        CROSSMATCH_PERFORMED = %w[compatible incompatible].freeze
        # 検査区分 → 試験を行ったバッグ 1 本ごとに足す加算(ReceiptCodes のメソッド名と表示名)。
        # コンピュータクロスマッチは血液交叉試験加算・間接クームス検査加算と併せて算定できない。
        CROSSMATCH_ADDITIONS = {
          "crossmatch" => [[:crossmatch_addition, "血液交叉試験加算"], [:indirect_coombs_addition, "間接クームス検査加算"]],
          "saline-crossmatch" => [[:crossmatch_addition, "血液交叉試験加算"]],
          "type-screen" => [[:crossmatch_addition, "血液交叉試験加算"]],
          "computer-crossmatch" => [[:computer_crossmatch_addition, "コンピュータクロスマッチ加算"]]
        }.freeze
        # 間接クームス検査加算は、交差適合試験に間接抗グロブリン法を含める施設だけが設定する。空でも報告しない。
        OPTIONAL_ADDITIONS = %i[indirect_coombs_addition].freeze
        # 製剤番号で出庫記録と結べないときに報告する検査区分(交差適合試験が必須の区分)。
        CROSSMATCH_REQUIRED = %w[crossmatch saline-crossmatch computer-crossmatch].freeze

        def call(record, order)
          # 入れなかったバッグ(未実施・返却)は status が not-done で残るので数えない。
          bags = record.administrations.select { |bag| bag["status"] == "completed" }
          return skip(LABEL, LABEL, "実施記録に製剤がありません") if bags.empty?

          product_codes = bags.filter_map { |b| Coding.code_of(b["medicationCodeableConcept"], Coding::TRANSFUSION_PRODUCT) }.uniq
          products = Master::TransfusionProduct.where(item_code: product_codes).index_by(&:item_code)

          product_lines = bags.filter_map { |bag| product_line(bag, products) }
          stored = stored_bags(bags, products)
          technique_lines = technique_lines(stored)
          # 加算は保存血液輸血の手技に足すものなので、手技を送れないときは足さない(手技の側で報告済み)。
          addition_lines = technique_lines.empty? ? [] : crossmatch_lines(stored, products, record, order)
          lines = technique_lines + addition_lines + product_lines
          lines.empty? ? nil : [lines, "1"]
        end

        private

        def product_line(bag, products)
          concept = bag["medicationCodeableConcept"]
          code = Coding.code_of(concept, Coding::TRANSFUSION_PRODUCT)
          name = Coding.label_of(concept, Coding::TRANSFUSION_PRODUCT)
          product = products[code]
          return skip(LABEL, name, "製剤マスタに #{code} がありません") if product.nil?
          return skip(LABEL, name, "製剤マスタに医薬品コードがありません(自己血などは医事会計で入力してください)") if product.medicine_code.blank?

          BillingLine.new(code: product.medicine_code, name: name, quantity: "1", unit: "袋", kind: :medicine)
        end

        def product_of(bag, products) = products[Coding.code_of(bag["medicationCodeableConcept"], Coding::TRANSFUSION_PRODUCT)]

        # 自己血以外のバッグ。自己血だけの輸血は保存血液輸血ではないので手技・加算を付けない(製剤側で報告済み)。
        def stored_bags(bags, products)
          bags.reject { |bag| product_of(bag, products)&.category == AUTOLOGOUS }
        end

        def technique_lines(stored)
          return [] if stored.empty?

          first = codes.transfusion_first
          return [skip(LABEL, "保存血液輸血", "施設設定に保存血液輸血(1 回目)のレセプト電算コードがありません")].compact if first.nil?

          units = stored.sum { |bag| bag.dig("dosage", "dose", "value").to_f }.round
          lines = [line(first, "保存血液輸血(1回目)")]
          return lines if units <= 1

          subsequent = codes.transfusion_subsequent
          if subsequent.nil?
            skip(LABEL, "保存血液輸血(2回目以降)", "施設設定に保存血液輸血(2 回目以降)のレセプト電算コードがありません")
          else
            lines << line(subsequent, "保存血液輸血(2回目以降)", quantity: (units - 1).to_s)
          end
          lines
        end

        def crossmatch_lines(stored, products, record, order)
          test_type = Coding.code_of(order&.dig("code"), TEST_TYPE)
          additions = CROSSMATCH_ADDITIONS[test_type]
          return [] if additions.nil?

          dispensed = crossmatch_results(record.order_id)
          tested = 0
          stored.each do |bag|
            number = product_number(bag)
            result = number && dispensed[number]
            if result
              tested += 1 if CROSSMATCH_PERFORMED.include?(result)
            elsif CROSSMATCH_REQUIRED.include?(test_type) && product_of(bag, products)&.requires_crossmatch
              skip(LABEL, Coding.label_of(bag["medicationCodeableConcept"], Coding::TRANSFUSION_PRODUCT),
                   "製剤番号で出庫記録と結べないため交差適合試験の加算を送れません")
            end
          end
          return [] if tested.zero?

          additions.filter_map do |method, name|
            code = codes.public_send(method)
            next line(code, name, quantity: tested.to_s) if code
            next if OPTIONAL_ADDITIONS.include?(method)

            skip(LABEL, name, "施設設定に#{name}のレセプト電算コードがありません")
          end
        end

        def product_number(bag)
          Array(bag["extension"]).find { |e| e["url"] == LOT_NUMBER_EXT }&.dig("valueString").to_s.strip.presence
        end

        # オーダーの出庫記録のバッグ。製剤番号 → 交差適合試験の結果(未入力は "")。
        def crossmatch_results(order_id)
          return {} if order_id.blank? || store.nil?

          store.search("Procedure", {
                         "based-on" => "ServiceRequest/#{order_id}",
                         "category" => DISPENSE_CATEGORY,
                         "_revinclude" => "MedicationDispense:part-of"
                       }).select { |r| r["resourceType"] == "MedicationDispense" && r["status"] == "completed" }
               .each_with_object({}) do |dispense, acc|
            number = Array(dispense["identifier"]).find { |i| i["system"] == PRODUCT_NUMBER }&.dig("value").to_s.strip
            next if number.empty?

            ext = Array(dispense["extension"]).find { |e| e["url"] == CROSSMATCH_EXT }
            result = Coding.code_of(ext&.dig("valueCodeableConcept"), CROSSMATCH_RESULT).to_s
            acc[number] = result if acc[number].blank?
          end
        end
      end

      # 透析。浄化方法は実施記録の code。維持透析(人工腎臓)は実際に行った時間
      # (performedPeriod の開始〜終了)の区分でコードが分かれ、急性血液浄化は浄化方法ごとに 1 つ。
      # 追加の手技(子の Procedure)はレセ電算コードのまま並べる。薬剤・器材は処置と同じ送り方
      # (PerformedItemBuilder)で、血液浄化器は製品に紐付いた特定器材コードで送る。
      class Dialysis < Base
        MODALITY = "#{Coding::LOCAL}/CodeSystem/dialysis-modality".freeze
        PROCEDURE_CODE = "#{Coding::LOCAL}/CodeSystem/dialysis-procedure-code".freeze
        MAINTENANCE = FacilitySettings::DIALYSIS_MAINTENANCE
        DURATION_LABELS = { "under4" => "4時間未満", "from4to5" => "4時間以上5時間未満", "over5" => "5時間以上" }.freeze
        LABEL = "透析".freeze

        def call(record, _order)
          modality = Coding.code_of(record.hub["code"], MODALITY)
          name = Coding.label_of(record.hub["code"], MODALITY).presence || LABEL
          return skip(LABEL, name, "実施記録に浄化方法がありません") if modality.blank?

          if MAINTENANCE.include?(modality)
            duration = duration_key(record.hub["performedPeriod"])
            return skip(LABEL, name, "実施記録に開始と終了の時刻がありません") if duration.nil?

            name = "#{name} #{DURATION_LABELS[duration]}"
          else
            duration = "single"
          end

          code = codes.dialysis(modality, duration)
          return skip(LABEL, name, "施設設定に透析(#{modality} / #{duration})のレセプト電算コードがありません") if code.nil?

          [[line(code, name)] + child_lines(record), "1"]
        end

        private

        def duration_key(period)
          start = parse_time(period&.dig("start"))
          finish = parse_time(period&.dig("end"))
          return nil if start.nil? || finish.nil? || finish <= start

          minutes = ((finish - start) / 60).floor
          return "under4" if minutes < 240
          return "from4to5" if minutes < 300

          "over5"
        end

        def parse_time(value)
          value.present? ? Time.iso8601(value) : nil
        rescue ArgumentError
          nil
        end

        def child_lines(record)
          record.children.filter_map do |child|
            code = Coding.code_of(child["code"], PROCEDURE_CODE)
            child_name = Coding.label_of(child["code"], PROCEDURE_CODE)
            next skip(LABEL, child_name, "実施記録の手技に診療行為コードがありません") if code.blank?

            line(code, child_name)
          end
        end
      end

      # 病理。実施入力を持たないのでオーダーから組む。検査区分(組織診 / 細胞診 / 術中迅速)は
      # ヘッダの code、数量は検体(明細)の数。判断料・診断料は日レセが自動算定する。
      class Pathology < Base
        EXAM_CATEGORY = "#{Coding::LOCAL}/CodeSystem/jahis-patho-exam-category".freeze
        LABEL = "病理検査".freeze

        def call(header, details)
          category = Coding.code_of(header["code"], EXAM_CATEGORY)
          name = Coding.label_of(header["code"], EXAM_CATEGORY).presence || LABEL
          return skip(LABEL, name, "オーダーに検査区分(組織診 / 細胞診 / 術中迅速)がありません") if category.blank?

          code = codes.pathology(category)
          return skip(LABEL, name, "施設設定に病理(#{category})のレセプト電算コードがありません") if code.nil?

          count = [details.length, 1].max
          BillingItem.new(category: :pathology, name: LABEL, lines: [line(code, name, quantity: count.to_s)],
                          source_ref: "ServiceRequest/#{header['id']}")
        end
      end

      # 細菌検査。実施入力を持たないのでオーダーから組み、検体(検体グループ明細)ごとに 1 剤にする。
      # 検査項目は項目マスタの送り方(billing_method)で振り分ける。
      #
      # - 塗抹(smear / afb-smear): 細菌顕微鏡検査は染色法をいくつ使っても 1 検体 1 回なので、
      #   両方あれば抗酸菌塗抹(集菌塗抹法加算を足せる方)で送る。コードは項目マスタ。
      # - 培養(culture / anaerobic / fungal): 細菌培養同定検査は 1 検体 1 回で、コードは検体種別の材料で決まる。
      #   嫌気性培養・真菌培養は一般培養と一緒に頼んだときだけ加算を足す(それだけなら所定点数のみ)。
      #   血液培養の好気ボトルは一般培養、嫌気ボトルは嫌気性培養として同じ規則に乗る。
      # - 抗酸菌培養(afb-culture): 項目マスタのコード。
      # - 薬剤感受性(susceptibility): 最終報告の分離菌のうち感受性を測った菌種の数で決まる。
      #   最終報告が無ければ送らず理由を出す(報告後は送信内容が変わり、再送信で足す)。
      # 採取の記録が無く、検査室の受付も結果も無い検体は送らない。検査室で中止したオーダーも送らない。
      class Micro < Base
        LABEL = "細菌検査".freeze
        ITEM_SYSTEM = "#{Coding::LOCAL}/CodeSystem/micro-order-item".freeze
        SPECIMEN_TYPE = "#{Coding::LOCAL}/CodeSystem/janis-specimen-type".freeze
        ORGANISM = "#{Coding::LOCAL}/CodeSystem/janis-organism".freeze
        DEAD_STATUSES = BillingClaimBuilder::DEAD_STATUSES
        FINAL_REPORT_STATUSES = %w[final amended corrected appended].freeze
        # 部門の Task(micro-exam)。受付済・報告済なら検体は検査室に届いている。
        RECEIVED_TASK_STATUSES = %w[accepted in-progress completed].freeze
        CULTURE_METHODS = %w[culture anaerobic fungal].freeze
        SMEAR_METHODS = %w[afb-smear smear].freeze

        Item = Struct.new(:name, :method, :receipt_code, keyword_init: true)

        def call(header, details)
          task_status = task_of(header)&.dig("status")
          if task_status == "cancelled"
            return [skip(LABEL, header.dig("code", "text").presence || LABEL, "検査室で中止されています")].compact
          end

          reports = reports_of(header)
          received = reports.any? || RECEIVED_TASK_STATUSES.include?(task_status)
          details.filter_map { |group| build(header, group, reports, received) }
        end

        private

        def build(header, group, reports, received)
          items = items_of(group)
          return nil if items.empty?

          specimen = Array(group["contained"]).find { |r| r["resourceType"] == "Specimen" } || {}
          type_code = Coding.code_of(specimen["type"], SPECIMEN_TYPE)
          specimen_name = Coding.label_of(specimen["type"], SPECIMEN_TYPE).presence || group.dig("code", "text").presence || LABEL
          if specimen.dig("collection", "collectedDateTime").blank? && !received
            return skip(LABEL, "#{specimen_name}(#{items.map(&:name).join('・')})", "検体が未採取です")
          end

          lines = smear_lines(items) + culture_lines(items, type_code, specimen_name) +
                  fixed_lines(items.select { |i| i.method == "afb-culture" }) +
                  susceptibility_lines(items, reports)
          return nil if lines.empty?

          ProcedureSections.lookup(lines.map(&:code)).then { |sections| lines.each { |l| l.section = sections[l.code] } }
          BillingItem.new(category: :micro, name: LABEL, lines: lines,
                          source_ref: "ServiceRequest/#{group['id']}", order_ref: "ServiceRequest/#{header['id']}")
        end

        # 検体グループ明細の下の検査項目。送り方の無い項目はここで報告し、「送らない」は黙って外す。
        def items_of(group)
          details = children_of(group["id"])
          codes = details.filter_map { |d| Coding.code_of(d["code"], ITEM_SYSTEM) }
          masters = Master::MicroOrderItem.where(item_code: codes).index_by(&:item_code)

          details.filter_map do |detail|
            code = Coding.code_of(detail["code"], ITEM_SYSTEM)
            name = detail.dig("code", "text").presence || code.to_s
            master = masters[code]
            next skip(LABEL, name, "項目マスタに送り方が設定されていません") if master&.billing_method.blank?
            next if master.billing_method == "none"

            Item.new(name: name, method: master.billing_method, receipt_code: master.receipt_code.presence)
          end
        end

        def smear_lines(items)
          smears = items.select { |i| SMEAR_METHODS.include?(i.method) }
          return [] if smears.empty?

          chosen = smears.select(&:receipt_code).min_by { |i| SMEAR_METHODS.index(i.method) }
          return fixed_lines(smears) if chosen.nil?

          lines = [line(chosen.receipt_code, chosen.name)]
          addition = chosen.method == "afb-smear" && codes.micro_concentration_smear_addition
          lines << line(addition, "集菌塗抹法加算") if addition
          lines
        end

        def culture_lines(items, type_code, specimen_name)
          cultures = items.select { |i| CULTURE_METHODS.include?(i.method) }
          return [] if cultures.empty?

          name = cultures.map(&:name).join("・")
          code = type_code && Master::MicroSpecimenType.find_by(code: type_code)&.culture_receipt_code.presence
          return [skip(LABEL, name, "検体種別「#{specimen_name}」に培養のレセプト電算コードが設定されていません")].compact if code.nil?

          lines = [line(code, "細菌培養同定検査(#{specimen_name})")]
          return lines unless cultures.any? { |i| i.method == "culture" }

          lines += addition_lines(cultures, "anaerobic", codes.micro_anaerobic_addition, "嫌気性培養加算")
          lines + addition_lines(cultures, "fungal", codes.micro_fungal_addition, "真菌培養加算")
        end

        def addition_lines(cultures, method, code, label)
          return [] if cultures.none? { |i| i.method == method }
          return [skip(LABEL, label, "施設設定に#{label}のレセプト電算コードがありません")].compact if code.nil?

          [line(code, label)]
        end

        def fixed_lines(items)
          items.filter_map do |item|
            next skip(LABEL, item.name, "項目マスタにレセプト電算コードが設定されていません") if item.receipt_code.nil?

            line(item.receipt_code, item.name)
          end
        end

        def susceptibility_lines(items, reports)
          item = items.find { |i| i.method == "susceptibility" }
          return [] if item.nil?

          final = reports.select { |r| FINAL_REPORT_STATUSES.include?(r["status"]) }
          return [skip(LABEL, item.name, "最終報告前のため送りません")].compact if final.empty?

          species = tested_species(final)
          return [skip(LABEL, item.name, "感受性を測った分離菌がありません")].compact if species.zero?

          code = codes.micro_susceptibility(species)
          label = species >= 3 ? "3菌種以上" : "#{species}菌種"
          return [skip(LABEL, item.name, "施設設定に薬剤感受性(#{label})のレセプト電算コードがありません")].compact if code.nil?

          [line(code, "細菌薬剤感受性検査(#{label})")]
        end

        # 感受性の行(derivedFrom で分離菌を指す Observation)を持つ分離菌の、菌種の数。
        def tested_species(reports)
          result_ids = reports.flat_map { |r| Array(r["result"]).filter_map { |ref| Coding.reference_id(ref["reference"]) } }
          isolate_ids = result_ids.filter_map { |id| observations[id] }
                                  .flat_map { |o| Array(o["derivedFrom"]).filter_map { |ref| Coding.reference_id(ref["reference"]) } }
                                  .uniq
          isolate_ids.map { |id| Coding.code_of(observations[id]&.dig("valueCodeableConcept"), ORGANISM) || id }.uniq.size
        end

        def reports_of(header)
          reference = "ServiceRequest/#{header['id']}"
          resources.select do |r|
            r["resourceType"] == "DiagnosticReport" && DEAD_STATUSES.exclude?(r["status"]) &&
              Array(r["basedOn"]).any? { |b| b["reference"] == reference }
          end
        end

        def task_of(header)
          reference = "ServiceRequest/#{header['id']}"
          resources.find { |r| r["resourceType"] == "Task" && r.dig("focus", "reference") == reference }
        end

        def observations
          @observations ||= resources.select { |r| r["resourceType"] == "Observation" }.index_by { |r| r["id"] }
        end

        def children_of(parent_id)
          reference = "ServiceRequest/#{parent_id}"
          resources.select do |r|
            r["resourceType"] == "ServiceRequest" && DEAD_STATUSES.exclude?(r["status"]) &&
              Array(r["basedOn"]).any? { |b| b["reference"] == reference }
          end
        end
      end
    end
  end
end

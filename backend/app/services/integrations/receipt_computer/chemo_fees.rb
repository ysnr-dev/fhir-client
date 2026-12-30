module Integrations
  module ReceiptComputer
    # レジメン由来の注射(ヘッダの requisition がレジメン適用の uuid)を外来で行った日の、化学療法の点数
    # (docs/receipt-billing-design.md §5-1)。主病で算定するものが分かれる。
    #
    # - 悪性腫瘍: 外来腫瘍化学療法診療料(B001-2-12)のイ。抗悪性腫瘍剤を投与した日に、医学管理の剤を 1 つ足す。
    #   届出の区分(診療料 1・2・3)は施設設定で決める。
    # - 悪性腫瘍以外: 外来化学療法加算(注射の通則 6)。対象の薬剤を投与した日に、その注射の剤へ足す。
    # - 主病を判定できない: どちらも足さず、送れない項目に理由を出す。
    #
    # 診療料のロは指導・管理料オーダーで医師が登録する。診療料 1 のイに付く加算(連携充実加算・がん薬物療法体制
    # 充実加算)も同じオーダーで登録し、ここで診療料の剤へ移す(注加算は所定点数と同じ剤に置く)。
    class ChemoFees
      include Records

      REGIMEN_INSTANCE = "#{Coding::LOCAL}/Identifier/regimen-instance".freeze
      FEE_NAME = "外来腫瘍化学療法診療料".freeze
      ADDITION_NAME = "外来化学療法加算".freeze
      MANAGEMENT = :"medical-management"
      CHILD_AGE = 15

      # 届出の区分 → イの点数のコード。[その月の投与日の何回目か, 投与方法] で決まる。
      ADMINISTRATION_CODES = {
        "1" => { %i[first infusion] => "113704610", %i[first subcutaneous] => "113711110",
                 %i[later infusion] => "113704510", %i[later subcutaneous] => "113711210" },
        "2" => { %i[first infusion] => "113704810", %i[first subcutaneous] => "113711310",
                 %i[later infusion] => "113704710", %i[later subcutaneous] => "113711410" },
        "3" => { %i[first infusion] => "113705010", %i[first subcutaneous] => "113711510",
                 %i[later infusion] => "113704910", %i[later subcutaneous] => "113711610" }
      }.freeze
      BRANCH_NAMES = {
        %i[first infusion] => "イ(1)", %i[first subcutaneous] => "イ(2)",
        %i[later infusion] => "イ(3)", %i[later subcutaneous] => "イ(4)"
      }.freeze
      # ロ(投与以外の治療管理)。イを算定する日には算定できない。
      MANAGEMENT_ONLY_CODES = %w[113038110 113038310 113705110].freeze
      FEE_CODES = (ADMINISTRATION_CODES.values.flat_map(&:values) + MANAGEMENT_ONLY_CODES).freeze
      CHILD_ADDITION_CODE = "113041470".freeze
      # 連携充実加算・がん薬物療法体制充実加算。診療料 1 のイ(1)・(2) を算定する日だけ。
      FIRST_TIER_ADDITION_CODES = %w[113041570 113705970].freeze

      # イ(1)・(2) は月の 1〜3 回目の投与日。4 回目以降は週(日曜〜土曜)1 回。
      FIRST_TIER_DAYS = 3
      # 退院の日から起算して 7 日以内の治療管理は入院基本料に含まれる。
      DISCHARGE_DAYS = 7

      # 抗悪性腫瘍剤は薬効分類「腫瘍用薬」(薬価基準コードの上 2 桁)。
      ANTINEOPLASTIC_PREFIX = "42".freeze
      # 外来化学療法加算の対象の薬剤(薬価基準コードの上 7 桁)。
      ADDITION_INGREDIENTS = %w[
        2399402 2399403 2399404 2399406
        6399421 6399435 6399436
        3999429
        1190402
        3999445
        6399429
      ].freeze
      # 悪性腫瘍の ICD-10(ピリオド無し): 悪性新生物・上皮内癌・真性多血症・骨髄異形成症候群・慢性骨髄増殖性疾患など。
      MALIGNANT_ICD10 = /\A(C|D0|D45|D46|D47[1345])/

      # 算定の対象になる投与方法。手技(JAMI)で決め、無ければ投与経路。筋注・髄注・腹腔内などは対象にならない。
      INFUSION_METHODS = %w[30 31 35].freeze
      SUBCUTANEOUS_METHOD = "32".freeze
      INFUSION_ROUTES = %w[IV IA].freeze
      SUBCUTANEOUS_ROUTE = "SC".freeze

      DEAD_ADMINISTRATIONS = %w[not-done entered-in-error].freeze
      ICD10 = "http://jpfhir.jp/fhir/core/mhlw/CodeSystem/ICD10-2013-full".freeze

      def self.regimen_order?(order) = order&.dig("requisition", "system") == REGIMEN_INSTANCE

      # 初診・再診料を別に算定できない点数を含むか(B001-2-12 の注 1)。
      def self.covers_basic_fee?(items)
        items.any? { |item| item.lines.any? { |line| FEE_CODES.include?(line.code) } }
      end

      # 1 回の施用に使った薬剤。
      Dose = Struct.new(:ingredient, :kind, keyword_init: true) do
        def antineoplastic? = ingredient.to_s.start_with?(ANTINEOPLASTIC_PREFIX)
        def addition_target? = kind == :infusion && ADDITION_INGREDIENTS.include?(ingredient.to_s[0, 7])
      end

      def initialize(store:, receipt_codes:, skipped:)
        @store = store
        @receipt_codes = receipt_codes
        @skipped = skipped
      end

      # orders は注射の剤が指すオーダーのヘッダ("ServiceRequest/id" → リソース)。items を書き換える。
      def call(items, orders:, patient_fhir_id:, patient:, date:, inpatient: false)
        fee = inpatient ? nil : add_injection_fee(items, orders, patient_fhir_id, patient, date)
        settle_managements(items, fee)
      end

      private

      attr_reader :store, :receipt_codes, :skipped

      def add_injection_fee(items, orders, patient_fhir_id, patient, date)
        targets = items.select { |i| i.category == :injection && self.class.regimen_order?(orders[i.order_ref]) }
        return nil if targets.empty?

        child = child?(patient, date)
        ingredients = ingredients_of(targets.flat_map { |i| medicine_codes(i) }, date)
        doses = targets.to_h { |item| [item, doses_of(item, ingredients)] }.compare_by_identity
        chemo = targets.find { |item| doses[item].any?(&:antineoplastic?) }
        addition = targets.find { |item| doses[item].any?(&:addition_target?) }
        return nil if chemo.nil? && addition.nil?

        case malignancy(orders[(chemo || addition).order_ref], patient_fhir_id, date)
        when true
          chemo && add_oncology_fee(items, chemo, doses.values.flatten, patient_fhir_id, date, child)
        when false
          add_outpatient_addition(addition, child) if addition
          nil
        else
          skip("#{FEE_NAME}・#{ADDITION_NAME}",
               "主病が悪性腫瘍か判定できません(レジメンの対象プロブレムか、保険病名の主病名を登録してください)")
        end
      end

      # ---- 外来腫瘍化学療法診療料 ----

      # 足した剤と [届出の区分, 何回目の区分] を返す。算定しなければ nil。
      def add_oncology_fee(items, target, doses, patient_fhir_id, date, child)
        level = receipt_codes.oncology_fee_level
        return skip(FEE_NAME, "施設設定に#{FEE_NAME}の届出がありません") if level.nil?

        kind = main_kind(doses)
        return skip(FEE_NAME, "抗悪性腫瘍剤の投与経路が算定の対象(静脈内・動脈内・皮下)ではありません") if kind.nil?
        if discharged_recently?(patient_fhir_id, date)
          return skip(FEE_NAME, "退院から #{DISCHARGE_DAYS} 日以内は入院基本料に含まれます")
        end

        tier = self.class.tier_on(administration_days(patient_fhir_id, date) + [date], date)
        return skip(FEE_NAME, "月 4 回目以降の投与は週 1 回の算定で、今週は算定済みです") if tier.nil?

        lines = [BillingLine.new(code: ADMINISTRATION_CODES.fetch(level).fetch([tier, kind]),
                                 name: "#{FEE_NAME}#{level} #{BRANCH_NAMES.fetch([tier, kind])}",
                                 quantity: "1", kind: :procedure)]
        lines << BillingLine.new(code: CHILD_ADDITION_CODE, name: "小児加算", quantity: "1", kind: :procedure) if child
        item = BillingItem.new(category: MANAGEMENT, name: FEE_NAME, lines: lines, performed_at: target.performed_at,
                               source_ref: target.source_ref, order_ref: target.order_ref)
        items << item
        { item: item, first_tier: level == "1" && tier == :first }
      end

      # 同じ日に皮下注射とそれ以外の両方があれば、主たるもの(皮下注射以外)だけを算定する。
      def main_kind(doses)
        kinds = doses.select(&:antineoplastic?).filter_map(&:kind)
        kinds.include?(:infusion) ? :infusion : kinds.first
      end

      # date に算定する区分。月の 1〜3 回目の投与日は :first、4 回目以降は週に 1 回だけ :later、その週で算定済みなら nil。
      # days は投与日("YYYY-MM-DD")。4 回目以降を数える週は月をまたぐので、週の始まりの月からの投与日を渡す。
      def self.tier_on(days, date)
        rank = Hash.new(0)
        billed_weeks = {}
        tiers = days.uniq.sort.to_h do |day|
          rank[day[0, 7]] += 1
          next [day, :first] if rank[day[0, 7]] <= FIRST_TIER_DAYS

          week = week_start(day)
          tier = billed_weeks[week] ? nil : :later
          billed_weeks[week] = true
          [day, tier]
        end
        tiers[date]
      end

      def self.week_start(day)
        parsed = Date.parse(day)
        parsed - parsed.wday
      end

      # 週の始まりの月の初日から前日までの、レジメンで抗悪性腫瘍剤を外来で投与した日。
      def administration_days(patient_fhir_id, date)
        from = self.class.week_start(date).beginning_of_month
        return [] if from.to_s == date

        resources = store.search("Procedure", {
                                   "subject" => "Patient/#{patient_fhir_id}",
                                   "date" => ["sa#{from - 1}", "le#{date}"],
                                   "category" => "#{Coding::ORDER_TYPE}|injection",
                                   "status" => "completed",
                                   "_revinclude" => "MedicationAdministration:part-of",
                                   "_include" => "Procedure:based-on",
                                   "_include:iterate" => "MedicationAdministration:request",
                                   "_count" => "500"
                                 }, limit: 2000)
        by_type = resources.group_by { |r| r["resourceType"] }
        orders = index_by_reference(by_type["ServiceRequest"])
        requests = index_by_reference(by_type["MedicationRequest"])
        administrations = Array(by_type["MedicationAdministration"]).reject { |a| DEAD_ADMINISTRATIONS.include?(a["status"]) }
        ingredients = ingredients_of(administrations.filter_map { |a| medicine_code(a) }, date)
        chemo_hubs = administrations.select { |a| billable_antineoplastic?(a, requests, ingredients) }
                                    .flat_map { |a| Array(a["partOf"]).map { |ref| Coding.reference_id(ref["reference"]) } }
                                    .to_set

        Array(by_type["Procedure"]).filter_map do |hub|
          order = orders[hub.dig("basedOn", 0, "reference")]
          next unless hub["status"] == "completed" && chemo_hubs.include?(hub["id"])
          next if !self.class.regimen_order?(order) || CareSetting.inpatient?(order)

          day = LocalDate.of(hub["performedDateTime"] || hub.dig("performedPeriod", "start"))
          day if day && day >= from.to_s && day < date
        end.uniq
      end

      def billable_antineoplastic?(administration, requests, ingredients)
        dosage = administration["dosage"] || {}
        instruction = requests[administration.dig("request", "reference")]&.dig("dosageInstruction", 0) || {}
        kind = kind_of(Coding.code_of(dosage["method"], Coding::METHOD) || Coding.code_of(instruction["method"], Coding::METHOD),
                       Coding.code_of(dosage["route"], Coding::ROUTE) || Coding.code_of(instruction["route"], Coding::ROUTE))
        kind.present? && Dose.new(ingredient: ingredients[medicine_code(administration)], kind: kind).antineoplastic?
      end

      def discharged_recently?(patient_fhir_id, date)
        since = Date.parse(date) - (DISCHARGE_DAYS - 1)
        store.search("Encounter", { "subject" => "Patient/#{patient_fhir_id}", "class" => "IMP", "status" => "finished",
                                    "date" => ["ge#{since}", "le#{date}"], "_count" => "50" })
             .any? do |encounter|
          discharged_on = LocalDate.of(encounter.dig("period", "end"))
          encounter.dig("class", "code") == "IMP" && discharged_on && discharged_on.between?(since.to_s, date)
        end
      end

      # ---- 外来化学療法加算 ----

      def add_outpatient_addition(target, child)
        code = receipt_codes.outpatient_chemo_addition(child: child)
        if code.nil?
          return skip(ADDITION_NAME, "施設設定に#{ADDITION_NAME}#{'(15 歳未満)' if child}のレセプト電算コードがありません",
                      kind: "注射")
        end

        target.lines << BillingLine.new(code: code, name: ADDITION_NAME, quantity: "1", kind: :procedure)
        nil
      end

      # ---- 指導・管理料オーダーで登録された診療料のロと加算 ----

      def settle_managements(items, fee)
        items.select { |i| i.category == MANAGEMENT && !i.equal?(fee&.dig(:item)) }.each do |item|
          if fee && item.lines.any? { |line| MANAGEMENT_ONLY_CODES.include?(line.code) }
            skip(item.lines.first.name, "#{FEE_NAME}のイを算定する日には算定できません")
            remove(items, item)
            next
          end

          moved, kept = item.lines.partition { |line| FIRST_TIER_ADDITION_CODES.include?(line.code) }
          next if moved.empty?

          if fee && fee[:first_tier]
            fee[:item].lines.concat(moved)
          else
            moved.each { |line| skip(line.name, "#{FEE_NAME}1 のイ(1)・(2)を算定する日ではありません") }
          end
          item.lines = kept
          remove(items, item) if kept.empty?
        end
      end

      # ---- 主病 ----

      # 主病が悪性腫瘍か。レジメンを適用したときの対象プロブレムで決め、無ければ保険病名の主病名で決める。
      # どちらからも決まらなければ nil。
      def malignancy(order, patient_fhir_id, date)
        by_problem = malignant_icd10(problem_icd10(order, patient_fhir_id))
        return by_problem unless by_problem.nil?

        mains = DiagnosisCollector.new(store: store).call(patient_fhir_id: patient_fhir_id, perform_date: date)
                                  .select { |d| d.main && !d.suspected }
        malignant_icd10(icd10_of_receipt_codes(mains.flat_map(&:codes)))
      end

      def malignant_icd10(codes)
        codes = codes.compact_blank
        codes.empty? ? nil : codes.any? { |code| code.delete(".").upcase.match?(MALIGNANT_ICD10) }
      end

      def problem_icd10(order, patient_fhir_id)
        instance = order.dig("requisition", "value")
        header = store.search("ServiceRequest", { "subject" => "Patient/#{patient_fhir_id}",
                                                  "identifier" => "#{REGIMEN_INSTANCE}|#{instance}", "_count" => "10" })
                      .find { |sr| Array(sr["identifier"]).any? { |i| i["system"] == REGIMEN_INSTANCE && i["value"] == instance } }
        condition_id = Coding.reference_id(header&.dig("reasonReference", 0, "reference"))
        concept = condition_id && store.read_or_nil("Condition", condition_id)&.dig("code")
        return [] if concept.nil?

        Array(Coding.code_of(concept, ICD10)).presence ||
          icd10_of_receipt_codes([Coding.code_of(concept, Coding::DISEASE_RECEIPT)].compact)
      end

      def icd10_of_receipt_codes(codes)
        codes.empty? ? [] : Master::Disease.where(receipt_code: codes).pluck(:icd10_2013)
      end

      # ---- 薬剤 ----

      def medicine_codes(item) = item.lines.select { |l| l.kind == :medicine }.map(&:code)

      def medicine_code(administration)
        Coding.code_of(administration["medicationCodeableConcept"], Coding::MEDICINE_CODE)
      end

      # 医薬品コード => 薬価基準コード。
      def ingredients_of(codes, date)
        return {} if codes.empty?

        Master::Medicine.resolved_on(Date.parse(date), codes: codes.uniq).pluck(:medicine_code, :yakka_code).to_h
      end

      def doses_of(item, ingredients)
        kind = kind_of(item.method, item.route)
        medicine_codes(item).map { |code| Dose.new(ingredient: ingredients[code], kind: kind) }
      end

      # 投与方法。:infusion(静脈内・動脈内)/ :subcutaneous / nil(算定の対象外)。
      def kind_of(method, route)
        if method.present?
          return :infusion if INFUSION_METHODS.include?(method)

          return method == SUBCUTANEOUS_METHOD ? :subcutaneous : nil
        end
        return :infusion if INFUSION_ROUTES.include?(route)

        route == SUBCUTANEOUS_ROUTE ? :subcutaneous : nil
      end

      # ---- 小物 ----

      # 同じ内容の剤が他にもありうるので、その剤だけを外す。
      def remove(items, item) = items.delete_if { |other| other.equal?(item) }

      def index_by_reference(resources)
        Array(resources).index_by { |r| "#{r['resourceType']}/#{r['id']}" }
      end

      # 年齢の分からない患者は成人として扱う。
      def child?(patient, date)
        birth = patient&.dig("birthDate")
        birth.present? && Date.parse(birth).next_year(CHILD_AGE) > Date.parse(date)
      rescue ArgumentError
        false
      end

      def skip(name, reason, kind: "化学療法")
        skipped << BillingClaimBuilder::Skipped.new(kind: kind, name: name, reason: reason)
        nil
      end
    end
  end
end

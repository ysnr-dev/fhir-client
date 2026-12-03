module Integrations
  module ReceiptComputer
    # レセコンの保険・公費をカルテ(上流 FHIR)の Coverage へ取り込む。
    #
    # レセコンが正本なので、取り込みは「今あるものを全部書く + 消えたものを
    # cancelled にする」という揃え方にする。差分を追わないので、通知を取りこぼした
    # あとに流しても必ず追いつく。
    #
    # ただしカルテで書き足した資格確認の項目(QUALIFICATION_EXT_URL)はカルテの持ち物なので、
    # 上書きのときに今ある Coverage から引き継ぐ。
    #
    # 上流には検索 1 回と transaction Bundle 1 回。書き込みは全部まとめて送るので、
    # 途中で失敗しても半端に取り込まれた状態にならない。
    class CoverageImporter
      # カルテが資格確認(オンライン資格確認)の項目を入れる extension。
      # frontend の coverageFormHelpers.ts と同じ値。
      QUALIFICATION_EXT_URL = "http://fhir-client.local/StructureDefinition/coverage-qualification".freeze
      # 生活保護の法別番号(公費負担者番号の先頭 2 桁)。
      MEDICAL_ASSISTANCE_LAW_NUMBER = "12".freeze

      def initialize(store: FhirStore.new)
        @store = store
      end

      # 返り値は { imported:, cancelled: } の件数。
      def call(snapshot, patient_fhir_id:)
        patient_number = snapshot.patient.number
        sets_by_key = sets_for(snapshot.coverage_sets)
        existing = existing_coverages(patient_fhir_id)
        kinds = kinds_of(snapshot.coverages)

        imports = snapshot.coverages.each_with_index.map do |record, index|
          built = CoverageResource.build(
            record,
            patient_number: patient_number,
            patient_fhir_id: patient_fhir_id,
            sets: sets_by_key[record.external_key] || [],
            kind: kinds.fetch(record.external_key),
            # 主保険を先に、公費をあとに並べる。
            order: record.kind == :insurance ? 1 : index + 2
          )
          value = CoverageResource.identifier_value(patient_number, record.external_key)
          resource = with_qualification(built, existing.find { |c| linked_value(c) == value })
          conditional_update(resource, CoverageResource.identifier_query(patient_number, record.external_key))
        end
        cancels = missing_coverages(existing, patient_number, snapshot.coverages).map do |coverage|
          update(coverage.merge("status" => "cancelled"))
        end

        store.transaction(imports + cancels) if (imports + cancels).any?
        { imported: imports.length, cancelled: cancels.length }
      end

      private

      attr_reader :store

      def conditional_update(resource, criteria)
        { "resource" => resource,
          "request" => { "method" => "PUT", "url" => "Coverage?identifier=#{CGI.escape(criteria)}" } }
      end

      def update(resource)
        { "resource" => resource, "request" => { "method" => "PUT", "url" => "Coverage/#{resource['id']}" } }
      end

      # external_key → その保険が属する請求セット。
      def sets_for(sets)
        Array(sets).each_with_object(Hash.new { |h, k| h[k] = [] }) do |set, acc|
          Array(set.member_keys).each { |key| acc[key] << set }
        end
      end

      # external_key → 保険・公費の種類(カルテの画面のタブ)。公費は公費負担者番号で分ける。
      # 生活保護(法別番号 12)は医療扶助、国公費マスタの制度に当たる番号は国の公費負担医療、
      # 地単公費マスタだけにある番号は自治体の医療費助成、どちらにも無い番号は国の公費負担医療。
      # 国の制度の番号(更生医療・小児慢性など)にも、自治体が自己負担を助成する行が地単公費マスタにあるので、
      # 国公費マスタを先に見る。法別番号だけでは決まらない(自治体の事業も 15・21・40〜79 などを使う)。
      def kinds_of(records)
        public_records = records.reject { |r| r.kind == :insurance }
        regional = Master::RegionalPublicExpense
                   .where(payer_number: public_records.map(&:insurer_number).compact)
                   .distinct.pluck(:payer_number).to_set

        records.to_h { |record| [record.external_key, kind_of(record, regional)] }
      end

      def kind_of(record, regional)
        return "insurance" if record.kind == :insurance

        number = record.insurer_number.to_s
        return "medical-assistance" if number.start_with?(MEDICAL_ASSISTANCE_LAW_NUMBER)
        return "public-expense" unless regional.include?(number)

        Master::NationalPublicExpense.for_payer(number).any? ? "public-expense" : "medical-subsidy"
      end

      # レセコンから消えた保険は、カルテ側でも使えないようにする。
      # 記録としては残すので削除はしない。
      def missing_coverages(existing, patient_number, records)
        live = records.map { |r| CoverageResource.identifier_value(patient_number, r.external_key) }

        existing.reject do |coverage|
          value = linked_value(coverage)
          value.nil? || live.include?(value)
        end
      end

      # この連携が付けた identifier の値。カルテで登録した保険には無い。
      def linked_value(coverage)
        Array(coverage["identifier"])
          .find { |i| i["system"] == ReceiptComputer::COVERAGE_IDENTIFIER_SYSTEM }
          &.fetch("value", nil)
      end

      # 今ある Coverage の資格確認の項目を、書き直す Coverage へ引き継ぐ。
      def with_qualification(resource, current)
        kept = Array(current && current["extension"]).select { |e| e["url"] == QUALIFICATION_EXT_URL }
        return resource if kept.empty?

        resource.merge("extension" => Array(resource["extension"]) + kept)
      end

      # 患者の Coverage のうち、この連携が作ったもの(identifier の体系)で取り消していないもの。
      def existing_coverages(patient_fhir_id)
        store.search("Coverage", {
                       "beneficiary" => "Patient/#{patient_fhir_id}",
                       "identifier" => "#{ReceiptComputer::COVERAGE_IDENTIFIER_SYSTEM}|",
                       "status:not" => "cancelled",
                       "_count" => "100"
                     })
      end
    end
  end
end

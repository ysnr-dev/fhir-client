module Integrations
  # レセコン連携の入口。どの製品と繋ぐかはここで解決し、呼び側は
  # ReceiptComputer.adapter が返すポートだけを使う。
  module ReceiptComputer
    # 失敗の語彙は外部システム連携で共通。
    Error = Integrations::Error
    NotConfigured = Integrations::NotConfigured
    Unreachable = Integrations::Unreachable
    Rejected = Integrations::Rejected
    NotFound = Integrations::NotFound

    # 患者番号で見つけたカルテの患者が、レセコンの患者と別人に見える。上書きせずに止める。
    class PatientMismatch < Integrations::Error
      attr_reader :patient_fhir_id, :record, :differences

      def initialize(patient_fhir_id:, record:, differences:)
        @patient_fhir_id = patient_fhir_id
        @record = record
        @differences = differences
        super("医事会計の患者 #{record.number}(#{PatientMismatch.describe(record)})とカルテの患者で" \
              "#{differences.join('・')}が違うため、取り込みませんでした")
      end

      def self.describe(record)
        name = [record.family, record.given].compact_blank.join("　")
        gender = { "male" => "男", "female" => "女" }[record.gender]
        [name.presence, record.birth_date.presence, gender].compact.join("・")
      end
    end

    # 登録の前に調べたら、同じ氏名・生年月日の患者がレセコンに居た。登録せずに候補を返す。
    class DuplicatePatients < Integrations::Error
      attr_reader :candidates

      def initialize(candidates)
        @candidates = candidates
        super("医事会計に同じ氏名・生年月日の患者がいます")
      end
    end

    # レセコンが払い出した番号を、カルテの別の患者が既に使っている。カルテには書き込まない
    # (レセコン側の患者は登録済みなので、医事課が番号を確かめる)。
    class NumberTaken < Integrations::Error
      attr_reader :number

      def initialize(number)
        @number = number
        super("医事会計が払い出した患者番号 #{number} は、カルテの別の患者が使っています。医事会計の患者 #{number} を確かめてください")
      end
    end

    SYSTEM_KEY = ExternalSystemConnection::RECEIPT_COMPUTER
    # 患者をレセコンに登録している間(採番からカルテに書くまで)は、通知からの取り込みを待たせる。
    # 登録の直後に届く通知が、カルテの患者より先に同じ番号の患者を作らないようにするため。
    REGISTRATION_LOCK = "receipt:patient-registration".freeze

    # カルテ側で発行する識別子の名前空間。連携先の製品名は入れない。
    NAMESPACE = "http://fhir-client.local/integrations/receipt-computer".freeze
    COVERAGE_IDENTIFIER_SYSTEM = "#{NAMESPACE}/coverage".freeze
    COVERAGE_CLASS_SYSTEM = "#{NAMESPACE}/coverage-class".freeze
    COVERAGE_TYPE_SYSTEM = "#{NAMESPACE}/coverage-type".freeze
    RECEPTION_IDENTIFIER_SYSTEM = "#{NAMESPACE}/reception".freeze
    RECEPTION_COVERAGE_SET_URL = "#{NAMESPACE}/StructureDefinition/reception-coverage-set".freeze
    # 請求セット(保険組合せ)を表す class エントリのコード。
    BILLING_SET_CODE = "billing-set".freeze

    module_function

    def connection = ExternalSystemConnection.effective(SYSTEM_KEY)

    def enabled? = connection.enabled

    def usable? = connection.usable?

    # トランザクションの中で呼ぶ。終わりで自動的に解放される。
    # 登録は排他(shared: false)、通知からの取り込みは共有(shared: true)で取り、取り込み同士は並ぶ。
    def lock_registration!(shared:)
      function = shared ? "pg_advisory_xact_lock_shared" : "pg_advisory_xact_lock"
      ApplicationRecord.connection.execute(
        ApplicationRecord.sanitize_sql_array(["SELECT #{function}(hashtext(?))", REGISTRATION_LOCK])
      )
    end

    def definition = ExternalSystems.find!(SYSTEM_KEY)

    def adapter(config = connection)
      klass = definition.adapter_class(config.system_type)
      raise NotConfigured, "対応していない医事会計システムです: #{config.system_type}" if klass.nil?

      klass.new(config)
    end

    # 接続が使えるかまで確かめてからアダプタを返す。
    def adapter!
      config = connection
      raise NotConfigured, "医事会計システムの接続設定が未入力です" unless config.usable?

      adapter(config)
    end

    def log = EventLog.for(SYSTEM_KEY)

    def store = FhirStore.new
  end
end

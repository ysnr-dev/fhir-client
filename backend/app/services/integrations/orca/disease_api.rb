module Integrations
  module Orca
    # 保険病名の登録(diseasev2)と、登録済みの病名の取得(diseasegetv2)。
    #
    # medicalmodv2 の Disease_Information に載せる手もあるが、そちらは class=01 の
    # 初回登録でしか処理されず、同じ日に送り直す(class=03)と黙って無視される。
    # 初回と再送で挙動が変わるのは事故のもとなので、病名は常にこちらへ分けて送る。
    #
    # diseasev3 ではなく v2 を使う。v3 は同じ電文で「開始日が暦日ではありません」を
    # 返し続ける(v3 だけが Request_Number を持つ)。
    class DiseaseApi
      PATH = "/orca22/diseasev2".freeze
      LIST_PATH = "/api01rv2/diseasegetv2".freeze

      # 廃止・移行先のある病名が混ざっていた。登録自体は行われるので警告として扱う。
      WARNING_RESULT = "E40".freeze
      # diseasegetv2 で登録済みの病名が 1 件も無い。
      NO_DISEASE = "21".freeze
      # 1 回に送れる病名の数(レコード定義 xml_diseasev2req の Disease_Information[50])。
      MAX_DISEASES = 50

      def initialize(gateway)
        @gateway = gateway
      end

      def register(children, patient_id:, perform_date:, department_code:)
        attributes = {
          "Patient_ID" => patient_id,
          "Perform_Date" => perform_date.to_s,
          "Diagnosis_Information" => department_code.present? ? { "Department_Code" => department_code } : nil,
          "Disease_Information" => children
        }.compact

        gateway.post(PATH, "diseasereq", attributes)
      end

      # 患者の登録済みの病名すべて(転帰済みを含む。削除したものは返らない)。
      # 応答の Disease_Information をそのまま返す(最大 200 件。超えたら overflow が真)。
      def list(patient_id:)
        result = gateway.post(LIST_PATH, "disease_inforeq",
                              { "Patient_ID" => patient_id, "Select_Mode" => "All" },
                              params: { class: "01" }, accepted_codes: [NO_DISEASE])
        raise Gateway::InvalidResponse, "病名を取得できませんでした: #{result.api_result.message}" unless result.ok?

        rows = Array.wrap(result.body["Disease_Information"]).select { |row| row.is_a?(Hash) }
        [rows, result.body["Information_Overflow"].to_s.casecmp?("true")]
      end

      private

      attr_reader :gateway
    end
  end
end

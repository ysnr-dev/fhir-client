module Integrations
  module ReceiptComputer
    # 施設設定 receipt_codes の読み出し口。施設基準や届出で決まる「1 施設 1 値」の
    # レセプト電算コード(FacilitySettings::DEFAULT_RECEIPT_CODES)。空は nil にして返し、
    # 呼び側は「設定されていない」として送れない項目に積む。
    class ReceiptCodes
      def initialize(settings = FacilitySettings.receipt_codes)
        @settings = settings.is_a?(Hash) ? settings : {}
      end

      # 病理の検査区分(JAHIS LPATHO001: N000 組織診 / N004 細胞診 / N003 術中迅速)。
      def pathology(category) = fetch("pathology", category)

      # 疾患別リハビリテーション料。区分(疾患別)× 療法の担い手(pt / ot / st)。
      def rehab(category, therapy) = fetch("rehab", category, therapy)

      # 疾患別リハに添えるコメント。疾患名(830 系)と発症年月日(850 系)。
      def rehab_disease_name_comment(category) = fetch("rehab", category, "disease_name_comment")
      def rehab_onset_date_comment(category) = fetch("rehab", category, "onset_date_comment")

      # 放射線治療管理料に添える照射部位のコメント(830 系)。
      def radiotherapy_site_comment = fetch("radiotherapy", "site_comment")

      # 透析。維持透析(hd / hdf / i-hdf)は時間区分(under4 / from4to5 / over5)ごと、
      # 急性血液浄化(chdf など)は single の 1 つ。
      def dialysis(modality, duration) = fetch("dialysis", modality, duration)

      # 栄養食事指導料。initial / follow-up / group。
      def nutrition_guidance(session) = fetch("nutrition_guidance", session)

      # 血液採取(B-V)。検体検査に血液の検体があるとき 1 日 1 回。
      def blood_draw = fetch("lab", "blood_draw")

      # 細菌検査。嫌気性培養加算・真菌培養加算、薬剤感受性(菌種の数 1 / 2 / 3 以上)、集菌塗抹法加算。
      def micro_anaerobic_addition = fetch("micro", "anaerobic_addition")
      def micro_fungal_addition = fetch("micro", "fungal_addition")
      def micro_susceptibility(species) = fetch("micro", "susceptibility_#{species.clamp(1, 3)}")
      def micro_concentration_smear_addition = fetch("micro", "concentration_smear_addition")

      # 保存血液輸血の手技。first は最初の 200mL(1 回目)、subsequent は 200mL ごと(2 回目以降)。
      def transfusion_first = fetch("transfusion", "first")
      def transfusion_subsequent = fetch("transfusion", "subsequent")

      # 輸血の交差適合試験の加算(K920 注 8)。保存血のバッグ 1 本ごと。
      def crossmatch_addition = fetch("transfusion", "crossmatch_addition")
      def indirect_coombs_addition = fetch("transfusion", "indirect_coombs_addition")
      def computer_crossmatch_addition = fetch("transfusion", "computer_crossmatch_addition")

      # 外来腫瘍化学療法診療料の届出の区分("1" / "2" / "3")。コードは全国共通なので ChemoFees が持つ。
      def oncology_fee_level = fetch("oncology_fee", "level")

      # 外来化学療法加算(15 歳未満は別コード)と無菌製剤処理料。レジメン由来の注射に 1 日 1 回。
      def outpatient_chemo_addition(child: false)
        fetch("injection", child ? "outpatient_chemo_addition_child" : "outpatient_chemo_addition")
      end

      def aseptic_preparation = fetch("injection", "aseptic_preparation")

      private

      def fetch(*keys)
        keys.map(&:to_s).reduce(@settings) { |node, key| node.is_a?(Hash) ? node[key] : nil }.presence
      end
    end
  end
end

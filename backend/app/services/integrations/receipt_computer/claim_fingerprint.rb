require "digest"

module Integrations
  module ReceiptComputer
    # 送る診療行為と病名の指紋。送信後にカルテが変わったかを、送ったときの指紋と比べて見つける。
    #
    # 材料はカルテの診療の記録から組んだ中立の剤と病名だけで、送信のときに選ぶもの(保険・担当医)は入れない。
    # 剤・明細・病名の並び順は検索結果の順に左右されるので、並べ替えてから計算する。
    module ClaimFingerprint
      module_function

      def of(items:, diagnoses:)
        payload = {
          items: items.map { |item| canonical_item(item) }.sort_by(&:to_json),
          diagnoses: diagnoses.map { |diagnosis| canonical(diagnosis.to_h) }.sort_by(&:to_json)
        }
        Digest::SHA256.hexdigest(payload.to_json)
      end

      def canonical_item(item)
        hash = canonical(item.to_h.except(:lines))
        hash["lines"] = Array(item.lines).map { |line| canonical(line.to_h.merge(kind: line.kind)) }.sort_by(&:to_json)
        hash
      end

      def canonical(value)
        case value
        when Hash then value.to_h { |k, v| [k.to_s, canonical(v)] }.sort.to_h
        when Array then value.map { |v| canonical(v) }
        when Symbol then value.to_s
        when Struct then canonical(value.to_h)
        else value
        end
      end
    end
  end
end

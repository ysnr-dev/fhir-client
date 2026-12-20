# 上流 FHIR サーバーの検索の件数だけを引く。マスタを消す・承認を取り消す前に、患者の記録が
# そのマスタを指していないかを確かめるために使う。
#
# 確認できなければ nil を返す(0 件と区別する)。未対応の検索パラメータが黙殺されて
# 全件が数えられないように strict で問い合わせる。
class UpstreamSearchCount
  def self.call(path:, query:)
    response = FhirGateway.new.forward(method: :get, path: path, query: "#{query}&_summary=count",
                                       headers: { "Prefer" => "handling=strict" })
    return nil unless response.status == 200

    JSON.parse(response.body)["total"]
  rescue Faraday::Error, JSON::ParserError => e
    Rails.logger.warn("upstream search count failed (#{path}): #{e.class}: #{e.message}")
    nil
  end
end

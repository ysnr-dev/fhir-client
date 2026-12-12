module Integrations
  # 上流 FHIR サーバーの読み書き。連携は backend 側でリソースを組み立てるので、
  # ブラウザを経由せずここから出入りする。
  #
  # FhirGateway は中継用で Faraday::Response をそのまま返すので、JSON 化・
  # Bundle の平坦化・条件付き更新だけを足した薄い層にしている。
  class FhirStore
    class NotFound < StandardError; end
    class UpstreamError < StandardError; end
    # 上流のレート制限(429)。呼び出し側が「失敗」ではなく「後で」と扱えるよう区別する。
    class RateLimited < UpstreamError; end
    # 条件に複数当たって更新先を決められない。人手で直すしかないので区別する。
    class AmbiguousMatch < StandardError; end

    JSON_TYPE = "application/fhir+json".freeze
    # 上流は既定では知らない検索条件を黙って無視する。連携は取り込み・取消の判断を
    # 検索結果に委ねているので、条件が効かなかったときは全件が返るより失敗してほしい。
    STRICT_HANDLING = { "Prefer" => "handling=strict" }.freeze

    def initialize(gateway: FhirGateway.new)
      @gateway = gateway
    end

    # 消されたリソース(410)も「無い」として扱う。実施記録が指すオーダーが後から消されている
    # ことがあり、読めないだけで会計の組み立て全体を止めたくない。
    def read(resource_type, id)
      response = gateway.forward(method: :get, path: "/#{resource_type}/#{id}")
      raise NotFound, "#{resource_type}/#{id} が見つかりません" if [404, 410].include?(response.status)

      parse!(response)
    end

    # 見つからなければ nil。存在確認のたびに例外を組み立てないための入口。
    def read_or_nil(resource_type, id)
      read(resource_type, id)
    rescue NotFound
      nil
    end

    # 検索して entry の resource だけを配列で返す。link[next] を追う。
    # limit は検索に一致した行の件数で数える(_include / _revinclude で添えられた行は数えず、
    # 読んだページの分をすべて返す)。
    def search(resource_type, params, limit: 500)
      collected = []
      matched = 0
      query = encode(params)
      path = "/#{resource_type}"

      while matched < limit
        bundle = parse!(gateway.forward(method: :get, path: path, query: query,
                                        headers: STRICT_HANDLING))
        entries = Array(bundle["entry"])
        collected.concat(entries.filter_map { |entry| entry["resource"] })
        matched += entries.count { |entry| entry.dig("search", "mode") != "include" }

        nxt = Array(bundle["link"]).find { |l| l["relation"] == "next" }&.dig("url")
        break if nxt.blank?

        uri = URI.parse(nxt)
        path = uri.path.sub(%r{\A.*(?=/#{resource_type})}, "")
        query = uri.query
      end

      collected
    end

    # identifier などの検索条件で作成/更新する(FHIR の conditional update)。
    # 0 件なら作成、1 件なら更新、複数件なら上流が 412 を返す。
    def conditional_put(resource_type, resource, criteria)
      response = gateway.forward(
        method: :put,
        path: "/#{resource_type}",
        query: encode(criteria),
        body: resource.to_json,
        headers: { "Content-Type" => JSON_TYPE }
      )
      raise AmbiguousMatch, "#{resource_type} の更新先が一意に決まりません" if response.status == 412

      record_for_ssmix2(:put, "/#{resource_type}", resource, response)
      parse!(response)
    end

    def create(resource_type, resource)
      response = gateway.forward(
        method: :post,
        path: "/#{resource_type}",
        body: resource.to_json,
        headers: { "Content-Type" => JSON_TYPE }
      )
      record_for_ssmix2(:post, "/#{resource_type}", resource, response)
      parse!(response)
    end

    def put(resource_type, id, resource)
      response = gateway.forward(
        method: :put,
        path: "/#{resource_type}/#{id}",
        body: resource.to_json,
        headers: { "Content-Type" => JSON_TYPE }
      )
      record_for_ssmix2(:put, "/#{resource_type}/#{id}", resource, response)
      parse!(response)
    end

    # 複数の書き込みを 1 つの transaction Bundle で送る。entries は Bundle.entry の配列
    # (request.url に "Coverage/1" か "Coverage?identifier=…" の条件付き更新)。
    # 1 件でも失敗すると上流が全体を戻して失敗を返す。条件に複数当たった entry は 412。
    def transaction(entries)
      response = gateway.forward(
        method: :post,
        path: "/",
        body: { "resourceType" => "Bundle", "type" => "transaction", "entry" => entries }.to_json,
        headers: { "Content-Type" => JSON_TYPE }
      )
      raise AmbiguousMatch, "更新先が一意に決まりません: #{response.body.to_s.first(300)}" if response.status == 412

      record_for_ssmix2(:post, "/", { "resourceType" => "Bundle", "type" => "transaction", "entry" => entries }, response)
      parse!(response)
    end

    private

    attr_reader :gateway

    # backend 自身の書き込み(レセコン連携の患者取込など)も SS-MIX2 出力の控えに残す。
    # 操作者はいないので actor は付けない。
    def record_for_ssmix2(method, path, request, response)
      ::Ssmix2::Recorder.record(method: method, path: path, status: response.status,
                              request_body: request, response_body: response.body)
    end

    def parse!(response)
      unless response.status.between?(200, 299)
        error = response.status == 429 ? RateLimited : UpstreamError
        raise error, "上流が HTTP #{response.status} を返しました: #{response.body.to_s.first(300)}"
      end

      body = response.body.to_s
      return {} if body.blank?

      JSON.parse(body)
    end

    # 値が配列なら同じキーを繰り返す(FHIR では AND。date=ge…&date=le… のような範囲指定)。
    def encode(params)
      params.compact.flat_map { |k, v| Array(v).map { |value| "#{k}=#{CGI.escape(value.to_s)}" } }.join("&")
    end
  end
end

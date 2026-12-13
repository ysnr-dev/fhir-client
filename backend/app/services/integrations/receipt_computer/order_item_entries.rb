module Integrations
  module ReceiptComputer
    # 実施入力を持たない種別のオーダーの明細 → 請求する項目の並び。
    #
    # レセ電算コードを持つ項目はそのまま 1 行にする(末梢血液一般のようなパネルも 1 行)。
    # コードを持たない明細は中身に降りる。
    # - 下に明細がある(細菌検査の検体グループ、画面で展開したパネルの構成項目)→ その明細
    # - 下に明細が無いパネル(オーダーセットなどで入ったセット、セットの中のセット)→ 項目マスタのパネル構成
    # 降りる先も無い項目はそのまま返し、呼び側が「コード未設定」として報告する。
    # 項目の包括(まるめ)はレセコンが算定するので、構成項目は 1 つずつ並べる。
    # 同じ項目が 2 つのセットに入っていても 1 回だけ請求する。
    class OrderItemEntries
      Entry = Struct.new(:item_code, :name, :quantity, keyword_init: true)

      # パネルをたどる深さの上限(マスタの入れ子は「セット → セット → パネル」程度)。
      MAX_DEPTH = 10

      def initialize(definition, details_by_parent)
        @definition = definition
        @details_by_parent = details_by_parent
        @receipt_codes = {}
      end

      def call(details)
        lookup((details + details_by_parent.values.flatten).filter_map { |d| Coding.code_of(d["code"], definition.coding_system) }.uniq)
        entries =details.flat_map { |detail| from_detail(detail, 0) }
        entries.uniq { |entry| entry.item_code || entry.object_id }
      end

      private

      attr_reader :definition, :details_by_parent

      def from_detail(detail, depth)
        code = Coding.code_of(detail["code"], definition.coding_system)
        entry = Entry.new(item_code: code, name: detail.dig("code", "text").presence || "",
                          quantity: detail.dig("quantityQuantity", "value"))
        return [entry] if code && billable?(code)

        children = details_by_parent[detail["id"]]
        return children.flat_map { |child| from_detail(child, depth + 1) } if children.present? && depth < MAX_DEPTH

        (code && from_panel(code, depth)) || [entry]
      end

      def from_panel(code, depth)
        return nil unless definition.order_type == "lab" && depth < MAX_DEPTH

        members = Master::LabPanelItem.where(panel_item_code: code).order(:display_order, :id).pluck(:member_item_code)
        return nil if members.empty?

        names = Master::LabOrderItem.where(order_item_code: members).pluck(:order_item_code, :name).to_h
        lookup(members)
        members.flat_map do |member|
          entry = Entry.new(item_code: member, name: names[member] || member, quantity: nil)
          billable?(member) ? [entry] : (from_panel(member, depth + 1) || [entry])
        end
      end

      def billable?(code)
        lookup([code])
        @receipt_codes[code].present?
      end

      def lookup(codes)
        missing = codes.reject { |code| @receipt_codes.key?(code) }
        return if missing.empty?

        found = definition.receipt_codes(missing)
        missing.each { |code| @receipt_codes[code] = found[code] }
      end
    end
  end
end

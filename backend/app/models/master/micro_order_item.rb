module Master
  # 細菌検査オーダーの検査項目(塗抹・鏡検 / 培養・同定 / 薬剤感受性 など)。
  # seed で初期値を投入し、以後は画面でメンテする施設マスタ。
  # 廃止は削除ではなく有効終了日(valid_to)で行い、過去オーダーの表示を保つ。
  #
  # billing_method は医事会計への送り方(docs/receipt-billing-design.md §5)。
  # 項目のレセプト電算コード(receipt_code)を使うのは FIXED_CODE_METHODS だけで、
  # 培養は検体種別、感受性は結果と施設設定からコードを引く。
  class MicroOrderItem < ApplicationRecord
    self.table_name = "master_micro_order_items"

    BILLING_METHODS = %w[smear afb-smear culture anaerobic fungal susceptibility afb-culture none].freeze
    FIXED_CODE_METHODS = %w[smear afb-smear afb-culture].freeze

    validates :item_code, presence: true, uniqueness: true
    validates :name, presence: true
    validates :billing_method, inclusion: { in: BILLING_METHODS }, allow_nil: true
    validate :valid_period_is_ordered

    before_save :set_search_columns

    # 今日オーダーできる項目(有効期間内)。
    include Master::ValidityPeriod

    private

    def set_search_columns
      self.search_name = SearchNormalizer.normalize([name, short_name].compact.join)
    end
  end
end

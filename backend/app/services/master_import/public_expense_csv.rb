module MasterImport
  # 国公費マスタ・地単公費マスタの取込に共通の読み方。どちらも UTF-8・ヘッダなしで、
  # 値の無い文章の欄に「-」「ー」が入る。空欄にそろえて取り込む。
  module PublicExpenseCsv
    PLACEHOLDERS = %w[- ー].freeze

    private

    def row_attrs(attrs, now)
      super(attrs.transform_values { |value| clean(value) }, now)
    end

    def clean(value)
      text = value.to_s.strip
      PLACEHOLDERS.include?(text) ? "" : text
    end
  end
end

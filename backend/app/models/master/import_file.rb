module Master
  # 世代を持つ配布マスタの取込の記録。年度版(改定の施行日)と配布日の順を守らせるのに使う。
  class ImportFile < ApplicationRecord
    self.table_name = "master_import_files"

    scope :of, ->(master) { where(master: master.to_s) }

    # そのマスタで最後に取り込んだ(年度版・配布日が最も新しい)記録。
    def self.latest(master)
      of(master).order(:edition, :file_date, :id).last
    end
  end
end

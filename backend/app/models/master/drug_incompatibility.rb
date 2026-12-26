module Master
  # 注射の配合変化(配合不可・配合注意)。同じ RP に入れたときだけ当てる。docs/drug-check-master-design.md §2.4
  class DrugIncompatibility < ApplicationRecord
    include DrugPairRule

    self.table_name = "master_drug_incompatibilities"
  end
end

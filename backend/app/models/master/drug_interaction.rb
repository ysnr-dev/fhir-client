module Master
  # 薬剤の相互作用(併用禁忌・併用注意)。docs/drug-check-master-design.md
  class DrugInteraction < ApplicationRecord
    include DrugPairRule

    self.table_name = "master_drug_interactions"

    # YJ コードの先頭 4〜7 桁(薬効分類 4 桁 + 成分 3 桁)、成分マスタの成分(`I` + 成分の ID)、
    # ATC 分類の 2〜4 階層目(`C10`・`C10A`・`C10AA`。先頭の英字に I は無い)のいずれか。
    # 規則はこれに加えて薬剤群でも書ける(DrugRuleCode)。
    CODE_FORMAT = /\A(?:\d{4}[0-9A-Z]{0,3}|I\d+|[A-HJ-Z]\d{2}[A-Z]{0,2})\z/
  end
end

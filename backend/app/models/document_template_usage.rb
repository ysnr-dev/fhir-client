# 文書テンプレートの頻用の印と、最後に使った日時(docs/features/templates.md)。医療従事者 × テンプレートで 1 行。
class DocumentTemplateUsage < ApplicationRecord
  validates :practitioner_id, :template_code, presence: true
end

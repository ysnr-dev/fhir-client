# 入力途中のフォームの控え(docs/features/karte.md「入力途中の内容の保護」)。
#
# payload は画面が組み立てた JSON の文字列で、中身は解釈しない。患者の記載内容を含むので暗号化して持つ。
class FormDraft < ApplicationRecord
  TTL = 7.days
  MAX_PAYLOAD_BYTES = 20.megabytes
  FORM_FORMAT = /\A[a-z][a-z0-9-]{0,63}\z/

  encrypts :payload

  validates :practitioner_id, :patient_id, :payload, presence: true
  validates :form, format: { with: FORM_FORMAT }
  validate :payload_size

  scope :alive, -> { where(expires_at: Time.current..) }

  def self.sweep_expired
    where(expires_at: ...Time.current).delete_all
  end

  private

  def payload_size
    errors.add(:payload, "が大きすぎます") if payload.to_s.bytesize > MAX_PAYLOAD_BYTES
  end
end

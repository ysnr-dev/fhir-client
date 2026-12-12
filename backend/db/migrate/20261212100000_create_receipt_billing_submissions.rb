class CreateReceiptBillingSubmissions < ActiveRecord::Migration[8.0]
  # 医事会計へ最後に送った内容の控え(docs/receipt-billing-design.md §4-2)。送ったかどうかの判断には使わず、
  # レセコンが送信済みと答え、登録キーが一致したときにだけ、今の送信内容の指紋と比べて送信後の変更を見つける。
  def change
    create_table :receipt_billing_submissions do |t|
      t.string :patient_fhir_id, null: false
      t.date :perform_date, null: false
      t.string :department_code, null: false, default: "" # カルテの診療科コード。無ければ空
      t.string :fingerprint, null: false                  # 送った診療行為と病名の指紋
      t.string :registration_key, null: false             # レセコンが返した登録の識別子(日レセは Medical_Uid)
      t.datetime :sent_at, null: false
      t.datetime :checked_at                              # 外来一覧が最後に指紋を作り直した時刻
      t.boolean :content_changed, null: false, default: false # その時点で指紋が違っていたか
      t.timestamps
    end
    add_index :receipt_billing_submissions, %i[patient_fhir_id perform_date department_code], unique: true,
                                                                                               name: "index_receipt_billing_submissions_on_visit"
    add_index :receipt_billing_submissions, :perform_date
  end
end

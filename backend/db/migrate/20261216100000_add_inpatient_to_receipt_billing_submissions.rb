# 控えが入院中の診療行為の送信か。送信内容の組み立てが外来と違う(初診・再診料や外来だけの加算を足さない)ので、
# 指紋を作り直すときにどちらで組むかをここで決める。入院の会計送信の一覧も入院の控えだけを見る。
class AddInpatientToReceiptBillingSubmissions < ActiveRecord::Migration[8.0]
  def change
    add_column :receipt_billing_submissions, :inpatient, :boolean, null: false, default: false
  end
end

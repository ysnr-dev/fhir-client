class AddReportRequiredAndPatientInstructionToMasterRadItems < ActiveRecord::Migration[8.1]
  def change
    # 読影の要否の既定。オーダー時に項目ごとに変えられ、読影待ちの一覧は「読影あり」だけを並べる。
    add_column :master_rad_items, :report_required, :boolean, default: true, null: false
    # 検査案内(患者に渡す紙)に刷る前処置・注意。絶食・水分制限・内服中止・持ち物など。
    add_column :master_rad_items, :patient_instruction, :text
  end
end

# 撮影項目ごとの診断参考レベル(DRL)。線量集計で中央値と比べる目安の値で、
# 実施入力の線量項目(CTDIvol・DLP・DAP・透視時間・実投与量)と 1 対 1 に持つ。
class AddDoseReferenceLevelsToMasterRadItems < ActiveRecord::Migration[8.1]
  def change
    add_column :master_rad_items, :drl_ctdivol, :decimal, precision: 10, scale: 2
    add_column :master_rad_items, :drl_dlp, :decimal, precision: 10, scale: 2
    add_column :master_rad_items, :drl_dap, :decimal, precision: 10, scale: 2
    add_column :master_rad_items, :drl_fluoroscopy_time, :decimal, precision: 10, scale: 2
    add_column :master_rad_items, :drl_activity, :decimal, precision: 10, scale: 2
  end
end

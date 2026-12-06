class AddIntervalAndLiveToMasterVaccineTypes < ActiveRecord::Migration[8.0]
  # 次回接種予定日の初期値に使う標準の間隔と、注射の生ワクチン(次の注射の生ワクチンまで 27 日以上あける
  # 確認の対象)の印(docs/immunization-design.md §5.2)。seed 済みの種類には印を写す。
  LIVE_INJECTABLE_CODES = %w[bcg mr measles rubella varicella mumps yellow-fever].freeze

  def up
    add_column :master_vaccine_types, :interval_days, :integer
    add_column :master_vaccine_types, :live, :boolean, null: false, default: false

    codes = LIVE_INJECTABLE_CODES.map { |code| connection.quote(code) }.join(", ")
    execute("UPDATE master_vaccine_types SET live = TRUE WHERE code IN (#{codes})")
  end

  def down
    remove_column :master_vaccine_types, :live
    remove_column :master_vaccine_types, :interval_days
  end
end

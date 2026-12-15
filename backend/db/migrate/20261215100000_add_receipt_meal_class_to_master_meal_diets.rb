class AddReceiptMealClassToMasterMealDiets < ActiveRecord::Migration[8.0]
  # 食種の医事区分(医事会計へ送る食事の区分。一般食 / 特別食 / 流動食)。docs/receipt-admission-design.md §6。
  # 経管・経口食の種別の食種は流動食、名称に「特別」を含む種別の食種は特別食で始める。
  def up
    add_column :master_meal_diets, :receipt_meal_class, :string, null: false, default: "general"

    execute(<<~SQL.squish)
      UPDATE master_meal_diets SET receipt_meal_class = 'liquid'
      WHERE category_code IN (SELECT category_code FROM master_meal_categories WHERE nutrition_form = 'enteral_formula')
    SQL
    execute(<<~SQL.squish)
      UPDATE master_meal_diets SET receipt_meal_class = 'special'
      WHERE category_code IN (SELECT category_code FROM master_meal_categories
                              WHERE nutrition_form = 'oral_diet' AND name LIKE '%特別%')
    SQL
  end

  def down
    remove_column :master_meal_diets, :receipt_meal_class
  end
end

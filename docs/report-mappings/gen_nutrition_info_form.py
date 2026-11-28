# 栄養情報提供書(別紙様式 12 の 5、栄養情報連携料)の様式テンプレートのエクスポートファイルを生成する。
# 項目立ては令和 8 年度改定の様式(医科)に合わせる。「○で囲む」選択肢は□のチェックにする。
# 栄養スクリーニング(NUT_SCREEN_01)と栄養管理計画書(NUT_PLAN_01)の回答は「この入院の回答」(%admissionAnswers)から写す。
# 使い方: python3 gen_nutrition_info_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
import sys
from form_sheet import KANJI_NAME, Flow, H, Sheet, tw, write_export

L, R = 80, 1160
FS = 16
CATEGORY = {"code": "1c504eb2-1abb-426a-810f-5102cae33628", "name": "紹介状"}


def answer(link_id):
    return f"%admissionAnswers.where(linkId = '{link_id}').value"


def answer_is(link_id, code):
    return f"{answer(link_id)} = '{code}'"


s = Sheet(field_pt=10)

# ---- 表題・宛先 ----
s.text(L, 40, "（別紙様式12の5）", 15)
s.text(0, 78, "栄養情報提供書", 26, align="center", w=1240)
f = Flow(s, 130, 700, R, FS)
f.t("記入日").gap(20).tx("f_written_date", "記入日", None, type="date", align="right", initial_expression="%today")
s.hline(700, R, 162, 1)

s.text(L, 196, "情報提供先医療機関・施設名", FS)
s.field("f_dest_org", "text", "情報提供先医療機関・施設名", L + tw("情報提供先医療機関・施設名", FS) + 10, 186, 680 - L - tw("情報提供先医療機関・施設名", FS) - 10, 34, 11, required=True)
s.hline(L, 680, 224, 1)
s.text(L, 236, "担当医師又は管理栄養士", FS)
s.field("f_dest_person", "text", "情報提供先の担当医師又は管理栄養士", L + tw("担当医師又は管理栄養士", FS) + 10, 228, 380, 34, 11)
s.text(650, 236, "殿", FS)
s.hline(L, 680, 264, 1)

s.dashed_rect(760, 184, R, 290)
s.text(772, 192, "【注２の場合】", FS)
s.text(772, 220, "左記管理栄養士への説明日", FS)
s.field("f_explained_date", "date", "左記管理栄養士への説明日", 772, 248, R - 784, 32, align="right")

# ---- 患者・身体計測 ----
top = 310
y = top
SEX, BIRTH_L, BIRTH = 580, 650, 740
s.label(L, y, L + 110, y + 64, "患者<br>氏名", FS)
s.field("f_pt_name", "text", "患者氏名", L + 120, y + 14, SEX - L - 130, 36, 12, initial_expression=KANJI_NAME)
s.vline(L + 110, y, y + 64); s.vline(SEX, y, y + 64); s.vline(BIRTH_L, y, y + 64); s.vline(BIRTH, y, y + 64)
f = Flow(s, y + 6, SEX + 14, BIRTH_L, FS)
f.cb("f_pt_male", "性別：男", "男", after=0, initial_expression="%gender = '男性'")
f = Flow(s, y + 36, SEX + 14, BIRTH_L, FS)
f.cb("f_pt_female", "性別：女", "女", after=0, initial_expression="%gender = '女性'")
s.label(BIRTH_L, y, BIRTH, y + 64, "生年<br>月日", FS)
s.field("f_pt_birth", "date", "生年月日", BIRTH + 10, y + 3, R - BIRTH - 20, 28, align="right", initial_expression="%patient.birthDate")
s.hline(BIRTH, R, y + 32, 1)
f = Flow(s, y + 38, R - 220, R - 10, FS)
f.t("（").tx("f_pt_age", "年齢", 150, align="right", initial_expression="%age").t("）歳")
y += 64

BMI_L, BMI = 820, 900
for id, label, unit, value, date, unable in (
        ("height", "身長", "cm", "%bodyHeight", "%bodyHeightDate", ("f_height_unable", "身長：計測不能", "計測不能")),
        ("weight", "体重", "kg", "%bodyWeight", "%bodyWeightDate", None)):
    s.hline(L, BMI_L, y, 1 if id == "weight" else 2)
    s.label(L, y, L + 110, y + 36, label, FS)
    f = Flow(s, y + 8, L + 120, BMI_L - 6, FS)
    f.tx(f"f_{id}", f"{label}（{unit}）", 120, align="right", initial_expression=value).t(unit).gap(12).t("（測定日")
    f.tx(f"f_{id}_date", f"{label}の測定日", 210, type="date", align="center", initial_expression=date).t("）")
    if unable:
        f.gap(6).cb(unable[0], unable[1], unable[2], after=0)
    y += 36
s.hline(L, R, top + 64)
s.vline(L + 110, top + 64, y)
s.vline(BMI_L, top + 64, y); s.vline(BMI, top + 64, y)
s.label(BMI_L, top + 64, BMI, y, "BMI", FS)
f = Flow(s, top + 64 + 10, BMI + 10, R - 6, FS)
f.tx("f_bmi", "BMI", 110, align="right", initial_expression="%bmi").t("kg/m²").gap(10)
f = Flow(s, top + 64 + 40, BMI + 130, R - 6, FS)
f.cb("f_bmi_unable", "BMI：算出不能", "算出不能", after=0)

s.hline(L, R, y)
s.label(L, y, L + 110, y + 36, "体重変化", FS)
s.vline(L + 110, y, y + 36)
f = Flow(s, y + 8, L + 124, BMI_L - 6, FS)
f.cb("f_wt_nochange", "体重変化：変化なし", "変化なし", after=8).t("・").gap(8)
f.cb("f_wt_past", "体重変化：過去", "過去（", after=0).tx("f_wt_period", "体重変化：過去の期間", 60, align="center").t("）")
f.cb("f_wt_weeks", "体重変化：週間", "週間", after=2).t("・")
f.cb("f_wt_months", "体重変化：カ月", "カ月", after=6).t("／").gap(6)
f.cb("f_wt_up", "体重変化：増加", "増加", after=6).t("・").gap(6)
f.cb("f_wt_down", "体重変化：減少", "減少", after=0)
s.vline(BMI_L, y, y + 36); s.vline(BMI, y, y + 36)
s.label(BMI_L, y, BMI, y + 36, "変化量", FS)
f = Flow(s, y + 8, BMI + 10, R - 6, FS)
f.tx("f_wt_change", "体重の変化量（kg）", 200, align="right").t("kg")
y += 36

# ---- 栄養状態の評価と課題・GLIM ----
s.hline(L, R, y)
s.text(L + 12, y + 8, "栄養状態の評価と課題（傷病名を含む）", FS)
s.field("f_assessment", "textarea", "栄養状態の評価と課題", L + 12, y + 34, R - L - 24, 100,
        initial_expression=answer("assessment"), transfer_kinds=["condition", "lab"])
y += 140
s.hline(L, R, y, dashed=True)
GS = 15
f = Flow(s, y + 8, L + 12, R - 6, GS)
f.t("【ＧＬＩＭ基準による評価（").cb("f_glim_na", "GLIM：非対応", "非対応", after=0,
                                     initial_expression=f"{answer('glim_result')}.empty()").t("）※１】").gap(10)
f.t("判定：").cb("f_glim_normal", "GLIM：低栄養非該当", "低栄養非該当", after=16,
                 initial_expression=answer_is("glim_result", "該当なし"))
f.cb("f_glim_low", "GLIM：低栄養", "低栄養（", after=0, initial_expression=answer_is("glim_result", "低栄養"))
f.cb("f_glim_moderate", "GLIM：中等度低栄養", "中等度低栄養、", after=0, initial_expression=answer_is("glim_severity", "1"))
f.cb("f_glim_severe", "GLIM：重度低栄養", "重度低栄養", after=0, initial_expression=answer_is("glim_severity", "2")).t("）")
f = Flow(s, y + 36, L + 30, R - 6, GS)
f.t("該当項目：表現型（")
f.cb("f_glim_weight_loss", "GLIM 表現型：体重減少", "体重減少、", after=0, initial_expression=answer_is("glim_weight_loss", "1"))
f.cb("f_glim_low_bmi", "GLIM 表現型：低BMI", "低BMI、", after=0, initial_expression=answer_is("glim_low_bmi", "1"))
f.cb("f_glim_muscle", "GLIM 表現型：筋肉量減少", "筋肉量減少", after=0, initial_expression=answer_is("glim_muscle", "1")).t("）").gap(8)
f.t("病因（")
f.cb("f_glim_intake", "GLIM 病因：食事摂取量減少/消化吸収能低下", "食事摂取量減少/消化吸収能低下、", after=0,
     initial_expression=answer_is("glim_intake", "1"))
f.cb("f_glim_inflammation", "GLIM 病因：疾病負荷/炎症", "疾病負荷/炎症", after=0,
     initial_expression=answer_is("glim_inflammation", "1")).t("）")
y += 66

# ---- 栄養補給に関する事項 ----
s.hline(L, R, y)
s.text(L + 12, y + 8, "栄養補給に関する事項", FS)
y += 34
NL, NV = L + 170, 860
for id, label, energy, protein in (("need", "必要栄養量", answer("energy"), answer("protein")),
                                   ("intake", "摂取栄養量", "", "")):
    s.hline(L, R, y, 1)
    s.label(L, y, NL, y + 34, label, FS, align="left", pad=12)
    f = Flow(s, y + 7, NL + 20, NV - 6, FS)
    f.t("エネルギー").gap(10).tx(f"f_{id}_energy", f"{label}：エネルギー（kcal）", 140, align="right", initial_expression=energy).t("kcal").gap(40)
    f.t("たんぱく質").gap(10).tx(f"f_{id}_protein", f"{label}：たんぱく質（g）", 120, align="right", initial_expression=protein).t("g")
    s.field(f"f_{id}_other", "text", f"{label}：その他", NV + 10, y + 3, R - NV - 20, 28)
    s.vline(NL, y, y + 34, 1); s.vline(NV, y, y + 34, 1)
    y += 34

IND, RC, SC = L + 70, L + 160, L + 250       # 字下げ・経路の列・選択肢の列の右端
route_top = y


def route_label(y1, y2, name, id):
    s.label(IND, y1, RC, y2 - 30, name, FS)
    f = Flow(s, y2 - 30, IND + 14, RC, FS)
    f.cb(f"f_{id}_none", f"{name.replace('<br>', '')}：無", "無", after=0)
    s.hline(IND, R, y2, 1)


# 経口摂取
y0 = y
s.hline(IND, R, y, 1)
s.text(RC + 10, y + 6, "食事内容（治療食、補助食品等）", FS)
s.field("f_oral_meal", "textarea", "経口摂取：食事内容", RC + 10, y + 30, R - RC - 20, 46,
        initial_expression=f"%mealDiet.where($this != '').combine({answer('meal_content')}).first()")
y += 80
s.hline(RC, R, y, 1)
dys_top = y
for code, name in (("staple", "主食"), ("side", "副食"), ("thick", "とろみ")):
    s.label(SC, y, SC + 80, y + 30, name, FS)
    f = Flow(s, y + 6, SC + 96, R - 6, FS)
    f.cb(f"f_dys_{code}_no", f"嚥下調整食（{name}）：無", "無", after=10)
    f.cb(f"f_dys_{code}_yes", f"嚥下調整食（{name}）：有", "有", after=4).t("（学会分類コード※２")
    f.tx(f"f_dys_{code}_code", f"嚥下調整食（{name}）：学会分類コード", 200, align="center").t("）")
    y += 30
    s.hline(SC, R, y, 1)
s.label(RC, dys_top, SC, y, "嚥下<br>調整食の<br>必要性", 14)
s.vline(SC, dys_top, y, 1); s.vline(SC + 80, dys_top, y, 1)
s.text(RC + 10, y + 6, "留意事項（食物アレルギー、その他禁止食品等）：", FS)
s.field("f_oral_note", "textarea", "経口摂取：留意事項", RC + 10, y + 30, R - RC - 20, 46, initial_expression="%allergies")
y += 80
route_label(y0, y, "経口<br>摂取", "oral")

# 経管栄養
y0 = y
for code, name, expr in (("nasal", "経鼻", "%devices.exists(code = 'ngt')"),
                         ("gastro", "胃瘻", "%devices.exists(code = 'peg')"),
                         ("other", "その他", "")):
    f = Flow(s, y + 7, RC + 10, SC, FS)
    f.cb(f"f_tube_{code}", f"経管栄養：{name}", name, after=0, initial_expression=expr)
    y += 32
    if code != "other":
        s.hline(RC, SC, y, 1)
s.text(SC + 12, y0 + 6, "留意事項（製品名、投与速度等）：", FS)
s.field("f_tube_note", "textarea", "経管栄養：留意事項", SC + 12, y0 + 30, R - SC - 24, y - y0 - 36)
s.vline(SC, y0, y, 1)
route_label(y0, y, "経管<br>栄養", "tube")

# 静脈栄養
y0 = y
for code, name in (("peripheral", "末梢"), ("central", "中心")):
    f = Flow(s, y + 12, RC + 10, SC, FS)
    f.cb(f"f_iv_{code}", f"静脈栄養：{name}", name, after=0)
    y += 42
    if code == "peripheral":
        s.hline(RC, SC, y, 1)
s.text(SC + 12, y0 + 6, "留意事項（製品名、投与速度等）：", FS)
s.field("f_iv_note", "textarea", "静脈栄養：留意事項", SC + 12, y0 + 30, R - SC - 24, y - y0 - 36)
s.vline(SC, y0, y, 1)
route_label(y0, y, "静脈<br>栄養", "iv")
s.vline(IND, route_top, y, 1); s.vline(RC, route_top, y, 1)

# ---- 入院中の経過 ----
s.hline(L, R, y)
s.text(L + 12, y + 8, "入院中の栄養管理に係る経過、栄養指導の内容等", FS)
s.field("f_course", "textarea", "入院中の栄養管理に係る経過、栄養指導の内容等", L + 12, y + 34, R - L - 24, 186,
        initial_expression=answer("discharge_evaluation"))
y += 226
s.rect(L, top, R, y)

# ---- 注記・問合せ先 ----
y += 10
s.text(L, y, "※１　GLIM基準による評価を行っている場合は、記載すること。行っていない場合は、非対応にチェックすること。", 13)
s.text(L, y + 22, "※２　日本摂食嚥下リハビリテーション学会の分類", 13)
y += 64
QX, FX = L + 140, 420
s.text(L + 20, y, "問合せ先", FS)
for caption, id, label, expr in (
        ("医療機関名：", "f_facility_name", "問合せ先の医療機関名", "%facilityName"),
        ("担当管理栄養士名：", "f_dietitian", "担当管理栄養士名",
         f"{answer('dietitian')}.combine(%authorName).first()")):
    s.text(FX - tw(caption, FS), y, caption, FS)
    s.field(id, "text", label, FX + 6, y - 8, 1080 - FX - 12, 32, 11, initial_expression=expr)
    s.hline(FX, 1080, y + 26, 1)
    y += 40
s.text(FX - tw("電話番号：", FS), y, "電話番号：", FS)
s.field("f_facility_phone", "text", "問合せ先の電話番号", FX + 6, y - 8, 300, 32, initial_expression="%facilityPhone")
s.text(740, y, "（ＦＡＸ）：", FS)
s.field("f_facility_fax", "text", "問合せ先のＦＡＸ", 740 + tw("（ＦＡＸ）：", FS) + 6, y - 8, 1080 - 740 - tw("（ＦＡＸ）：", FS) - 12, 32,
        initial_expression="%facilityFax")
s.hline(FX, 1080, y + 26, 1)
y += 40
assert y <= H - 40, f"ページからはみ出す: {y}"

write_export(s, "nutrition-info-form-01", "栄養情報提供書", CATEGORY, sys.argv[1] if len(sys.argv) > 1 else None)

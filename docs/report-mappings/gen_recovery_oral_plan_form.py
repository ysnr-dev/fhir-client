# 回復期等口腔機能管理計画書(回復期等口腔機能管理計画策定料)の様式テンプレートのエクスポートファイルを生成する(A4 縦 1 ページ)。
# 公的な様式は無いので、通知の記載事項(①基礎疾患の状態・生活習慣 ②口腔内の状態及び口腔機能の状態等 ③回復期等の口腔機能の
# 管理において実施する内容 ④リハビリテーション等に係る患者の日常的なセルフケアに関する指導方針 ⑤その他必要な内容
# ⑥保険医療機関名及び当該管理を行う歯科医師の氏名等)を骨組みにする。口腔内の状態の項目は歯科疾患在宅療養管理料の
# 管理計画書(dental-home-care-plan-form-01)、口腔機能は口腔機能の検査(ORAL_FUNC_01)の下位症状とそろえる。
# 使い方: python3 gen_recovery_oral_plan_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
import sys
import form_sheet
from form_sheet import KANJI_NAME, H, Sheet, write_export

L, R = 80, 1160
FS = 15
RH = 32
CATEGORY = {"code": "20f88598-bea0-4280-8e85-24c639035e57", "name": "計画書"}
UPPER = "(tooth.startsWith('右上') or tooth.startsWith('左上'))"
LOWER = "(tooth.startsWith('右下') or tooth.startsWith('左下'))"
DENTURE = "(basic = '57' or basic = '58' or basic = '59')"


def Row(s, y, x, right=R - 8, size=FS, rh=RH):
    return form_sheet.Row(s, y, x, right, size, rh)


def has_icd10(*prefixes):
    return "%diagnosisIcd10.exists(" + " or ".join(f"$this.startsWith('{p}')" for p in prefixes) + ")"


def section(s, y, title):
    s.hline(L, R, y)
    s.text(L + 8, y + 5, title, 15, bold=True)
    s.hline(L, R, y + 30, 1)
    return y + 30


def opts(f, prefix, label, items, after=18):
    """選択肢。items は (code, 表示, 初期値式)。"""
    for code, name, *expr in items:
        f.cb(f"{prefix}_{code}", f"{label}：{name}", name, after=after, initial_expression=expr[0] if expr else "")
    return f


def grid(s, y, x0, cols, prefix, label, items, col_w):
    """チェック項目を cols 列に並べる。items は (code, 表示, 初期値式)。戻り値は次の行の y。"""
    for i, (code, name, *expr) in enumerate(items):
        f = Row(s, y + (i // cols) * RH, x0 + (i % cols) * col_w)
        f.cb(f"{prefix}_{code}", f"{label}：{name}", name, after=0, initial_expression=expr[0] if expr else "")
    return y + ((len(items) + cols - 1) // cols) * RH


s = Sheet(field_pt=10)
s.text(0, 40, "回復期等口腔機能管理計画書", 28, align="center", w=1240)
f = Row(s, 96, L, 700)
f.t("区分").gap(14)
f.cb("f_kind_new", "区分：策定", "策定", after=22)
f.cb("f_kind_change", "区分：変更", "変更（患者の状態の変化等による）", after=0)
s.field("f_written_date", "date", "作成日", R - 320, 96, 320, 32, align="right", initial_expression="%today")

# ---- 患者 ----
y = 140
PY = [y, y + 44, y + 88]
MID, MID_L = 720, 820
s.rect(L, PY[0], R, PY[2], 1)
s.hline(L, R, PY[1], 1)
s.vline(L + 140, PY[0], PY[2], 1)
s.vline(MID, PY[0], PY[2], 1); s.vline(MID_L, PY[0], PY[2], 1)
s.label(L, PY[0], L + 140, PY[1], "患者氏名", FS)
s.field("f_pt_name", "text", "患者氏名", L + 150, PY[0] + 5, MID - L - 160, 34, 12, initial_expression=KANJI_NAME)
s.label(MID, PY[0], MID_L, PY[1], "性別", FS)
s.field("f_pt_sex", "select", "性別", MID_L + 10, PY[0] + 5, R - MID_L - 20, 34, options=["男", "女"], align="center",
        initial_expression="%gender.select(iif($this = '男性', '男', iif($this = '女性', '女', {})))")
s.label(L, PY[1], L + 140, PY[2], "生年月日", FS)
s.field("f_pt_birth", "date", "生年月日", L + 150, PY[1] + 5, 360, 34, initial_expression="%patient.birthDate")
s.label(MID, PY[1], MID_L, PY[2], "年齢", FS)
f = Row(s, PY[1] + 6, MID_L + 10, R - 10)
f.tx("f_pt_age", "年齢", 200, align="right", initial_expression="%age").t("歳")
y = PY[2] + 12

# ---- 入院・依頼 ----
top = y
X1 = L + 170
f = Row(s, y + 2, L + 12)
f.t("入院先").at(X1).tx("f_ward", "入院先の病棟", 420, initial_expression="%ward").gap(24)
f.t("入院日").gap(10).tx("f_admission_date", "入院日", None, type="date", align="center", initial_expression="%admissionDate")
f = Row(s, y + 2 + RH, L + 12)
f.t("病棟の種別").at(X1)
opts(f, "f_ward_type", "病棟の種別", [("ltc", "療養病棟"), ("rehab", "回復期リハビリテーション病棟"), ("community", "地域包括ケア病棟")],
     after=24)
f = Row(s, y + 2 + RH * 2, L + 12)
f.t("依頼元").at(X1).tx("f_request_from", "依頼元の医療機関・依頼者", 420).gap(24)
f.t("依頼日").gap(10).tx("f_request_date", "依頼日", None, type="date", align="center")
f = Row(s, y + 2 + RH * 3, L + 12)
f.t("管理を行う医療機関").gap(12).tx("f_manage_at", "管理を行う医療機関", None)
y += RH * 4 + 6
s.rect(L, top, R, y, 1)
y += 12

# ---- ① 基礎疾患の状態・生活習慣 ----
body_top = y
y = section(s, y, "①　基礎疾患の状態・生活習慣")
X1 = L + 200
f = Row(s, y + 2, L + 12)
f.t("リハビリの対象疾患").at(X1)
f.tx("f_rehab_disease", "リハビリテーション等の対象疾患", None, initial_expression="%rehabOrder.targetDisease",
     transfer_kinds=["condition"])
f = Row(s, y + 2 + RH, L + 12)
f.t("基礎疾患").at(X1).tx("f_disease", "基礎疾患", None, initial_expression="%conditions", transfer_kinds=["condition"])
f = Row(s, y + 2 + RH * 2, L + 12)
f.t("服薬").at(X1).tx("f_medication", "服薬", None, initial_expression="%activeMedications.replace('\\n', '、')",
                      transfer_kinds=["prescription"])
f = Row(s, y + 2 + RH * 3, L + 12)
f.t("肺炎の既往").at(X1)
opts(f, "f_pneumonia", "肺炎の既往", [("no", "なし"), ("yes", "あり", "%pastHistory.contains('肺炎') or %conditions.contains('肺炎')"),
                                   ("repeat", "繰り返しあり")], after=18).gap(30)
f.t("低栄養のリスク").gap(14)
opts(f, "f_malnutrition", "低栄養のリスク", [("no", "なし"), ("yes", "あり")])
f = Row(s, y + 2 + RH * 4, L + 12)
f.t("食事").at(X1).tx("f_meal", "食事", 470, initial_expression="%mealDiet").gap(24)
f.t("経管栄養").gap(12)
f.cb("f_tube_no", "経管栄養：なし", "なし", after=14)
f.cb("f_tube_peg", "経管栄養：胃ろう", "胃ろう", after=14, initial_expression="%devices.exists(code = 'peg')")
f.cb("f_tube_ngt", "経管栄養：経鼻", "経鼻", after=0, initial_expression="%devices.exists(code = 'ngt')")
f = Row(s, y + 2 + RH * 5, L + 12)
f.t("生活習慣").at(X1)
f.cb("f_life_smoke", "生活習慣：喫煙", "喫煙", after=18).cb("f_life_alcohol", "生活習慣：飲酒", "飲酒", after=18)
f.cb("f_life_etc", "生活習慣：その他", "その他", after=0).paren("f_life_etc_text", "生活習慣（その他）")
y += RH * 6 + 6

# ---- ② 口腔内の状態及び口腔機能の状態等 ----
y = section(s, y, "②　口腔内の状態及び口腔機能の状態等")
oral_top = y
CHART_L = 800
X1 = L + 150
f = Row(s, y + 2, L + 12, CHART_L - 8)
f.t("口腔衛生").at(X1)
opts(f, "f_hygiene", "口腔衛生", [("good", "良好"), ("poor", "不良"), ("very_poor", "著しく不良")], after=22)
f = Row(s, y + 2 + RH, L + 12, CHART_L - 8)
f.t("口腔乾燥").at(X1)
opts(f, "f_dry", "口腔乾燥", [("no", "なし"), ("mild", "軽度"), ("severe", "重度")], after=22)
f = Row(s, y + 2 + RH * 2, L + 12, CHART_L - 8)
f.t("う蝕").at(X1)
opts(f, "f_caries", "う蝕", [("no", "なし", "%oralCariesTeeth.exists($this = 0)"), ("yes", "あり", "%oralCariesTeeth.exists($this > 0)")],
     after=22).gap(20)
f.t("歯周病").gap(14)
opts(f, "f_perio", "歯周病", [("no", "なし"), ("yes", "あり", has_icd10("K05"))], after=22)
f = Row(s, y + 2 + RH * 3, L + 12, CHART_L - 8)
f.t("口腔粘膜").at(X1)
opts(f, "f_mucosa", "口腔粘膜", [("normal", "異常なし"), ("abnormal", "異常あり", has_icd10("K12", "K13"))], after=22)
f = Row(s, y + 2 + RH * 4, L + 12, CHART_L - 8)
f.t("義歯").at(X1)
f.cb("f_denture_none", "義歯：なし", "なし", after=18,
     initial_expression=f"%oralTeeth.exists() and %oralTeeth.exists({DENTURE}).not()")
f.cb("f_denture_upper", "義歯：上顎", "上顎", after=12, initial_expression=f"%oralTeeth.exists({UPPER} and {DENTURE})")
f.cb("f_denture_lower", "義歯：下顎", "下顎", after=22, initial_expression=f"%oralTeeth.exists({LOWER} and {DENTURE})")
f.t("適合（").cb("f_denture_fit_good", "義歯の適合：良", "良", after=2).t("・")
f.cb("f_denture_fit_poor", "義歯の適合：不良", "不良", after=0).t("）")
f = Row(s, y + 2 + RH * 5, L + 12, CHART_L - 8)
f.t("咬合接触（臼歯部）").gap(10)
f.cb("f_occlusion_yes", "咬合接触：あり", "あり（", after=0).cb("f_occlusion_one", "咬合接触：片側", "片側", after=4).t("・")
f.cb("f_occlusion_both", "咬合接触：両側", "両側", after=0).t("）").gap(18)
f.cb("f_occlusion_no", "咬合接触：なし", "なし", after=0)
f = Row(s, y + 2 + RH * 6, L + 12, CHART_L - 8)
f.t("むせ").at(X1)
opts(f, "f_choke", "むせ", [("no", "なし"), ("sometimes", "時々あり"), ("often", "頻繁にあり")], after=22)
f = Row(s, y + 2 + RH * 7, L + 12, CHART_L - 8)
f.t("水分").at(X1)
opts(f, "f_water", "水分", [("plain", "トロミなし"), ("thick", "トロミあり"), ("nil", "禁")], after=22)
y += RH * 8 + 4
s.vline(CHART_L, oral_top, y, 1)
s.field("f_oral_chart", "image", "口腔内の状態（歯式図）", CHART_L + 8, oral_top + 6, R - CHART_L - 16, y - oral_top - 12,
        initial_expression="%oralExamChart")
s.hline(L, R, y, 1, dashed=True)
f = Row(s, y + 4, L + 12)
f.t("口腔機能の低下").gap(14).t("（検査日").tx("f_fn_date", "口腔機能の検査日", 230, type="date", align="center",
                                              initial_expression="%oralFunction.date").t("）")
LOW = "%oralFunction.low"
y = grid(s, y + 4 + RH, L + 40, 4, "f_low", "口腔機能の低下", [
    ("hygiene", "口腔衛生状態不良", f"{LOW}.hygiene"),
    ("dryness", "口腔乾燥", f"{LOW}.dryness"),
    ("bite", "咬合力低下", f"{LOW}.bite"),
    ("tongue_lip", "舌口唇運動機能低下", f"{LOW}.lip or {LOW}.tongueTip or {LOW}.tongueBack"),
    ("tongue_pressure", "低舌圧", f"{LOW}.tonguePressure"),
    ("mastication", "咀嚼機能低下", f"{LOW}.mastication"),
    ("swallowing", "嚥下機能低下", f"{LOW}.swallowing"),
], 270)
s.field("f_oral_note", "textarea", "口腔内の状態及び口腔機能の状態（補足）", L + 12, y + 2, R - L - 24, 50,
        initial_expression="%oralExamNote")
y += 58

# ---- ③ 管理において実施する内容 ----
y = section(s, y, "③　回復期等の口腔機能の管理において実施する内容")
y = grid(s, y + 4, L + 12, 4, "f_care", "実施する内容", [
    ("cleaning", "専門的口腔清掃"), ("perio", "歯周病の治療"), ("caries", "う蝕の治療"), ("extraction", "抜歯"),
    ("denture_adjust", "義歯の調整・修理"), ("denture_new", "義歯の新製"), ("function", "口腔機能の訓練"), ("swallow", "摂食嚥下訓練"),
], 270)
f = Row(s, y, L + 12)
f.cb("f_care_etc", "実施する内容：その他", "その他", after=0).paren("f_care_etc_text", "実施する内容（その他）", 560).gap(24)
f.t("頻度").gap(10).tx("f_care_frequency", "管理の頻度", None)
y += RH
s.field("f_care_detail", "textarea", "実施する内容（詳細）", L + 12, y + 2, R - L - 24, 50, transfer_kinds=["order"])
y += 58

# ---- ④ セルフケアの指導方針 ----
y = section(s, y, "④　リハビリテーション等に係る日常的なセルフケアに関する指導方針")
y = grid(s, y + 4, L + 12, 4, "f_self", "セルフケアの指導方針", [
    ("brushing", "歯磨きの自立支援"), ("interdental", "歯間清掃"), ("denture", "義歯の清掃・管理"), ("moisture", "口腔の保湿"),
    ("exercise", "口腔体操・舌の訓練"), ("posture", "食事の姿勢・食形態"), ("staff", "病棟職員による口腔ケア"), ("family", "家族への指導"),
], 270)
s.field("f_self_detail", "textarea", "セルフケアの指導方針（詳細）", L + 12, y + 2, R - L - 24, 50)
y += 58

# ---- ⑤ その他必要な内容 ----
y = section(s, y, "⑤　その他必要な内容（再評価の予定、病棟・リハビリテーション職への連絡事項など）")
bottom = H - 180
s.field("f_other", "textarea", "その他必要な内容", L + 12, y + 6, R - L - 24, bottom - y - 12)
assert bottom - y >= 70, f"⑤の欄が狭い: {bottom - y}"
s.rect(L, body_top, R, bottom)

# ---- ⑥ 医療機関 ----
y = bottom + 12
X, FX = 560, 720
for caption, id, label, expr in (("医療機関名", "f_facility_name", "医療機関名", "%facilityName"),
                                 ("所在地", "f_facility_address", "医療機関の所在地", "%facilityAddress"),
                                 ("電話番号", "f_facility_phone", "医療機関の電話番号", "%facilityPhone"),
                                 ("担当歯科医師", "f_dentist", "担当歯科医師", "%authorName")):
    s.text(X, y + 6, caption, FS)
    s.field(id, "text", label, FX, y, R - FX, 30, 11 if id in ("f_facility_name", "f_dentist") else 10, initial_expression=expr)
    s.hline(FX, R, y + 32, 1)
    y += 36
assert y <= H - 20, f"ページからはみ出す: {y}"

write_export(s, "recovery-oral-plan-form-01", "回復期等口腔機能管理計画書", CATEGORY, sys.argv[1] if len(sys.argv) > 1 else None)

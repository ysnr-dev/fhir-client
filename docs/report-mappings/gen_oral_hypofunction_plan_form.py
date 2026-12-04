# 口腔機能低下症の管理計画書(日本歯科医学会「口腔機能低下症に関する基本的な考え方」令和 8 年 3 月の別添 3)の
# 様式テンプレートのエクスポートファイルを生成する(A4 縦 1 ページ)。番号付きの選択肢と「・」で並ぶ選択肢は□のチェックにする。
# 検査結果と正常範囲内・低下は、標準テンプレート「口腔機能の検査」(ORAL_FUNC_01)の最新の回(%oralFunction)から入る。
# 使い方: python3 gen_oral_hypofunction_plan_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
import sys
import form_sheet
from form_sheet import KANJI_NAME, H, Sheet, write_export

L, R = 80, 1160
FS = 15
RH = 34
CATEGORY = {"code": "20f88598-bea0-4280-8e85-24c639035e57", "name": "計画書"}
NUM_R, LABEL_R = 115, 330


def Row(s, y, x, right=R - 8, size=FS, rh=RH):
    return form_sheet.Row(s, y, x, right, size, rh)


def has_icd10(*prefixes):
    return "%diagnosisIcd10.exists(" + " or ".join(f"$this.startsWith('{p}')" for p in prefixes) + ")"


def opts(f, prefix, label, items, after=20, numbered=True):
    for i, (code, name, *expr) in enumerate(items):
        f.cb(f"{prefix}_{code}", f"{label}：{name}", f"{i + 1}．{name}" if numbered else name, after=after,
             initial_expression=expr[0] if expr else "")
    return f


def table(s, top, title, rows):
    """【見出し】と、番号・項目名・内容の表。rows は (項目名, 高さ, 内容を描く関数)。"""
    s.text(L, top, title, 16)
    y = y0 = top + 26
    for i, (label, h, draw) in enumerate(rows):
        s.text(L, y + h // 2 - 10, str(i + 1), FS, align="center", w=NUM_R - L)
        s.label(NUM_R, y, LABEL_R, y + h, label, FS, align="left", pad=8)
        draw(y, h)
        y += h
        s.hline(L, R, y, 1)
    s.rect(L, y0, R, y, 1)
    s.vline(NUM_R, y0, y, 1)
    s.vline(LABEL_R, y0, y, 1)
    return y + 12


s = Sheet(field_pt=10)
s.text(L, 36, "（口腔機能低下症）", 13)
s.text(0, 60, "管理計画書", 26, align="center", w=1240)

# ---- 患者 ----
y = 110
NAME_R, AGE_R, SEX_R = 560, 720, 900
s.rect(L, y, SEX_R, y + 74, 1)
s.label(L, y, L + 110, y + 74, "<span style='font-size:11px'>ふりがな</span><br>患者氏名", FS)
s.field("f_pt_kana", "text", "ふりがな", L + 118, y + 4, NAME_R - L - 126, 22, 8,
        initial_expression="%patient.name.where(extension.where(value = 'SYL').exists()).select(family + ' ' + given.first()).first()")
s.field("f_pt_name", "text", "患者氏名", L + 118, y + 30, NAME_R - L - 126, 38, 12, initial_expression=KANJI_NAME)
for x in (L + 110, NAME_R, AGE_R):
    s.vline(x, y, y + 74, 1)
f = Row(s, y + 20, NAME_R + 12, AGE_R - 8)
f.t("年齢").gap(8).tx("f_pt_age", "年齢", 70, align="right", initial_expression="%age").t("歳")
f = Row(s, y + 20, AGE_R + 12, SEX_R - 8)
f.t("性別").gap(12).cb("f_pt_male", "性別：男", "男", after=0, initial_expression="%gender = '男性'").t("・")
f.cb("f_pt_female", "性別：女", "女", after=0, initial_expression="%gender = '女性'")
s.field("f_written_date", "date", "作成日", SEX_R + 10, y + 22, R - SEX_R - 10, 32, align="right", initial_expression="%today")
y += 92


# ---- 全身の状態 ----
def diseases(y, h):
    f = Row(s, y, LABEL_R + 12)
    for code, name, expr in (("heart", "心疾患", has_icd10("I05", "I06", "I07", "I08", "I09", "I2", "I3", "I4", "I50", "I51")),
                             ("hepatitis", "肝炎", has_icd10("B15", "B16", "B17", "B18", "B19", "K73", "K75")),
                             ("dm", "糖尿病", has_icd10("E10", "E11", "E12", "E13", "E14")),
                             ("htn", "高血圧症", has_icd10("I10", "I11", "I12", "I13", "I15")),
                             ("cvd", "脳血管疾患", has_icd10("I6"))):
        f.cb(f"f_body_{code}", f"基礎疾患：{name}", name, after=0, initial_expression=expr).t("・")
    f.cb("f_body_other", "基礎疾患：その他", "その他", after=0).paren("f_body_other_text", "基礎疾患（その他）")


def medication(y, h):
    f = Row(s, y, LABEL_R + 12)
    opts(f, "f_med", "服用薬剤", [("no", "なし", "%activeMedications = ''"), ("yes", "あり", "%activeMedications != ''")])
    f.t("（薬剤名：").tx("f_med_text", "服用薬剤（薬剤名）", None, end=FS + 2,
                        initial_expression="%activeMedications.replace('\\n', '、')").t("）")


def nutrition(y, h):
    f = Row(s, y + 2, LABEL_R + 12)
    f.t("体重：").tx("f_weight", "体重（kg）", 110, align="right", initial_expression="%bodyWeight").t("Kg，").gap(30)
    f.t("身長：").tx("f_height", "身長（m）", 110, align="right", initial_expression="%bodyHeight.select(($this / 100).round(2))").t("ｍ")
    f = Row(s, y + RH, LABEL_R + 12)
    f.t("体格指数（BMI）：").tx("f_bmi", "BMI", 100, align="right", initial_expression="%bmi").gap(30)
    opts(f, "f_bmi", "体格指数", [("normal", "正常範囲内", "%bmi >= 18.5 and %bmi < 25"), ("low", "低体重（やせ）", "%bmi < 18.5"),
                                  ("obese", "肥満", "%bmi >= 25")], after=16)
    s.hline(LABEL_R, R, y + RH, 1, dashed=True)


def weight_change(y, h):
    f = Row(s, y, LABEL_R + 12)
    opts(f, "f_wt", "体重の変化", [("no", "なし"), ("yes", "あり")])
    f.t("（").tx("f_wt_months", "体重の変化（か月）", 70, align="center").t("か月で").tx("f_wt_kg", "体重の変化（Kg）", 80, align="center")
    f.t("Kgの").gap(8).cb("f_wt_up", "体重の変化：増", "増", after=4).t("・").cb("f_wt_down", "体重の変化：減", "減", after=0).t("）")


def meal_form(y, h):
    f = Row(s, y, LABEL_R + 12)
    opts(f, "f_meal", "食事形態", [("normal", "常食"), ("soft", "やわらかい食事"), ("other", "その他")])
    f.paren("f_meal_text", "食事形態（その他）")


def appetite(y, h):
    f = Row(s, y, LABEL_R + 12)
    opts(f, "f_appetite", "食欲", [("yes", "あり"), ("no", "なし")], after=12)
    f.t("（理由：").tx("f_appetite_text", "食欲がない理由", None, end=FS + 2).t("）")


y = table(s, y, "【全身の状態】", [
    ("基礎疾患", RH, diseases),
    ("服用薬剤", RH, medication),
    ("肺炎の既往", RH, lambda y, h: opts(Row(s, y, LABEL_R + 12), "f_pneumonia", "肺炎の既往",
                                         [("no", "なし"), ("yes", "あり", "%pastHistory.contains('肺炎') or %conditions.contains('肺炎')"),
                                          ("repeat", "繰り返しあり")])),
    ("栄養状態", RH * 2, nutrition),
    ("体重の変化", RH, weight_change),
    ("食事形態", RH, meal_form),
    ("食欲", RH, appetite),
])

# ---- 口腔機能の状態 ----
RES_R = 820


def exam(key, value_expr, base_expr, caption="検査結果", unit="", base_fixed=None):
    def draw(y, h):
        f = Row(s, y, LABEL_R + 12, RES_R - 6)
        f.t(caption).gap(8).tx(f"f_fn_{key}_value", f"{caption}（{key}）", 130 if not unit else 90, align="right",
                                initial_expression=value_expr)
        if unit:
            f.t(unit)
        if base_fixed:
            f.t(f"（基準値 {base_fixed}）", size=13)
        else:
            f.t("（基準値").gap(6).tx(f"f_fn_{key}_base", f"基準値（{key}）", None, end=FS + 2, initial_expression=base_expr).t("）")
        f = Row(s, y, RES_R + 12)
        opts(f, f"f_fn_{key}", f"口腔機能（{key}）",
             [("normal", "正常範囲内", f"%oralFunction.low.{LOW[key]} = false"), ("low", "低下", f"%oralFunction.low.{LOW[key]}")], after=16)
    return draw


LOW = {"hygiene": "hygiene", "dryness": "dryness", "bite": "bite", "lip": "lip", "tip": "tongueTip", "back": "tongueBack",
       "pressure": "tonguePressure", "chew": "mastication", "swallow": "swallowing"}
OF = "%oralFunction"


def perio(y, h):
    f = Row(s, y, LABEL_R + 12)
    for code, name in (("plaque", "プラーク"), ("gingivitis", "歯肉の炎症"), ("mobility", "歯の動揺")):
        f.t(f"{name}（").cb(f"f_fn_{code}_no", f"{name}：なし", "なし", after=2).t("・")
        f.cb(f"f_fn_{code}_yes", f"{name}：あり", "あり", after=0).t("）").gap(16)


y = table(s, y, "【口腔機能の状態】", [
    ("口腔内の衛生状態", RH, exam("hygiene", f"{OF}.tci.toString() + ' %'", f"{OF}.tci.select('TCI 50 % 以上')")),
    ("口腔内の乾燥程度", RH, exam("dryness", f"{OF}.moisture.toString()", f"{OF}.moisture.select('27.0 未満')")),
    ("咬む力の程度", RH, exam("bite", f"{OF}.select(iif(biteForce.exists(), biteForce.toString() + ' N', '残存歯 ' + remainingTeeth.toString() + ' 本'))",
                             f"{OF}.select(iif(biteForce.exists(), '500 N 未満', iif(remainingTeeth.exists(), '20 本未満', {{}})))")),
    ("口唇の動きの程度", RH, exam("lip", f"{OF}.odkPa", "", "パ発音速度", "回/秒", "6.0回/秒未満")),
    ("舌尖の動きの程度", RH, exam("tip", f"{OF}.odkTa", "", "タ発音速度", "回/秒", "6.0回/秒未満")),
    ("奥舌の動きの程度", RH, exam("back", f"{OF}.odkKa", "", "カ発音速度", "回/秒", "6.0回/秒未満")),
    ("舌の力の程度", RH, exam("pressure", f"{OF}.tonguePressure", "", "舌　圧", "kPa", "30kPa未満")),
    ("咀嚼の機能の程度", RH, exam("chew", f"{OF}.glucose.toString() + ' mg/dL'", f"{OF}.glucose.select('100 mg/dL 未満')")),
    ("嚥下の機能の程度", RH, exam("swallow", f"{OF}.eat10.toString() + ' 点'", f"{OF}.eat10.select('EAT-10 3 点以上')")),
    ("歯・歯肉の状態", RH, perio),
    ("口腔内・義歯の状態", RH, lambda y, h: s.field("f_fn_oral_denture", "text", "口腔内・義歯の状態", LABEL_R + 12, y + 4,
                                                   R - LABEL_R - 24, h - 8, initial_expression="%oralExamSummary")),
])
# 正常範囲内・低下の列の縦線(1〜9 の行だけ)
s.vline(RES_R, y - 12 - RH * 11, y - 12 - RH * 2, 1)

# ---- 口腔機能管理計画 ----
PLAN = [("hygiene", "口腔内の衛生"), ("dryness", "口腔内の乾燥"), ("bite", "咬む力"), ("lip", "口唇の動き"), ("tip", "舌尖の動き"),
        ("back", "奥舌の動き"), ("pressure", "舌の力"), ("chew", "咀嚼の機能"), ("swallow", "嚥下の機能")]
y = table(s, y, "【口腔機能管理計画】", [
    (name, RH, lambda y, h, key=key, name=name: opts(
        Row(s, y, LABEL_R + 12), f"f_plan_{key}", f"管理計画（{name}）",
        [("ok", "問題なし", f"%oralFunction.low.{LOW[key]} = false"), ("keep", "機能維持を目指す"), ("improve", "機能向上を目指す")],
        after=28))
    for key, name in PLAN
])

# ---- 管理方針・再評価 ----
s.text(L, y, "【管理方針・目標（ゴール）・治療予定等】", 16)
y += 26
bottom = H - 140
s.rect(L, y, R, bottom, 1)
s.field("f_policy", "textarea", "管理方針・目標（ゴール）・治療予定等", L + 8, y + 6, R - L - 16, bottom - y - 12)
assert bottom - y >= 90, f"管理方針の欄が狭い: {bottom - y}"
y = bottom + 12
s.text(L, y, "【再評価の時期・治療期間】", 16)
y += 26
s.rect(L, y, R, y + 44, 1)
f = Row(s, y + 5, L + 12)
f.t("再評価の時期：約").paren("f_reevaluation_months", "再評価の時期（か月後）", 120, align="center").t("か月後").gap(60)
f.t("治療期間：").tx("f_treatment_period", "治療期間", None)
assert y + 44 <= H - 40

write_export(s, "oral-hypofunction-plan-form-01", "口腔機能低下症の管理計画書", CATEGORY, sys.argv[1] if len(sys.argv) > 1 else None)

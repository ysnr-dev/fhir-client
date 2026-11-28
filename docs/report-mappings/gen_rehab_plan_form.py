# リハビリテーション実施計画書(別紙様式 21 の実施計画書の面)の様式テンプレートのエクスポートファイルを生成する。
# 項目立ては令和 8 年度改定の様式(医科)に合わせ、A4 縦 2 ページに分ける(1 ページ目は基本情報〜日常生活活動、
# 2 ページ目は栄養〜作成者)。リハビリテーション総合実施計画書の面は含めない。
# FIM・BI の得点は選択項目、「○で囲む」選択肢は□のチェックにする。
# 使い方: python3 gen_rehab_plan_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
import sys
from form_sheet import KANJI_NAME, Flow, H, Sheet, tw, write_export

L, R = 60, 1180
FS = 14
RH = 27
CATEGORY = {"code": "20f88598-bea0-4280-8e85-24c639035e57", "name": "計画書"}
FIM = [str(n) for n in range(1, 8)]


def has_icd10(*prefixes):
    return "%diagnosisIcd10.exists(" + " or ".join(f"$this.startsWith('{p}')" for p in prefixes) + ")"


def answer(link_id):
    return f"%admissionAnswers.where(linkId = '{link_id}').value"


def answer_is(link_id, code):
    return f"{answer(link_id)} = '{code}'"


class Row(Flow):
    """表の 1 行。入力欄の高さを行に収める。"""

    def __init__(self, sheet, y, x, right=None, size=FS):
        super().__init__(sheet, y + (RH - round(size * 1.3)) / 2, x, right or R - 8, size)

    def tx(self, id, label, w, **extra):
        extra.setdefault("h", RH - 3)
        return super().tx(id, label, w, **extra)

    def paren(self, id, label, w=None, **extra):
        """（入力欄）。w が None なら閉じ括弧の分を残して右端まで。"""
        self.t("（")
        if w is None:
            extra["end"] = FS + 2
        return self.tx(id, label, w, **extra).t("）")


def heading(s, y, text, size=13):
    s.hline(L, R, y)
    s.text(L, y + 5, text, size, align="center", w=R - L)
    s.hline(L, R, y + 26, 1)
    return y + 26


def choices(f, prefix, label, items, after=8):
    for code, name in items:
        f.cb(f"{prefix}_{code}", f"{label}：{name}", name, after=after)
    return f


LEVELS = [("indep", "自立"), ("partial", "一部介助"), ("assist", "介助"), ("none", "非実施")]


# ================= 1 ページ目 =================
s1 = Sheet(field_pt=9, page=1)
s1.text(L, 30, "（別紙様式21）", 13)
s1.text(0, 52, "リハビリテーション実施計画書", 24, align="center", w=1240)
note = "※リハビリテーション総合実施計画書として使用する場合はリハビリテーション総合実施計画書の面も記載すること。"
s1.text(R - tw(note, 12), 92, note, 12)

# ---- 患者・疾患 ----
y = top = 116
NAME_R, SEX_R, AGE_R = 580, 770, 930
s1.hline(L, R, y)
s1.label(L, y, L + 100, y + 30, "患者氏名", FS)
s1.field("f_pt_name", "text", "患者氏名", L + 106, y + 3, NAME_R - L - 112, 24, 11, initial_expression=KANJI_NAME)
f = Row(s1, y + 1, NAME_R + 10, SEX_R)
f.t("性別（").cb("f_pt_male", "性別：男", "男", after=6, initial_expression="%gender = '男性'")
f.cb("f_pt_female", "性別：女", "女", after=0, initial_expression="%gender = '女性'").t("）")
f = Row(s1, y + 1, SEX_R + 10, AGE_R)
f.t("年齢（").tx("f_pt_age", "年齢", 46, align="right", initial_expression="%age").t("歳）")
s1.text(AGE_R, y + 8, "発症日、手術日及びリハビリテーション開始日", 11, align="center", w=R - AGE_R)
for x in (L + 100, NAME_R, SEX_R, AGE_R):
    s1.vline(x, y, y + 30, 1)
y += 30
s1.hline(L, R, y, 1)
DX_R = 560
s1.text(L + 6, y + 4, "算定病名", 13)
s1.field("f_dx", "textarea", "算定病名", L + 6, y + 24, DX_R - L - 12, 66, initial_expression="%rehabOrder.targetDisease",
         transfer_kinds=["condition"])
s1.text(DX_R + 6, y + 4, "治療内容（手術を行った場合は、術式を含む）", 13)
s1.field("f_treatment", "textarea", "治療内容", DX_R + 6, y + 24, AGE_R - DX_R - 12, 66,
         transfer_kinds=["prescription", "injection", "order"])
for i, (id, label, expr) in enumerate((("f_onset_date", "発症日", "%rehabOrder.onsetDate"),
                                       ("f_surgery_date", "手術日", ""),
                                       ("f_rehab_start", "リハ開始日", "%rehabOrder.startDate"))):
    f = Row(s1, y + 4 + i * 30, AGE_R + 8)
    f.t(label).at(AGE_R + 90).paren(id, label, None, type="date", align="center", initial_expression=expr)
s1.vline(DX_R, y, y + 96, 1); s1.vline(AGE_R, y, y + 96, 1)
y += 96
s1.hline(L, R, y, 1)
C3 = [L, 440, 810, R]
for (id, label, extra), x1, x2 in zip(
        (("f_comorbidity", "併存疾患・合併症", dict(initial_expression="%conditions", transfer_kinds=["condition"])),
         ("f_risk", "安静度・リスク", {}),
         ("f_contraindication", "禁忌・特記事項", {})), C3, C3[1:]):
    s1.text(x1 + 6, y + 4, label, 13)
    s1.field(id, "textarea", label, x1 + 6, y + 24, x2 - x1 - 12, 56, **extra)
s1.vline(C3[1], y, y + 84, 1); s1.vline(C3[2], y, y + 84, 1)
y += 84

# ---- 心身機能・構造 ----
y = heading(s1, y, "心身機能・構造（※該当する項目のみ記載すること。客観的評価も記載すること。）")
MID = 620
XL, XR = L + 8, MID + 8
I1 = 28                          # 「－」で下げる字下げ
RISKS = [("htn", "高血圧症", has_icd10("I10", "I11", "I12", "I13", "I15")),
         ("dl", "脂質異常症", has_icd10("E78")),
         ("dm", "糖尿病", has_icd10("E10", "E11", "E12", "E13", "E14")),
         ("smoking", "喫煙", ""),
         ("obesity", "肥満", has_icd10("E66")),
         ("hua", "高尿酸血症", has_icd10("E790")),
         ("ckd", "慢性腎臓病", has_icd10("N18")),
         ("family", "家族歴", ""),
         ("ap", "狭心症", has_icd10("I20")),
         ("omi", "陳旧性心筋梗塞", has_icd10("I252")),
         ("other", "その他", "")]
RISK_ANY = "%diagnosisIcd10.exists(" + " or ".join(
    f"$this.startsWith('{p}')" for p in ("I10", "I11", "I12", "I13", "I15", "E78", "E10", "E11", "E12", "E13", "E14",
                                         "E66", "E790", "N18", "I20", "I252")) + ")"
RISK_COLS = [XL + I1, XL + I1 + 140, XL + I1 + 290, XL + I1 + 430]

left = [
    lambda f: f.cb("f_bf_consciousness", "意識障害", "意識障害（JCS・GCS", after=4)
               .tx("f_bf_consciousness_text", "意識障害（JCS・GCS）", 200).t("）"),
    lambda f: f.cb("f_bf_resp", "呼吸機能障害", "呼吸機能障害", after=0),
    lambda f: (f.gap(I1 - 16).t("－").gap(4).cb("f_bf_o2", "酸素療法", "酸素療法", after=0).paren("f_bf_o2_flow", "酸素療法（L/min）", 80, align="right"),
               f.t("L/min").gap(24).cb("f_bf_trach", "気切", "気切", after=24, initial_expression="%devices.exists(code = 'trach')"),
               f.cb("f_bf_ventilator", "人工呼吸器", "人工呼吸器", after=0)),
    lambda f: f.cb("f_bf_circ", "循環障害", "循環障害", after=0),
    lambda f: (f.gap(I1 - 16).t("－").gap(4).cb("f_bf_ef", "EF", "EF", after=0).paren("f_bf_ef_value", "EF（%）", 80, align="right"),
               f.t("%").gap(30).t("不整脈（").cb("f_bf_arrhythmia_yes", "不整脈：有", "有", after=8),
               f.cb("f_bf_arrhythmia_no", "不整脈：無", "無", after=0).t("）")),
    lambda f: f.cb("f_bf_risk", "危険因子", "危険因子", after=0, initial_expression=RISK_ANY),
]
for row in (RISKS[0:4], RISKS[4:8], RISKS[8:11]):
    def risk_row(f, row=row):
        for (code, name, expr), x in zip(row, RISK_COLS):
            f.at(x).cb(f"f_bf_risk_{code}", f"危険因子：{name}", name, after=0, initial_expression=expr)
    left.append(risk_row)
for code, name, expr in (("dysphagia", "摂食嚥下障害", ""), ("nutrition", "栄養障害", ""), ("excretion", "排泄機能障害", ""),
                         ("pressure_ulcer", "褥瘡", has_icd10("L89")), ("pain", "疼痛", ""), ("other", "その他", "")):
    def free_row(f, code=code, name=name, expr=expr):
        f.cb(f"f_bf_{code}", name, name, after=0, initial_expression=expr).at(XL + 150).paren(f"f_bf_{code}_text", f"{name}（内容）")
    left.append(free_row)


def free(code, name, expr=""):
    return lambda f: f.cb(f"f_bf_{code}", name, name, after=0, initial_expression=expr).at(XR + 150).paren(f"f_bf_{code}_text", f"{name}（内容）")


right = [
    free("rom", "関節可動域制限"), free("contracture", "拘縮・変形"), free("weakness", "筋力低下"),
    lambda f: choices(f.cb("f_bf_motor", "運動機能障害", "運動機能障害（", after=2), "f_bf_motor", "運動機能障害",
                      [("paralysis", "麻痺"), ("involuntary", "不随意運動"), ("ataxia", "運動失調"), ("parkinsonism", "パーキンソニズム")],
                      after=6).t("）"),
    free("tone", "筋緊張異常"),
    lambda f: choices(f.cb("f_bf_sensory", "感覚機能障害", "感覚機能障害（", after=2), "f_bf_sensory", "感覚機能障害",
                      [("hearing", "聴覚"), ("vision", "視覚"), ("superficial", "表在覚"), ("deep", "深部覚")]).t("）"),
    free("speech", "音声・発話障害"),
    lambda f: choices(f.cb("f_bf_cognitive", "高次脳機能障害", "高次脳機能障害（", after=2), "f_bf_cognitive", "高次脳機能障害",
                      [("memory", "記憶"), ("attention", "注意"), ("apraxia", "失行"), ("agnosia", "失認"), ("executive", "遂行")]).t("）"),
    free("psych", "精神行動障害"), free("orientation", "見当識障害"), free("memory", "記憶障害"),
    lambda f: choices(f.cb("f_bf_dev", "発達障害", "発達障害（", after=2), "f_bf_dev", "発達障害",
                      [("asd", "自閉スペクトラム症"), ("ld", "学習障害"), ("adhd", "注意欠陥多動性障害")], after=6),
    lambda f: f.at(XR + 120).cb("f_bf_dev_other", "発達障害：その他", "その他", after=0).t("（")
               .tx("f_bf_dev_other_text", "発達障害（その他）", None, end=2 * FS + 4).t("））"),
    lambda f: f.cb("f_bf_dementia", "認知症", "認知症", after=0, initial_expression=has_icd10("F00", "F01", "F02", "F03", "G30")),
]
rows = max(len(left), len(right))
for i in range(rows):
    if i < len(left):
        left[i](Row(s1, y + 2 + i * RH, XL, MID - 8))
    if i < len(right):
        right[i](Row(s1, y + 2 + i * RH, XR, R - 8))
s1.vline(MID, y, y + 4 + rows * RH, 1)
y += 4 + rows * RH

# ---- 基本動作 ----
y = heading(s1, y, "基本動作")
BL, BR = [("roll", "寝返り"), ("situp", "起き上がり"), ("standup", "立ち上がり")], [("sit", "座位保持"), ("stand", "立位保持")]
for i in range(3):
    for (items, x, right_edge) in ((BL, XL, MID - 8), (BR, XR, R - 8)):
        f = Row(s1, y + 2 + i * RH, x, right_edge)
        if i < len(items):
            code, name = items[i]
            f.cb(f"f_basic_{code}", name, name, after=0).at(x + 130).t("（")
            choices(f, f"f_basic_{code}", name, LEVELS, after=6).t("）")
        else:
            f.cb("f_basic_other", "基本動作：その他", "その他", after=0).at(x + 130).paren("f_basic_other_text", "基本動作（その他）")
y += 4 + 3 * RH

# ---- 日常生活活動 ----
s1.hline(L, R, y)
ADL_R = 770
s1.text(L, y + 5, "日常生活活動（動作）（実行状況）（※BIまたはFIMのいずれかを必ず記載すること。）", 12, align="center", w=ADL_R - L)
s1.text(ADL_R, y + 5, "使用用具及び介助内容等", 13, align="center", w=R - ADL_R)
y += 26
s1.hline(L, R, y, 1)
C1, C2, C3_, FIM_L, BI_L = L, L + 34, L + 120, 370, 570
HR = 24
s1.label(C1, y, FIM_L, y + HR * 2, "項目", 13)
s1.text(FIM_L, y + 4, "得点　開始時→現在", 13, align="center", w=ADL_R - FIM_L)
s1.hline(FIM_L, ADL_R, y + HR, 1)
s1.text(FIM_L, y + HR + 4, "FIM", 13, align="center", w=BI_L - FIM_L)
s1.text(BI_L, y + HR + 4, "BI", 13, align="center", w=ADL_R - BI_L)
s1.vline(BI_L, y + HR, y + HR * 2, 1)
y += HR * 2
s1.hline(C1, ADL_R, y, 1)
adl_top = y


def score_pair(sheet, prefix, label, x1, x2, y1, y2, options, kind):
    """開始時 → 現在 の 2 つの得点欄。options が None なら数字の入力欄。"""
    mid = (x1 + x2) // 2
    w = (x2 - x1 - 40) // 2
    cy = (y1 + y2) // 2
    sheet.text(mid - 7, cy - 10, "→", 14)
    for i, when in enumerate(("start", "now")):
        x = x1 + 8 if i == 0 else mid + 12
        common = dict(align="center")
        if options:
            sheet.field(f"{prefix}_{when}", "select", f"{label}（{kind}・{'開始時' if i == 0 else '現在'}）", x, cy - 11, w - 4, 22,
                        options=options, **common)
        else:
            sheet.field(f"{prefix}_{when}", "text", f"{label}（{kind}・{'開始時' if i == 0 else '現在'}）", x, cy - 11, w - 4, 22, **common)


BI10, BI5, BI15 = ["10", "5", "0"], ["5", "0"], ["15", "10", "5", "0"]
# (FIM の id, 項目名, 行数, BI の (id, 選択肢, 行数) または None)
MOTOR = [
    ("セルフ<br>ケア", [("eating", "食事", 1, ("eating", BI10, 1)), ("grooming", "整容", 1, ("grooming", BI5, 1)),
                       ("bathing", "清拭・入浴", 1, ("bathing", BI5, 1)), ("dress_upper", "更衣（上半身）", 1, ("dressing", BI10, 2)),
                       ("dress_lower", "更衣（下半身）", 1, None), ("toileting", "トイレ", 1, ("toileting", BI10, 1))]),
    ("排泄", [("bladder", "排尿コントロール", 1, ("bladder", BI10, 1)), ("bowel", "排便コントロール", 1, ("bowel", BI10, 1))]),
    ("移乗", [("transfer_bed", "ベッド、椅子、車椅子", 1, ("transfer", BI15, 3)), ("transfer_toilet", "トイレ", 1, None),
             ("transfer_tub", "浴槽・シャワー", 1, None)]),
    ("移動", [("walk", "歩行・車椅子", 2, ("mobility", BI15, 2)), ("stairs", "階段", 1, ("stairs", BI10, 1))]),
]
COGNITIVE = [
    ("コミュニ<br>ケーション", [("comprehension", "理解", 1), ("expression", "表出", 1)]),
    ("社会認識", [("social", "社会的交流", 1), ("problem", "問題解決", 1), ("memory", "記憶", 1)]),
]
ADL_RH = 32
section_top = y
for group, items in MOTOR:
    g_top = y
    for code, name, n, bi in items:
        h = n * ADL_RH
        if code == "walk":
            s1.text(C3_ + 6, y + 4, name, 13)
            f = Row(s1, y + ADL_RH - 2, C3_ + 6, FIM_L - 4, 12)
            f.t("杖・装具：").paren("f_adl_walk_aid", "歩行の杖・装具", None)
        else:
            s1.label(C3_, y, FIM_L, y + h, name, 13, align="left", pad=6)
        score_pair(s1, f"f_fim_{code}", name, FIM_L, BI_L, y, y + h, FIM, "FIM")
        if bi:
            bi_id, options, rows_ = bi
            score_pair(s1, f"f_bi_{bi_id}", name if rows_ == 1 else group.replace("<br>", "") if bi_id != "dressing" else "更衣",
                       BI_L, ADL_R, y, y + rows_ * ADL_RH, options, "BI")
            if y > adl_top:
                s1.hline(BI_L, ADL_R, y, 1)
        y += h
        s1.hline(C3_, BI_L, y, 1)
    s1.label(C2, g_top, C3_, y, group, 13)
    s1.hline(C2, ADL_R, y, 1)
s1.label(C1, section_top, C2, y, "運<br>動", 14)
s1.label(C2, y, FIM_L, y + ADL_RH, "小計（FIM 13-91、BI 0-100）", 12)
score_pair(s1, "f_fim_motor_total", "運動の小計", FIM_L, BI_L, y, y + ADL_RH, None, "FIM")
score_pair(s1, "f_bi_total", "BI の合計", BI_L, ADL_R, y, y + ADL_RH, None, "BI")
y += ADL_RH
s1.hline(C1, ADL_R, y, 1)
cog_top = y
for group, items in COGNITIVE:
    g_top = y
    for code, name, n in items:
        s1.label(C3_, y, FIM_L, y + ADL_RH, name, 13, align="left", pad=6)
        score_pair(s1, f"f_fim_{code}", name, FIM_L, BI_L, y, y + ADL_RH, FIM, "FIM")
        y += ADL_RH
        s1.hline(C3_, BI_L, y, 1)
    s1.label(C2, g_top, C3_, y, group, 12)
    s1.hline(C2, BI_L, y, 1)
s1.label(C2, y, FIM_L, y + ADL_RH, "小計（FIM 5-35）", 12)
score_pair(s1, "f_fim_cognitive_total", "認知の小計", FIM_L, BI_L, y, y + ADL_RH, None, "FIM")
y += ADL_RH
s1.label(C1, cog_top, C2, y, "認<br>知", 14)
s1.hline(C1, BI_L, y, 1)
s1.label(C1, y, FIM_L, y + ADL_RH, "合計（FIM 18-126）", 12)
score_pair(s1, "f_fim_total", "FIM の合計", FIM_L, BI_L, y, y + ADL_RH, None, "FIM")
y += ADL_RH
s1.vline(C2, adl_top, y - ADL_RH, 1)
s1.vline(C3_, adl_top, cog_top - ADL_RH, 1)
s1.vline(C3_, cog_top, y - ADL_RH * 2, 1)
s1.vline(FIM_L, adl_top - HR * 2, y, 1)
s1.vline(BI_L, adl_top, cog_top, 1)
s1.vline(ADL_R, adl_top - HR * 2 - 26, y, 1)
# 使用用具及び介助内容等(小計の行まで)と、前月と比較した当月の患者の状態
s1.field("f_adl_aids", "textarea", "使用用具及び介助内容等", ADL_R + 8, adl_top - HR * 2 + 6, R - ADL_R - 16, cog_top - ADL_RH - adl_top + HR * 2 - 12)
s1.hline(ADL_R, R, cog_top - ADL_RH, 1)
s1.text(ADL_R + 6, cog_top - ADL_RH + 6, "前月と比較した当月の患者の状態", 13)
s1.text(ADL_R + 6, cog_top - ADL_RH + 24, "（※標準算定日数を超える場合は必ず記載すること）", 11)
s1.field("f_adl_change", "textarea", "前月と比較した当月の患者の状態", ADL_R + 8, cog_top - ADL_RH + 44, R - ADL_R - 16, y - cog_top + ADL_RH - 52)
s1.rect(L, top, R, y)
assert y <= H - 40, f"1 ページ目がはみ出す: {y}"


# ================= 2 ページ目 =================
s2 = Sheet(field_pt=9, page=2)
s2.text(L, 30, "（別紙様式21）　リハビリテーション実施計画書（２枚目）", 13)
f = Row(s2, 24, 760, R)
f.t("患者氏名").gap(10).tx("f_pt_name2", "患者氏名（２枚目）", None, initial_expression=KANJI_NAME)
s2.hline(760 + tw("患者氏名", FS) + 10, R, 52, 1)
y = top = 70
s2.hline(L, R, y)
s2.text(L, y + 5, "栄養（※回復期リハビリテーション病棟入院料１又は特定機能病院リハビリテーション病棟入院料を算定する場合は必ず記入すること。）", 12,
        align="center", w=R - L)
y += 26
s2.hline(L, R, y, 1)
X = L + 8
NR = 30
lines = []
lines.append(lambda f: (f.t("基礎情報").gap(16),
                        f.cb("f_nu_height", "身長", "身長（＊１）：", after=0, initial_expression="%bodyHeight.exists()")
                         .paren("f_nu_height_value", "身長（cm）", 90, align="right", initial_expression="%bodyHeight").t("cm").gap(16),
                        f.cb("f_nu_weight", "体重", "体重：", after=0, initial_expression="%bodyWeight.exists()")
                         .paren("f_nu_weight_value", "体重（kg）", 90, align="right", initial_expression="%bodyWeight").t("kg").gap(16),
                        f.cb("f_nu_bmi", "BMI", "BMI（＊１）：", after=0, initial_expression="%bmi.exists()")
                         .paren("f_nu_bmi_value", "BMI", 80, align="right", initial_expression="%bmi").t("kg/㎡").gap(14),
                        f.t("＊１：身長測定が困難な場合は省略可", size=11)))
lines.append(lambda f: (f.t("栄養補給方法（複数選択可）").gap(12),
                        f.cb("f_nu_oral", "栄養補給：経口", "経口（", after=0, initial_expression="%mealDiet.where($this != '').exists()"),
                        f.cb("f_nu_oral_meal", "経口：食事", "食事", after=6, initial_expression="%mealDiet.where($this != '').exists()"),
                        f.cb("f_nu_oral_supplement", "経口：補助食品", "補助食品", after=0).t("），"),
                        f.cb("f_nu_tube", "栄養補給：経管", "経管（", after=0, initial_expression="%devices.exists(code = 'ngt' or code = 'peg')"),
                        f.cb("f_nu_tube_ngt", "経管：経鼻胃管", "経鼻胃管", after=6, initial_expression="%devices.exists(code = 'ngt')"),
                        f.cb("f_nu_tube_peg", "経管：胃瘻", "胃瘻", after=6, initial_expression="%devices.exists(code = 'peg')"),
                        f.cb("f_nu_tube_other", "経管：その他", "その他", after=0).t("），"),
                        f.cb("f_nu_iv", "栄養補給：静脈", "静脈（", after=0),
                        f.cb("f_nu_iv_peripheral", "静脈：末梢", "末梢", after=6),
                        f.cb("f_nu_iv_central", "静脈：中心", "中心", after=0).t("）")))
lines.append(lambda f: (f.t("嚥下調整食の必要性：（").cb("f_nu_dys_no", "嚥下調整食：無", "無", after=12),
                        f.cb("f_nu_dys_yes", "嚥下調整食：有", "有：（学会分類コード", after=0)
                         .tx("f_nu_dys_code", "嚥下調整食：学会分類コード", 220, align="center", h=RH - 3).t("））")))
lines.append(lambda f: (f.t("栄養状態の評価：").gap(16).t("①　GLIM基準による評価（成人のみ）：判定").gap(8),
                        f.cb("f_nu_glim_normal", "GLIM：低栄養非該当", "低栄養非該当", after=12, initial_expression=answer_is("glim_result", "該当なし")),
                        f.cb("f_nu_glim_low", "GLIM：低栄養", "低栄養（", after=0, initial_expression=answer_is("glim_result", "低栄養")),
                        f.cb("f_nu_glim_moderate", "GLIM：中等度低栄養", "中等度低栄養、", after=0, initial_expression=answer_is("glim_severity", "1")),
                        f.cb("f_nu_glim_severe", "GLIM：重度低栄養", "重度低栄養", after=0, initial_expression=answer_is("glim_severity", "2")).t("）")))
lines.append(lambda f: (f.gap(150).t("該当項目　表現型（"),
                        f.cb("f_nu_glim_weight_loss", "GLIM 表現型：体重減少", "体重減少", after=6, initial_expression=answer_is("glim_weight_loss", "1")),
                        f.cb("f_nu_glim_low_bmi", "GLIM 表現型：低BMI", "低BMI", after=6, initial_expression=answer_is("glim_low_bmi", "1")),
                        f.cb("f_nu_glim_muscle", "GLIM 表現型：筋肉量減少", "筋肉量減少", after=0, initial_expression=answer_is("glim_muscle", "1")).t("）").gap(8),
                        f.t("病因（"),
                        f.cb("f_nu_glim_intake", "GLIM 病因：食事摂取量減少/消化吸収能低下", "食事摂取量減少/消化吸収能低下", after=6,
                             initial_expression=answer_is("glim_intake", "1")),
                        f.cb("f_nu_glim_inflammation", "GLIM 病因：疾病負荷/炎症", "疾病負荷/炎症", after=0,
                             initial_expression=answer_is("glim_inflammation", "1")).t("）")))
lines.append(lambda f: (f.gap(124).t("②　GLIM基準以外の評価：").gap(8),
                        f.cb("f_nu_other_ok", "GLIM 以外の評価：問題なし", "問題なし", after=12),
                        f.cb("f_nu_other_over", "GLIM 以外の評価：過栄養", "過栄養", after=12),
                        f.cb("f_nu_other_other", "GLIM 以外の評価：その他", "その他", after=0).paren("f_nu_other_text", "GLIM 以外の評価（その他）", 420)))
lines.append(lambda f: f.t("【上記で①「低栄養非該当」かつ②「問題なし」以外に該当した場合に記載】"))
lines.append(lambda f: (f.t("必要栄養量").at(X + 470).t("熱量：").paren("f_nu_need_energy", "必要栄養量：熱量（kcal）", 120, align="right",
                                                                       initial_expression=answer("energy")),
                        f.t("kcal").gap(40).t("たんぱく質量").paren("f_nu_need_protein", "必要栄養量：たんぱく質量（g）", 100, align="right",
                                                                    initial_expression=answer("protein")).t("g")))
lines.append(lambda f: (f.t("総摂取栄養量（経口・経腸・経静脈栄養の合計（＊２））").at(X + 470).t("熱量：")
                         .paren("f_nu_intake_energy", "総摂取栄養量：熱量（kcal）", 120, align="right"),
                        f.t("kcal").gap(40).t("たんぱく質量").paren("f_nu_intake_protein", "総摂取栄養量：たんぱく質量（g）", 100, align="right").t("g")))
lines.append(lambda f: f.at(X + 600).t("＊２：入院直後等で不明な場合は総提供栄養量でも可", size=11))
for i, line in enumerate(lines):
    line(Row(s2, y + 2 + i * NR, X))
y += 4 + len(lines) * NR

# ---- 口腔 ----
s2.hline(L, R, y)
s2.text(L, y + 5, "口腔（※回復期リハビリテーション病棟入院料１及び２又は特定機能病院リハビリテーション病棟入院料を算定する場合は必ず記入すること。）", 12,
        align="center", w=R - L)
y += 26
s2.hline(L, R, y, 1)
X2 = L + 460


def yes_no(f, id, label, yes="あり", no="なし"):
    f.t(f"{label}：").cb(f"{id}_yes", f"{label}：{yes}", yes, after=6)
    return f.cb(f"{id}_no", f"{label}：{no}", no, after=0)


f = Row(s2, y + 2, X)
yes_no(f, "f_oral_denture", "義歯の使用").at(X2)
yes_no(f, "f_oral_gum", "歯肉の腫れ、出血")
f = Row(s2, y + 2 + NR, X)
yes_no(f, "f_oral_plaque", "歯の汚れ").at(X2)
f.t("左右両方の奥歯でしっかりかみしめられる：").cb("f_oral_bite_no", "奥歯でかみしめられる：できない", "できない", after=6)
f.cb("f_oral_bite_yes", "奥歯でかみしめられる：できる", "できる", after=0)
f = Row(s2, y + 2 + NR * 2, X)
f.t("その他").paren("f_oral_other", "口腔（その他）")
y += 4 + NR * 3

# ---- 社会保障サービス ----
y = heading(s2, y, "社会保障サービスの申請状況（※該当する場合は記載すること。）", 12)
SC = [L, 540, 700, 850, 1020, R]
f = Row(s2, y + 2, X)
f.cb("f_ss_care", "要介護状態区分等", "要介護状態区分等", after=16).cb("f_ss_unapplied", "申請が必要な可能性があり未申請", "申請が必要な可能性があり未申請", after=0)
f = Row(s2, y + 2 + NR, X + 16)
f.cb("f_ss_applying", "要介護：申請中", "申請中", after=12).cb("f_ss_unknown", "要介護：不明", "不明", after=24)
f.t("要支援状態区分（")
choices(f, "f_ss_support", "要支援状態区分", [("1", "1"), ("2", "2")]).t("）")
f = Row(s2, y + 2 + NR * 2, X + 40)
f.t("要介護状態区分（")
choices(f, "f_ss_care_level", "要介護状態区分", [(str(n), str(n)) for n in range(1, 6)]).t("）")
f = Row(s2, y + 2, SC[1] + 8, SC[2] - 4)
f.cb("f_ss_physical", "身体障害者手帳", "身体障害者手帳", after=0)
f = Row(s2, y + 2 + NR * 2, SC[1] + 8, SC[2] - 4)
f.tx("f_ss_physical_type", "身体障害者手帳（種）", 50, align="center").t("種").gap(8).tx("f_ss_physical_grade", "身体障害者手帳（級）", 50, align="center").t("級")
f = Row(s2, y + 2, SC[2] + 8, SC[3] - 4)
f.cb("f_ss_mental", "精神障害者保健福祉手帳", "精神障害者", after=0)
s2.text(SC[2] + 32, y + 2 + NR + 6, "保健福祉手帳", FS)
f = Row(s2, y + 2 + NR * 2, SC[2] + 50, SC[3] - 4)
f.tx("f_ss_mental_grade", "精神障害者保健福祉手帳（級）", 50, align="center").t("級")
f = Row(s2, y + 2, SC[3] + 8, SC[4] - 4)
f.cb("f_ss_rehab_card", "療育手帳・愛護手帳", "療育手帳・愛護手帳", after=0)
f = Row(s2, y + 2 + NR * 2, SC[3] + 8, SC[4] - 4)
f.t("障害程度").tx("f_ss_rehab_card_level", "療育手帳・愛護手帳（障害程度）", None, align="center")
f = Row(s2, y + 2, SC[4] + 8, SC[5] - 4)
f.cb("f_ss_other", "社会保障：その他（難病等）", "その他（難病等）", after=0)
f = Row(s2, y + 2 + NR * 2, SC[4] + 8, SC[5] - 4)
f.paren("f_ss_other_text", "社会保障：その他（難病等）の内容")
for x in SC[1:-1]:
    s2.vline(x, y, y + 4 + NR * 3, 1)
y += 4 + NR * 3

# ---- 目標・治療方針 ----
s2.hline(L, R, y)
GM = 610
s2.text(L + 6, y + 6, "目標（今後１ヶ月以内）", 13)
s2.text(GM + 6, y + 6, "目標（当院退院時又は終了時）", 13)
s2.text(GM + 6 + tw("目標（当院退院時又は終了時）", 13), y + 8, "※左欄と一致する場合は省略可。", 11)
s2.text(GM + 6, y + 26, "終了時期の目安が分かれば記載すること。", 11)
s2.field("f_goal_month", "textarea", "目標（今後１ヶ月以内）", L + 6, y + 30, GM - L - 12, 330)
s2.field("f_goal_discharge", "textarea", "目標（当院退院時又は終了時）", GM + 6, y + 44, R - GM - 12, 226)
f = Row(s2, y + 276, GM + 10)
f.cb("f_goal_period", "予定入院期間（自院）", "予定入院期間（自院）", after=0).paren("f_goal_period_text", "予定入院期間（自院）の内容")
f = Row(s2, y + 276 + NR, GM + 10)
f.cb("f_goal_dest", "退院先", "退院先", after=0).paren("f_goal_dest_text", "退院先の内容")
f = Row(s2, y + 276 + NR * 2, GM + 10)
f.cb("f_goal_longterm", "長期的・継続的にケアが必要", "長期的・継続的にケアが必要", after=0)
s2.vline(GM, y, y + 366, 1)
y += 366
s2.hline(L, R, y)
s2.text(L + 6, y + 6, "治療方針（リハビリテーション実施方針）", 13)
s2.text(GM + 6, y + 6, "治療内容（リハビリテーション実施内容）", 13)
s2.field("f_policy", "textarea", "治療方針（リハビリテーション実施方針）", L + 6, y + 30, GM - L - 12, 280)
for i, (code, name) in enumerate((("pt", "理学療法"), ("ot", "作業療法"), ("st", "言語聴覚療法"))):
    f = Row(s2, y + 30 + i * NR, GM + 10)
    f.cb(f"f_therapy_{code}", f"治療内容：{name}", name, after=0, initial_expression=f"%rehabOrder.therapies.exists($this = '{code}')")
s2.field("f_therapy_detail", "textarea", "治療内容（リハビリテーション実施内容）", GM + 6, y + 30 + NR * 3 + 4, R - GM - 12, 280 - NR * 3 - 4)
s2.vline(GM, y, y + 316, 1)
y += 316
s2.rect(L, top, R, y)

# ---- 作成医療機関及び担当者 ----
y += 12
s2.text(L, y, "作成医療機関及び担当者（いずれも記名で差し支えない。医師以外の職種については、リハビリテーション総合計画評価料に係る", 12)
s2.text(L, y + 18, "リハビリテーション総合実施計画書を作成する場合、作成に関わったものについて記名すること。）", 12)
y += 48


def signer(x1, x2, y, id, label, expr=""):
    s2.text(x1, y, label, 13)
    s2.field(id, "text", label, x1, y + 20, x2 - x1, 30, 10, initial_expression=expr)
    s2.hline(x1, x2, y + 52, 1)


signer(L + 20, 760, y, "f_sign_facility", "医療機関名称（連絡先等）", "%facilityName + '（' + %facilityPhone + '）'")
signer(790, 970, y, "f_sign_rehab_doctor", "リハビリテーション科医")
signer(1000, R, y, "f_sign_attending", "主治医", "%attending.where($this != '').combine(%authorName).first()")
y += 72
W6 = (R - L - 20) // 6
for i, (code, name) in enumerate((("pt", "理学療法士"), ("ot", "作業療法士"), ("st", "言語聴覚士"), ("nurse", "看護師"),
                                  ("msw", "社会福祉士"), ("dietitian", "管理栄養士"))):
    signer(L + 20 + i * W6, L + 20 + (i + 1) * W6 - 20, y, f"f_sign_{code}", name)
y += 80
f = Row(s2, y, 700)
f.t("説明日").gap(10).tx("f_explained_date", "説明日", 200, type="date", align="center").gap(30).t("説明者").gap(10)
f.tx("f_explainer", "説明者", None)
s2.hline(700 + tw("説明日", FS) + 10, 700 + tw("説明日", FS) + 210, y + RH, 1)
s2.hline(700 + tw("説明日", FS) + 240 + tw("説明者", FS) + 10, R, y + RH, 1)
y += RH + 10
assert y <= H - 40, f"2 ページ目がはみ出す: {y}"

write_export([s1, s2], "rehab-plan-form-01", "リハビリテーション実施計画書", CATEGORY, sys.argv[1] if len(sys.argv) > 1 else None)

# 歯科疾患在宅療養管理料に係る管理計画書(歯科の別紙様式 3)の様式テンプレートのエクスポートファイルを生成する。
# 項目立ては令和 8 年度改定の様式(歯科)に合わせる(A4 縦 1 ページ)。番号付きの選択肢と□は□のチェックにし、
# 口腔内の状態の右欄の口腔の図は、口腔診査情報の歯式図(画像項目)と特記事項の欄に置き換える。
# 使い方: python3 gen_dental_home_care_plan_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
import sys
import form_sheet
from form_sheet import KANJI_NAME, H, Sheet, tw, write_export

L, R = 80, 1160
FS = 15
CATEGORY = {"code": "20f88598-bea0-4280-8e85-24c639035e57", "name": "計画書"}
NUM_R, LABEL_R = 115, 370          # 番号の列・項目名の列の右端
UPPER = "(tooth.startsWith('右上') or tooth.startsWith('左上'))"
LOWER = "(tooth.startsWith('右下') or tooth.startsWith('左下'))"
DENTURE = "(basic = '57' or basic = '58' or basic = '59')"
PRESENT = "basic < '50'"


def Row(s, y, x, right, rh, size=FS):
    return form_sheet.Row(s, y, x, right, size, rh)


def opts(f, prefix, label, items, after=22):
    """番号付きの選択肢。items は (code, 表示, 初期値式)。"""
    for i, (code, name, *expr) in enumerate(items):
        f.cb(f"{prefix}_{code}", f"{label}：{name}", f"{i + 1}．{name}", after=after,
             initial_expression=expr[0] if expr else "")
    return f


def section(s, y, title):
    s.text(L, y, title, 16)
    return y + 28


def numbered(s, top, rows, content_l=LABEL_R, content_r=R):
    """番号・項目名・内容の表。rows は (項目名, 高さ, 内容を描く関数)。"""
    y = top
    for i, (label, h, draw) in enumerate(rows):
        s.text(L, y + h // 2 - 10, str(i + 1), FS, align="center", w=NUM_R - L)
        s.label(NUM_R, y, content_l, y + h, label, FS)
        draw(y, h)
        y += h
        if i < len(rows) - 1:
            s.hline(L, content_r, y, 1)
    s.rect(L, top, content_r, y, 1)
    s.vline(NUM_R, top, y, 1)
    s.vline(content_l, top, y, 1)
    return y


s = Sheet(field_pt=10)
s.text(L, 40, "別紙様式３", 16, bold=True)
s.text(0, 70, "歯科疾患在宅療養管理料に係る管理計画書", 24, align="center", w=1240)
s.field("f_written_date", "date", "作成日", R - 320, 114, 320, 32, align="right", initial_expression="%today")

# ---- 患者 ----
y = top = 156
SEX_L, BIRTH_L, BIRTH = 700, 790, 890
s.rect(L, y, R, y + 70, 1)
s.label(L, y, L + 80, y + 70, "患者氏名", FS)
s.text(L + 92, y + 4, "（ふりがな）", 11)
s.field("f_pt_kana", "text", "ふりがな", L + 170, y + 2, SEX_L - L - 180, 22, 8,
        initial_expression="%patient.name.where(extension.where(value = 'SYL').exists()).select(family + ' ' + given.first()).first()")
s.hline(L + 86, SEX_L - 6, y + 26, 1, dashed=True)
s.field("f_pt_name", "text", "患者氏名", L + 92, y + 30, SEX_L - L - 104, 34, 12, initial_expression=KANJI_NAME)
for x in (L + 80, SEX_L, BIRTH_L, BIRTH):
    s.vline(x, y, y + 70, 1)
f = Row(s, y + 8, SEX_L + 10, BIRTH_L, 26)
f.cb("f_pt_male", "性別：男", "男", after=0, initial_expression="%gender = '男性'")
f = Row(s, y + 38, SEX_L + 10, BIRTH_L, 26)
f.cb("f_pt_female", "性別：女", "女", after=0, initial_expression="%gender = '女性'")
s.label(BIRTH_L, y, BIRTH, y + 70, "生年月日", FS)
s.field("f_pt_birth", "date", "生年月日", BIRTH + 8, y + 6, R - BIRTH - 16, 30, align="right", initial_expression="%patient.birthDate")
f = Row(s, y + 38, R - 170, R - 8, 28)
f.t("（").tx("f_pt_age", "年齢", 100, align="right", initial_expression="%age").t("歳）")
y += 90

# ---- 全身の状態 ----
y = section(s, y, "【全身の状態】")
RH = 34


def yes_no_text(prefix, label, caption, none_expr, yes_expr, text_expr):
    def draw(y, h):
        f = Row(s, y, LABEL_R + 20, R - 10, h)
        opts(f, prefix, label, [("no", "なし", none_expr), ("yes", "あり", yes_expr)], after=24)
        f.t(f"（{caption}：").tx(f"{prefix}_text", f"{label}（{caption}）", None, end=FS + 2, initial_expression=text_expr).t("）")
    return draw


y = numbered(s, y, [
    ("基 礎 疾 患", RH, yes_no_text("f_body_disease", "基礎疾患", "疾患名", "%conditions = ''", "%conditions != ''",
                                     "%conditions")),
    ("服　　薬", RH, yes_no_text("f_body_medication", "服薬", "薬剤名", "%activeMedications = ''", "%activeMedications != ''",
                                "%activeMedications.replace('\\n', '、')")),
    ("肺 炎 の 既 往", RH, lambda y, h: opts(Row(s, y, LABEL_R + 20, R - 10, h), "f_body_pneumonia", "肺炎の既往",
                                         [("no", "なし"), ("yes", "あり", "%pastHistory.contains('肺炎') or %conditions.contains('肺炎')"),
                                          ("repeat", "繰り返しあり")], after=40)),
    ("低栄養リスク<br>（体重の変化等）", 44, lambda y, h: opts(Row(s, y, LABEL_R + 20, R - 10, h), "f_body_malnutrition", "低栄養リスク",
                                                     [("no", "なし"), ("yes", "あり"), ("unknown", "不明")], after=40)),
])
y += 14

# ---- 口腔内の状態 ----
y = section(s, y, "【口腔内の状態】")
IMG_L = 860
oral_top = y


def three(prefix, label, items, after=26):
    return lambda y, h: opts(Row(s, y, LABEL_R + 14, IMG_L - 6, h), prefix, label, items, after=after)


def urgent(prefix, label, yes_expr="", no_expr=""):
    def draw(y, h):
        f = Row(s, y, LABEL_R + 14, IMG_L - 6, h)
        opts(f, prefix, label, [("no", "なし", no_expr), ("yes", "あり", yes_expr)], after=20)
        f.gap(10).t("治療の緊急性", size=13).gap(6)
        f.cb(f"{prefix}_urgent_no", f"{label}：治療の緊急性なし", "なし", after=8)
        f.cb(f"{prefix}_urgent_yes", f"{label}：治療の緊急性あり", "あり", after=0)
    return draw


def denture(y, h):
    half = h // 2
    for i, (jaw, cond) in enumerate((("上", UPPER), ("下", LOWER))):
        yy = y + i * half
        has_denture = f"%oralTeeth.exists({cond} and {DENTURE})"
        has_present = f"%oralTeeth.exists({cond} and {PRESENT})"
        f = Row(s, yy + 2, LABEL_R + 10, IMG_L - 6, 28)
        f.t(f"{jaw}　顎").gap(12)
        opts(f, f"f_denture_{'upper' if jaw == '上' else 'lower'}", f"義歯（{jaw}顎）",
             [("full", "総義歯", f"{has_denture} and {has_present}.not()"),
              ("partial", "部分床義歯", f"{has_denture} and {has_present}"),
              ("none", "義歯なし", f"%oralTeeth.exists() and {has_denture}.not()")], after=14)
        f = Row(s, yy + 30, LABEL_R + 40, IMG_L - 6, 24, 13)
        f.t("義歯製作・修理・調整等の必要性").gap(10)
        key = "upper" if jaw == "上" else "lower"
        f.cb(f"f_denture_{key}_need_no", f"義歯製作等の必要性（{jaw}顎）：なし", "なし", after=16)
        f.cb(f"f_denture_{key}_need_yes", f"義歯製作等の必要性（{jaw}顎）：あり", "あり", after=0)
        if i == 0:
            s.hline(LABEL_R, IMG_L, y + half, 1)


def occlusion(y, h):
    f = Row(s, y, LABEL_R + 14, IMG_L - 6, h)
    f.cb("f_occlusion_yes", "咬合接触：あり", "1．あり（", after=0).cb("f_occlusion_one", "咬合接触：片側", "片側", after=4).t("・")
    f.cb("f_occlusion_both", "咬合接触：両側", "両側", after=0).t("）").gap(26)
    f.cb("f_occlusion_no", "咬合接触：なし", "2．なし", after=0)


y = numbered(s, y, [
    ("口腔衛生の状況", RH, three("f_hygiene", "口腔衛生の状況", [("good", "良好"), ("poor", "不良"), ("very_poor", "著しく不良")])),
    ("口 腔 乾 燥", RH, three("f_dry", "口腔乾燥", [("no", "なし"), ("mild", "軽度"), ("severe", "重度")])),
    ("う　蝕（むし歯）", RH, urgent("f_caries", "う蝕", "%oralCariesTeeth.exists($this > 0)", "%oralCariesTeeth.exists($this = 0)")),
    ("歯 周 疾 患", RH, urgent("f_perio", "歯周疾患")),
    ("口腔軟組織疾患", RH, urgent("f_soft_tissue", "口腔軟組織疾患")),
    ("義歯（入れ歯）の使用状況", 112, denture),
    ("咬合接触（臼歯部）<br><span style='font-size:11px'>（義歯での咬合を含む）</span>", 44, occlusion),
], content_r=IMG_L)
s.rect(IMG_L, oral_top, R, y, 1)
s.text(IMG_L, oral_top + 6, "特記事項があれば記載", 13, align="center", w=R - IMG_L)
s.field("f_oral_note", "textarea", "口腔内の状態（特記事項）", IMG_L + 8, oral_top + 28, R - IMG_L - 16, 70,
        initial_expression="%oralExamNote")
s.field("f_oral_chart", "image", "口腔内の状態（歯式図）", IMG_L + 8, oral_top + 104, R - IMG_L - 16, y - oral_top - 112,
        initial_expression="%oralExamChart")
y += 14

# ---- 口腔機能等 ----
y = section(s, y, "【口腔機能等】")
SUB_R = 600
SR = 28


def sub_rows(rows):
    """項目の中の小項目(小項目名・選択肢)。rows は (小項目名, 行数, 選択肢を描く関数)。"""
    def draw(y, h):
        yy = y
        for i, (name, n, fn) in enumerate(rows):
            hh = n * SR
            if name:
                s.label(LABEL_R, yy, SUB_R, yy + hh, name, FS, align="left", pad=8)
            fn(yy, hh)
            yy += hh
            if i < len(rows) - 1:
                s.hline(LABEL_R, R, yy, 1, dashed=True)
        if any(name for name, _, _ in rows):
            s.vline(SUB_R, y, y + h, 1)
    return draw


def choice_row(prefix, label, items, x=SUB_R + 10, after=40):
    return lambda y, h: opts(Row(s, y, x, R - 8, min(h, SR)), prefix, label, items, after=after)


def two_lines(prefix, label, first, second, x=SUB_R + 10, after=40):
    """選択肢を 2 行に分ける。second の番号は first の続き。"""
    def fn(y, h):
        f = Row(s, y, x, R - 8, SR)
        opts(f, prefix, label, first, after=after)
        f = Row(s, y + SR, x, R - 8, SR)
        for i, (code, name, *expr) in enumerate(second):
            f.cb(f"{prefix}_{code}", f"{label}：{name}", f"{len(first) + i + 1}．{name}", after=after)
    return fn


GOOD3 = [("good", "良好"), ("fair", "やや不良"), ("poor", "不良")]
y = numbered(s, y, [
    ("口腔咽頭機能", SR * 4, sub_rows([
        ("舌の運動", 1, choice_row("f_fn_tongue", "舌の運動", GOOD3)),
        ("頬、口唇の動き", 1, choice_row("f_fn_lips", "頬、口唇の動き", GOOD3)),
        ("開口量", 1, choice_row("f_fn_mouth_open", "開口量", [("3", "３横指"), ("2", "２横指"), ("1", "１横指以下")])),
        ("軟口蓋の動き<span style='font-size:11px'>（/ア/発声時）</span>", 1, choice_row("f_fn_soft_palate", "軟口蓋の動き", GOOD3)),
    ])),
    ("咀嚼運動", SR * 2, sub_rows([
        ("", 2, two_lines("f_fn_chewing", "咀嚼運動", [("normal", "通常の咀嚼が可能"), ("jaw_tongue", "下顎および舌の上下運動")],
                          [("jaw", "下顎の上下運動のみ"), ("little", "ほとんど下顎の動きがない")], x=LABEL_R + 14, after=30)),
    ])),
    ("構音機能", SR, sub_rows([("発音の状況", 1, choice_row("f_fn_speech", "発音の状況",
                                                          [("clear", "明瞭"), ("partly", "不明瞭な音あり"), ("unclear", "不明瞭")]))])),
    ("頸部可動性", SR, sub_rows([("頸部可動域", 1, choice_row("f_fn_neck", "頸部可動域",
                                                          [("free", "制限なし"), ("little", "少し動く"), ("none", "不動")]))])),
    ("食事摂取状況", SR * 7, sub_rows([
        ("座位保持", 1, choice_row("f_eat_sitting", "座位保持", GOOD3)),
        ("むせ", 1, choice_row("f_eat_choke", "むせ", [("no", "なし"), ("sometimes", "液体で時々あり"), ("often", "頻繁にあり")], after=24)),
        ("経管栄養", 2, lambda y, h: (
            opts(Row(s, y, SUB_R + 10, R - 8, SR), "f_eat_tube", "経管栄養",
                 [("no", "なし"), ("yes", "あり", "%devices.exists(code = 'ngt' or code = 'peg')")], after=8)
            .t("（").cb("f_eat_tube_peg", "経管栄養：胃ろう", "a)胃ろう", after=8, initial_expression="%devices.exists(code = 'peg')")
            .cb("f_eat_tube_ngt", "経管栄養：経鼻", "b)経鼻", after=0, initial_expression="%devices.exists(code = 'ngt')").t("）").gap(16)
            .cb("f_eat_tube_other", "経管栄養：その他", "3．その他", after=0),
            Row(s, y + SR, SUB_R + 120, R - 8, SR, 14).t("→").gap(8)
            .cb("f_eat_tube_partial", "経管栄養：一部経口摂取あり", "1)一部経口摂取あり", after=20)
            .cb("f_eat_tube_none", "経管栄養：経口摂取なし", "2)経口摂取なし", after=0))),
        ("水分", 1, choice_row("f_eat_water", "水分", [("plain", "トロミなし"), ("thick", "トロミあり"), ("nil", "禁")])),
        ("食形態", 2, lambda y, h: (
            opts(Row(s, y, SUB_R + 10, R - 8, SR, 14), "f_eat_form", "食形態",
                 [("normal", "常食"), ("bite", "常食（一口大）"), ("soft", "軟菜食（ソフト食）"), ("minced", "刻み食")], after=12),
            Row(s, y + SR, SUB_R + 10, R - 8, SR, 14)
            .cb("f_eat_form_dysphagia", "食形態：嚥下調整食", "5．嚥下調整食", after=0).t("（具体的に", size=12)
            .tx("f_eat_form_dysphagia_text", "嚥下調整食の内容", 170).t("）").gap(8)
            .cb("f_eat_form_other", "食形態：その他", "6．その他", after=0)
            .paren("f_eat_form_other_text", "食形態（その他）"))),
    ])),
])
y += 14

# ---- 口腔清掃状況等 ----
y = section(s, y, "【口腔清掃状況等】")
GARGLE = [("possible", "可能"), ("hard", "困難"), ("choke", "不可能→むせ")]
GARGLE2 = [("swallow", "飲んでしまう"), ("spill", "口から出る")]
y = numbered(s, y, [
    ("口腔清掃の状況", SR + 4, sub_rows([("", 1, choice_row("f_clean_self", "口腔清掃の状況",
                                                        [("indep", "自立"), ("partial", "一部介助"), ("full", "全介助")], x=LABEL_R + 14, after=80))])),
    ("うがいの状況", SR * 4, sub_rows([
        ("口腔内での水分の保持", 2, two_lines("f_clean_hold", "口腔内での水分の保持", GARGLE, GARGLE2)),
        ("含嗽（ブクブクうがい）", 2, two_lines("f_clean_gargle", "含嗽", GARGLE, GARGLE2)),
    ])),
])
y += 14

# ---- 管理方針等 ----
y = section(s, y, "【管理方針等】")
bottom = H - 50
s.rect(L, y, R, bottom, 1)
s.field("f_policy", "textarea", "管理方針等", L + 8, y + 6, R - L - 16, bottom - y - 12)
assert bottom - y >= 90, f"管理方針等の欄が狭い: {bottom - y}"

write_export(s, "dental-home-care-plan-form-01", "歯科疾患在宅療養管理料に係る管理計画書", CATEGORY,
             sys.argv[1] if len(sys.argv) > 1 else None)

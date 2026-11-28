# 歯科衛生実地指導・口腔機能実地指導の提供文書の様式テンプレートのエクスポートファイルを生成する(A4 縦 1 ページ)。
# 公的な様式は無いので、通知の記載事項(指導等の内容、口腔衛生状態(う蝕又は歯周病の患者はプラークの付着状況を含む)、
# 指導の実施時刻(開始時刻と終了時刻)、保険医療機関名、主治の歯科医師の氏名、指導を行った歯科衛生士の氏名)を骨組みにする。
# 口腔機能実地指導の文書は歯科衛生実地指導の文書に併せて書いてよいので、1 枚に両方の欄を置き、区分のチェックで分ける。
# 使い方: python3 gen_dental_hygiene_guidance_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
import sys
import form_sheet
from form_sheet import KANJI_NAME, H, Sheet, write_export

L, R = 80, 1160
FS = 15
RH = 32
CATEGORY = {"code": "20f88598-bea0-4280-8e85-24c639035e57", "name": "計画書"}


def Row(s, y, x, right=R - 8, size=FS, rh=RH):
    return form_sheet.Row(s, y, x, right, size, rh)


def section(s, y, title):
    s.hline(L, R, y)
    s.text(L + 8, y + 5, title, 15, bold=True)
    s.hline(L, R, y + 30, 1)
    return y + 30


def opts(f, prefix, label, items, after=18):
    for code, name, *expr in items:
        f.cb(f"{prefix}_{code}", f"{label}：{name}", name, after=after, initial_expression=expr[0] if expr else "")
    return f


def grid(s, y, x0, cols, prefix, label, items, col_w):
    for i, (code, name) in enumerate(items):
        Row(s, y + (i // cols) * RH, x0 + (i % cols) * col_w).cb(f"{prefix}_{code}", f"{label}：{name}", name, after=0)
    return y + ((len(items) + cols - 1) // cols) * RH


s = Sheet(field_pt=10)
s.text(0, 44, "歯科衛生実地指導・口腔機能実地指導の指導内容", 26, align="center", w=1240)

# ---- 患者・指導日 ----
y = 110
f = Row(s, y, L, R, rh=40)
f.tx("f_pt_name", "患者氏名", 440, h=34, font_size=12, initial_expression=KANJI_NAME).t("様")
s.hline(L, L + 440, y + 40, 1)
s.field("f_guide_date", "date", "指導日", R - 320, y + 4, 320, 32, align="right", initial_expression="%today")
y += 58

top = y
f = Row(s, y + 2, L + 12)
f.t("区分").at(L + 150)
f.cb("f_kind_hygiene", "区分：歯科衛生実地指導", "歯科衛生実地指導", after=30)
f.cb("f_kind_function", "区分：口腔機能実地指導", "口腔機能実地指導（", after=0)
f.cb("f_kind_function_child", "口腔機能実地指導：口腔機能発達不全症", "口腔機能発達不全症", after=6).t("・")
f.cb("f_kind_function_elder", "口腔機能実地指導：口腔機能低下症", "口腔機能低下症", after=0).t("）")
f = Row(s, y + 2 + RH, L + 12)
f.t("実施時刻").at(L + 150).tx("f_time_start", "開始時刻", 130, align="center").t("〜").tx("f_time_end", "終了時刻", 130, align="center")
y += RH * 2 + 6
s.rect(L, top, R, y, 1)
y += 12

# ---- 口腔衛生の状態 ----
body_top = y
y = section(s, y, "口腔衛生の状態")
oral_top = y
CHART_L = 800
X1 = L + 180
f = Row(s, y + 2, L + 12, CHART_L - 8)
f.t("プラークの付着").at(X1).t("PCR").gap(6).tx("f_pcr", "PCR", 90, align="right").t("％").gap(20)
opts(f, "f_plaque", "プラークの付着", [("few", "少ない"), ("mid", "中程度"), ("many", "多い")], after=14)
f = Row(s, y + 2 + RH, L + 12, CHART_L - 8)
f.t("付着の多い部位").at(X1).tx("f_plaque_site", "プラークの付着の多い部位", None)
f = Row(s, y + 2 + RH * 2, L + 12, CHART_L - 8)
f.t("歯肉の状態").at(X1)
opts(f, "f_gingiva", "歯肉の状態", [("good", "良好"), ("red", "発赤・腫れ"), ("bleeding", "出血")], after=18)
f = Row(s, y + 2 + RH * 3, L + 12, CHART_L - 8)
f.t("歯石").at(X1)
opts(f, "f_calculus", "歯石", [("no", "なし"), ("yes", "あり")], after=22).gap(30)
f.t("舌苔").gap(14)
opts(f, "f_tongue_coat", "舌苔", [("no", "なし"), ("yes", "あり")], after=22)
f = Row(s, y + 2 + RH * 4, L + 12, CHART_L - 8)
f.t("義歯の清掃状態").at(X1)
opts(f, "f_denture_clean", "義歯の清掃状態", [("none", "義歯なし"), ("good", "良好"), ("poor", "不良")], after=18)
f = Row(s, y + 2 + RH * 5, L + 12, CHART_L - 8)
f.t("むし歯").at(X1)
opts(f, "f_caries", "むし歯", [("no", "なし", "%oralCariesTeeth.exists($this = 0)"), ("yes", "あり", "%oralCariesTeeth.exists($this > 0)")],
     after=22)
s.field("f_oral_note", "textarea", "口腔衛生の状態（補足）", L + 12, y + RH * 6 + 6, CHART_L - L - 24, 64,
        initial_expression="%oralExamNote")
y += RH * 6 + 76
s.vline(CHART_L, oral_top, y, 1)
s.field("f_oral_chart", "image", "口腔内の状態（歯式図）", CHART_L + 8, oral_top + 6, R - CHART_L - 16, y - oral_top - 12,
        initial_expression="%oralExamChart")

# ---- 歯科衛生実地指導の内容 ----
y = section(s, y, "歯科衛生実地指導の内容")
y = grid(s, y + 4, L + 12, 4, "f_hy", "歯科衛生実地指導の内容", [
    ("brushing", "歯磨きの方法"), ("interdental", "歯間清掃用具の使い方"), ("tongue", "舌の清掃"), ("denture", "義歯の清掃・管理"),
    ("fluoride", "フッ化物の利用"), ("diet", "食生活（間食・甘味）"), ("smoking", "喫煙"), ("etc", "その他"),
], 270)
f = Row(s, y, L + 12)
f.t("使用する用具").gap(14).tx("f_hy_tools", "使用する用具", None)
y += RH
s.field("f_hy_detail", "textarea", "歯科衛生実地指導の内容（詳細）", L + 12, y + 2, R - L - 24, 180)
y += 190

# ---- 口腔機能実地指導の内容 ----
y = section(s, y, "口腔機能実地指導の内容")
y = grid(s, y + 4, L + 12, 4, "f_fn", "口腔機能実地指導の内容", [
    ("lip", "口唇の訓練"), ("tongue", "舌の訓練"), ("chewing", "咀嚼の訓練"), ("swallowing", "嚥下の訓練"),
    ("speech", "構音の訓練"), ("breathing", "口呼吸の改善"), ("habit", "口腔習癖の改善"), ("eating", "食べ方・食形態"),
], 270)
s.field("f_fn_detail", "textarea", "口腔機能実地指導の内容（詳細）", L + 12, y + 2, R - L - 24, 180)
y += 190

# ---- 次回までの目標・注意事項 ----
y = section(s, y, "次回までの目標・ご家庭での注意事項")
bottom = H - 180
s.field("f_goal", "textarea", "次回までの目標・ご家庭での注意事項", L + 12, y + 6, R - L - 24, bottom - y - 12)
assert bottom - y >= 70, f"目標の欄が狭い: {bottom - y}"
s.rect(L, body_top, R, bottom)

# ---- 医療機関 ----
y = bottom + 12
X, FX = 520, 720
for caption, id, label, expr in (("保険医療機関名", "f_facility_name", "保険医療機関名", "%facilityName"),
                                 ("電話番号", "f_facility_phone", "医療機関の電話番号", "%facilityPhone"),
                                 ("主治の歯科医師", "f_dentist", "主治の歯科医師", ""),
                                 ("指導を行った歯科衛生士", "f_hygienist", "指導を行った歯科衛生士", "%authorName")):
    s.text(X, y + 6, caption, FS)
    s.field(id, "text", label, FX, y, R - FX, 30, 11 if id != "f_facility_phone" else 10, initial_expression=expr)
    s.hline(FX, R, y + 32, 1)
    y += 36
assert y <= H - 20, f"ページからはみ出す: {y}"

write_export(s, "dental-hygiene-guidance-form-01", "歯科衛生実地指導・口腔機能実地指導の指導内容", CATEGORY,
             sys.argv[1] if len(sys.argv) > 1 else None)

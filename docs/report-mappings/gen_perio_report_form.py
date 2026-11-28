# 周術期等口腔機能管理報告書の様式テンプレートのエクスポートファイルを生成する(A4 縦 1 ページ)。
# 公的な様式は無いので、通知の記載事項(①口腔内の状態の評価 ②具体的な実施内容や指導内容 ③その他必要な内容)を骨組みにし、
# 評価の項目は周術期口腔機能管理計画書(PERIO_01)の「口腔内の状態(現症)」とそろえる。
# 使い方: python3 gen_perio_report_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
import sys
import form_sheet
from form_sheet import KANJI_NAME, H, Sheet, tw, write_export

L, R = 80, 1160
FS = 15
RH = 32
CATEGORY = {"code": "20f88598-bea0-4280-8e85-24c639035e57", "name": "計画書"}


def Row(s, y, x, right=R - 8, size=FS, rh=RH):
    return form_sheet.Row(s, y, x, right, size, rh)


def section(s, y, title):
    s.hline(L, R, y)
    s.text(L + 8, y + 6, title, 15, bold=True)
    s.hline(L, R, y + 30, 1)
    return y + 30


def yes_no(f, prefix, label, expr_yes="", expr_no="", after=20):
    f.t(f"{label}（").cb(f"{prefix}_no", f"{label}：無", "無", after=2, initial_expression=expr_no).t("・")
    return f.cb(f"{prefix}_yes", f"{label}：有", "有", after=0, initial_expression=expr_yes).t("）").gap(after)


s = Sheet(field_pt=10)
s.text(0, 50, "周術期等口腔機能管理報告書", 28, align="center", w=1240)
s.field("f_written_date", "date", "報告日", R - 320, 104, 320, 34, align="right", initial_expression="%today")

# ---- 患者 ----
y = top = 150
PY = [y, y + 46, y + 92]
MID, MID_L = 720, 820
s.rect(L, PY[0], R, PY[2], 1)
s.hline(L, R, PY[1], 1)
s.vline(L + 140, PY[0], PY[2], 1)
s.vline(MID, PY[0], PY[2], 1); s.vline(MID_L, PY[0], PY[2], 1)
s.label(L, PY[0], L + 140, PY[1], "患者氏名", FS)
s.field("f_pt_name", "text", "患者氏名", L + 150, PY[0] + 6, MID - L - 160, 34, 12, initial_expression=KANJI_NAME)
s.label(MID, PY[0], MID_L, PY[1], "性別", FS)
s.field("f_pt_sex", "select", "性別", MID_L + 10, PY[0] + 6, R - MID_L - 20, 34, options=["男", "女"], align="center",
        initial_expression="%gender.select(iif($this = '男性', '男', iif($this = '女性', '女', {})))")
s.label(L, PY[1], L + 140, PY[2], "生年月日", FS)
s.field("f_pt_birth", "date", "生年月日", L + 150, PY[1] + 6, 360, 34, initial_expression="%patient.birthDate")
s.label(MID, PY[1], MID_L, PY[2], "年齢", FS)
f = Row(s, PY[1] + 7, MID_L + 10, R - 10)
f.tx("f_pt_age", "年齢", 200, align="right", initial_expression="%age").t("歳")
y = PY[2] + 16

# ---- 主病と管理の時期 ----
s.rect(L, y, R, y + RH * 3 + 8, 1)
f = Row(s, y + 4, L + 12)
f.t("主病の病名").at(L + 170).tx("f_disease", "主病の病名", None, initial_expression="%cancerName", transfer_kinds=["condition"])
f = Row(s, y + 4 + RH, L + 12)
f.t("手術・治療").at(L + 170).tx("f_treatment", "手術・放射線治療・化学療法の内容", 560,
                              initial_expression="%surgeryProcedureName.combine(%plannedProcedures).first()",
                              transfer_kinds=["order"]).gap(20)
f.t("実施（予定）日").gap(8).tx("f_treatment_date", "手術・治療の実施（予定）日", None, type="date", align="center",
                                initial_expression="%surgeryDate.combine(%plannedSurgeryDate).first()")
f = Row(s, y + 4 + RH * 2, L + 12)
f.t("管理の時期").at(L + 170)
for code, name in (("preop", "手術前"), ("postop", "手術後"), ("radio", "放射線治療中"), ("chemo", "化学療法中"), ("palliative", "緩和ケア中")):
    f.cb(f"f_phase_{code}", f"管理の時期：{name}", name, after=28)
y += RH * 3 + 8 + 14

# ---- ① 口腔内の状態の評価 ----
eval_top = y
y = section(s, y, "①　口腔内の状態の評価")
CHART_L = 800
rows = [
    ("歯周組織", lambda f: (yes_no(f, "f_ev_pocket", "4mm以上のポケット"), yes_no(f, "f_ev_mobility", "歯の動揺"))),
    ("", lambda f: (yes_no(f, "f_ev_bleeding", "歯肉の腫れや出血"), yes_no(f, "f_ev_plaque", "プラークの付着"))),
    ("歯", lambda f: (yes_no(f, "f_ev_caries", "むし歯", "%oralCariesTeeth.exists($this > 0)", "%oralCariesTeeth.exists($this = 0)"),
                     yes_no(f, "f_ev_root", "根の病気"))),
    ("舌・粘膜", lambda f: (yes_no(f, "f_ev_tongue", "舌苔"), yes_no(f, "f_ev_mucosa", "粘膜の異常"))),
    ("", lambda f: (yes_no(f, "f_ev_dry", "口腔内の乾燥"), yes_no(f, "f_ev_mucositis", "口腔粘膜炎", after=0))),
    ("義歯", lambda f: (yes_no(f, "f_ev_denture", "義歯の使用"), yes_no(f, "f_ev_denture_stain", "汚れ", after=10),
                       f.t("適合（").cb("f_ev_denture_fit_good", "義歯の適合：良", "良", after=2).t("・")
                       .cb("f_ev_denture_fit_poor", "義歯の適合：不良", "不良", after=0).t("）"))),
]
for i, (group, draw) in enumerate(rows):
    f = Row(s, y + 4 + i * RH, L + 12, CHART_L - 8)
    if group:
        f.t(group, bold=True)
    draw(f.at(L + 110))
y += 4 + len(rows) * RH + 4
s.text(L + 12, y, "評価の補足", 14)
s.field("f_ev_note", "textarea", "口腔内の状態の評価（補足）", L + 12, y + 22, CHART_L - L - 24, 96, initial_expression="%oralExamNote")
y += 124
s.vline(CHART_L, eval_top + 30, y, 1)
s.field("f_ev_chart", "image", "口腔内の状態（歯式図）", CHART_L + 8, eval_top + 36, R - CHART_L - 16, y - eval_top - 42,
        initial_expression="%oralExamChart")

# ---- ② 具体的な実施内容や指導内容 ----
y = section(s, y, "②　具体的な実施内容や指導内容")
CARE = [("scaling", "スケーリング"), ("plaque", "プラーク除去"), ("professional", "専門的口腔清掃"), ("caries", "むし歯治療"),
        ("root", "根の治療"), ("extraction", "抜歯"), ("fixation", "動揺歯の固定"), ("guard", "マウスピース等の作製"),
        ("denture", "義歯の調整"), ("other", "その他")]
GUIDE = [("brushing", "ブラッシングの方法"), ("sponge", "スポンジブラシの使い方"), ("tongue", "舌ブラシの使い方"),
         ("interdental", "歯間ブラシ等の使い方"), ("denture", "義歯の洗浄・保管方法"), ("rinse", "含漱剤の使い方"),
         ("moisturizer", "保湿剤の使い方"), ("other", "その他")]
COLS = [L + 130, L + 380, L + 630, L + 880]


def grid(y, prefix, label, items):
    for i, (code, name) in enumerate(items):
        f = Row(s, y + (i // 4) * RH, COLS[i % 4], R - 8)
        f.cb(f"{prefix}_{code}", f"{label}：{name}", name, after=0)
    return y + ((len(items) + 3) // 4) * RH


s.text(L + 12, y + 10, "実施内容", 14, bold=True)
y = grid(y + 4, "f_care", "実施内容", CARE)
f = Row(s, y, COLS[2], R - 8)
f.t("その他の内容").paren("f_care_other_text", "実施内容（その他）")
y += RH
s.hline(L, R, y + 2, 1, dashed=True)
s.text(L + 12, y + 12, "指導内容", 14, bold=True)
y = grid(y + 6, "f_guide", "指導内容", GUIDE)
s.text(L + 12, y + 4, "実施内容・指導内容の詳細", 14)
s.field("f_detail", "textarea", "実施内容・指導内容の詳細", L + 12, y + 26, R - L - 24, 120,
        transfer_kinds=["order", "prescription"])
y += 152

# ---- ③ その他必要な内容 ----
y = section(s, y, "③　その他必要な内容（今後の管理の予定、主治医・病棟への連絡事項など）")
bottom = H - 200
s.field("f_other", "textarea", "その他必要な内容", L + 12, y + 8, R - L - 24, bottom - y - 16)
s.rect(L, eval_top, R, bottom)
assert bottom - y >= 100, f"③の欄が狭い: {bottom - y}"

# ---- 医療機関 ----
y = bottom + 14
X, FX = 560, 720
for caption, id, label, expr in (("医療機関名", "f_facility_name", "医療機関名", "%facilityName"),
                                 ("所在地", "f_facility_address", "医療機関の所在地", "%facilityAddress"),
                                 ("電話番号", "f_facility_phone", "医療機関の電話番号", "%facilityPhone"),
                                 ("担当歯科医師", "f_dentist", "担当歯科医師", "%authorName")):
    s.text(X, y + 6, caption, FS)
    s.field(id, "text", label, FX, y, R - FX, 30, 11 if id in ("f_facility_name", "f_dentist") else 10, initial_expression=expr)
    s.hline(FX, R, y + 32, 1)
    y += 34
assert y <= H - 30, f"ページからはみ出す: {y}"

write_export(s, "perio-report-form-01", "周術期等口腔機能管理報告書", CATEGORY, sys.argv[1] if len(sys.argv) > 1 else None)

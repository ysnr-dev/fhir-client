# 化学療法の治療経過(患者に渡し、他の医療機関・保険薬局に見せてもらう文書)の様式テンプレートのエクスポートファイルを生成する。
# 公的な様式は無いので、連携充実加算(外来腫瘍化学療法診療料)の文書に求められる事項を並べて起こしたもの。
# 使い方: python3 gen_chemo_progress_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
import sys
from form_sheet import KANJI_NAME, Flow, H, Sheet, tw, write_export

L, R = 90, 1150
LABEL_R = 270             # 見出し列の右端
FS = 18
CATEGORY = {"code": "20f88598-bea0-4280-8e85-24c639035e57", "name": "計画書"}
# 検査欄の初期値に使う結果項目コード(同梱の結果項目マスタ)。施設のマスタが違えばここを直す。
LABS = [
    ("wbc", "白血球数", "160008010-01"), ("neut", "好中球", "160191510-01"),
    ("hb", "ヘモグロビン", "160008010-03"), ("plt", "血小板数", "160008010-05"),
    ("ast", "AST", "160022510"), ("alt", "ALT", "160022610"),
    ("tbil", "総ビリルビン", "160017010"), ("cre", "クレアチニン", "160019210"),
]
CONTACT_NOTES = "38℃以上の発熱、息苦しさ、続く下痢や嘔吐、水分がとれない、点滴した部位の痛み・腫れ、そのほか強い症状があるときは、上の番号へご連絡ください。"

s = Sheet(field_pt=10.5)

# ---- 表題・発行元 ----
s.text(0, 56, "化学療法 治療経過のお知らせ", 36, align="center", w=1240)
s.field("f_written_date", "date", "作成日", 850, 122, 300, 40, align="right", initial_expression="%today")

PY = [176, 226, 276, 326]
MID, MID_LABEL_R = 640, 780
s.rect(L, PY[0], R, PY[-1])
for y in PY[1:-1]:
    s.hline(L, R, y, 1)
for x in (LABEL_R, MID, MID_LABEL_R):
    s.vline(x, PY[0], PY[-1])


def cell(row, right, id, label, heading=None, type="text", **extra):
    x1, x2, x3 = (MID, MID_LABEL_R, R) if right else (L, LABEL_R, MID)
    s.label(x1, PY[row], x2, PY[row + 1], heading or label, FS)
    s.field(id, type, label, x2 + 8, PY[row] + 5, x3 - x2 - 16, PY[row + 1] - PY[row] - 10, **extra)


cell(0, False, "f_pt_name", "患者氏名", font_size=12, initial_expression=KANJI_NAME)
cell(0, True, "f_from_name", "医療機関名", initial_expression="%facilityName")
cell(1, False, "f_pt_birth", "生年月日", type="date", initial_expression="%patient.birthDate")
cell(1, True, "f_from_dept", "診療科", initial_expression="%authorDepartment")
cell(2, False, "f_diagnosis", "病名", initial_expression="%regimen.problem", transfer_kinds=["condition"])
cell(2, True, "f_from_doctor", "医師氏名", initial_expression="%authorName")

y = 344
s.text(L, y, "この文書は、他の医療機関の医師・薬剤師や、保険薬局の薬剤師にお見せください。", FS, bold=True)

# ---- レジメンと実施状況 ----
y = top = 384


def section(height, heading):
    """見出し列つきの段を 1 つ取り、上端を返す。"""
    global y
    start = y
    s.hline(L, R, start)
    s.label(L, start, LABEL_R, start + height, heading, FS)
    y += height
    return start


def lead(start, x, caption):
    s.text(x, start + 13, caption, FS)
    return x + tw(caption, FS) + 8


X = LABEL_R + 12
HALF = 760
t = section(50, "レジメン")
s.field("f_regimen", "text", "レジメン", X - 4, t + 5, HALF - X, 40, 12, required=True, initial_expression="%regimen.name")
x = lead(t, HALF + 10, "開始日")
s.field("f_start_date", "date", "レジメンの開始日", x, t + 5, R - x - 8, 40, initial_expression="%regimen.startDate")

t = section(270, "実施状況")
x = lead(t, X, "今回")
s.field("f_cycle", "text", "今回の実施状況", x, t + 5, HALF - x, 40, initial_expression="%regimen.cycleText")
x = lead(t, HALF + 10, "投与日")
s.field("f_given_date", "date", "今回の投与日", x, t + 5, R - x - 8, 40, initial_expression="%regimen.date")
s.hline(LABEL_R, R, t + 50, 1)
x = lead(t + 50, X, "これまで")
s.field("f_progress", "textarea", "これまでの投与日", x, t + 56, R - x - 8, 158, initial_expression="%regimen.progress")
s.hline(LABEL_R, R, t + 220, 1)
x = lead(t + 220, X, "次回の予定日")
s.field("f_next_date", "date", "次回の予定日", x, t + 225, 330, 40, initial_expression="%regimen.nextDate")

t = section(260, "投与量")
x = lead(t, X, "身長")
s.field("f_height", "text", "身長（cm）", x, t + 5, 90, 40, align="right", initial_expression="%bodyHeight")
s.text(x + 96, t + 13, "cm", FS)
x = lead(t, x + 150, "体重")
s.field("f_weight", "text", "体重（kg）", x, t + 5, 90, 40, align="right", initial_expression="%bodyWeight")
s.text(x + 96, t + 13, "kg", FS)
s.hline(LABEL_R, R, t + 50, 1)
s.field("f_doses", "textarea", "抗悪性腫瘍剤の投与量", X - 4, t + 56, R - X - 4, 148, required=True,
        initial_expression="%regimen.doses", transfer_kinds=["injection", "prescription"])
s.hline(LABEL_R, R, t + 210, 1)
x = lead(t + 210, X, "休薬した薬剤")
s.field("f_withheld", "text", "休薬した薬剤", x, t + 215, R - x - 8, 40, initial_expression="%regimen.withheld")

# ---- 副作用・検査 ----
t = section(180, "主な副作用<br>の状況")
s.text(X, t + 8, "Grade は有害事象共通用語規準（CTCAE）v5.0 日本語訳 JCOG 版による", 15)
s.field("f_adverse_events", "textarea", "主な副作用の状況", X - 4, t + 32, R - X - 4, 142, initial_expression="%regimen.adverseEvents")

t = section(142, "検査結果")
f = Flow(s, t + 8, X, R - 8, FS)
f.t("採血日").gap(6).tx("f_lab_date", "採血日", 300, type="date",
                      initial_expression=f"%labs.where(code = '{LABS[0][2]}').date")
s.hline(LABEL_R, R, t + 40, 1)
CW = (R - LABEL_R) / 4
for i, (key, label, code) in enumerate(LABS):
    cx, cy = LABEL_R + CW * (i % 4), t + 40 + 51 * (i // 4)
    if i % 4:
        s.vline(round(cx), t + 40, t + 142, 1)
    if i == 4:
        s.hline(LABEL_R, R, cy, 1)
    s.text(round(cx) + 8, cy + 3, label, 14)
    s.field(f"f_lab_{key}", "text", label, cx + 6, cy + 21, CW - 12, 28, 10, align="right",
            initial_expression=f"%labs.where(code = '{code}').text")

t = section(150, "その他<br>医学・薬学的<br>管理上の事項")
s.field("f_notes", "textarea", "その他医学・薬学的管理上の事項", X - 4, t + 6, R - X - 4, 138,
        transfer_kinds=["prescription", "injection", "lab", "order"])

t = section(150, "緊急時の<br>連絡先")
x = lead(t, X, "電話番号")
s.field("f_contact_phone", "text", "緊急時の電話番号", x, t + 5, 420, 40, 12, required=True, initial_expression="%facilityPhone")
s.hline(LABEL_R, R, t + 50, 1)
s.field("f_contact_notes", "textarea", "緊急時の注意事項", X - 4, t + 56, R - X - 4, 88, initial_expression=f"%today.select('{CONTACT_NOTES}')")

s.rect(L, top, R, y)
s.vline(LABEL_R, top, y)
assert y <= H - 60, f"ページからはみ出す: {y}"

write_export(s, "chemo-progress-form-01", "化学療法 治療経過のお知らせ", CATEGORY, sys.argv[1] if len(sys.argv) > 1 else None)

# 紹介状の返書(紹介元への受診報告)の様式テンプレートのエクスポートファイルを生成する。
# 公的な様式は無いので、診療情報提供書(referral-form-01)と同じ組み方・項目名にそろえる。
# 使い方: python3 gen_referral_reply_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
import sys
from form_sheet import KANJI_NAME, Flow, H, Sheet, write_export

L, R = 100, 1140
LABEL_R = 270             # 見出し列の右端
FS = 19
CATEGORY = {"code": "1c504eb2-1abb-426a-810f-5102cae33628", "name": "紹介状"}

s = Sheet(field_pt=10.5)

# ---- 表題・宛先 ----
s.text(0, 60, "診療情報提供書（返書）", 40, align="center", w=1240)
s.field("f_written_date", "date", "作成日", 840, 130, 300, 44, align="right", initial_expression="%today")

s.text(L, 190, "紹介元医療機関名", FS)
s.field("f_dest_org", "text", "紹介元医療機関名", L, 216, 560, 46, 12, required=True)
s.hline(L, 660, 264)
s.field("f_dest_dept", "text", "紹介元診療科", L, 280, 230, 46, 12)
s.text(L + 236, 290, "科", 24)
s.field("f_dest_doctor", "text", "紹介元医師", L + 290, 280, 200, 46, 12)
s.text(L + 500, 290, "先生", 24)
s.hline(L, 660, 328)

FX = 640
s.text(FX, 350, "医療機関の所在地及び名称", FS)
s.field("f_from_address", "text", "医療機関の所在地", FX, 376, R - FX, 40, initial_expression="%facilityAddress")
s.field("f_from_name", "text", "医療機関名", FX, 418, R - FX, 40, 11, initial_expression="%facilityName")
s.hline(FX, R, 460, 1)
s.text(FX, 476, "電話番号", FS)
s.field("f_from_phone", "text", "電話番号", FX + 110, 466, R - FX - 110, 40, initial_expression="%facilityPhone")
s.hline(FX, R, 508, 1)
s.text(FX, 528, "医師氏名", FS)
s.field("f_from_doctor", "text", "医師氏名", FX + 110, 518, R - FX - 110, 40, 11, initial_expression="%authorName")
s.hline(FX, R, 560, 1)

s.text(L, 400, "ご紹介いただきました患者さんについて、", FS)
s.text(L, 430, "下記のとおりご報告いたします。", FS)

# ---- 患者 ----
PY = [584, 644, 704]
MID, MID_LABEL_R = 770, 880
s.rect(L, PY[0], R, PY[-1])
s.hline(L, R, PY[1])
s.vline(LABEL_R, PY[0], PY[-1])
for i in (0, 1):
    s.vline(MID, PY[i], PY[i + 1]); s.vline(MID_LABEL_R, PY[i], PY[i + 1])


def row_field(id, label, row, x1, x2, **extra):
    s.field(id, extra.pop("type", "text"), label, x1 + 10, PY[row] + 8, x2 - x1 - 20, PY[row + 1] - PY[row] - 16, **extra)


s.label(L, PY[0], LABEL_R, PY[1], "患者氏名", 21)
row_field("f_pt_name", "患者氏名", 0, LABEL_R, MID, font_size=12, initial_expression=KANJI_NAME)
s.label(MID, PY[0], MID_LABEL_R, PY[1], "性別", 21)
row_field("f_pt_sex", "性別", 0, MID_LABEL_R, R, type="select", options=["男", "女"], align="center",
          initial_expression="%gender.select(iif($this = '男性', '男', iif($this = '女性', '女', {})))")
s.label(L, PY[1], LABEL_R, PY[2], "生年月日", 21)
row_field("f_pt_birth", "生年月日", 1, LABEL_R, MID, type="date", initial_expression="%patient.birthDate")
s.label(MID, PY[1], MID_LABEL_R, PY[2], "年齢", 21)
s.field("f_pt_age", "text", "年齢", MID_LABEL_R + 10, PY[1] + 8, 160, PY[2] - PY[1] - 16, align="right", initial_expression="%age")
s.text(MID_LABEL_R + 180, PY[1] + 16, "歳", 21)

# ---- 本文 ----
y = PY[-1] + 18
top = y
s.label(L, y, LABEL_R, y + 56, "受診日", 21)
s.field("f_visit_date", "date", "受診日", LABEL_R + 10, y + 8, 360, 40, initial_expression="%today")
y += 56
SECTIONS = [
    ("f_diagnosis", "診断名", "診断名", 100, dict(initial_expression="%conditions", transfer_kinds=["condition"])),
    ("f_findings", "経過及び検査結果", "経過<br>及び<br>検査結果", 210,
     dict(initial_expression="%labResults", transfer_kinds=["lab", "order"])),
    ("f_treatment", "治療内容", "治療内容", 150, dict(transfer_kinds=["prescription", "injection", "order"])),
]
for id, label, heading, height, extra in SECTIONS:
    s.hline(L, R, y)
    s.label(L, y, LABEL_R, y + height, heading, 21)
    s.field(id, "textarea", label, LABEL_R + 10, y + 8, R - LABEL_R - 20, height - 16, **extra)
    y += height

s.hline(L, R, y)
plan_top = y
f = Flow(s, y + 12, LABEL_R + 14, R - 10, FS)
f.cb("f_plan_continue", "今後の方針：当院で継続して診療", "当院で継続して診療", after=28)
f.cb("f_plan_return", "今後の方針：貴院での診療をお願いします", "貴院での診療をお願いします", after=0)
f = Flow(s, y + 46, LABEL_R + 14, R - 10, FS)
f.cb("f_plan_shared", "今後の方針：当院と貴院で併診", "当院と貴院で併診", after=28)
f.cb("f_plan_other", "今後の方針：その他", "その他", after=0)
s.field("f_plan", "textarea", "今後の方針", LABEL_R + 10, y + 80, R - LABEL_R - 20, 84)
y += 172
s.label(L, plan_top, LABEL_R, y, "今後の方針", 21)

for id, label, heading, height, extra in (
        ("f_medication", "現在の処方", "現在の処方", 130,
         dict(initial_expression="%activeMedications", transfer_kinds=["prescription", "injection"])),
        ("f_remarks", "備考", "備考", 70, {})):
    s.hline(L, R, y)
    s.label(L, y, LABEL_R, y + height, heading, 21)
    s.field(id, "textarea", label, LABEL_R + 10, y + 8, R - LABEL_R - 20, height - 16, **extra)
    y += height
s.rect(L, top, R, y)
s.vline(LABEL_R, top, y)
assert y <= H - 60, f"ページからはみ出す: {y}"

write_export(s, "referral-reply-form-01", "紹介状の返書", CATEGORY, sys.argv[1] if len(sys.argv) > 1 else None)

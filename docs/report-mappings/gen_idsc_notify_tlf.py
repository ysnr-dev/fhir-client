from gen_template_parts import Layout, block, line, text
# 感染症 発生届(IDSC_NOTIFY_01)の帳票(A4 縦)とマッピング定義を生成する。
#   python3 gen_idsc_notify_tlf.py → backend/db/seed_data/templates/idsc-notify-01.tlf / idsc-notify-01.mapping.json
# 紙面は届出基準の別記様式(1〜19 欄)の共通の並び。疾患ごとの症状・診断方法の選択肢は持たず、
# 11・12 欄はテンプレートの自由記載をそのまま出す。text-block の id はテンプレートの linkId(ItemIdMapper の規約)。

lay = Layout("感染症 発生届", left=40.0, right=555.0)
L, R = lay.L, lay.R
add = lay.add


def value(id, x, y, w, h, size=9, align="left", multi=False):
    item = block(id, x, y, w, h, size, multi)
    item["style"]["text-align"] = align
    add(item)


def frame(x1, y1, x2, y2):
    add(line(x1, y1, x2, y1), line(x1, y2, x2, y2), line(x1, y1, x1, y2), line(x2, y1, x2, y2))


# ---- 表題・宛名・届出者 ----
value("idn_disease", L, 34, R - L, 20, 14, "center")
add(text(L, 56, R - L, 20, "発生届", 14, "center"))
add(text(L + 240, 80, 28, 12, "類型", 8), text(L + 385, 80, 40, 12, "届出期限", 8))
value("idn_class", L + 266, 81, 117, 11, 8.5)
value("idn_due", L + 425, 81, R - L - 425, 11, 8.5)

y = 100.0
add(text(L, y, 300, 16, "都道府県知事（保健所設置市長・特別区長）　殿", 10.5))
add(text(L + 330, y + 2, 50, 12, "届出先", 8))
value("idn_health_center", L + 362, y + 3, R - L - 362, 11, 8.5)
y += 20
add(text(L, y, R - L, 24,
         "感染症の予防及び感染症の患者に対する医療に関する法律第１２条第１項（同条第６項において準用する場合を含む。）\n"
         "の規定により、以下のとおり届け出る。", 8.5, valign="top"))
y += 28
X = L + 150
for label, id in [("報告年月日", "idn_notify_date"), ("医師の氏名", "idn_doctor"),
                  ("従事する病院・診療所の名称", "idn_facility"), ("上記病院・診療所の所在地(※)", "idn_facility_address"),
                  ("電話番号(※)", "idn_facility_phone")]:
    add(text(X, y, 130, 16, label, 8.5), line(X, y + 16, R, y + 16))
    value(id, X + 130, y + 3, R - X - 130, 12, 9.5)
    y += 18
add(text(L, y, R - L, 12, "（※病院・診療所に従事していない医師にあっては、その住所・電話番号を記載）", 7.5, "right"))
y += 18

# ---- 1〜10 欄 ----
top = y
add(text(L + 4, y, R - L - 8, 13, "１　診断（検案）した者（死体）の類型", 8.5))
y += 13
add(line(L, y, R, y))
lay.marks("idn_kind", [("patient", "患者（確定例）"), ("carrier", "無症状病原体保有者"), ("suspected", "疑似症患者"),
                       ("death", "感染症死亡者の死体"), ("death-suspected", "感染症死亡疑い者の死体")],
          L + 4, y, 17, 102, size=8)
y += 17
add(line(L, y, R, y))
cols = [(L, "２　当該者氏名"), (L + 150, "３　性別"), (L + 210, "４　生年月日"), (L + 310, "５　診断時の年齢(0歳は月齢)"),
        (L + 420, "６　当該者職業")]
for x, label in cols:
    add(text(x + 4, y, 110, 13, label, 7.5))
    if x > L:
        add(line(x, y, x, y + 31))
y += 13
add(line(L, y, R, y))
value("idn_name", L + 6, y + 3, 140, 12, 10)
lay.marks("idn_sex", [("male", "男"), ("female", "女")], L + 156, y, 18, 26, size=8.5)
value("idn_birth", L + 216, y + 4, 90, 11)
value("idn_age", L + 316, y + 4, 40, 11, 9, "right")
add(text(L + 358, y, 20, 18, "歳", 8.5))
value("idn_occupation", L + 426, y + 4, R - L - 430, 11, 8.5)
y += 18
add(line(L, y, R, y))
for label, address, phone in [("７　当該者住所", "idn_address", "idn_phone"), ("８　当該者所在地", None, None)]:
    add(text(L + 4, y, 200, 13, label, 7.5))
    if address:
        value(address, L + 80, y + 2, R - L - 84, 11, 9)
    add(text(L + 330, y + 15, 30, 14, "電話", 8))
    if phone:
        value(phone, L + 360, y + 16, R - L - 364, 11, 9)
    y += 31
    add(line(L, y, R, y))
add(text(L + 4, y, 140, 13, "９　保護者氏名", 7.5), line(L + 150, y, L + 150, y + 31),
    text(L + 154, y, 300, 13, "10　保護者住所　（９、10は患者が未成年の場合のみ記入）", 7.5),
    text(L + 330, y + 15, 30, 14, "電話", 8))
y += 31
frame(L, top, R, y)
y += 8

# ---- 11〜19 欄 ----
top = y
M = L + 250
HEAD = 20  # 縦書きの欄名の幅


def vertical_label(x, y1, y2, number, s):
    add(text(x, y1, HEAD, y2 - y1, "\n".join([number, *s]), 8, "center"), line(x + HEAD, y1, x + HEAD, y2))


# 左: 11 症状・12 診断方法・13〜17 の年月日
yy = top
vertical_label(L, yy, yy + 110, "11", "症状")
value("idn_symptoms", L + HEAD + 4, yy + 4, M - L - HEAD - 8, 102, 8.5, multi=True)
yy += 110
add(line(L, yy, M, yy))
vertical_label(L, yy, yy + 150, "12", "診断方法")
value("idn_method", L + HEAD + 4, yy + 4, M - L - HEAD - 8, 142, 8.5, multi=True)
yy += 150
add(line(L, yy, M, yy))
yy += 4
for label, id in [("13　初診年月日", "idn_first_visit"), ("14　診断（検案(※)）年月日", "idn_diagnosis_date"),
                  ("15　感染したと推定される年月日", "idn_infected"), ("16　発病年月日（＊）", "idn_onset"),
                  ("17　死亡年月日（※）", "idn_death")]:
    add(text(L + 4, yy, 150, 15, label, 8))
    value(id, L + 160, yy + 2, M - L - 164, 11, 9)
    yy += 15
left_bottom = yy + 4

# 右: 18 感染原因・感染経路・感染地域、19 その他
yy = top
add(text(M + 4, yy, R - M - 8, 14, "18　感染原因・感染経路・感染地域", 8))
yy += 14
add(line(M, yy, R, yy))
add(text(M + 4, yy + 2, R - M - 8, 13, "①感染原因・感染経路", 8))
yy += 15
lay.marks("idn_route", [("airborne", "飛沫・空気"), ("contact", "接触"), ("food", "飲食物"),
                        ("sexual", "性的接触"), ("blood", "血液・針刺し"), ("vector", "媒介動物"),
                        ("mother", "母子"), ("other", "その他"), ("unknown", "不明")],
          M + 10, yy, 14, 82, per_row=3, size=8)
yy += 44
value("idn_source_note", M + 10, yy, R - M - 16, 64, 8.5, multi=True)
yy += 68
add(text(M + 4, yy, R - M - 8, 13, "②感染地域", 8))
yy += 14
lay.marks("idn_region", [("domestic", "日本国内"), ("abroad", "国外"), ("unknown", "不明")], M + 10, yy, 14, 70, size=8)
yy += 15
add(text(M + 10, yy, 70, 14, "都道府県・国名", 7.5))
value("idn_region_detail", M + 80, yy + 2, R - M - 86, 11, 8.5)
yy += 18
add(line(M, yy, R, yy))
add(text(M + 4, yy, R - M - 8, 26, "19　その他感染症のまん延の防止及び当該者の医療のため\n　　に医師が必要と認める事項", 8,
         valign="top"))
yy += 26
add(text(M + 10, yy, 30, 14, "入院", 8))
lay.marks("idn_admission", [("none", "なし"), ("admitted", "あり")], M + 36, yy, 14, 36, size=8)
add(text(M + 112, yy, 40, 14, "入院先", 8))
value("idn_admission_facility", M + 142, yy + 2, R - M - 148, 11, 8.5)
yy += 16
value("idn_note", M + 10, yy, R - M - 16, left_bottom - yy - 4, 8.5, multi=True)

y = left_bottom
add(line(M, top, M, y))
frame(L, top, R, y)
y += 4
add(text(L, y, R - L, 24,
         "（(※)欄は、死亡者を検案した場合のみ記入すること。(＊)欄は、患者（確定例）を診断した場合のみ記入すること。\n"
         "11、12 欄は、該当するものすべてを記載すること。）", 7.5, valign="top"))

lay.write("idsc-notify-01")
print("bottom", y + 24)

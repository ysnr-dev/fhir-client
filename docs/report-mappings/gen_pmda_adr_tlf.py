from gen_template_parts import Layout, block, line, text
# 医薬品安全性情報報告書(PMDA_ADR_01)の帳票(A4 縦 1 枚)とマッピング定義を生成する。
#   python3 gen_pmda_adr_tlf.py → backend/db/seed_data/templates/pmda-adr-01.tlf / pmda-adr-01.mapping.json
# 紙面は別紙1 様式①の表面の並び。裏面の「報告者意見」「検査値」は表面の下に続け、1 枚に収める
# (帳票は 1 ページ)。text-block の id はテンプレートの linkId(ItemIdMapper の規約)。

lay = Layout("医薬品安全性情報報告書", left=30.0, right=565.0)
L, R = lay.L, lay.R
add = lay.add
SIDE = 16          # 欄名の縦書きの幅
C = L + SIDE       # 表の左
FS = 7.5           # 表の文字
HEAD_FS = 7


def value(link_id, x, y, w, h, size=8, align="left", multi=False):
    """link_id の回答を出す text-block。id は ItemIdMapper の規約(英数字と _ 以外は _)にそろえる。"""
    item = block(link_id.replace("-", "_"), x, y, w, h, size, multi)
    item["style"]["text-align"] = align
    if multi:
        item["style"]["line-height"] = str(round(size * 1.3, 1))
    add(item)


def hline(y, x1=C, x2=R):
    add(line(x1, y, x2, y))


def vline(x, y1, y2):
    add(line(x, y1, x, y2))


def frame(x1, y1, x2, y2):
    add(line(x1, y1, x2, y1), line(x1, y2, x2, y2), line(x1, y1, x1, y2), line(x2, y1, x2, y2))


def side_label(y1, y2, s):
    add(text(L, y1, SIDE, y2 - y1, "\n".join(s), FS, "center"))
    vline(C, y1, y2)


def heads(y, h, cols, size=HEAD_FS):
    """cols は (左端, 幅, 見出し)。見出しの行を置き、列の区切りを引く。"""
    for x, w, label in cols:
        add(text(x + 2, y, w - 4, h, label, size))


def mark(link_id, code, x, y, h, label, size=FS, label_w=None):
    lay.marks(link_id, [(code, label)], x, y, h, (label_w or len(label) * size + 4) + 12, size=size)


# ---- 表題 ----
add(text(R - 80, 16, 80, 10, "別紙１　様式①", 7.5, "right"))
lay.marks("adr_product-type", [("ethical", "医療用医薬品"), ("guidance", "要指導医薬品"), ("otc", "一般用医薬品")],
          L + 2, 28, 12, 70, per_row=1, size=7.5)
frame(L, 28, L + 72, 64)
add(text(L + 80, 26, 230, 20, "医薬品安全性情報報告書", 15))
add(text(L + 80, 46, 230, 10, "（医薬品医療機器等法に基づいた報告制度です。）", 7.5))
add(text(R - 205, 28, 205, 36,
         "化粧品等の副作用等は、様式②をご使用ください。\n健康食品等の使用によると疑われる健康被害につ\nいては、最寄りの保健所へご連絡ください。",
         6.8, valign="top"))
frame(R - 207, 26, R, 64)

y = 70.0
TOP = y

# ---- 患者情報 ----
sec = y
cols = [(C, 74, "患者イニシャル"), (C + 74, 60, "性別"), (C + 134, 84, "副作用等発現年齢"), (C + 218, 64, "身長"),
        (C + 282, 64, "体重"), (C + 346, R - C - 346, "妊娠")]
heads(y, 11, cols)
for x, _, _ in cols[1:]:
    vline(x, y, y + 27)
y += 11
hline(y)
value("adr_initials", C + 4, y + 3, 66, 11, 8.5)
lay.marks("adr_sex", [("male", "男"), ("female", "女")], C + 78, y, 16, 26, size=FS)
value("adr_age", C + 138, y + 3, 56, 11, 8.5, "right")
add(text(C + 196, y, 20, 16, "歳", FS))
value("adr_height", C + 222, y + 3, 40, 11, 8.5, "right")
add(text(C + 264, y, 18, 16, "cm", FS))
value("adr_weight", C + 286, y + 3, 40, 11, 8.5, "right")
add(text(C + 328, y, 18, 16, "kg", FS))
lay.marks("adr_pregnancy", [("no", "無"), ("yes", "有")], C + 350, y, 16, 24, size=FS)
add(text(C + 398, y, 30, 16, "(妊娠", FS))
value("adr_pregnancy-weeks", C + 420, y + 3, 22, 11, 8, "right")
add(text(C + 443, y, 16, 16, "週)", FS))
mark("adr_pregnancy", "unknown", C + 460, y, 16, "不明")
y += 16
hline(y)
cols = [(C, 140, "原疾患・合併症"), (C + 140, 124, "既往歴"), (C + 264, 128, "過去の副作用歴"), (C + 392, R - C - 392, "特記事項")]
heads(y, 11, cols)
for x, _, _ in cols[1:]:
    vline(x, y, y + 63)
y += 11
hline(y)
value("adr_conditions", C + 3, y + 2, 134, 48, 7.5, multi=True)
value("adr_history", C + 143, y + 2, 118, 48, 7.5, multi=True)
X = C + 266
lay.marks("adr_past-adr", [("no", "無"), ("yes", "有"), ("unknown", "不明")], X, y, 13, 30, size=FS)
value("adr_past-adr-detail", X + 2, y + 14, 122, 36, 7, multi=True)
X = C + 394
for i, (link_id, label) in enumerate([("adr_alcohol", "飲酒"), ("adr_smoking", "喫煙"), ("adr_allergy", "ｱﾚﾙｷﾞｰ")]):
    yy = y + i * 13
    add(text(X, yy, 28, 13, label, 7))
    lay.marks(link_id, [("yes", "有"), ("no", "無"), ("unknown", "不明")], X + 26, yy, 13, 33, size=7)
add(text(X, y + 39, 28, 13, "その他", 7))
value("adr_patient-note", X + 26, y + 41, R - X - 28, 10, 7)
y += 52
hline(y, L)
side_label(sec, y, "患者情報")

# ---- 副作用等に関する情報 ----
sec = y
cols = [(C, 150, "副作用等の名称又は症状、\n異常所見"),
        (C + 150, 120, "副作用等の重篤性\n「重篤」の場合、( )に該当する\n重篤の判定基準の番号"),
        (C + 270, 110, "発現期間\n（発現日　～　転帰日）"),
        (C + 380, R - C - 380, "副作用等の転帰\n後遺症ありの場合、( )に症状")]
heads(y, 24, cols, 6.5)
for x, _, _ in cols[1:]:
    vline(x, y, y + 24 + 64)
y += 24
for n, suffix in [("1.", ""), ("2.", "2")]:
    hline(y)
    add(text(C + 2, y + 3, 10, 11, n, FS))
    value(f"adr_event{suffix}", C + 12, y + 3, 134, 26, 8, multi=True)
    lay.marks(f"adr_seriousness{suffix}", [("serious", "重篤"), ("non-serious", "非重篤")], C + 154, y + 2, 14, 40,
              per_row=1, size=FS)
    add(text(C + 190, y + 2, 18, 14, "→(", FS), text(C + 262, y + 2, 6, 14, ")", FS))
    # 判定基準は番号だけを出す(選んだ番号の文字を表示に切り替える)。
    for code, number in zip("1234567", "①②③④⑤⑥⑦"):
        mark_id = f"mark_adr_serious_criteria{suffix}_{code}"
        add(text(C + 206, y + 2, 56, 14, number, 8.5, "center", id=mark_id, display=False))
        lay.rules.append({"linkId": f"adr_serious-criteria{suffix}", "code": code, "show": [mark_id]})
    value(f"adr_onset{suffix}", C + 280, y + 3, 90, 11, 8, "right")
    add(text(C + 272, y + 16, 10, 14, "～", FS))
    value(f"adr_outcome-date{suffix}", C + 280, y + 18, 90, 11, 8, "right")
    lay.marks(f"adr_outcome{suffix}", [("recovered", "回復"), ("improved", "軽快"), ("not-recovered", "未回復"),
                                       ("death", "死亡"), ("unknown", "不明")],
              C + 382, y, 10.5, 44, per_row=3, size=6.8)
    mark(f"adr_outcome{suffix}", "sequela", C + 382, y + 21, 10.5, "後遺症あり(", size=6.8, label_w=46)
    value(f"adr_sequela{suffix}", C + 440, y + 22, R - C - 446, 9, 6.5)
    add(text(R - 6, y + 21, 5, 10.5, ")", 6.8))
    y += 32
hline(y)
add(text(C + 2, y + 1, 280, 22,
         "＜重篤の判定基準＞①：死亡　②：障害　③：死亡につながるおそれ　④：障害につながるおそれ\n"
         "⑤：治療のために入院または入院期間の延長　⑥：①～⑤に準じて重篤である\n⑦：後世代における先天性の疾病または異常",
         6.2, valign="top"))
vline(C + 282, y, y + 26)
add(text(C + 284, y + 1, 128, 12, "＜死亡の場合＞被疑薬と死亡の因果関係：", 6.2))
lay.marks("adr_death-causality", [("yes", "有"), ("no", "無"), ("unknown", "不明")], C + 286, y + 13, 12, 36, size=6.8)
vline(C + 412, y, y + 26)
add(text(C + 414, y + 1, 100, 12, "＜胎児への影響＞", 6.5))
lay.marks("adr_fetus", [("affected", "影響あり"), ("none", "影響なし"), ("unknown", "不明")], C + 414, y + 13, 12, 37,
          size=6.2)
y += 26
hline(y, L)
side_label(sec, y, "副作用等に関する情報")

# ---- 被疑薬及び使用状況に関する情報 ----
sec = y
cols = [(C, 140, "被疑薬（可能な限り販売名）\n最も関係が疑われる被疑薬に○"),
        (C + 140, 112, "製造販売業者の名称\n(業者への情報提供の有無)"), (C + 252, 34, "投与\n経路"),
        (C + 286, 70, "１日投与量\n（1回量×回数）"), (C + 356, 92, "投与期間\n（開始日～終了日）"),
        (C + 448, R - C - 448, "使用理由")]
heads(y, 20, cols, 6.5)
for x, _, _ in cols[1:]:
    vline(x, y, y + 20 + 3 * 22)
y += 20
for n in ["1", "2", "3"]:
    hline(y)
    prefix = f"adr_drug{n}"
    circle = f"mark_adr_primary_drug_{n}"
    add(text(C + 1, y, 12, 22, "○", 10, "center", id=circle, display=False))
    lay.rules.append({"linkId": "adr_primary-drug", "code": n, "show": [circle]})
    value(prefix, C + 13, y + 2, 124, 18, 7.2, multi=True)
    value(f"{prefix}-maker", C + 142, y + 2, 108, 9, 6.8)
    add(text(C + 142, y + 11, 10, 10, "(", 6.8), text(C + 247, y + 11, 5, 10, ")", 6.8))
    lay.marks(f"{prefix}-informed", [("yes", "有"), ("no", "無")], C + 150, y + 11, 10, 26, size=6.8)
    value(f"{prefix}-route", C + 254, y + 2, 30, 18, 6.8, multi=True)
    value(f"{prefix}-dose", C + 288, y + 2, 66, 18, 6.8, multi=True)
    value(f"{prefix}-start", C + 358, y + 2, 88, 9, 7, "left")
    add(text(C + 358, y + 11, 10, 10, "～", 6.8))
    value(f"{prefix}-end", C + 358, y + 11, 88, 9, 7, "right")
    value(f"{prefix}-reason", C + 450, y + 2, R - C - 452, 18, 6.8, multi=True)
    y += 22
hline(y)
add(text(C + 2, y, R - C - 4, 11, "その他使用医薬品（可能な限り販売名、投与期間もご記載ください）", HEAD_FS))
y += 11
value("adr_concomitant", C + 4, y + 1, R - C - 8, 32, 7, multi=True)
y += 34
hline(y)
add(text(C + 2, y, R - C - 4, 11, "副作用等の発生および処置等の経過", HEAD_FS))
y += 11
value("adr_course", C + 4, y + 1, R - C - 8, 84, 7.5, multi=True)
y += 86
hline(y)
add(text(C + 2, y, 250, 13, "副作用等の発現に影響を及ぼすと考えられる上記以外の処置・診断：", FS))
lay.marks("adr_other-factor", [("yes", "有"), ("no", "無")], C + 252, y, 13, 26, size=FS)
y += 13
add(text(C + 2, y, 70, 13, "有りの場合 → (", FS))
x = C + 64
for link_id, label in [("adr_factor-radiation", "放射線療法"), ("adr_factor-transfusion", "輸血"),
                       ("adr_factor-surgery", "手術"), ("adr_factor-anesthesia", "麻酔")]:
    w = len(label) * FS + 16
    lay.marks(link_id, [("yes", label)], x, y, 13, w, size=FS)
    x += w
add(text(x, y, 40, 13, "その他(", FS))
value("adr_factor-other", x + 30, y + 2, 150, 10, 7)
add(text(x + 182, y, 10, 13, "))", FS))
y += 13
add(text(C + 2, y, 36, 13, "再投与：", FS))
lay.marks("adr_rechallenge", [("yes", "有"), ("no", "無")], C + 36, y, 13, 26, size=FS)
add(text(C + 92, y, 90, 13, "有りの場合 → 再発：", FS))
lay.marks("adr_recurrence", [("yes", "有"), ("no", "無")], C + 168, y, 13, 26, size=FS)
add(text(C + 240, y, 90, 13, "ワクチンのロット番号：", FS))
value("adr_vaccine-lot", C + 320, y + 2, R - C - 324, 10, 7.5)
y += 13
add(text(C + 2, y, 80, 13, "一般用医薬品の場合：", FS), text(C + 20, y + 12, 60, 12, "購入経路→", FS))
lay.marks("adr_otc-route", [("store", "薬局等の店頭での対面販売"), ("internet", "インターネットによる通信販売"),
                            ("mail-order", "その他（電話等）の通信販売"), ("household", "配置薬"), ("unknown", "不明"),
                            ("other", "その他")],
          C + 84, y, 12, 136, per_row=3, size=6.8)
y += 26
hline(y, L)
side_label(sec, y, "被疑薬及び使用状況に関する情報")

# ---- 報告日・報告者 ----
X = L + 4
add(text(X, y + 1, 40, 13, "報告日：", FS))
value("adr_report-date", X + 34, y + 3, 70, 10, 8)
add(text(X + 110, y + 1, 300, 13, "(既に医薬品医療機器総合機構へ報告した症例の続報の場合はチェックください →", FS))
mark("adr_followup", "followup", X + 410, y + 1, 13, ")", size=FS, label_w=6)
y += 13
add(text(X, y, 54, 13, "報告者　氏名：", FS))
value("adr_reporter", X + 54, y + 2, 140, 10, 8.5)
add(text(X + 210, y, 40, 13, "施設名：", FS))
value("adr_facility", X + 244, y + 2, R - X - 248, 10, 8)
y += 13
add(text(X + 20, y, 30, 13, "(職種：", FS))
lay.marks("adr_reporter-role", [("doctor", "医師"), ("dentist", "歯科医師"), ("pharmacist", "薬剤師"),
                                ("nurse", "看護師"), ("other", "その他")], X + 50, y, 13, 52, size=FS)
add(text(X + 312, y, 6, 13, ")", FS))
y += 13
add(text(X + 20, y, 30, 13, "住所：〒", FS))
value("adr_postal-code", X + 52, y + 2, 50, 10, 8)
value("adr_address", X + 104, y + 2, 260, 10, 8)
y += 13
add(text(X + 220, y, 30, 13, "電話：", FS), text(X + 370, y, 30, 13, "FAX：", FS))
value("adr_phone", X + 246, y + 2, 120, 10, 8)
value("adr_fax", X + 394, y + 2, R - X - 398, 10, 8)
y += 14
hline(y, L)
add(text(X, y + 1, 106, 24, "医薬品副作用被害救済制度及び\n生物由来製品感染等被害\n救済制度について：", 6.5, valign="top"))
lay.marks("adr_relief", [("planned", "患者が請求予定"), ("introduced", "患者に紹介済み"),
                         ("not-planned", "患者の請求予定はない"), ("not-eligible", "制度対象外（抗がん剤等、非入院相当ほか）"),
                         ("unknown", "不明、その他")],
          X + 108, y + 1, 11, 141, per_row=3, size=6.3)
y += 25
frame(L, TOP, R, y)

# ---- 報告者意見・検査値(様式の裏面) ----
y += 6
top = y
add(text(L + 4, y, R - L - 8, 11,
         "報告者意見（副作用歴、薬剤投与状況、検査結果、原疾患・合併症等を踏まえ、被疑薬と副作用等との関連性についてご意見をご記載ください）",
         6.5))
y += 11
add(line(L, y, R, y))
value("adr_opinion", L + 4, y + 2, R - L - 8, 46, 7.5, multi=True)
y += 50
add(line(L, y, R, y), text(L + 4, y, R - L - 8, 11, "検査値（副作用等と関係のある検査値等）", 6.5))
y += 11
add(line(L, y, R, y))
value("adr_labs", L + 4, y + 2, R - L - 8, 838 - y - 14, 7.5, multi=True)
y = 828.0
frame(L, top, R, y)

lay.write("pmda-adr-01")
print("bottom", y)

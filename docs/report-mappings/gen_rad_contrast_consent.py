from gen_template_parts import Layout, block, choice, field, group, line, questionnaire, text, write_questionnaire
# 造影剤使用検査の説明・同意書(RAD_CONSENT_01)のテンプレート・帳票・マッピング定義を生成する。
#   python3 gen_rad_contrast_consent.py → backend/db/seed_data/templates/rad-contrast-consent-01.*
# 患者ごとに変わらない説明は初期値の文で入れ、帳票にそのまま印字する(記入時に直せる)。

SLUG = "rad-contrast-consent-01"
CATEGORY = ("25675b10-0ef3-4425-83c4-c1f8c3015cca", "検査")
AGENTS = [("iodine", "ヨード造影剤(CT・血管撮影など)"), ("gadolinium", "ガドリニウム造影剤(MRI)"), ("other", "その他")]

RISKS = ("吐き気・嘔吐・かゆみ・じんましん・熱感などの軽い副作用が起こることがあります。まれに、呼吸困難・血圧低下・"
         "意識障害などの重い副作用(アナフィラキシー)が起こり、きわめてまれに死亡の報告があります。"
         "検査の数時間後から数日後に、発疹・かゆみなどが出ることがあります(遅発性副作用)。")
FACTORS = ("造影剤で副作用が出たことがある方、気管支喘息・アレルギー体質の方、腎臓の働きが低下している方、"
           "甲状腺の病気のある方、糖尿病の薬(ビグアナイド系)を飲んでいる方、妊娠中・授乳中の方は、"
           "副作用が起こりやすい、または使用を控えることがあります。当てはまる場合は必ずお知らせください。")
EXTRAVASATION = ("造影剤を勢いよく注入するため、血管の外に漏れて、注射した部位が腫れたり痛んだりすることがあります。"
                 "多くは自然に吸収されますが、まれに処置が必要になります。")
CARE = ("検査の前の食事・内服は、検査の案内に従ってください。検査のあとは、造影剤を早く体の外に出すため、"
        "水分を多めにとってください。帰宅後に発疹・息苦しさ・気分不良などがあれば、すぐに連絡してください。")
WITHOUT = "造影剤を使わない場合、病変の有無や広がりを十分に評価できないことがあります。ほかの検査で代えられる場合があります。"

items = [
    group("grp_exam", "検査", [
        field("disease_name", "string", "病名", expression="%conditions",
              note="フォームを開いた時点で、転帰「継続」の傷病名(Condition)が初期値として入る(編集可)。"),
        field("exam_name", "string", "検査名", note="造影 CT・造影 MRI・血管撮影など、造影剤を使う検査の名前。"),
        field("exam_date", "string", "検査予定日"),
        choice("agents", "使用する造影剤", AGENTS, multiple=True,
               note="使う造影剤の種類を選ぶ。帳票では選んだ種類の□が■になる。"),
        field("purpose", "text", "造影剤を使う理由", note="造影剤を使うことで何が分かるか。"),
    ]),
    group("grp_explain", "説明内容", [
        field("risks", "text", "副作用", initial=RISKS, note="患者の状態で上がるリスクがあれば書き足す。"),
        field("risk_factors", "text", "副作用が起こりやすい方", initial=FACTORS),
        field("extravasation", "text", "造影剤の血管外への漏れ", initial=EXTRAVASATION),
        field("care", "text", "検査の前後の注意", initial=CARE,
              note="休薬の指示(ビグアナイド系など)があれば、薬の名前と期間を書き足す。"),
        field("without_contrast", "text", "造影剤を使わない場合", initial=WITHOUT),
    ]),
    group("grp_record", "説明の記録", [
        field("attendees", "string", "同席者",
              note="同席した家族・キーパーソンの氏名と続柄。説明した医師はメタ情報の記入者が持つ。"),
        field("questions", "text", "質問と回答", note="患者・家族からの質問と回答の要点。質問がなければ「質問なし」。"),
        field("remarks", "text", "備考"),
    ]),
]

q = questionnaire(
    SLUG, "RAD_CONSENT_01", "造影剤使用検査の説明・同意書",
    "造影剤を使う検査(造影 CT・造影 MRI・血管撮影など)の説明内容を記録し、患者が署名する同意書を帳票で出すテンプレート。"
    "患者ごとに変わらない説明は初期値の文で入る。説明した医師をメタ情報の記入者に、説明日を記入日時に持つ。"
    "同意・不同意と署名は帳票の上で記入する。",
    CATEGORY, items)
write_questionnaire(SLUG, q)

# ---- 帳票 ----
t = Layout("造影剤使用検査の説明・同意書")
L, R, X = t.L, t.R, t.X
t.add(text(L, 36, R - L, 22, "造影剤使用検査の説明・同意書", 15, "center"))
y = 72.0
t.add(text(L, y, 40, 14, "患者氏名", 8), block("pt_name", L + 42, y + 2, 146, 12, 10),
      line(L + 40, y + 15, L + 205, y + 15), text(L + 190, y, 15, 14, "殿"),
      text(L + 215, y, 40, 14, "患者番号", 8), block("pt_id", L + 257, y + 2, 76, 12),
      line(L + 255, y + 15, L + 335, y + 15),
      text(L + 345, y, 40, 14, "生年月日", 8), block("pt_birthdate", L + 387, y + 2, R - L - 389, 12),
      line(L + 385, y + 15, R, y + 15))
y += 26

top = y
y = t.row(y, 18, "病名"); t.value("disease_name", y - 18, 18)
h = 18
y = t.row(y, h, "検査名")
t.value("exam_name", y - h, h, w=190)
t.add(line(X + 200, y - h, X + 200, y), text(X + 204, y - h, 50, h, "検査予定日", 8.5))
t.add(line(X + 254, y - h, X + 254, y))
t.value("exam_date", y - h, h, x=X + 258)
y = t.row(y, 20, "使用する造影剤"); t.marks("agents", AGENTS, X + 6, y - 17, 15, 150, per_row=3)
y = t.row(y, 34, "造影剤を使う理由"); t.value("purpose", y - 34, 34)
for link_id, label, h in [("risks", "副作用", 62), ("risk_factors", "副作用が\n起こりやすい方", 62),
                          ("extravasation", "造影剤の\n血管外への漏れ", 40), ("care", "検査の前後の注意", 50),
                          ("without_contrast", "造影剤を\n使わない場合", 36)]:
    y = t.row(y, h, label)
    t.value(link_id, y - h, h)
y = t.row(y, 18, "同席者"); t.value("attendees", y - 18, 18)
y = t.row(y, 36, "質問と回答"); t.value("questions", y - 36, 36)
t.box(top, y)

y += 10
t.add(text(L, y, 120, 14, "上記のとおり説明しました。", 9),
      text(R - 250, y, 40, 14, "説明日", 8), line(R - 210, y + 15, R - 135, y + 15),
      text(R - 128, y, 40, 14, "説明医師", 8), line(R - 88, y + 15, R, y + 15))
t.add(block("qr_authored", R - 208, y + 2, 72, 12, 8.5), block("qr_author", R - 86, y + 2, 86, 12, 9))
y += 30
t.add(text(L, y, R - L, 14, "私は、上記について説明を受け、理解しました。造影剤の使用について(該当する□に印を付けてください)", 9))
y += 18
for i, s in enumerate(["同意します", "同意しません"]):
    t.add(text(L + 16, y + i * 16, 12, 14, "□", 10), text(L + 30, y + i * 16, R - L - 30, 14, s, 9))
y += 40
for label in ["同意日", "患者署名", "代諾者署名"]:
    t.add(text(L + 16, y, 60, 16, label, 9), line(L + 76, y + 16, L + 300, y + 16))
    if label == "同意日":
        t.add(text(L + 76, y, 224, 16, "　　　　年　　　月　　　日", 9))
    if label == "代諾者署名":
        t.add(text(L + 310, y, 30, 16, "続柄", 9), line(L + 340, y + 16, L + 420, y + 16))
    y += 24
t.add(text(L + 16, y, R - L - 16, 12, "患者本人が署名できない場合は、代諾者が署名し続柄を記入してください。", 7.5))
t.write(SLUG)
print("bottom", y + 12)

from gen_template_parts import Layout, block, choice, field, group, line, questionnaire, text, write_questionnaire
# 輸血療法の説明・同意書(TF_CONSENT_01)のテンプレート・帳票・マッピング定義を生成する。
#   python3 gen_transfusion_consent.py → backend/db/seed_data/templates/transfusion-consent-01.*
# 説明の欄は「輸血療法の実施に関する指針」のインフォームド・コンセントの項目に沿う。
# 患者ごとに変わらない説明は初期値の文で入れ、帳票にそのまま印字する(記入時に直せる)。

SLUG = "transfusion-consent-01"
CATEGORY = ("f4fdd205-3ae5-483a-a1e1-ecbc76e578d6", "輸血")
PRODUCTS = [("rbc", "赤血球製剤"), ("ffp", "新鮮凍結血漿"), ("pc", "血小板製剤"),
            ("alb", "アルブミン製剤"), ("fraction", "その他の血漿分画製剤"), ("autologous", "自己血")]

RISKS = ("発熱・じんましんなどのアレルギー反応が起こることがあります。まれに、呼吸困難や血圧低下(アナフィラキシー)、"
         "輸血関連急性肺障害、循環過負荷、溶血性副作用、肝炎ウイルス・HIV などの感染症が起こることがあります。")
RELIEF = ("適正に使用したにもかかわらず副作用や感染症による健康被害が生じた場合、医薬品副作用被害救済制度・"
          "生物由来製品感染等被害救済制度の給付の対象になることがあります。自己血輸血は対象になりません。")
AUTOLOGOUS = "予定された手術などでは、ご自身の血液をあらかじめ採っておき輸血する方法(自己血輸血)を選べる場合があります。"
INFECTION = ("輸血の前後に感染症の検査を行うことがあります。輸血による感染症が疑われたときの調査のため、"
             "輸血前の血液を一定期間保管します。")
RECORD = "使用した製剤の名称・製造番号などの記録は20年間保管し、感染症などの調査が必要になったときに使用します。"
OTHER = "輸血中・輸血後に寒気・発疹・息苦しさなど体調の変化があれば、すぐに医師・看護師に伝えてください。"

items = [
    group("grp_target", "輸血の対象", [
        field("disease_name", "string", "病名", expression="%conditions",
              note="フォームを開いた時点で、転帰「継続」の傷病名(Condition)が初期値として入る(編集可)。"),
        field("purpose", "text", "輸血の必要性", note="輸血が必要な理由と、輸血で期待できること。"),
        choice("products", "使用する血液製剤", PRODUCTS, multiple=True,
               note="一連の輸血治療で使う可能性のある製剤をすべて選ぶ。帳票では選んだ製剤の□が■になる。"),
        field("volume", "string", "予定使用量"),
        field("period", "string", "輸血の予定期間", note="この同意が及ぶ一連の輸血治療の範囲(例: 手術中から術後 1 週間)。"),
    ]),
    group("grp_explain", "説明内容", [
        field("risks", "text", "副作用・合併症", initial=RISKS, note="患者の状態で上がるリスクがあれば書き足す。"),
        field("relief", "text", "健康被害の救済制度", initial=RELIEF),
        field("autologous", "text", "自己血輸血", initial=AUTOLOGOUS,
              note="自己血輸血の適応がない・時間がないなどの事情があれば書き足す。"),
        field("infection_test", "text", "感染症検査と検体の保管", initial=INFECTION),
        field("record_keeping", "text", "記録の保管と調査への使用", initial=RECORD),
        field("no_transfusion", "text", "輸血を行わない場合の見通し", note="輸血をしない場合に予想されることと、代わりになる治療。"),
        field("other_notes", "text", "その他の注意点", initial=OTHER),
    ]),
    group("grp_record", "説明の記録", [
        field("attendees", "string", "同席者",
              note="同席した家族・キーパーソンの氏名と続柄、医療者側の同席者。説明した医師はメタ情報の記入者が持つ。"),
        field("questions", "text", "質問と回答", note="患者・家族からの質問と回答の要点。質問がなければ「質問なし」。"),
        field("remarks", "text", "備考"),
    ]),
]

q = questionnaire(
    SLUG, "TF_CONSENT_01", "輸血療法の説明・同意書",
    "輸血療法(血液製剤・血漿分画製剤・自己血)の説明内容を記録し、患者が署名する同意書を帳票で出すテンプレート。"
    "説明の欄は「輸血療法の実施に関する指針」のインフォームド・コンセントの項目に沿い、患者ごとに変わらない説明は初期値の文で入る。"
    "説明した医師をメタ情報の記入者に、説明日を記入日時に持つ。同意・不同意と署名は帳票の上で記入する。",
    CATEGORY, items)
write_questionnaire(SLUG, q)

# ---- 帳票 ----
t = Layout("輸血療法の説明・同意書")
L, R, X = t.L, t.R, t.X
t.add(text(L, 36, R - L, 22, "輸血療法の説明・同意書", 15, "center"))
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
y = t.row(y, 40, "輸血の必要性"); t.value("purpose", y - 40, 40)
y = t.row(y, 34, "使用する血液製剤"); t.marks("products", PRODUCTS, X + 6, y - 32, 15, 128, per_row=3)
h = 18
y = t.row(y, h, "予定使用量")
t.value("volume", y - h, h, w=150)
t.add(line(X + 160, y - h, X + 160, y), text(X + 164, y - h, 70, h, "輸血の予定期間", 8.5))
t.add(line(X + 234, y - h, X + 234, y))
t.value("period", y - h, h, x=X + 238)
for link_id, label, h in [("risks", "副作用・合併症", 50), ("relief", "健康被害の救済制度", 50),
                          ("autologous", "自己血輸血", 36), ("infection_test", "感染症検査と\n検体の保管", 36),
                          ("record_keeping", "記録の保管と\n調査への使用", 36), ("no_transfusion", "輸血を行わない場合の\n見通し", 40),
                          ("other_notes", "その他の注意点", 36)]:
    y = t.row(y, h, label)
    t.value(link_id, y - h, h)
y = t.row(y, 18, "同席者"); t.value("attendees", y - 18, 18)
y = t.row(y, 40, "質問と回答"); t.value("questions", y - 40, 40)
t.box(top, y)

y += 10
t.add(text(L, y, 120, 14, "上記のとおり説明しました。", 9),
      text(R - 250, y, 40, 14, "説明日", 8), line(R - 210, y + 15, R - 135, y + 15),
      text(R - 128, y, 40, 14, "説明医師", 8), line(R - 88, y + 15, R, y + 15))
t.add(block("qr_authored", R - 208, y + 2, 72, 12, 8.5), block("qr_author", R - 86, y + 2, 86, 12, 9))
y += 30
t.add(text(L, y, R - L, 14, "私は、上記について説明を受け、理解しました。輸血療法について(該当する□に印を付けてください)", 9))
y += 18
for i, s in enumerate(["同意します", "同意しません", "次の製剤を除いて同意します(　　　　　　　　　　　　　　　　　　)"]):
    t.add(text(L + 16, y + i * 16, 12, 14, "□", 10), text(L + 30, y + i * 16, R - L - 30, 14, s, 9))
y += 56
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

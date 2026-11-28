from gen_template_parts import Layout, block, choice, field, group, line, questionnaire, text, write_questionnaire
# 身体的拘束のテンプレート 2 本を生成する。
#   python3 gen_restraint.py → backend/db/seed_data/templates/restraint-start-01.*(帳票付き)・restraint-review-01.questionnaire.json
# 開始時の記録(RESTRAINT_01)は家族への説明書を帳票で出し、観察・評価(RESTRAINT_RV_01)は拘束中に繰り返し書く。
# 記録の要件(態様・時間・心身の状況・緊急やむを得ない理由)と 3 要件(切迫性・非代替性・一時性)、
# 拘束の行為は「身体拘束ゼロへの手引き」の例示に沿う。

CATEGORY = ("8b555dbc-1241-4bae-be70-193973baf1a0", "身体的拘束")
APPLIES = [("yes", "該当"), ("no", "非該当")]
REQUIREMENTS = [
    ("urgency", "切迫性", "患者本人または他の患者等の生命・身体が危険にさらされる可能性が著しく高い。"),
    ("non_substitutability", "非代替性", "身体的拘束のほかに代わりになる看護・介護の方法がない。"),
    ("temporariness", "一時性", "身体的拘束が一時的なものである。"),
]
METHODS = [("trunk", "体幹の抑制"), ("upper_limb", "上肢の抑制"), ("lower_limb", "下肢の抑制"),
           ("mitten", "ミトン型の手袋"), ("jumpsuit", "介護衣(つなぎ服)"), ("chair_belt", "車いす・椅子のベルト"),
           ("bed_rail", "ベッド柵(四方を囲む)"), ("other", "その他")]
BEHAVIORS = [("self_removal", "点滴・チューブ類の自己抜去"), ("fall", "転倒・転落"), ("wound", "創部・皮膚を掻く・触る"),
             ("violence", "他者への危害"), ("other", "その他")]
ALTERNATIVES = [("watch", "見守り・訪室の強化"), ("sensor", "離床センサー"), ("low_bed", "低床ベッド・衝撃吸収マット"),
                ("line_fix", "ライン類の固定の工夫"), ("line_review", "ライン類の早期抜去の検討"),
                ("discomfort", "苦痛・不快の除去"), ("environment", "環境の調整・家族の付き添い"),
                ("drug_review", "薬剤の見直し"), ("other", "その他")]
FINDINGS = [("none", "異常なし"), ("redness", "発赤"), ("abrasion", "擦過傷・表皮剥離"), ("edema", "浮腫"),
            ("circulation", "循環障害(冷感・チアノーゼ・しびれ)"), ("contracture", "関節の拘縮・可動域の低下"),
            ("distress", "苦痛の訴え・抵抗"), ("other", "その他")]
POLICY = ("拘束中は定期的に観察し、皮膚の状態や苦痛の有無を確かめます。拘束を続ける必要があるかを毎日話し合い、"
          "必要がなくなればすぐに解除します。")

def requirement_items():
    items = []
    for link_id, label, definition in REQUIREMENTS:
        items += [choice(link_id, label, APPLIES, note=definition),
                  field(f"{link_id}_note", "string", f"{label}の根拠")]
    return items

# ---- 開始時の記録 ----
start = questionnaire(
    "restraint-start-01", "RESTRAINT_01", "身体的拘束 開始時の記録",
    "身体的拘束を始めるときの判断(3 要件)・患者の心身の状況・拘束の方法と開始日時・試みた代替手段・家族への説明を記録し、"
    "家族に渡す説明書を帳票で出すテンプレート。記録した職員はメタ情報の記入者が持つ。拘束中の観察と継続・解除の判断は"
    "「身体的拘束 観察・評価」に書く。",
    CATEGORY, [
        group("grp_reason", "緊急やむを得ない理由", requirement_items()),
        group("grp_state", "患者の状態", [
            field("mental_state", "text", "心身の状況", note="意識・見当識・せん妄・興奮の程度、身体の状態など、拘束が必要と判断した時点の状況。"),
            choice("behaviors", "防ぎたい危険な行動", BEHAVIORS, multiple=True),
            field("behaviors_note", "string", "危険な行動の詳細"),
        ]),
        group("grp_alternative", "代替手段", [
            choice("alternatives", "試みた代替手段", ALTERNATIVES, multiple=True),
            field("alternatives_note", "text", "代替手段の結果"),
        ]),
        group("grp_method", "拘束の方法", [
            choice("methods", "拘束の方法", METHODS, multiple=True),
            field("site_detail", "string", "部位・用具の詳細", note="左右・用具の種類・時間帯(夜間のみなど)。"),
            field("start_datetime", "dateTime", "開始日時"),
            field("planned_review", "dateTime", "見直しの予定日時"),
            field("physician", "string", "指示医師"),
            field("decision_members", "string", "判断に加わった職員"),
        ]),
        group("grp_explain", "説明", [
            field("explained_to", "string", "説明を受けた方", note="氏名と続柄。本人に説明したなら「本人」。"),
            choice("explain_method", "説明の方法", [("face", "対面"), ("phone", "電話"), ("other", "その他")]),
            field("explain_datetime", "dateTime", "説明日時"),
            field("care_policy", "text", "拘束中の観察と解除の方針", initial=POLICY),
            field("family_response", "text", "本人・家族の意向", note="説明への反応・質問と回答・要望。"),
        ]),
    ])
write_questionnaire("restraint-start-01", start)

# ---- 観察・評価 ----
review = questionnaire(
    "restraint-review-01", "RESTRAINT_RV_01", "身体的拘束 観察・評価",
    "身体的拘束の実施中に、拘束の状態・皮膚と循環の観察・一時解除を記録し、3 要件を見直して継続・一部解除・解除を判断するテンプレート。"
    "勤務帯ごと・日ごとに繰り返し書く。観察した時刻は記入日時が持つ。",
    CATEGORY, [
        group("grp_current", "実施中の拘束", [
            choice("methods", "拘束の方法", METHODS, multiple=True),
            field("site_detail", "string", "部位・用具の詳細"),
        ]),
        group("grp_observe", "観察", [
            choice("findings", "拘束部位の観察", FINDINGS, multiple=True),
            field("findings_note", "string", "観察の詳細"),
            field("patient_state", "text", "患者の状態", note="意識・せん妄・興奮・睡眠など。"),
            choice("temporary_release", "一時解除", [("done", "実施"), ("not_done", "未実施")], children=[
                group("grp_release", "一時解除の内容", [
                    field("release_note", "text", "一時解除中のケア",
                          note="解除した時間帯と、その間に行ったケア(清拭・体位変換・リハビリ・家族の付き添いなど)。"),
                ], enable_when=("temporary_release", "done")),
            ]),
        ]),
        group("grp_reassess", "継続の判断", requirement_items() + [
            choice("decision", "判断", [("continue", "継続"), ("reduce", "一部解除・方法の変更"), ("end", "解除")], children=[
                group("grp_change", "方法の変更", [field("change_detail", "string", "変更後の方法")],
                      enable_when=("decision", "reduce")),
                group("grp_end", "解除", [field("end_datetime", "dateTime", "解除日時")], enable_when=("decision", "end")),
            ]),
            field("decision_reason", "text", "判断の理由"),
            field("decision_members", "string", "判断に加わった職員"),
        ]),
    ])
write_questionnaire("restraint-review-01", review)

# ---- 開始時の説明書(帳票) ----
t = Layout("身体的拘束に関する説明書")
L, R, X = t.L, t.R, t.X
t.add(text(L, 36, R - L, 22, "身体的拘束に関する説明書", 15, "center"))
y = 72.0
t.add(text(L, y, 40, 14, "患者氏名", 8), block("pt_name", L + 42, y + 2, 146, 12, 10),
      line(L + 40, y + 15, L + 205, y + 15), text(L + 190, y, 15, 14, "殿"),
      text(L + 215, y, 40, 14, "患者番号", 8), block("pt_id", L + 257, y + 2, 76, 12),
      line(L + 255, y + 15, L + 335, y + 15),
      text(L + 345, y, 40, 14, "生年月日", 8), block("pt_birthdate", L + 387, y + 2, R - L - 389, 12),
      line(L + 385, y + 15, R, y + 15))
y += 24
t.add(text(L, y, R - L, 26, "患者さんの安全を守るため、やむを得ず身体的拘束を行います。拘束は、次の3つの要件をすべて満たす場合に限り、\n"
                            "必要最小限の範囲と期間で行います。", 8.5, valign="top"))
y += 30

top = y
for link_id, label, definition in REQUIREMENTS:
    h = 34
    y = t.row(y, h, label)
    t.add(text(X + 4, y - h + 2, R - X - 70, 13, definition, 7.5))
    t.marks(link_id, [("yes", "該当")], R - 60, y - h + 1, 14, 56)
    t.value(f"{link_id}_note", y - h + 15, 18)
y = t.row(y, 44, "患者さんの状態"); t.value("mental_state", y - 44, 44)
y = t.row(y, 32, "防ぎたい危険な行動"); t.marks("behaviors", BEHAVIORS, X + 6, y - 30, 14, 132, per_row=3, size=8)
y = t.row(y, 46, "試みた代替手段"); t.marks("alternatives", ALTERNATIVES, X + 6, y - 44, 14, 132, per_row=3, size=8)
y = t.row(y, 46, "拘束の方法"); t.marks("methods", METHODS, X + 6, y - 44, 14, 132, per_row=3, size=8)
y = t.row(y, 18, "部位・用具の詳細"); t.value("site_detail", y - 18, 18)
h = 18
y = t.row(y, h, "開始日時")
t.value("start_datetime", y - h, h, w=110)
t.add(line(X + 120, y - h, X + 120, y), text(X + 124, y - h, 80, h, "見直しの予定日時", 8.5), line(X + 204, y - h, X + 204, y))
t.value("planned_review", y - h, h, x=X + 208, w=110)
y = t.row(y, 36, "拘束中の観察と\n解除の方針"); t.value("care_policy", y - 36, 36)
t.box(top, y)

y += 10
t.add(text(L, y, 120, 14, "上記のとおり説明しました。", 9),
      text(R - 250, y, 40, 14, "説明日時", 8), line(R - 210, y + 15, R - 135, y + 15),
      text(R - 128, y, 40, 14, "説明者", 8), line(R - 88, y + 15, R, y + 15),
      block("explain_datetime", R - 208, y + 2, 72, 12, 8.5), block("qr_author", R - 86, y + 2, 86, 12, 9))
y += 26
t.add(text(L, y, R - L, 14, "上記について説明を受けました。", 9))
y += 22
for label in ["日付", "氏名"]:
    t.add(text(L + 16, y, 60, 16, label, 9), line(L + 76, y + 16, L + 300, y + 16))
    if label == "日付":
        t.add(text(L + 76, y, 224, 16, "　　　　年　　　月　　　日", 9))
    else:
        t.add(text(L + 310, y, 30, 16, "続柄", 9), line(L + 340, y + 16, L + 420, y + 16))
    y += 24
t.write("restraint-start-01")
print("bottom", y)

from gen_template_parts import choice, field, group, number, questionnaire, write_questionnaire
# チーム医療の回診記録のテンプレートを生成する。
#   python3 gen_team_rounds.py → backend/db/seed_data/templates/nst-round-01・palliative-round-01 の .questionnaire.json
# どちらも AST 回診記録(ast-round-01)と同じく「状況 → 評価 → 提案と主治医の受け入れ」の順。
# 次回回診日は回診記録のモーダルが持つので、テンプレートには置かない。

CATEGORY = ("513f43c9-d430-4bfa-a493-a89c53a3c8ab", "チーム回診")
ACCEPTED = [("accepted", "受け入れ"), ("partial", "一部受け入れ"), ("declined", "受け入れず"), ("unconfirmed", "未確認")]

def proposal_group(options):
    return group("grp_proposal", "提案", [
        choice("proposal", "提案", options, multiple=True),
        field("proposal_detail", "text", "提案の内容"),
        choice("accepted", "主治医の受け入れ", ACCEPTED),
    ])

# ---- NST ----
NST_BMI = ("iif(descendants().where(linkId = 'height').answer.exists() and descendants().where(linkId = 'weight').answer.exists(), "
           "(descendants().where(linkId = 'weight').answer.value.first() / ((descendants().where(linkId = 'height').answer.value.first() / 100)"
           " * (descendants().where(linkId = 'height').answer.value.first() / 100))).round(1), {})")
nst = questionnaire(
    "nst-round-01", "NST_ROUND_01", "NST 回診記録",
    "栄養サポートチーム(NST)の回診・介入の記録。身体計測と栄養摂取の状況、栄養状態の評価と目標量、主治医への提案と受け入れを残す。"
    "チーム医療の回診記録の既定テンプレートに設定して使う。",
    CATEGORY, [
        group("grp_body", "身体計測", [
            number("height", "decimal", "身長", "cm", expression="%bodyHeight", decimals=1, min_value=0, max_value=250),
            number("weight", "decimal", "体重", "kg", expression="%bodyWeight", decimals=1, min_value=0, max_value=300),
            number("bmi", "decimal", "BMI", "kg/m2", calculated=NST_BMI, decimals=1),
            field("weight_change", "string", "体重の変化", note="期間と変化量(例: 1 か月で -3 kg)。"),
        ]),
        group("grp_intake", "栄養摂取", [
            field("diet", "string", "現在の食事", expression="%mealDiet"),
            choice("intake_amount", "経口摂取量", [("full", "ほぼ全量"), ("three_quarters", "3/4 程度"), ("half", "半量程度"),
                                               ("quarter", "1/4 程度"), ("little", "ほとんど摂れない"), ("npo", "絶食")]),
            choice("route", "投与経路", [("oral", "経口"), ("ng_tube", "経鼻胃管"), ("gastrostomy", "胃瘻・腸瘻"),
                                       ("ppn", "末梢静脈栄養"), ("tpn", "中心静脈栄養")], multiple=True),
            number("current_energy", "integer", "現在の投与熱量", "kcal", min_value=0, max_value=5000),
            number("current_protein", "decimal", "現在の投与蛋白質", "g", decimals=1, min_value=0, max_value=300),
            choice("swallowing", "嚥下機能", [("normal", "問題なし"), ("mild", "軽度の障害"), ("moderate", "中等度以上の障害"),
                                          ("not_evaluated", "未評価")]),
            choice("gi_symptoms", "消化器症状", [("none", "なし"), ("nausea", "悪心・嘔吐"), ("diarrhea", "下痢"),
                                            ("constipation", "便秘"), ("distension", "腹部膨満"), ("other", "その他")], multiple=True),
            field("labs", "text", "検査値", expression="%labResults",
                  note="最新の検体検査結果が入る。Alb・TP・Hb・リンパ球数・CRP・電解質など栄養評価に使う値を残して直す。"),
        ]),
        group("grp_assess", "評価", [
            choice("nutrition_status", "栄養状態", [("normal", "低栄養なし"), ("risk", "低栄養のリスクあり"),
                                                 ("moderate", "中等度の低栄養"), ("severe", "重度の低栄養")]),
            number("target_energy", "integer", "目標熱量", "kcal", expression="%targetEnergyMin", min_value=0, max_value=5000),
            number("target_protein", "integer", "目標蛋白質", "g", expression="%targetProteinMin", min_value=0, max_value=300),
            field("assessment", "text", "評価"),
        ]),
        proposal_group([("continue", "現行の継続"), ("oral_adjust", "食種・食形態の変更"), ("supplement", "栄養補助食品の追加"),
                        ("enteral", "経腸栄養の開始・変更"), ("parenteral", "静脈栄養の開始・変更"), ("dose", "投与量の調整"),
                        ("swallow", "嚥下評価・訓練"), ("test", "追加の検査"), ("drug", "薬剤の調整")]),
    ])
write_questionnaire("nst-round-01", nst)

# ---- 緩和ケア ----
SEVERITY = [("none", "なし"), ("mild", "軽度"), ("moderate", "中等度"), ("severe", "高度")]
palliative = questionnaire(
    "palliative-round-01", "PALL_ROUND_01", "緩和ケア 回診記録",
    "緩和ケアチームの回診・介入の記録。全身状態と身体症状・精神症状、鎮痛薬の使用、病状の理解と本人の希望、家族の状況を評価し、"
    "主治医への提案と受け入れを残す。チーム医療の回診記録の既定テンプレートに設定して使う。",
    CATEGORY, [
        group("grp_general", "全身状態", [
            field("disease", "string", "対象疾患", expression="%conditions"),
            choice("ps", "ECOG PS", [("0", "0"), ("1", "1"), ("2", "2"), ("3", "3"), ("4", "4")],
                   note="0: 無症状 / 1: 軽い労働は可 / 2: 日中の半分以上は起きている / 3: 日中の半分以上を臥床 / 4: 終日臥床。"),
        ]),
        group("grp_pain", "疼痛", [
            number("pain_nrs", "integer", "疼痛 NRS", "", min_value=0, max_value=10),
            field("pain_detail", "text", "部位・性状・パターン", note="部位、侵害受容性 / 神経障害性、持続痛 / 突出痛、増悪因子。"),
            field("analgesics", "text", "鎮痛薬・症状緩和の薬剤", expression="%activeMedications",
                  note="投与中の処方薬が入る。オピオイド・鎮痛補助薬・制吐薬など関係するものを残し、注射は書き足す。"),
            number("rescue_count", "integer", "レスキューの使用回数(24 時間)", "回", min_value=0, max_value=50),
            field("side_effects", "string", "鎮痛薬の副作用", note="便秘・悪心・眠気・せん妄など。"),
        ]),
        group("grp_symptoms", "身体症状", [
            choice("dyspnea", "呼吸困難", SEVERITY),
            choice("nausea", "悪心・嘔吐", SEVERITY),
            choice("fatigue", "倦怠感", SEVERITY),
            choice("anorexia", "食欲不振", SEVERITY),
            choice("constipation", "便秘", SEVERITY),
            choice("insomnia", "不眠", SEVERITY),
            field("symptoms_note", "text", "身体症状の詳細"),
        ]),
        group("grp_mental", "精神症状", [
            choice("anxiety", "不安", SEVERITY),
            choice("depression", "抑うつ", SEVERITY),
            choice("delirium", "せん妄", [("none", "なし"), ("suspected", "疑い"), ("present", "あり")]),
            field("mental_note", "text", "精神症状の詳細"),
        ]),
        group("grp_intention", "意向と家族", [
            choice("understanding", "病状の理解(本人)", [("sufficient", "十分"), ("partial", "一部"), ("insufficient", "不十分"),
                                                    ("unknown", "確認できない")]),
            field("wishes", "text", "本人の希望・療養の目標"),
            choice("place", "希望する療養場所", [("home", "自宅"), ("hospital", "病院"), ("pcu", "緩和ケア病棟"),
                                              ("facility", "施設"), ("undecided", "未定")]),
            field("family", "text", "家族の状況・ケア", note="キーパーソン、家族の理解と負担、必要な支援。"),
        ]),
        group("grp_assess", "評価", [field("assessment", "text", "評価")]),
        proposal_group([("analgesic", "鎮痛薬の開始・調整"), ("opioid_switch", "オピオイドスイッチング"),
                        ("symptom_drug", "症状緩和の薬剤の調整"), ("non_drug", "非薬物療法"), ("mental", "精神症状への対応"),
                        ("decision", "意思決定の支援"), ("family", "家族のケア"), ("discharge", "退院・在宅移行の支援"),
                        ("consult", "他の職種・診療科への相談")]),
    ])
write_questionnaire("palliative-round-01", palliative)

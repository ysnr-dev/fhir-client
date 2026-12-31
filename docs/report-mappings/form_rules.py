# 同梱の様式の、紙面に出ない設定(チェックのグループ・計算・宛先・紹介台帳)の一覧。
# 生成スクリプトが書き出すときに当てる。ここだけを直したときは、紙面を作り直さずに同梱の JSON へ当てられる:
#   python3 form_rules.py
#
# groups  … グループの名前 → 項目のラベル。1 つだけ選べるチェックだけをグループにする(「なし」とほかの複数が並ぶ欄はグループにしない)。
#           ALL はラベルが「グループの名前：」で始まる項目すべて。文字列の並びは「グループの名前：」を補ったラベル、
#           (見出し, 並び) は「見出し：」を補ったラベル。見出しが None なら補わない。
# sums    … 合計を入れる項目の id → 元の項目の id の並び。
# partner … 項目の id → 「宛先」で入れる内容。
# referral … 紹介台帳に載せる様式の種類。
import json, os, sys

TEMPLATES_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../backend/db/seed_data/templates")
ALL = "*"
CARE_LEVELS = (None, ["要支援1", "要支援2", "要介護1", "要介護2", "要介護3", "要介護4", "要介護5"])


def every(*names):
    return {name: ALL for name in names}


def severity(*parts):
    """主治医意見書の「程度：軽 中 重」。"""
    return {f"{part}（程度）": (None, [f"{part}（程度：{level}）" for level in "軽中重"]) for part in parts}


def fim_sums():
    motor = ["eating", "grooming", "bathing", "dress_upper", "dress_lower", "toileting", "bladder", "bowel",
             "transfer_bed", "transfer_toilet", "transfer_tub", "walk", "stairs"]
    cognitive = ["comprehension", "expression", "social", "problem", "memory"]
    bi = ["eating", "grooming", "bathing", "dressing", "toileting", "bladder", "bowel", "transfer", "mobility", "stairs"]
    sums = {}
    for when in ("start", "now"):
        sums[f"f_fim_motor_total_{when}"] = [f"f_fim_{code}_{when}" for code in motor]
        sums[f"f_fim_cognitive_total_{when}"] = [f"f_fim_{code}_{when}" for code in cognitive]
        sums[f"f_fim_total_{when}"] = [f"f_fim_motor_total_{when}", f"f_fim_cognitive_total_{when}"]
        sums[f"f_bi_total_{when}"] = [f"f_bi_{code}_{when}" for code in bi]
    return sums


ORAL_FUNCTIONS = ["hygiene", "dryness", "bite", "lip", "tip", "back", "pressure", "chew", "swallow"]
ORAL_PLANS = ["口腔内の衛生", "口腔内の乾燥", "咬む力", "口唇の動き", "舌尖の動き", "奥舌の動き", "舌の力", "咀嚼の機能", "嚥下の機能"]
OCCLUSION = {"咬合接触": ["あり", "なし"], "咬合接触（側）": ("咬合接触", ["片側", "両側"])}
GLIM_SEVERITY = ("GLIM", ["中等度低栄養", "重度低栄養"])
ADL = ["自立", "介助", "非実施"]
MOVE_IN_BED = "床上移動（寝返り、ずり這い移動、四つ這い移動など）"

RULES = {
    "care-opinion-form-01": {"groups": {
        **every("性別", "介護サービス計画作成等への利用", "意見書作成回数", "症状としての安定性", "障害高齢者の日常生活自立度",
                "認知症高齢者の日常生活自立度", "短期記憶", "日常の意思決定を行うための認知能力", "自分の意思の伝達能力",
                "その他の精神・神経症状", "専門医受診", "利き腕", "過去６ヶ月の体重の変化", "屋外歩行", "車いすの使用", "食事行為",
                "現在の栄養状態", "生活機能の維持・改善の見通し", "留意事項（血圧）", "留意事項（摂食）", "留意事項（嚥下）",
                "留意事項（移動）", "留意事項（運動）", "感染症"),
        "他科受診": ["有", "無"],
        "BPSD": ["無", "有"],
        **severity("麻痺：右上肢", "麻痺：左上肢", "麻痺：右下肢", "麻痺：左下肢", "麻痺：その他", "筋力の低下", "関節の拘縮",
                   "関節の痛み", "褥瘡", "その他の皮膚疾患"),
    }},
    "dental-care-manager-info-form-01": {"groups": every("連携すべきサービス", "社会生活面の課題")},
    "dental-home-care-plan-form-01": {"groups": {
        **every("性別", "基礎疾患", "服薬", "肺炎の既往", "低栄養リスク", "口腔衛生の状況", "口腔乾燥", "義歯（上顎）",
                "義歯製作等の必要性（上顎）", "義歯（下顎）", "義歯製作等の必要性（下顎）", "舌の運動", "頬、口唇の動き", "開口量",
                "軟口蓋の動き", "咀嚼運動", "発音の状況", "頸部可動域", "座位保持", "むせ", "水分", "口腔清掃の状況"),
        **{name: ["なし", "あり"] for name in ("う蝕", "歯周疾患", "口腔軟組織疾患", "経管栄養")},
        **{f"{name}（緊急性）": (name, ["治療の緊急性なし", "治療の緊急性あり"]) for name in ("う蝕", "歯周疾患", "口腔軟組織疾患")},
        "経口摂取": ("経管栄養", ["一部経口摂取あり", "経口摂取なし"]),
        **OCCLUSION,
    }},
    "dental-hygiene-guidance-form-01": {"groups": every(
        "口腔機能実地指導", "プラークの付着", "歯石", "舌苔", "義歯の清掃状態", "むし歯")},
    "dental-plan-initial-form-01": {"groups": every(
        "服薬", "4mm以上の歯周ポケット", "歯の動揺", "歯肉の腫れ", "プラーク・歯石の付着状況", "むし歯")},
    "dental-plan-continued-form-01": {"groups": every(
        "4mm以上の歯周ポケット", "歯の動揺", "歯肉の腫れ", "プラーク・歯石の付着状況", "むし歯")},
    "lifestyle-plan-form-01": {"groups": {
        **every("性別", "血糖", "栄養状態"),
        "初回・継続": (None, ["初回", "継続"]),
    }},
    "nutrition-info-form-01": {"groups": {
        **every("性別", "嚥下調整食（主食）", "嚥下調整食（副食）", "嚥下調整食（とろみ）"),
        "体重変化": ["変化なし", "過去"],
        "体重変化（期間）": ("体重変化", ["週間", "カ月"]),
        "体重変化（増減）": ("体重変化", ["増加", "減少"]),
        "GLIM": ["非対応", "低栄養非該当", "低栄養"],
        "GLIM（重症度）": GLIM_SEVERITY,
    }},
    "oral-hypofunction-plan-form-01": {"groups": {
        **every("性別", "服用薬剤", "肺炎の既往", "体格指数", "食事形態", "食欲", "プラーク", "歯肉の炎症", "歯の動揺",
                *[f"口腔機能（{code}）" for code in ORAL_FUNCTIONS], *[f"管理計画（{name}）" for name in ORAL_PLANS]),
        "体重の変化": ["なし", "あり"],
        "体重の変化（増減）": ("体重の変化", ["増", "減"]),
    }},
    "perio-report-form-01": {"groups": every(
        "4mm以上のポケット", "歯の動揺", "歯肉の腫れや出血", "プラークの付着", "むし歯", "根の病気", "舌苔", "粘膜の異常",
        "口腔内の乾燥", "口腔粘膜炎", "義歯の使用", "汚れ", "義歯の適合")},
    "psych-special-visiting-nurse-order-form-01": {"groups": every("複数名訪問の必要性", "短時間訪問の必要性")},
    "psych-visiting-nurse-order-form-01": {"groups": every(
        "病名告知", "複数名訪問の必要性", "短時間訪問の必要性", "複数回訪問の必要性", "認知症の状況")},
    "recovery-oral-plan-form-01": {"groups": {
        **every("区分", "病棟の種別", "肺炎の既往", "低栄養のリスク", "口腔衛生", "口腔乾燥", "う蝕", "歯周病", "口腔粘膜",
                "義歯の適合", "むせ", "水分"),
        **OCCLUSION,
    }},
    "referral-form-01": {
        "referral": "outbound",
        "partner": {"f_dest_org": "name", "f_dest_dept": "department", "f_dest_doctor": "practitioner", "f_purpose": "purpose"},
    },
    "referral-reply-form-01": {
        "referral": "reply",
        "partner": {"f_dest_org": "name", "f_dest_dept": "department", "f_dest_doctor": "practitioner"},
        "groups": every("今後の方針"),
    },
    "rehab-comprehensive-form-01": {"groups": {
        **every(MOVE_IN_BED, "整容", "更衣", "家事", "書字", "PC・スマートフォン・ICT", "FOIS"),
        **{name: ADL for name in ("屋内移動", "屋外移動", "自動車運転", "公共交通機関利用", "食事")},
        **{name: ["自立", "介助"] for name in ("排泄（移乗以外）", "入浴", "コミュニケーション")},
    }},
    "rehab-plan-form-01": {
        "groups": {
            **every("性別", "不整脈", "寝返り", "座位保持", "起き上がり", "立位保持", "立ち上がり", "嚥下調整食", "GLIM 以外の評価",
                    "義歯の使用", "歯肉の腫れ、出血", "歯の汚れ", "奥歯でかみしめられる"),
            "GLIM": ["低栄養非該当", "低栄養"],
            "GLIM（重症度）": GLIM_SEVERITY,
            "要介護度": (None, [f"要支援状態区分：{n}" for n in range(1, 3)] + [f"要介護状態区分：{n}" for n in range(1, 6)]),
        },
        "sums": fim_sums(),
    },
    "suction-order-form-01": {"groups": {
        **every("障害程度区分", "胃ろう・腸ろうカテーテル"),
        "要介護度": CARE_LEVELS,
    }},
    "visiting-nurse-order-form-01": {"groups": {
        **every("寝たきり度", "認知症の状況", "人工呼吸器", "他の訪問看護ステーションへの指示",
                "たんの吸引等実施のための訪問介護事業所への指示"),
        "要介護度": CARE_LEVELS,
        "褥瘡の深さ（DESIGN-R2020）": ("褥瘡の深さ", ["DESIGN-R2020 D3", "DESIGN-R2020 D4", "DESIGN-R2020 D5"]),
        "褥瘡の深さ（NPUAP）": ("褥瘡の深さ", ["NPUAP Ⅲ度", "NPUAP Ⅳ度"]),
    }},
}


def group_labels(name, members, checks):
    if members == ALL:
        labels = [f["label"] for f in checks if f["label"].startswith(f"{name}：")]
    else:
        prefix, items = members if isinstance(members, tuple) else (name, members)
        labels = [item if prefix is None else f"{prefix}：{item}" for item in items]
    assert len(labels) > 1, f"グループの項目が足りない: {name}"
    return labels


def apply_rules(slug, layout):
    """layout に設定を当てる(前に当てた設定は消してから当てる)。"""
    rules = RULES.get(slug, {})
    fields = layout["fields"]
    checks = [f for f in fields if f["type"] == "checkbox"]
    by_id = {f["id"]: f for f in fields}
    for f in fields:
        for key in ("group", "calculation", "partner_field"):
            f.pop(key, None)
    for name, members in rules.get("groups", {}).items():
        for label in group_labels(name, members, checks):
            found = [f for f in checks if f["label"] == label]
            assert len(found) == 1, f"{slug}: 項目が 1 つに決まらない: {label}({len(found)} 件)"
            assert "group" not in found[0], f"{slug}: 2 つのグループに入っている: {label}"
            found[0]["group"] = name
    for id, sources in rules.get("sums", {}).items():
        assert by_id[id]["type"] == "text" and all(source in by_id for source in sources), f"{slug}: 計算の項目が無い: {id}"
        by_id[id]["calculation"] = {"kind": "sum", "fields": sources}
    for id, code in rules.get("partner", {}).items():
        assert by_id[id]["type"] in ("text", "textarea"), f"{slug}: 宛先を入れられない: {id}"
        by_id[id]["partner_field"] = code
    layout.pop("referral", None)
    if "referral" in rules:
        items = list(layout.items())
        layout.clear()
        for key, value in items:
            layout[key] = value
            if key == "schema_version":
                layout["referral"] = rules["referral"]
    return layout


if __name__ == "__main__":
    directory = sys.argv[1] if len(sys.argv) > 1 else TEMPLATES_DIR
    for slug in RULES:
        path = os.path.join(directory, f"{slug}.json")
        with open(path, encoding="utf-8") as f:
            export = json.load(f)
        layout = apply_rules(slug, export["template"]["layout"])
        with open(path, "w", encoding="utf-8") as f:
            json.dump(export, f, ensure_ascii=False, indent=2)
        groups = {f["group"] for f in layout["fields"] if "group" in f}
        print(f"{slug}: グループ {len(groups)}、計算 {sum('calculation' in f for f in layout['fields'])}")

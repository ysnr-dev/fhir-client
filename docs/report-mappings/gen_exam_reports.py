from gen_template_parts import choice, field, group, number, questionnaire, write_questionnaire
# 所見レポートの「所見」に貼るテンプレート(心臓超音波・腹部超音波・ERCP)を生成する。
#   python3 gen_exam_reports.py → backend/db/seed_data/templates/physio-tte-report-01・physio-abdus-report-01・endoscopy-ercp-report-01
# 既存の心電図・上部/大腸内視鏡の所見(exam-report-templates.md)と同じく、記入しなかった項目は所見の文面に出ない。
# 判定・診断はレポートの「判定」「診断」欄に書くので、テンプレートには持たない。

CATEGORY = ("25675b10-0ef3-4425-83c4-c1f8c3015cca", "検査")
NONE_PRESENT = [("none", "なし"), ("present", "あり")]
REGURG = [("none", "なし"), ("trivial", "微量"), ("mild", "軽度"), ("moderate", "中等度"), ("severe", "高度")]
STENOSIS = [("none", "なし"), ("mild", "軽度"), ("moderate", "中等度"), ("severe", "高度")]
FLUID = [("none", "なし"), ("small", "少量"), ("moderate", "中等量"), ("large", "多量")]
VISIBILITY = [("good", "良好"), ("fair", "やや不良"), ("poor", "不良")]

def ratio(numerator, denominator):
    """2 つの回答の比(小数 1 桁)。どちらかが無ければ空。"""
    a = f"descendants().where(linkId = '{numerator}').answer.value.first()"
    b = f"descendants().where(linkId = '{denominator}').answer.value.first()"
    return f"iif({a}.exists() and {b}.exists() and {b} > 0, ({a} / {b}).round(1), {{}})"

def mm(link_id, text, max_value=100):
    return number(link_id, "decimal", text, "mm", decimals=1, min_value=0, max_value=max_value)

# ---- 心臓超音波 ----
tte = questionnaire(
    "physio-tte-report-01", "PHY_TTE_RPT_01", "心臓超音波 所見",
    "生理検査の所見レポート(経胸壁心臓超音波)の「所見」に貼るテンプレート。左室の大きさと収縮能・拡張能、左房と大動脈、右心系、弁、"
    "心膜の順に計測値と評価を書く。E/A と E/e' は入力した値から自動で計算する。記入しなかった項目は所見の文面に出ない。"
    "判定はレポートの「判定」欄に書く。",
    CATEGORY, [
        group("grp-basic", "検査条件", [
            choice("image-quality", "描出", VISIBILITY),
            choice("rhythm", "調律", [("sinus", "洞調律"), ("af", "心房細動"), ("other", "その他")]),
            number("hr", "integer", "心拍数", "回/分", min_value=0, max_value=300),
        ]),
        group("grp-lv", "左室", [
            mm("lvdd", "LVDd"), mm("lvds", "LVDs"), mm("ivst", "IVSTd", 50), mm("pwt", "LVPWTd", 50),
            number("ef", "integer", "LVEF", "%", min_value=0, max_value=100),
            choice("ef-method", "LVEF の計測法", [("simpson", "modified Simpson 法"), ("teichholz", "Teichholz 法"),
                                               ("visual", "目視")]),
            choice("wall-motion", "壁運動", [("normal", "正常"), ("regional", "局所壁運動異常"), ("diffuse", "びまん性壁運動低下")],
                   children=[group("grp-regional", "局所壁運動異常", [
                       field("wall-motion-site", "string", "部位", note="冠動脈の支配域や AHA の区域で書く(例: 前壁中隔 seg 7・8 akinesis)。"),
                   ], enable_when=("wall-motion", "regional"))]),
        ]),
        group("grp-diastolic", "拡張能", [
            number("e-wave", "integer", "E", "cm/s", min_value=0, max_value=300),
            number("a-wave", "integer", "A", "cm/s", min_value=0, max_value=300),
            number("e-a", "decimal", "E/A", "", calculated=ratio("e-wave", "a-wave"), decimals=1),
            number("dct", "integer", "DcT", "ms", min_value=0, max_value=1000),
            number("e-prime", "decimal", "e'(中隔)", "cm/s", decimals=1, min_value=0, max_value=50),
            number("e-e-prime", "decimal", "E/e'", "", calculated=ratio("e-wave", "e-prime"), decimals=1),
        ]),
        group("grp-la", "左房・大動脈", [
            mm("lad", "LAD"),
            number("lavi", "decimal", "LAVI", "mL/m2", decimals=1, min_value=0, max_value=300),
            mm("aod", "AoD"),
        ]),
        group("grp-rv", "右心系", [
            mm("tapse", "TAPSE", 50),
            number("trpg", "integer", "TRPG", "mmHg", min_value=0, max_value=200),
            mm("ivc", "IVC 径", 50),
            choice("ivc-collapse", "IVC の呼吸性変動", [("normal", "50% 以上"), ("reduced", "50% 未満")]),
        ]),
        group("grp-valve", "弁", [
            choice("as", "大動脈弁狭窄", STENOSIS),
            number("av-vmax", "decimal", "AV 最大血流速度", "m/s", decimals=1, min_value=0, max_value=10),
            number("av-mpg", "integer", "AV 平均圧較差", "mmHg", min_value=0, max_value=200),
            number("ava", "decimal", "AVA", "cm2", decimals=2, min_value=0, max_value=10),
            choice("ar", "大動脈弁逆流", REGURG),
            choice("ms", "僧帽弁狭窄", STENOSIS),
            choice("mr", "僧帽弁逆流", REGURG),
            choice("tr", "三尖弁逆流", REGURG),
            choice("pr", "肺動脈弁逆流", REGURG),
            field("valve-detail", "text", "弁の所見", note="弁の形態(石灰化・逸脱・疣贅)、逆流の機序、人工弁など。"),
        ]),
        group("grp-other", "心膜・その他", [
            choice("pericardial-effusion", "心嚢液", FLUID),
            choice("other-findings", "その他の所見", [("thrombus", "心内血栓"), ("vegetation", "疣贅"), ("shunt", "短絡"),
                                                  ("mass", "腫瘤"), ("other", "その他")], multiple=True),
            field("other-detail", "text", "補足", note="前回との比較もここに書く。"),
        ]),
    ])
write_questionnaire("physio-tte-report-01", tte)

# ---- 腹部超音波 ----
def organ(link_id, text, options, extra=None, note=None):
    return group(f"grp-{link_id}", text, [choice(link_id, "所見", options, multiple=True), *(extra or []),
                                          field(f"{link_id}-detail", "string", "詳細", note=note)])

NORMAL = ("normal", "異常なし")
abdus = questionnaire(
    "physio-abdus-report-01", "PHY_ABUS_RPT_01", "腹部超音波 所見",
    "生理検査の所見レポート(腹部超音波)の「所見」に貼るテンプレート。臓器ごとに所見を選び、大きさ・部位などを詳細に書く。"
    "記入しなかった臓器は所見の文面に出ない。判定はレポートの「判定」欄に書く。",
    CATEGORY, [
        group("grp-basic", "検査条件", [
            choice("visibility", "描出", VISIBILITY),
            field("visibility-note", "string", "描出の制限", note="腸管ガス・体格などで描出が不十分だった臓器や部位。"),
        ]),
        organ("liver", "肝臓", [NORMAL, ("enlarged", "腫大"), ("atrophy", "萎縮"), ("fatty", "脂肪肝"),
                                ("chronic", "慢性肝障害の所見"), ("cyst", "嚢胞"), ("hemangioma", "血管腫"),
                                ("mass", "腫瘤"), ("other", "その他")],
              note="腫瘤は区域・大きさ・エコーレベル・境界を書く。"),
        organ("gallbladder", "胆嚢", [NORMAL, ("stone", "結石"), ("polyp", "ポリープ"), ("wall", "壁肥厚"),
                                      ("enlarged", "腫大"), ("sludge", "胆泥"), ("removed", "摘出後"), ("other", "その他")]),
        organ("bile-duct", "胆管", [NORMAL, ("dilated", "拡張"), ("stone", "結石"), ("other", "その他")],
              extra=[mm("cbd", "総胆管径", 50)]),
        organ("pancreas", "膵臓", [NORMAL, ("poor", "描出不良"), ("duct", "膵管拡張"), ("cyst", "嚢胞"),
                                   ("mass", "腫瘤"), ("atrophy", "萎縮"), ("other", "その他")],
              extra=[mm("mpd", "主膵管径", 30)]),
        organ("spleen", "脾臓", [NORMAL, ("enlarged", "腫大"), ("accessory", "副脾"), ("mass", "腫瘤"), ("other", "その他")]),
        organ("kidney-r", "右腎", [NORMAL, ("stone", "結石"), ("cyst", "嚢胞"), ("hydro", "水腎症"), ("atrophy", "萎縮"),
                                   ("mass", "腫瘤"), ("other", "その他")]),
        organ("kidney-l", "左腎", [NORMAL, ("stone", "結石"), ("cyst", "嚢胞"), ("hydro", "水腎症"), ("atrophy", "萎縮"),
                                   ("mass", "腫瘤"), ("other", "その他")]),
        organ("bladder", "膀胱・前立腺・子宮", [NORMAL, ("wall", "膀胱壁肥厚"), ("mass", "腫瘤"), ("prostate", "前立腺腫大"),
                                                ("uterus", "子宮・付属器の異常"), ("other", "その他")]),
        organ("aorta", "腹部大動脈", [NORMAL, ("aneurysm", "瘤"), ("plaque", "プラーク"), ("other", "その他")],
              extra=[mm("aorta-diameter", "最大短径")]),
        group("grp-other", "腹水・その他", [
            choice("ascites", "腹水", FLUID),
            choice("lymph-node", "リンパ節腫大", NONE_PRESENT),
            field("other-detail", "text", "補足", note="前回との比較もここに書く。"),
        ]),
    ])
write_questionnaire("physio-abdus-report-01", abdus)

# ---- ERCP(JED 用語集[基本情報] Ver.5.0.3 ～ERCP～ の統一表記。更新履歴の ⇒ の訂正を当てた表記) ----
OTHER = ("other", "その他")
ercp = questionnaire(
    "endoscopy-ercp-report-01", "END_ERCP_RPT_01", "ERCP 所見",
    "内視鏡の所見レポート(ERCP)の「所見」に貼るテンプレート。検査時情報・挿管・造影範囲・偶発症は JED 用語集[基本情報]～ERCP～の"
    "統一表記を選択肢に転記し、胆管・膵管・乳頭の所見と処置は自由文で書く(JED 診断処置用語の選択肢化は別途)。"
    "記入しなかった項目は所見の文面に出ない。",
    CATEGORY, [
        group("grp-exam", "検査時情報", [
            choice("exam-antispasmodic", "鎮痙剤使用", [("l-menthol", "ｌ－メントール"), ("anticholinergic", "抗コリン薬"),
                                                     ("glucagon", "グルカゴン"), ("none", "なし")], multiple=True),
            choice("exam-sedation", "鎮静・鎮痛・麻酔", [("bzd", "BZD"), ("analgesic", "鎮痛薬"), ("propofol", "プロポフォール"),
                                                    ("dex", "DEX"), ("general", "全身麻酔"), ("none", "なし")], multiple=True),
            choice("exam-insufflation", "送気", [("co2", "CO2"), ("air", "空気")]),
            choice("exam-reach", "到達部位", [("esophagus", "食道"), ("stomach", "胃"), ("bulb", "十二指腸球部"),
                                           ("descending", "十二指腸下行脚"), ("major", "主乳頭"), ("minor", "副乳頭"),
                                           ("anastomosis", "膵管胆管吻合部")]),
            choice("exam-ie", "画像強調観察", [("idus", "IDUS"), OTHER], multiple=True),
            number("exam-papilla-time", "integer", "乳頭部までの到達時間", "分", min_value=0, max_value=600),
            number("exam-total-time", "integer", "全施行時間", "分", min_value=0, max_value=600),
            number("exam-fluoro-time", "integer", "全照射時間", "分", min_value=0, max_value=600),
            choice("exam-prior", "施行前の治療の有無", [("none", "無し"), ("bile-est", "胆管EST"), ("panc-est", "膵管EST"),
                                                    ("minor-est", "副膵管EST"), ("bile-stent", "胆道ステント"),
                                                    ("panc-stent", "膵管ステント"), ("bile-epbd", "胆管EPBD"),
                                                    ("panc-epbd", "膵管EPBD"), ("minor-epbd", "副膵管EPBD")], multiple=True),
        ]),
        group("grp-cannulation", "挿管", [
            choice("difficulty", "ERCP難度", [(c.replace(" ", "").lower(), c) for c in
                                            ["Grade 1", "Grade 1X", "Grade 2", "Grade 2X", "Grade 3", "Grade 3X"]]),
            choice("bile-cannulation", "胆管挿管", [("success", "胆管成功"), ("failure", "胆管不成功"), ("not-done", "胆管造影せず"),
                                                 ("deep", "深部挿管"), OTHER]),
            choice("panc-cannulation", "膵管挿管", [("success", "膵管成功"), ("failure", "膵管不成功"), ("deep", "深部挿管"),
                                                 ("not-done", "膵管造影せず"), OTHER]),
            choice("first-approach", "最初の胆管へのアプローチ法",
                   [("cannula-contrast", "カニュラ＋造影剤"), ("cannula-gw", "カニュラ＋ガイドワイヤー"),
                    ("papillotome-contrast", "パピロトミーナイフ＋造影剤"), ("papillotome-gw", "パピロトミーナイフ＋ガイドワイヤー"),
                    ("eus", "EUSガイド下"), OTHER, ("not-biliary", "胆道非目的")], horizontal=False),
            choice("approach-count", "深部挿入までの乳頭へのアプローチ回数",
                   [("1", "1回"), ("2", "2回"), ("3", "3回"), ("4", "4回"), ("5", "5回以上")]),
            choice("final-approach", "最終的な深部挿入時のアプローチ方法",
                   [("cannula-contrast", "カニュラ＋造影剤"), ("cannula-gw", "カニュラ＋ガイドワイヤーのみ"),
                    ("cannula-gw-contrast", "カニュラ＋ガイドワイヤー＋造影剤"), ("papillotome-contrast", "パピロトミーナイフ＋造影剤"),
                    ("papillotome-gw", "パピロトミーナイフ＋ガイドワイヤー"),
                    ("papillotome-gw-contrast", "パピロトミーナイフ＋ガイドワイヤー＋造影剤"),
                    ("pgw", "膵管ガイドワイヤー留置"), ("pgw-precut", "膵管ガイドワイヤー＋膵管口切開"),
                    ("double-gw", "Double guidewire法"), ("eus", "EUSガイド下"), OTHER,
                    ("failed", "深部挿入出来ず"), ("not-biliary", "胆道非目的")], horizontal=False),
        ]),
        group("grp-imaging", "造影所見", [
            choice("bile-range", "胆道造影範囲", [("gb", "胆嚢造影可"), ("gb-removed", "胆嚢造影不可・胆摘後"),
                                               ("gb-stone", "胆嚢造影不可・結石嵌頓"), ("gb-tumor", "胆嚢造影不可・腫瘍"),
                                               ("gb-not-done", "胆嚢造影せず"), ("peripheral", "末梢肝内胆管まで"),
                                               ("hilar", "肝門部胆管まで"), ("lower", "総胆管下部まで")], multiple=True),
            choice("panc-range", "膵管造影範囲", [("tail", "尾部膵管まで"), ("body", "体部膵管まで"), ("head", "頭部膵管まで"),
                                               ("not-done", "造影せず")]),
            mm("bile-max", "胆管最大径", 50), mm("bile-upper", "胆管径(上部)", 50), mm("bile-middle", "胆管径(中部)", 50),
            mm("bile-lower", "胆管径(下部)", 50),
            mm("panc-max", "膵管最大径", 30), mm("panc-head", "膵管径(頭部)", 30), mm("panc-body", "膵管径(体部)", 30),
            mm("panc-tail", "膵管径(尾部)", 30),
            field("find-papilla", "text", "乳頭"),
            field("find-bile", "text", "胆管・胆嚢"),
            field("find-pancreas", "text", "膵管"),
        ]),
        group("grp-procedure", "処置", [
            field("procedure", "text", "処置", note="EST・EPBD・結石除去・ステント留置・ドレナージ・生検・細胞診など。ステントは種類・径・長さを書く。"),
        ]),
        group("grp-adverse", "偶発症", [
            choice("adverse", "偶発症", NONE_PRESENT, children=[group("grp-adverse-detail", "偶発症", [
                choice("adverse-kind", "種類",
                       [("cardiopulmonary", "循環呼吸器系"),
                        *[(f"{k}-{s}", f"{label}({sl})") for k, label in
                          [("bleeding", "出血"), ("perforation", "穿孔"), ("pancreatitis", "膵炎"), ("infection", "感染"),
                           ("basket", "バスケットの嵌頓")]
                          for s, sl in [("mild", "軽度"), ("moderate", "中等度"), ("severe", "重症")]],
                        OTHER], multiple=True, horizontal=False),
                number("adverse-days", "integer", "合併症が確認された日数", "日", min_value=0, max_value=365),
                choice("adverse-outcome", "転帰", [("improved", "軽快"), ("unchanged", "不変"), ("death", "死亡")]),
                field("adverse-detail", "string", "詳細"),
            ], enable_when=("adverse", "present"))]),
        ]),
        group("grp-post", "検査後情報", [
            number("amylase", "integer", "翌日のamylase値", "IU/L", min_value=0, max_value=100000),
        ]),
    ])
write_questionnaire("endoscopy-ercp-report-01", ercp)

from gen_template_parts import LOCAL_ITEM, LOINC, choice, coded, field, group, number, questionnaire, write_questionnaire
# 評価尺度のテンプレート(意識レベル JCS・GCS、NIHSS、ECOG PS、PHQ-9)を生成する。
#   python3 gen_scales.py → backend/db/seed_data/templates/scale-*.questionnaire.json
# 点数の選択肢は code を点数にして、合計は code.toInteger() の和で計算する(点数の無い UN・T は数えない)。
# 合計などに項目コードを付け、回答から Observation を作るので、経過表・チャートで推移を追える。

CATEGORY = ("a16b9492-e4bf-4549-b99f-63432a652bde", "評価尺度")

def answer(link_id):
    return f"descendants().where(linkId = '{link_id}').answer.value"

def score_sum(link_ids):
    """選んだ選択肢の点数の和。1 つも答えていなければ空。
    | は重複を除く和集合なので使わず、対象の設問を where で集めてから足す。"""
    answers = "descendants().where(" + " or ".join(f"linkId = '{i}'" for i in link_ids) + ").answer.value"
    return f"iif({answers}.exists(), {answers}.select(code.toInteger()).sum(), {{}})"

def scored(link_id, text, options, note=None):
    """options は (点数, 表示) の並び。点数を code にする。"""
    return choice(link_id, text, [(str(score), label) for score, label in options], horizontal=False, note=note)

# ---- 意識レベル(JCS・GCS) ----
JCS = [("0", "0:清明"),
       ("1", "I-1:だいたい清明だが、今ひとつはっきりしない"), ("2", "I-2:見当識障害がある"),
       ("3", "I-3:自分の名前、生年月日が言えない"),
       ("10", "II-10:普通の呼びかけで容易に開眼する"), ("20", "II-20:大きな声または体を揺さぶることにより開眼する"),
       ("30", "II-30:痛み刺激を加えつつ呼びかけを繰り返すと、かろうじて開眼する"),
       ("100", "III-100:痛み刺激に対し、払いのけるような動作をする"),
       ("200", "III-200:痛み刺激で少し手足を動かしたり、顔をしかめる"), ("300", "III-300:痛み刺激に反応しない")]
GCS_E = [(4, "4:自発的に開眼する"), (3, "3:呼びかけで開眼する"), (2, "2:痛み刺激で開眼する"), (1, "1:開眼しない")]
GCS_V = [(5, "5:見当識がある"), (4, "4:混乱した会話"), (3, "3:不適当な発語"), (2, "2:理解できない音声"), (1, "1:発語がない")]
GCS_M = [(6, "6:命令に従う"), (5, "5:疼痛部位に手を持ってくる"), (4, "4:痛みから逃避する"), (3, "3:異常屈曲"),
         (2, "2:伸展"), (1, "1:動かない")]
GCS_NOTATION = (f"iif({answer('gcs-e')}.exists() and {answer('gcs-v')}.exists() and {answer('gcs-m')}.exists(), "
                f"'E' + {answer('gcs-e')}.code + 'V' + {answer('gcs-v')}.code + 'M' + {answer('gcs-m')}.code, {{}})")
GCS_TOTAL = (f"iif({answer('gcs-e')}.exists() and {answer('gcs-v')}.where(code != 'T').exists() and {answer('gcs-m')}.exists(), "
             f"{answer('gcs-e')}.code.toInteger() + {answer('gcs-v')}.code.toInteger() + {answer('gcs-m')}.code.toInteger(), {{}})")

conscious = questionnaire(
    "scale-consciousness-01", "CONSCIOUS_01", "意識レベル(JCS・GCS)",
    "意識レベルを JCS(Japan Coma Scale)と GCS(Glasgow Coma Scale)で記録する。GCS は E・V・M から表記(E4V5M6)と合計点を計算する。"
    "V が挿管・気管切開(T)のときは合計点を出さない。JCS と GCS の合計点から Observation を作る。",
    CATEGORY, [
        group("grp-jcs", "JCS", [
            coded(choice("jcs", "JCS", JCS, horizontal=False), LOCAL_ITEM, "JCS", "JCS"),
            choice("jcs-suffix", "付加", [("R", "R:不穏"), ("I", "I:失禁"), ("A", "A:自発性喪失")], multiple=True),
        ]),
        group("grp-gcs", "GCS", [
            scored("gcs-e", "E 開眼", GCS_E),
            choice("gcs-v", "V 最良言語反応", [(str(s), l) for s, l in GCS_V] + [("T", "T:挿管・気管切開")], horizontal=False),
            scored("gcs-m", "M 最良運動反応", GCS_M),
            field("gcs-notation", "string", "GCS 表記", calculated=GCS_NOTATION),
            coded(number("gcs-total", "integer", "GCS 合計", "点", calculated=GCS_TOTAL), LOINC, "9269-2", "Glasgow coma score total"),
        ]),
    ], extract_category="exam")
write_questionnaire("scale-consciousness-01", conscious)

# ---- NIHSS ----
UN = ("UN", "UN:切断・関節癒合")
NIHSS_ITEMS = [
    ("nih-1a", "1a 意識水準", [(0, "0:完全に覚醒"), (1, "1:簡単な刺激で覚醒"), (2, "2:繰り返し刺激・強い刺激で覚醒"),
                           (3, "3:反射的な反応のみ・無反応")]),
    ("nih-1b", "1b 意識障害:質問(今の月・年齢)", [(0, "0:両方とも正解"), (1, "1:一方のみ正解"), (2, "2:両方とも不正解")]),
    ("nih-1c", "1c 意識障害:従命(開閉眼・手を握る)", [(0, "0:両方とも可能"), (1, "1:一方のみ可能"), (2, "2:両方とも不可能")]),
    ("nih-2", "2 最良の注視", [(0, "0:正常"), (1, "1:部分的注視麻痺"), (2, "2:完全注視麻痺")]),
    ("nih-3", "3 視野", [(0, "0:視野欠損なし"), (1, "1:部分的半盲"), (2, "2:完全半盲"), (3, "3:両側性半盲")]),
    ("nih-4", "4 顔面麻痺", [(0, "0:正常"), (1, "1:軽度の麻痺"), (2, "2:部分的麻痺"), (3, "3:完全麻痺")]),
]
ARM = [(0, "0:10 秒間下垂なし"), (1, "1:10 秒以内に下垂"), (2, "2:重力に抗する動きがある"), (3, "3:重力に抗する動きがない"),
       (4, "4:全く動きがない")]
LEG = [(0, "0:5 秒間下垂なし"), (1, "1:5 秒以内に下垂"), (2, "2:重力に抗する動きがある"), (3, "3:重力に抗する動きがない"),
       (4, "4:全く動きがない")]
NIHSS_LIMBS = [("nih-5a", "5a 左上肢の運動", ARM), ("nih-5b", "5b 右上肢の運動", ARM),
               ("nih-6a", "6a 左下肢の運動", LEG), ("nih-6b", "6b 右下肢の運動", LEG)]
NIHSS_REST = [
    ("nih-7", "7 運動失調", [(0, "0:なし"), (1, "1:1 肢にあり"), (2, "2:2 肢にあり")], True),
    ("nih-8", "8 感覚", [(0, "0:障害なし"), (1, "1:軽度から中等度の障害"), (2, "2:重度から完全な感覚脱失")], False),
    ("nih-9", "9 最良の言語", [(0, "0:失語なし"), (1, "1:軽度から中等度の失語"), (2, "2:重度の失語"), (3, "3:無言・全失語")], False),
    ("nih-10", "10 構音障害", [(0, "0:正常"), (1, "1:軽度から中等度"), (2, "2:重度")], True),
    ("nih-11", "11 消去現象と注意障害", [(0, "0:異常なし"), (1, "1:1 つの感覚様式で消去現象・注意障害"),
                                   (2, "2:2 つ以上の感覚様式で消去現象・重度の半側無視")], False),
]
NIHSS_IDS = [i for i, _, _ in NIHSS_ITEMS] + [i for i, _, _ in NIHSS_LIMBS] + [i for i, _, _, _ in NIHSS_REST]

def nihss_choice(link_id, text, options, with_un):
    extra = [UN if link_id != "nih-10" else ("UN", "UN:挿管・身体的障壁")] if with_un else []
    return choice(link_id, text, [(str(s), l) for s, l in options] + extra, horizontal=False)

nihss = questionnaire(
    "scale-nihss-01", "NIHSS_01", "NIHSS",
    "NIH Stroke Scale。15 項目の点数を選ぶと合計点(0〜42)を計算する。UN(切断・関節癒合、挿管など)は点数に数えない。"
    "合計点から Observation を作る。",
    CATEGORY, [
        group("grp-consciousness", "意識・注視・視野・顔面", [nihss_choice(i, t, o, False) for i, t, o in NIHSS_ITEMS]),
        group("grp-motor", "運動", [nihss_choice(i, t, o, True) for i, t, o in NIHSS_LIMBS]),
        group("grp-other", "失調・感覚・言語", [nihss_choice(i, t, o, un) for i, t, o, un in NIHSS_REST]),
        group("grp-total", "合計", [
            coded(number("nih-total", "integer", "NIHSS 合計", "点", calculated=score_sum(NIHSS_IDS)),
                  LOINC, "72089-6", "Total score [NIH Stroke Scale]"),
        ]),
    ], extract_category="exam")
write_questionnaire("scale-nihss-01", nihss)

# ---- ECOG PS ----
ECOG = [(0, "0:まったく問題なく活動できる。発病前と同じ日常生活が制限なく行える"),
        (1, "1:肉体的に激しい活動は制限されるが、歩行可能で、軽作業や座っての作業は行える"),
        (2, "2:歩行可能で自分の身の回りのことはすべて可能だが、作業はできない。日中の 50% 以上はベッド外で過ごす"),
        (3, "3:限られた自分の身の回りのことしかできない。日中の 50% 以上をベッドか椅子で過ごす"),
        (4, "4:まったく動けない。自分の身の回りのことはまったくできない。完全にベッドか椅子で過ごす")]
ecog = questionnaire(
    "scale-ecog-01", "ECOG_PS_01", "ECOG PS",
    "ECOG Performance Status を選ぶ。点数(0〜4)から Observation を作る。",
    CATEGORY, [
        group("grp-ecog", "ECOG PS", [
            scored("ecog", "PS", ECOG),
            coded(number("ecog-score", "integer", "PS(点数)", "", calculated=score_sum(["ecog"])),
                  LOINC, "89247-1", "ECOG Performance Status score"),
        ]),
    ], extract_category="exam")
write_questionnaire("scale-ecog-01", ecog)

# ---- PHQ-9 ----
FREQUENCY = [(0, "全くない"), (1, "数日"), (2, "半分以上"), (3, "ほとんど毎日")]
PHQ = [
    ("phq-1", "1 物事に対してほとんど興味がない、または楽しめない"),
    ("phq-2", "2 気分が落ち込む、憂うつになる、または絶望的な気持ちになる"),
    ("phq-3", "3 寝つきが悪い、途中で目が覚める、または逆に眠り過ぎる"),
    ("phq-4", "4 疲れた感じがする、または気力がない"),
    ("phq-5", "5 あまり食欲がない、または食べ過ぎる"),
    ("phq-6", "6 自分はダメな人間だ、人生の敗北者だと気に病む、または自分自身あるいは家族に申し訳がないと感じる"),
    ("phq-7", "7 新聞を読む、またはテレビを見ることなどに集中することが難しい"),
    ("phq-8", "8 他人が気づくぐらいに動きや話し方が遅くなる、あるいは反対に、そわそわしたり落ち着かず、ふだんよりも動き回ることがある"),
    ("phq-9", "9 死んだ方がましだ、あるいは自分を何らかの方法で傷つけようと思ったことがある"),
]
PHQ_TOTAL = score_sum([i for i, _ in PHQ])
PHQ_SEVERITY = ("iif(%total.exists(), iif(%total >= 20, '重度', iif(%total >= 15, '中等度から重度', iif(%total >= 10, '中等度', "
                "iif(%total >= 5, '軽度', 'なし・最小限')))), {})").replace("%total", f"({PHQ_TOTAL})")
phq9 = questionnaire(
    "scale-phq9-01", "PHQ9_01", "PHQ-9",
    "PHQ-9(Patient Health Questionnaire-9)。この 2 週間の 9 項目の頻度(0〜3 点)から合計点(0〜27)と重症度を計算する。"
    "項目 9(希死念慮)は合計点に関わらず個別に確かめる。合計点から Observation を作る。",
    CATEGORY, [
        group("grp-items", "この 2 週間の頻度", [choice(i, t, [(str(s), l) for s, l in FREQUENCY]) for i, t in PHQ]),
        group("grp-difficulty", "生活への影響", [
            choice("phq-10", "10 上の問題によって、仕事や家事をしたり、他の人とうまくやっていくことがどのくらい困難になっていますか",
                   [("0", "全く困難でない"), ("1", "やや困難"), ("2", "困難"), ("3", "極端に困難")]),
        ]),
        group("grp-total", "合計", [
            coded(number("phq-total", "integer", "PHQ-9 合計", "点", calculated=PHQ_TOTAL),
                  LOINC, "44261-6", "Patient Health Questionnaire 9 item (PHQ-9) total score [Reported]"),
            field("phq-severity", "string", "重症度", calculated=PHQ_SEVERITY),
        ]),
    ], extract_category="survey")
write_questionnaire("scale-phq9-01", phq9)

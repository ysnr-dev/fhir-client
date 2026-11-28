# リハビリテーション総合実施計画書(別紙様式 21 の総合実施計画書の面)の様式テンプレートのエクスポートファイルを生成する。
# 項目立ては令和 8 年度改定の様式(医科)に合わせ、A4 縦 2 ページに分ける(1 ページ目は実施歴・参加・活動と右欄、
# 2 ページ目は嚥下状態等〜計画評価実施日)。実施計画書の面(rehab-plan-form-01)と合わせて総合実施計画書になる。
# 使い方: python3 gen_rehab_comprehensive_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
import sys
import form_sheet
from form_sheet import KANJI_NAME, H, Sheet, tw, write_export

L, R = 60, 1180
FS = 14
RH = 26
CATEGORY = {"code": "20f88598-bea0-4280-8e85-24c639035e57", "name": "計画書"}
MID = 650
XL, XR = L + 8, MID + 10
IND = 26                         # 「―」で下げる字下げ


def Row(sheet, y, x, right, size=FS):
    return form_sheet.Row(sheet, y, x, right, size, RH)


def heading(s, x1, x2, y, text, size=13):
    s.hline(x1, x2, y)
    s.text(x1, y + 5, text, size, align="center", w=x2 - x1)
    s.hline(x1, x2, y + 26, 1)
    return y + 26


def area(s, x1, x2, y1, y2, id, label, caption=None, note=None, **extra):
    """見出し(任意)と複数行の入力欄。"""
    top = y1 + 4
    if caption:
        s.text(x1 + 6, y1 + 4, caption, 13)
        top = y1 + 24
    if note:
        s.text(x1 + 6, top, note, 11)
        top += 18
    s.field(id, "textarea", label, x1 + 6, top, x2 - x1 - 12, y2 - top - 4, **extra)


def page_header(s, title):
    s.text(L, 30, title, 13)
    f = Row(s, 22, 760, R)
    f.t("患者氏名").gap(10).tx(f"f_pt_name{s.page}", "患者氏名" if s.page == 1 else f"患者氏名（{s.page}枚目）", None,
                             initial_expression=KANJI_NAME)
    s.hline(760 + tw("患者氏名", FS) + 10, R, 48, 1)


# ================= 1 ページ目 =================
s1 = Sheet(field_pt=9, page=1)
page_header(s1, "（別紙様式21）")
s1.text(0, 58, "リハビリテーション総合実施計画書", 24, align="center", w=1240)
s1.text(L, 100, "※リハビリテーション総合計画評価料を算定する場合はこの面も作成すること。以下、回復期リハビリテーション病棟入院料又は"
        "特定機能病院リハビリテーション病棟入院料", 11)
s1.text(L, 116, "を合わせて「回復期リハビリテーション病棟入院料等」という。", 11)
y = top = 140
y = heading(s1, L, R, y, "これまでのリハビリテーション実施歴・実施状況、障害の受容及び本人・家族の希望等の状況"
            "（※リハビリテーション開始時はリハビリテーション実施歴は記載不要。簡潔に記載すること。）", 11)
area(s1, L, R, y, y + 116, "f_history", "これまでのリハビリテーション実施歴・実施状況、障害の受容及び本人・家族の希望等の状況")
y += 116


class Left:
    """左欄(参加・活動)を上から 1 行ずつ積む。"""

    def __init__(self, y):
        self.y = y

    def row(self, indent=False):
        f = Row(s1, self.y, XL, MID - 8)
        if indent:
            f.t("―").gap(6)
        self.y += RH
        return f


def opts(f, prefix, label, items, after=12):
    for code, name in items:
        f.cb(f"{prefix}_{code}", f"{label}：{name}", name, after=after)
    return f


LEVEL3 = [("indep", "自立"), ("assist", "介助"), ("none", "非実施")]
LEVEL2 = [("indep", "自立"), ("assist", "介助")]

body_top = y
y = heading(s1, L, MID, y, "参加（目標）（※該当する項目のみ記載すること。）")
left = Left(y + 2)
left.row().cb("f_pa_residence", "居住場所", "居住場所", after=0)
opts(left.row(True), "f_pa_residence", "居住場所",
     [("home", "自宅"), ("house", "戸建"), ("apartment", "マンション"), ("facility", "施設"), ("other", "その他")], after=8) \
    .paren("f_pa_residence_text", "居住場所（その他）")
left.row().cb("f_pa_work", "復職", "復職", after=0)
opts(left.row(True), "f_pa_work", "復職",
     [("same", "現職復帰"), ("transfer", "配置転換"), ("change", "転職"), ("unable", "不可"), ("other", "その他")], after=8) \
    .paren("f_pa_work_text", "復職（その他）")
left.row(True).cb("f_pa_work_commute", "復職：通勤方法の変更", "通勤方法の変更", after=0)
left.row().cb("f_pa_school", "就学・復学・進学", "就学・復学・進学", after=0)
opts(left.row(True), "f_pa_school", "就学・復学・進学",
     [("possible", "可能"), ("care", "就学に要配慮"), ("change", "転職"), ("unable", "不可"), ("other", "その他")], after=8) \
    .paren("f_pa_school_text", "就学・復学・進学（その他）")
f = left.row(True)
f.cb("f_pa_school_place", "療育・通学先", "療育・通学先", after=0).paren("f_pa_school_place_text", "療育・通学先の内容", 170).gap(8)
f.cb("f_pa_school_commute", "通学方法の変更", "通学方法の変更", after=0).paren("f_pa_school_commute_text", "通学方法の変更の内容")
for code, name in (("home_role", "家庭内役割"), ("social", "社会活動"), ("hobby", "趣味")):
    left.row().cb(f"f_pa_{code}", name, name, after=0).at(XL + 130).paren(f"f_pa_{code}_text", f"{name}の内容")
y = heading(s1, L, MID, left.y + 2, "活動（目標）（※該当する項目のみ記載すること。）")
left = Left(y + 2)


def activity(code, name, levels=LEVEL3):
    left.row().cb(f"f_ac_{code}", name, name, after=0)
    return opts(left.row(True), f"f_ac_{code}", name, levels, after=40)


activity("floor", "床上移動（寝返り、ずり這い移動、四つ這い移動など）")
f = left.row(True)
f.cb("f_ac_floor_aid", "床上移動：装具・杖等", "装具・杖等", after=16).cb("f_ac_floor_env", "床上移動：環境設定", "環境設定", after=0) \
    .paren("f_ac_floor_text", "床上移動（装具・杖等・環境設定の内容）")
activity("indoor", "屋内移動")
left.row(True).cb("f_ac_indoor_aid", "屋内移動：装具・杖・車椅子等", "装具・杖・車椅子等", after=0).paren("f_ac_indoor_aid_text", "屋内移動（装具・杖・車椅子等の内容）")
activity("outdoor", "屋外移動")
left.row(True).cb("f_ac_outdoor_aid", "屋外移動：装具・杖・車椅子等", "装具・杖・車椅子等", after=0).paren("f_ac_outdoor_aid_text", "屋外移動（装具・杖・車椅子等の内容）")
activity("driving", "自動車運転")
left.row(True).cb("f_ac_driving_mod", "自動車運転：改造", "改造", after=0).paren("f_ac_driving_mod_text", "自動車運転（改造の内容）")
activity("transit", "公共交通機関利用")
left.row(True).cb("f_ac_transit_kind", "公共交通機関利用：種類", "種類", after=0).paren("f_ac_transit_kind_text", "公共交通機関利用（種類）")
left.row().cb("f_ac_toilet", "排泄（移乗以外）", "排泄（移乗以外）", after=0)
f = left.row(True)
f.cb("f_ac_toilet_indep", "排泄（移乗以外）：自立", "自立", after=40).cb("f_ac_toilet_assist", "排泄（移乗以外）：介助", "介助", after=4).t("（")
opts(f, "f_ac_toilet_assist", "排泄の介助", [("clothes", "下衣操作"), ("wipe", "拭き動作"), ("catheter", "カテーテル")], after=8).t("）")
f = left.row(True)
f.cb("f_ac_toilet_kind", "排泄（移乗以外）：種類", "種類", after=4).t("（")
opts(f, "f_ac_toilet_kind", "排泄の種類", [("western", "洋式"), ("japanese", "和式"), ("other", "その他")], after=6)
f.t("（").tx("f_ac_toilet_kind_text", "排泄の種類（その他）", None, end=2 * FS + 4).t("））")
activity("eating", "食事")
f = left.row(True)
opts(f, "f_ac_eating", "食事", [("chopsticks", "箸"), ("fork", "フォーク等")], after=24)
f.cb("f_ac_eating_tube", "食事：胃ろうまたは経管", "胃ろうまたは経管", after=0,
     initial_expression="%devices.exists(code = 'ngt' or code = 'peg')")
left.row(True).cb("f_ac_eating_form", "食事：食形態", "食形態", after=0).paren("f_ac_eating_form_text", "食事（食形態）",
                                                                               initial_expression="%mealDiet")
activity("grooming", "整容", LEVEL2)
activity("dressing", "更衣", LEVEL2)
f = left.row()
f.cb("f_ac_bathing", "入浴", "入浴", after=24)
opts(f, "f_ac_bathing", "入浴", LEVEL2, after=40)
opts(left.row(True), "f_ac_bathing", "入浴", [("tub", "浴槽"), ("shower", "シャワー")], after=40)
opts(left.row(True), "f_ac_bathing", "入浴", [("wash_assist", "洗体介助"), ("transfer_assist", "移乗介助")], after=40)
left.row().cb("f_ac_housework", "家事", "家事", after=0)
opts(left.row(True), "f_ac_housework", "家事", [("all", "全て実施"), ("none", "非実施"), ("partial", "一部実施")], after=16) \
    .paren("f_ac_housework_text", "家事（一部実施の内容）")
left.row().cb("f_ac_writing", "書字", "書字", after=0)
opts(left.row(True), "f_ac_writing", "書字", [("indep", "自立"), ("switched", "利き手交換後自立"), ("other", "その他")], after=16) \
    .paren("f_ac_writing_text", "書字（その他）")
activity("ict", "PC・スマートフォン・ICT", LEVEL2)
activity("communication", "コミュニケーション", LEVEL2)
opts(left.row(True), "f_ac_communication", "コミュニケーション",
     [("device", "コミュニケーション機器"), ("board", "文字盤"), ("help", "他者からの協力")], after=24)
body_bottom = left.y + 4

# ---- 右欄 ----
y = heading(s1, MID, R, body_top, "参加・活動等の目標に向けた具体的なアプローチ")
EQUIP_H = 6 + RH * 4 + 24 + 70 + 24 + 64     # 運動量増加機器加算の欄
FIXED = (26 + 150) * 2 + 8 + RH * 3 + 44 + EQUIP_H
approach_bottom = body_bottom - FIXED
area(s1, MID, R, y, approach_bottom, "f_approach", "参加・活動等の目標に向けた具体的なアプローチ")
y = heading(s1, MID, R, approach_bottom, "同居家族・介助者等の情報（※必要な場合は記載すること。）")
area(s1, MID, R, y, y + 150, "f_family", "同居家族・介助者等の情報")
y = heading(s1, MID, R, y + 150, "住環境（※福祉用具の導入や住宅改修等のために必要な場合は記載すること。）", 12)
area(s1, MID, R, y, y + 150, "f_home_env", "住環境")
y += 158
s1.text(XR + 10, y + 6, "以下は回復期リハビリテーション病棟入院料等を算定している場合に必要に応じて記載すること。", 11)
f = Row(s1, y + RH, XR + 10, R - 8)
f.t("・退院前訪問指導の必要性").paren("f_predischarge_visit", "退院前訪問指導の必要性")
f = Row(s1, y + RH * 2, XR + 10, R - 8)
f.t("・外出・外泊等の計画").at(XR + 10 + tw("・退院前訪問指導の必要性", FS)).paren("f_outing_plan", "外出・外泊等の計画")
y += RH * 3
s1.hline(MID, R, y)
f = Row(s1, y, XR, R - 8, 13)
f.cb("f_equip", "運動量増加機器加算を算定する", "運動量増加機器加算を算定する", after=0)
s1.text(XR + 24, y + 24, "（※加算の算定を行う場合はチェックを入れ、以下を必ず記載すること。）", 11)
y += 44
s1.hline(MID, R, y, 1)
EX = XR + 20
f = Row(s1, y + 6, EX, R - 8)
f.t("適応疾患").at(EX + 110).paren("f_equip_disease", "運動量増加機器：適応疾患")
f = Row(s1, y + 6 + RH, EX, R - 8)
f.t("適応箇所").at(EX + 110).cb("f_equip_upper", "運動量増加機器：上肢", "上肢", after=40).cb("f_equip_lower", "運動量増加機器：下肢", "下肢", after=0)
f = Row(s1, y + 6 + RH * 2, EX, R - 8)
f.t("発症年月日").at(EX + 110).paren("f_equip_onset", "運動量増加機器：発症年月日", 260, type="date", align="center")
s1.text(EX, y + 6 + RH * 3 + 4, "運動障害に関する所見", FS)
s1.field("f_equip_findings", "textarea", "運動量増加機器：運動障害に関する所見", EX, y + 6 + RH * 4, R - EX - 10, 70)
yy = y + 6 + RH * 4 + 74
s1.text(EX, yy, "使用する運動量増加機器の名称及び実施期間の予定", FS)
s1.field("f_equip_plan", "textarea", "運動量増加機器の名称及び実施期間の予定", EX, yy + 22, R - EX - 10, body_bottom - yy - 26)
s1.vline(MID, body_top, body_bottom, 1)
s1.rect(L, top, R, body_bottom)
assert yy + 22 + 40 <= body_bottom, "右欄が左欄より長い"
assert body_bottom <= H - 30, f"1 ページ目がはみ出す: {body_bottom}"


# ================= 2 ページ目 =================
s2 = Sheet(field_pt=9.5, page=2)
page_header(s2, "（別紙様式21）　リハビリテーション総合実施計画書（２枚目）")
y = top = 70
y = heading(s2, L, R, y, "嚥下状態等（※摂食嚥下機能回復体制加算を算定する場合は必ず記載すること。その他嚥下状態に問題がある場合も記載することが望ましい。）", 11)
s2.text(L, y + 5, "経口摂取状態　Functional Oral Intake Scale (FOIS)", 13, align="center", w=MID - L)
s2.text(MID, y + 5, "評価内容、指導内容及び摂食嚥下支援計画等", 13, align="center", w=R - MID)
s2.hline(L, R, y + 26, 1)
f = Row(s2, y + 30, L + 60, MID - 8)
for n in range(1, 8):
    f.cb(f"f_fois_{n}", f"FOIS：{n}", str(n), after=48)
s2.hline(L, MID, y + 60, 1)
s2.text(L, y + 65, "自宅等での食事の留意点", 13, align="center", w=MID - L)
s2.hline(L, MID, y + 86, 1)
area(s2, L, MID, y + 86, y + 260, "f_home_meal", "自宅等での食事の留意点")
area(s2, MID, R, y + 26, y + 260, "f_swallow_plan", "評価内容、指導内容及び摂食嚥下支援計画等")
s2.vline(MID, y, y + 260, 1)
y += 260
y = heading(s2, L, R, y, "本人・家族への指導内容（自主トレ含む）、病棟生活における訓練のポイント等")
area(s2, L, R, y, y + 230, "f_instruction", "本人・家族への指導内容（自主トレ含む）、病棟生活における訓練のポイント等")
y += 230
y = heading(s2, L, R, y, "介護保険サービス又は障害福祉サービスとの連携（※介護保険のリハビリテーション又は障害福祉サービスの生活介護等の"
            "利用が予定されている場合は記載すること。）", 10)
f = Row(s2, y + 4, L + 20, MID - 8)
f.cb("f_ltc_rehab", "介護保険のリハビリテーションサービス等の紹介の必要性", "介護保険のリハビリテーションサービス等の紹介の必要性", after=0)
f = Row(s2, y + 4, MID + 20, R - 8)
f.cb("f_welfare_training", "障害福祉サービスの自立訓練（機能訓練）等の紹介の必要性", "障害福祉サービスの自立訓練（機能訓練）等の紹介の必要性", after=0)
area(s2, L, R, y + 30, y + 240, "f_service_link", "利用予定又は情報提供を行った事業所名、引継内容として特記すべきこと等",
     note="（利用予定又は情報提供を行った事業所名、引継内容として特記すべきこと等）")
y += 240
y = heading(s2, L, R, y, "退院後の生活の注意点、退院後のリハビリテーションの必要性（※回復期リハビリテーション病棟入院料等及び"
            "リハビリテーション総合計画評価料を算定する場合は可能な限り記載すること。）", 10)
area(s2, L, R, y, y + 230, "f_after_discharge", "退院後の生活の注意点、退院後のリハビリテーションの必要性")
y += 230
y = heading(s2, L, R, y, "その他、リハビリテーションの計画に関連する事項（自由記載欄）（※必要に応じてリハビリテーションを実施する上で"
            "必要な項目を記載すること。）", 10)
bottom = H - 60
area(s2, L, R, y, bottom - RH - 8, "f_other", "その他、リハビリテーションの計画に関連する事項",
     note="（必要に応じて、本欄に、排尿自立支援加算における包括的排尿ケア計画や摂食嚥下機能回復体制加算における摂食嚥下支援計画を記載して差し支えない。）")
f = Row(s2, bottom - RH - 4, 640, R - 8)
f.t("計画評価実施日（評価実施後に記載すること。）").gap(10).tx("f_evaluated_date", "計画評価実施日", None, type="date", align="center")
s2.rect(L, top, R, bottom)

write_export([s1, s2], "rehab-comprehensive-form-01", "リハビリテーション総合実施計画書", CATEGORY,
             sys.argv[1] if len(sys.argv) > 1 else None)

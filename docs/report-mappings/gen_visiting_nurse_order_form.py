# 訪問看護指示書・在宅患者訪問点滴注射指示書(別紙様式 16)と、特別訪問看護指示書・在宅患者訪問点滴注射指示書
# (別紙様式 18)の様式テンプレートのエクスポートファイルを生成する。項目立ては令和 8 年度改定の様式(医科)に合わせる。
# 「○で囲む」選択肢は□のチェックにする(様式の「該当項目に○等」の範囲)。
# 使い方: python3 gen_visiting_nurse_order_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
#   visiting-nurse-order-form-01.json(様式 16)と special-visiting-nurse-order-form-01.json(様式 18)を書き出す。
import sys
from form_sheet import BOX, KANJI_NAME, Flow, H, Sheet, tw, write_export

L, R = 70, 1170
FS = 16                   # 本文の文字サイズ(px)
CATEGORY = {"code": "18bbe2c4-ed63-4003-9f2b-dd8198c61925", "name": "指示書"}
PHONE = "%patient.telecom.where(system = 'phone').value.first()"


def condition(i, attr):
    return f"%conditionList[{i}].{attr}"


def medication(i):
    """投与中の処方薬の i 行目。6 行目には残りをまとめて入れる(欄が 6 つしかないため)。"""
    if i == 5:
        return "%activeMedications.split('\\n').skip(5).join('、')"
    return f"%activeMedications.split('\\n')[{i}]"


def device(*codes):
    return "%devices.exists(" + " or ".join(f"code = '{c}'" for c in codes) + ")"


def title(s, y, names, note):
    """表題(選ぶ指示書の□付き)。names は (id, 名称, 表示, 文字サイズ)。"""
    s.text(L, y, note, 15)
    y += 30
    for id, label, shown, size in names:
        width = tw(shown, size)
        x = (L + R) // 2 - width // 2
        f = Flow(s, y, x - BOX - 14, R, size)
        f.cb(id, label, None, after=10).t(shown)
        y += round(size * 1.45)
    s.text(R - tw("※該当する指示書にチェックすること", 15), y - 4, "※該当する指示書にチェックすること", 15)
    return y + 24


def period(s, y, prefix, label, x=330, start_today=None):
    """指示期間の行。開始の初期値は start_today(省略時は訪問看護・特別看護の指示期間だけ)で今日にする。"""
    if start_today is None:
        start_today = prefix in ("visit", "special")
    f = Flow(s, y, x, R, FS)
    f.t(label).at(x + 190).t("（")
    f.tx(f"f_{prefix}_from", f"{label}（開始）", 240, type="date", align="center",
         initial_expression="%today" if start_today else "")
    f.t("～")
    f.tx(f"f_{prefix}_to", f"{label}（終了）", 240, type="date", align="center")
    f.t("）")
    return y + 34


def patient_row(s, y, with_address):
    """患者氏名・生年月日(・住所)の行。"""
    MID, MID_LABEL = 600, 720
    s.label(L, y, 230, y + 60, "患者氏名", FS, align="left")
    s.field("f_pt_name", "text", "患者氏名", 240, y + 10, MID - 250, 40, 12, initial_expression=KANJI_NAME)
    s.vline(230, y, y + 60); s.vline(MID, y, y + 60)
    s.text(MID + 10, y + 6, "生年月日", FS)
    s.field("f_pt_birth", "date", "生年月日", MID_LABEL, y + 2, R - MID_LABEL - 10, 27, align="center",
            initial_expression="%patient.birthDate")
    f = Flow(s, y + 33, R - 180, R - 10, FS)
    f.t("（").tx("f_pt_age", "年齢", 100, align="right", initial_expression="%age").t("歳）")
    y += 60
    if with_address:
        s.hline(L, R, y)
        s.label(L, y, 230, y + 44, "患者住所", FS, align="left")
        s.vline(230, y, y + 44)
        s.field("f_pt_address", "text", "患者住所", 240, y + 6, 580, 32, initial_expression="%patient.address.first().text")
        f = Flow(s, y + 12, 840, R - 10, FS)
        f.t("電話").gap(8).tx("f_pt_phone", "患者電話番号", None, initial_expression=PHONE)
        y += 44
    return y


def signature(s, y, with_address, station="事業所", station_below=None, lead="上記のとおり、指示いたします。"):
    """指示日・医療機関・医師署名と宛先(station 殿)。station_below が偽なら宛先を医師署名と同じ高さの左側に置く。"""
    s.text(L + 10, y, lead, FS)
    s.field("f_written_date", "date", "指示日", R - 300, y - 4, 290, 30, align="right", initial_expression="%today")
    y += 30
    X, FX = 560, 720
    rows = [("医療機関名", "f_facility_name", "医療機関名", "%facilityName")]
    if with_address:
        rows.append(("住　　　所", "f_facility_address", "医療機関の住所", "%facilityAddress"))
    rows.append(("電　　　話", "f_facility_phone", "医療機関の電話番号", "%facilityPhone"))
    rows.append(("（ＦＡＸ．）", "f_facility_fax", "医療機関のＦＡＸ", "%facilityFax"))
    for caption, id, label, expr in rows:
        s.text(X, y, caption, FS)
        s.field(id, "text", label, FX, y - 4, R - FX - 10, 28, initial_expression=expr)
        y += 28
    y += 4
    s.text(X, y, "医師署名（又は記名押印）", FS)
    s.field("f_doctor", "text", "医師氏名", X + tw("医師署名（又は記名押印）", FS) + 10, y - 6, R - X - tw("医師署名（又は記名押印）", FS) - 20, 32, 12,
            initial_expression="%authorName")
    # 様式 16 は紙面の下端に余白が無いので、宛先を医師署名と同じ高さの左側に置く。
    below = not with_address if station_below is None else station_below
    if below:
        y += 50
    s.text(L + 10, y, station, FS)
    sx = max(L + 80, L + 20 + tw(station, FS))
    s.field("f_station", "text", station, sx, y - 6, 240, 32, 11)
    s.text(sx + 250, y, "殿", FS)
    assert below or X > sx + 250 + tw("殿", FS)
    y += 34
    assert y <= H - 30, f"ページからはみ出す: {y}"
    return y


def diagnosis_rows(s, y, transfer=True):
    """主たる傷病名（1）〜（3）と傷病名コードの 2 行。transfer が偽なら転記ボタンを出さない(上の行の入力欄に重なるとき)。"""
    C = [290, 583, 876, R]
    s.hline(L, R, y)
    s.label(L, y, C[0], y + 40, "主たる傷病名", FS, align="left")
    for i in range(3):
        s.text(C[i] + 8, y + 9, f"（{i + 1}）", FS)
        s.field(f"f_dx{i + 1}", "text", f"主たる傷病名（{i + 1}）", C[i] + 56, y + 5, C[i + 1] - C[i] - 62, 30,
                initial_expression=condition(i, "name"), transfer_kinds=["condition"] if transfer else [])
    y += 40
    s.hline(L, R, y, dashed=True)
    s.label(L, y, C[0], y + 34, "傷病名コード", FS, align="left")
    for i in range(3):
        s.field(f"f_dx{i + 1}_code", "text", f"傷病名コード（{i + 1}）", C[i] + 10, y + 3, C[i + 1] - C[i] - 20, 28,
                align="center", initial_expression=condition(i, "code"))
    for x in C[:3]:
        s.vline(x, y - 40, y + 34)
    y += 34
    return y


def build_form16():
    s = Sheet(field_pt=10)
    y = title(s, 30, [("f_kind_visit", "訪問看護指示書", "訪 問 看 護 指 示 書", 28),
                      ("f_kind_infusion", "在宅患者訪問点滴注射指示書", "在宅患者訪問点滴注射指示書", 24)], "（別紙様式16）")
    y = period(s, y, "visit", "訪問看護指示期間")
    y = period(s, y, "infusion", "点滴注射指示期間")
    top = y + 6
    y = patient_row(s, top, True)

    y = diagnosis_rows(s, y)

    # ---- 現在の状況 ----
    VC, SC, SC2, X = 110, 290, 330, 300
    status_top = y
    s.hline(L, R, y)
    s.label(VC, y, SC, y + 70, "病状・治療<br>状態", FS)
    s.field("f_condition", "textarea", "病状・治療状態", SC + 10, y + 6, R - SC - 20, 58, transfer_kinds=["condition", "lab", "order"])
    s.vline(SC, y, y + 70)
    y += 70
    s.hline(VC, R, y, 1)
    s.label(VC, y, SC, y + 90, "投与中の薬剤<br>の用量・用法", FS)
    s.vline(SC, y, y + 90)
    for i in range(6):
        col, row = i % 2, i // 2
        x = X + col * 435
        ty = y + 6 + row * 27
        s.text(x, ty + 2, f"{i + 1}．", FS)
        s.field(f"f_med{i + 1}", "text", f"投与中の薬剤（{i + 1}）", x + 30, ty, 395, 26, 9.5,
                initial_expression=medication(i), transfer_kinds=["prescription", "injection"])
    y += 90

    s.hline(VC, R, y, 1)
    s.label(VC, y, 200, y + 72, "日常生活<br>自立度", FS)
    s.vline(200, y, y + 72, 1); s.vline(SC2, y, y + 72, 1)
    s.label(200, y, SC2, y + 36, "寝たきり度", FS)
    f = Flow(s, y + 8, SC2 + 30, R, FS)
    for grade in ("J1", "J2", "A1", "A2", "B1", "B2", "C1", "C2"):
        f.cb(f"f_bedridden_{grade.lower()}", f"寝たきり度：{grade}", grade, after=46)
    s.hline(200, R, y + 36, 1)
    s.label(200, y + 36, SC2, y + 72, "認知症の状況", FS)
    f = Flow(s, y + 44, SC2 + 30, R, FS)
    for code, grade in (("1", "Ⅰ"), ("2a", "Ⅱa"), ("2b", "Ⅱb"), ("3a", "Ⅲa"), ("3b", "Ⅲb"), ("4", "Ⅳ"), ("m", "Ｍ")):
        f.cb(f"f_dementia_{code}", f"認知症の状況：{grade}", grade, after=56)
    y += 72

    s.hline(VC, R, y, 1)
    s.label(VC, y, SC2, y + 36, "要介護認定の状況", FS)
    s.vline(SC2, y, y + 36, 1)
    f = Flow(s, y + 8, SC2 + 30, R, FS)
    f.t("要支援（").gap(6)
    for n in (1, 2):
        f.cb(f"f_support_{n}", f"要支援{n}", str(n), after=12)
    f.t("）").gap(40).t("要介護（").gap(6)
    for n in range(1, 6):
        f.cb(f"f_care_{n}", f"要介護{n}", str(n), after=12)
    f.t("）")
    y += 36

    s.hline(VC, R, y, 1)
    s.label(VC, y, SC2, y + 36, "褥瘡の深さ", FS)
    s.vline(SC2, y, y + 36, 1)
    f = Flow(s, y + 8, SC2 + 30, R, FS)
    f.t("DESIGN-R2020分類").gap(16)
    for d in ("D3", "D4", "D5"):
        f.cb(f"f_designr_{d.lower()}", f"褥瘡の深さ：DESIGN-R2020 {d}", d, after=20)
    f.gap(40).t("ＮＰＵＡＰ分類").gap(16)
    f.cb("f_npuap_3", "褥瘡の深さ：NPUAP Ⅲ度", "Ⅲ度", after=20)
    f.cb("f_npuap_4", "褥瘡の深さ：NPUAP Ⅳ度", "Ⅳ度", after=0)
    y += 36

    s.hline(VC, R, y, 1)
    dev_top = y
    RH = 29
    COLS = [X, X + 270, X + 520]
    yy = y + 6

    def line():
        return Flow(s, yy, X, R - 10, FS)

    f = line()
    f.cb("f_dev_1", "医療機器：自動腹膜灌流装置", "1．自動腹膜灌流装置", after=0).at(COLS[1])
    f.cb("f_dev_2", "医療機器：透析液供給装置", "2．透析液供給装置", after=0).at(COLS[2])
    f.cb("f_dev_3", "医療機器：酸素療法", "3．酸素療法（", after=0).tx("f_dev_3_flow", "酸素療法（l/min）", 120, align="right").t("ｌ／min）")
    yy += RH
    f = line()
    f.cb("f_dev_4", "医療機器：吸引器", "4．吸引器", after=0).at(COLS[1])
    f.cb("f_dev_5", "医療機器：中心静脈栄養", "5．中心静脈栄養", after=0).at(COLS[2])
    f.cb("f_dev_6", "医療機器：輸液ポンプ", "6．輸液ポンプ", after=0)
    yy += RH
    f = line()
    f.cb("f_dev_7", "医療機器：経管栄養", "7．経管栄養", after=0, initial_expression=device("ngt", "peg")).at(COLS[1]).t("（")
    f.cb("f_dev_7_nasal", "経管栄養：経鼻", "経鼻", after=4, initial_expression=device("ngt")).t("・").gap(4)
    f.cb("f_dev_7_gastro", "経管栄養：胃瘻", "胃瘻", after=4, initial_expression=device("peg")).t("：サイズ").gap(6)
    f.tx("f_dev_7_size", "経管栄養：サイズ", 144).t("、").tx("f_dev_7_days", "経管栄養：交換の日数", 60, align="center").t("日に１回交換）")
    yy += RH
    f = line()
    f.cb("f_dev_8", "医療機器：留置カテーテル", "8．留置カテーテル", after=0,
         initial_expression="%devices.exists(kind = 'urinary')").at(COLS[1]).t("（部位：")
    f.tx("f_dev_8_site", "留置カテーテル：部位", 140, initial_expression="%devices.where(kind = 'urinary').name.first()")
    f.t("サイズ").gap(6).tx("f_dev_8_size", "留置カテーテル：サイズ", 104).t("、")
    f.tx("f_dev_8_days", "留置カテーテル：交換の日数", 60, align="center").t("日に１回交換）")
    yy += RH
    f = line()
    f.cb("f_dev_9", "医療機器：人工呼吸器", "9．人工呼吸器", after=0).at(COLS[1]).t("（")
    f.cb("f_dev_9_positive", "人工呼吸器：陽圧式", "陽圧式", after=4).t("・").gap(4)
    f.cb("f_dev_9_negative", "人工呼吸器：陰圧式", "陰圧式", after=4).t("：設定").gap(6)
    f.tx("f_dev_9_setting", "人工呼吸器：設定", None, end=FS).t("）")
    yy += RH
    f = line()
    f.cb("f_dev_10", "医療機器：気管カニューレ", "10．気管カニューレ", after=0, initial_expression=device("trach")).at(COLS[1]).t("（サイズ").gap(6)
    f.tx("f_dev_10_size", "気管カニューレ：サイズ", 194).t("）")
    yy += RH
    f = line()
    f.cb("f_dev_11", "医療機器：人工肛門", "11．人工肛門", after=0).at(COLS[1])
    f.cb("f_dev_12", "医療機器：人工膀胱", "12．人工膀胱", after=0).at(COLS[2])
    f.cb("f_dev_13", "医療機器：その他", "13．その他（", after=0).tx("f_dev_13_text", "医療機器：その他", None, end=FS).t("）")
    yy += RH
    y = yy + 4
    s.label(VC, dev_top, SC, y, "装着・使用<br>医療機器等", FS)
    s.vline(SC, dev_top, y, 1)
    s.vline(VC, status_top, y, 1)
    s.vtext(L, status_top, VC, y, "現在の状況（該当項目に○等）", 15)

    # ---- 留意事項及び指示事項 ----
    s.hline(L, R, y)
    s.text(L + 10, y + 6, "留意事項及び指示事項", FS)
    y += 32
    s.text(L + 10, y, "Ⅰ　療養生活指導上の留意事項", FS)
    s.field("f_note_life", "textarea", "療養生活指導上の留意事項", L + 40, y + 24, R - L - 50, 50)
    y += 80
    s.hline(L, R, y, dashed=True)
    y += 6
    f = Flow(s, y, L + 10, R - 10, FS)
    f.t("Ⅱ　１．理学療法士・作業療法士・言語聴覚士が行う訪問看護").gap(24).t("１日あたり（")
    f.tx("f_rehab_minutes", "リハビリテーション：1 日あたりの分", 80, align="center").t("）分を週（")
    f.tx("f_rehab_times", "リハビリテーション：週の回数", 70, align="center").t("）回")
    y += 30
    TX = 470
    for n, id, label in ((2, "f_note_pressure_ulcer", "褥瘡の処置等"),
                         (3, "f_note_device", "装着・使用医療機器等の操作援助・管理"),
                         (4, "f_note_other", "その他")):
        s.text(L + 42, y + 4, f"{'１２３４'[n - 1]}．{label}", FS)
        s.field(id, "textarea", f"指示事項：{label}", TX, y, R - TX - 10, 44, 9.5)
        y += 48
    y += 2

    s.hline(L, R, y)
    s.text(L + 10, y + 6, "在宅患者訪問点滴注射に関する指示（投与薬剤・投与量・投与方法等）", FS)
    s.field("f_infusion", "textarea", "在宅患者訪問点滴注射に関する指示", L + 10, y + 30, R - L - 20, 44, 9.5, transfer_kinds=["injection"])
    y += 78

    s.hline(L, R, y)
    s.text(L + 10, y + 7, "緊急時の連絡先", FS)
    s.field("f_emergency", "text", "緊急時の連絡先", L + 160, y + 3, R - L - 170, 28)
    s.text(L + 10, y + 37, "不在時の対応", FS)
    s.field("f_absent", "text", "不在時の対応", L + 160, y + 33, R - L - 170, 28)
    y += 64

    s.hline(L, R, y)
    s.text(L + 10, y + 6, "特記すべき留意事項", FS)
    note = ("（注：薬の相互作用・副作用についての留意点、薬物アレルギーの既往、定期巡回・随時対応型訪問介護看護及び",
            "複合型サービス利用時の留意事項等があれば記載して下さい。）")
    s.text(L + 10 + tw("特記すべき留意事項", FS), y + 9, note[0], 12)
    s.text(L + 10, y + 28, note[1], 12)
    s.field("f_special_note", "textarea", "特記すべき留意事項", L + 10, y + 46, R - L - 20, 44, 9.5,
            initial_expression="%allergies")
    y += 94

    s.hline(L, R, y)
    f = Flow(s, y + 7, L + 10, R - 10, FS)
    f.t("他の訪問看護ステーションへの指示（").gap(4)
    f.cb("f_other_station_no", "他の訪問看護ステーションへの指示：無", "無", after=12)
    f.cb("f_other_station_yes", "他の訪問看護ステーションへの指示：有", "有", after=0).t("：指定訪問看護ステーション名").gap(6)
    f.tx("f_other_station", "他の指定訪問看護ステーション名", None, end=FS).t("）")
    y += 32
    f = Flow(s, y + 4, L + 10, R - 10, FS)
    f.t("たんの吸引等実施のための訪問介護事業所への指示（").gap(4)
    f.cb("f_suction_no", "たんの吸引等実施のための訪問介護事業所への指示：無", "無", after=12)
    f.cb("f_suction_yes", "たんの吸引等実施のための訪問介護事業所への指示：有", "有", after=0).t("：訪問介護事業所名").gap(6)
    f.tx("f_suction_office", "訪問介護事業所名", None, end=FS).t("）")
    y += 34
    s.rect(L, top, R, y)
    signature(s, y + 10, True)
    return s


def build_form18():
    s = Sheet(field_pt=10.5)
    y = title(s, 40, [("f_kind_special", "特別訪問看護指示書", "特 別 訪 問 看 護 指 示 書", 28),
                      ("f_kind_infusion", "在宅患者訪問点滴注射指示書", "在宅患者訪問点滴注射指示書", 24)], "（別紙様式18）")
    y += 20
    y = period(s, y, "special", "特別看護指示期間")
    y = period(s, y, "infusion", "点滴注射指示期間")
    top = y + 6
    y = patient_row(s, top, False)

    def section(y, id, label, heading, height, note=None, **extra):
        s.hline(L, R, y)
        s.text(L + 10, y + 8, heading, FS)
        if note:
            s.text(L + 10 + tw(heading, FS), y + 11, note, 12)
        s.field(id, "textarea", label, L + 10, y + 36, R - L - 20, height - 44, **extra)
        return y + height

    s.hline(L, R, y)
    s.text(L + 10, y + 8, "病状・主訴：", FS)
    s.field("f_condition", "textarea", "病状・主訴", L + 10, y + 36, R - L - 20, 120, transfer_kinds=["condition", "lab"])
    s.text(L + 10, y + 168, "一時的に訪問看護が頻回に必要な理由：", FS)
    s.field("f_reason", "textarea", "一時的に訪問看護が頻回に必要な理由", L + 10, y + 196, R - L - 20, 130)
    y += 336
    y = section(y, "f_note", "留意事項及び指示事項", "留意事項及び指示事項",
                300, "（注：点滴注射薬の相互作用・副作用についての留意点があれば記載して下さい。）")
    y = section(y, "f_infusion", "点滴注射指示内容", "点滴注射指示内容（投与薬剤・投与量・投与方法等）", 300,
                transfer_kinds=["injection"])
    y = section(y, "f_emergency", "緊急時の連絡先等", "緊急時の連絡先等", 110)
    s.rect(L, top, R, y)
    signature(s, y + 14, False)
    return s


if __name__ == "__main__":
    out_dir = sys.argv[1] if len(sys.argv) > 1 else None
    write_export(build_form16(), "visiting-nurse-order-form-01", "訪問看護指示書", CATEGORY, out_dir)
    write_export(build_form18(), "special-visiting-nurse-order-form-01", "特別訪問看護指示書", CATEGORY, out_dir)

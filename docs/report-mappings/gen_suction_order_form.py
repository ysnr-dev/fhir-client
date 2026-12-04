# 介護職員等喀痰吸引等指示書(別紙様式 34)の様式テンプレートのエクスポートファイルを生成する。
# 項目立ては令和 8 年度改定の様式(医科)に合わせる。「○を付す」選択肢は□のチェックにする(様式の注 2 の範囲)。
# 使い方: python3 gen_suction_order_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
#   suction-order-form-01.json を書き出す。
import sys
from form_sheet import KANJI_NAME, Flow, H, Row, Sheet, tw, write_export
from gen_visiting_nurse_order_form import CATEGORY, PHONE, condition, device, period

L, R = 70, 1170
FS = 16
VC, LC, X = 120, 270, 280      # 縦書きの見出し列・項目名の列・入力の左端


def label_cell(s, y1, y2, caption, size=FS, x1=VC, x2=LC):
    s.label(x1, y1, x2, y2, caption, size)
    s.vline(x2, y1, y2, 1)


def build():
    s = Sheet(field_pt=10.5)
    s.text(L + 20, 30, "（別紙様式34）", 15)
    s.text(0, 62, "介護職員等喀痰吸引等指示書", 24, bold=True, align="center", w=1240)
    s.text(L + 10, 112, "標記の件について、下記の通り指示いたします。", FS)
    y = period(s, 146, "order", "指示期間", start_today=True)
    top = y + 6
    y = top

    # ---- 事業者 ----
    SX = 410
    s.hline(L, R, y)
    s.label(L, y, LC, y + 72, "事業者", FS)
    s.vline(LC, y, y + 72, 1); s.vline(SX, y, y + 72, 1)
    for i, (id, caption) in enumerate((("f_office_kind", "事業者種別"), ("f_office_name", "事業者名称"))):
        s.label(LC, y + i * 36, SX, y + (i + 1) * 36, caption, FS)
        s.field(id, "text", caption, SX + 10, y + i * 36 + 4, R - SX - 20, 28)
    s.hline(SX, R, y + 36, dashed=True)
    s.hline(LC, SX, y + 36, 1)
    y += 72

    # ---- 対象者 ----
    subject_top = y
    MID, MID_LABEL = 600, 760
    s.hline(L, R, y)
    label_cell(s, y, y + 60, "氏名")
    s.field("f_pt_name", "text", "氏名", X, y + 10, MID - X - 10, 40, 12, initial_expression=KANJI_NAME)
    s.vline(MID, y, y + 60, 1)
    s.text(MID + 10, y + 6, "生 年 月 日", FS)
    s.field("f_pt_birth", "date", "生年月日", MID_LABEL, y + 2, R - MID_LABEL - 10, 27, align="center",
            initial_expression="%patient.birthDate")
    f = Flow(s, y + 33, R - 180, R - 10, FS)
    f.t("（").tx("f_pt_age", "年齢", 100, align="right", initial_expression="%age").t("歳）")
    y += 60
    s.hline(VC, R, y, 1)
    label_cell(s, y, y + 64, "住所")
    s.field("f_pt_address", "text", "住所", X, y + 4, R - X - 10, 30, initial_expression="%patient.address.first().text")
    f = Flow(s, y + 38, MID + 100, R - 10, FS)
    f.t("電話").gap(8).tx("f_pt_phone", "電話番号", None, h=26, initial_expression=PHONE)
    y += 64
    s.hline(VC, R, y, 1)
    label_cell(s, y, y + 36, "要介護認定区分")
    f = Flow(s, y + 8, X + 20, R - 10, FS)
    f.t("要支援（").gap(6)
    for n in (1, 2):
        f.cb(f"f_support_{n}", f"要支援{n}", str(n), after=14)
    f.t("）").gap(40).t("要介護（").gap(6)
    for n in range(1, 6):
        f.cb(f"f_care_{n}", f"要介護{n}", str(n), after=14)
    f.t("）")
    y += 36
    s.hline(VC, R, y, 1)
    label_cell(s, y, y + 36, "障害程度区分")
    f = Flow(s, y + 8, X + 20, R - 10, FS)
    for n in range(1, 7):
        f.cb(f"f_disability_{n}", f"障害程度区分：区分{n}", f"区分{n}", after=46)
    y += 36
    s.hline(VC, R, y, 1)
    label_cell(s, y, y + 36, "主たる疾患(障害)名", 13)
    C = [LC, LC + 300, LC + 600, R]
    for i in range(3):
        s.field(f"f_dx{i + 1}", "text", f"主たる疾患(障害)名（{i + 1}）", C[i] + 8, y + 4, C[i + 1] - C[i] - 16, 28,
                initial_expression=condition(i, "name"))
    for x in C[1:3]:
        s.html.append(f'<div class="d" style="left:{x}px;top:{y}px;width:0;height:36px;border-top:none;'
                      f'border-left:2px dotted #000"></div>')
    y += 36
    s.vline(VC, subject_top, y, 1)
    s.vtext(L, subject_top, VC, y, "対象者", FS)

    # ---- 実施行為種別 ----
    s.hline(L, R, y)
    s.label(L, y, LC, y + 76, "実施行為種別", FS)
    s.vline(LC, y, y + 76, 1)
    for i, items in enumerate(((("oral", "口腔内の喀痰吸引"), ("nasal", "鼻腔内の喀痰吸引"), ("cannula", "気管カニューレ内部の喀痰吸引")),
                               (("gastro", "胃ろうによる経管栄養"), ("jejuno", "腸ろうによる経管栄養"), ("nasogastric", "経鼻経管栄養")))):
        f = Flow(s, y + 10 + i * 32, X + 10, R - 10, 15)
        for j, (code, text) in enumerate(items):
            if j:
                f.t("・").gap(14)
            f.cb(f"f_act_{code}", f"実施行為種別：{text}", text, after=14)
    y += 76

    # ---- 指示内容 ----
    order_top = y
    s.hline(L, R, y)
    s.text(VC, y + 5, "具体的な提供内容", 15, align="center", w=R - VC)
    y += 30
    for id, caption, note, transfer in (("f_suction", "喀痰吸引", "（吸引圧、吸引時間、注意事項等を含む）", []),
                                        ("f_feeding", "経管栄養", "（栄養剤の内容、投与時間、投与量、注意事項等を含む）",
                                         ["prescription", "order"])):
        s.hline(VC, R, y, 1)
        s.text(VC + 10, y + 6, caption, FS)
        s.text(VC + 10 + tw(caption, FS), y + 9, note, 12)
        s.field(id, "textarea", f"具体的な提供内容：{caption}", VC + 10, y + 32, R - VC - 20, 120, transfer_kinds=transfer)
        y += 160
    NX = 420
    for i, (id, caption) in enumerate((("f_note_care", "その他留意事項（介護職員等）"),
                                       ("f_note_nurse", "その他留意事項（看護職員）"))):
        if i:
            s.hline(VC, R, y, dashed=True)
        else:
            s.hline(VC, R, y, 1)
        s.text(VC + 10, y + 9, caption, 14)
        s.field(id, "text", caption, NX + 10, y + 4, R - NX - 20, 28)
        y += 36
    s.vline(NX, y - 72, y, 1)
    s.vline(VC, order_top, y, 1)
    s.vtext(L, order_top, VC, y, "指示内容", FS)

    # ---- 使用医療機器等 ----
    dev_top = y
    DX = 560
    RH = 32
    s.hline(L, R, y)

    def dev_row(y, n, code, caption, expr=""):
        f = Flow(s, y + (RH - round(15 * 1.3)) / 2, LC + 10, DX - 10, 15)
        f.cb(f"f_dev_{code}", f"使用医療機器等：{caption}", f"{n}．{caption}", after=0, initial_expression=expr)
        return Row(s, y, DX + 10, R - 10, 15, RH)

    f = dev_row(y, 1, "ngt", "経鼻胃管", device("ngt"))
    f.t("サイズ：").tx("f_dev_ngt_size", "経鼻胃管：サイズ（Fr）", 100, align="right").t("Fr、種類：")
    f.tx("f_dev_ngt_type", "経鼻胃管：種類", None)
    y += RH
    s.hline(LC, R, y, dashed=True)
    f = dev_row(y, 2, "gastro", "胃ろう・腸ろうカテーテル", device("peg"))
    f.t("種類：").cb("f_dev_gastro_button", "胃ろう・腸ろうカテーテル：ボタン型", "ボタン型", after=2).t("・").gap(4)
    f.cb("f_dev_gastro_tube", "胃ろう・腸ろうカテーテル：チューブ型", "チューブ型", after=0).t("、サイズ：")
    f.tx("f_dev_gastro_fr", "胃ろう・腸ろうカテーテル：サイズ（Fr）", 70, align="right").t("Fr、")
    f.tx("f_dev_gastro_cm", "胃ろう・腸ろうカテーテル：サイズ（cm）", 70, align="right").t("cm")
    y += RH
    s.hline(LC, R, y, dashed=True)
    dev_row(y, 3, "suction", "吸引器")
    y += RH
    s.hline(LC, R, y, dashed=True)
    f = dev_row(y, 4, "ventilator", "人工呼吸器")
    f.t("機種：").tx("f_dev_ventilator_model", "人工呼吸器：機種", None)
    y += RH
    s.hline(LC, R, y, dashed=True)
    f = dev_row(y, 5, "cannula", "気管カニューレ", device("trach"))
    f.t("サイズ：外径").tx("f_dev_cannula_od", "気管カニューレ：外径（mm）", 90, align="right").t("mm、長さ").gap(8)
    f.tx("f_dev_cannula_length", "気管カニューレ：長さ（mm）", 90, align="right").t("mm")
    y += RH
    s.hline(LC, R, y, dashed=True)
    f = dev_row(y, 6, "other", "その他")
    f.tx("f_dev_other_text", "使用医療機器等：その他の内容", None)
    y += RH
    s.vline(DX, dev_top, y, 1)
    s.vline(LC, dev_top, y, 1)
    s.label(L, dev_top, LC, y, "（参考）使用医療機器等", 14)

    # ---- 緊急時の連絡先・不在時の対応法 ----
    s.hline(L, R, y)
    for i, (id, caption) in enumerate((("f_emergency", "緊急時の連絡先"), ("f_absent", "不在時の対応法"))):
        if i:
            s.hline(L, R, y, 1, dashed=True)
        s.text(L + 10, y + 7, caption, 15)
        s.field(id, "text", caption, LC, y + 3, R - LC - 10, 28)
        y += 34
    s.rect(L, top, R, y)

    y += 8
    for line in ("※１．｢事業者種別｣欄には、介護保険法、障害者総合支援法等による事業の種別を記載すること。",
                 "　２．｢要介護認定区分｣または｢障害程度区分｣欄、｢実施行為種別｣欄、「使用医療機器等」欄については、該当項目にチェックし、",
                 "　　　空欄に必要事項を記入すること。"):
        s.text(L, y, line, 13)
        y += 20

    # ---- 指示日・医療機関・医師署名 ----
    y += 20
    s.text(L + 20, y, "上記のとおり、指示いたします。", FS)
    s.field("f_written_date", "date", "指示日", R - 300, y - 4, 290, 30, align="right", initial_expression="%today")
    y += 34
    SX, FX = 600, 760
    for caption, id, label, expr in (("機関名", "f_facility_name", "医療機関名", "%facilityName"),
                                     ("住所", "f_facility_address", "医療機関の住所", "%facilityAddress"),
                                     ("電話", "f_facility_phone", "医療機関の電話番号", "%facilityPhone"),
                                     ("（FAX）", "f_facility_fax", "医療機関のＦＡＸ", "%facilityFax")):
        s.text(SX, y, caption, FS)
        s.field(id, "text", label, FX, y - 4, R - FX - 10, 28, initial_expression=expr)
        y += 28
    y += 4
    caption = "医師署名（又は記名押印）"
    s.text(SX, y, caption, FS)
    s.field("f_doctor", "text", "医師氏名", SX + tw(caption, FS) + 10, y - 6, R - SX - tw(caption, FS) - 20, 32, 12,
            initial_expression="%authorName")
    y += 50
    s.field("f_addressee", "text", "宛先（登録喀痰吸引等（特定行為）事業者の長）", L + 20, y - 6, 300, 32, 11)
    s.text(L + 330, y, "（登録喀痰吸引等（特定行為）事業者の長）　殿", FS)
    y += 34
    assert y <= H - 30, f"ページからはみ出す: {y}"
    return s


if __name__ == "__main__":
    out_dir = sys.argv[1] if len(sys.argv) > 1 else None
    write_export(build(), "suction-order-form-01", "介護職員等喀痰吸引等指示書", CATEGORY, out_dir)

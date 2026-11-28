# 精神科訪問看護指示書(別紙様式 17)と、精神科特別訪問看護指示書・在宅患者訪問点滴注射指示書(別紙様式 17 の 2)の
# 様式テンプレートのエクスポートファイルを生成する。項目立ては令和 8 年度改定の様式(医科)に合わせる。
# 「○で囲む」選択肢は□のチェックにする(様式の「該当項目に○等」の範囲)。紙面の部品は訪問看護指示書と共通。
# 使い方: python3 gen_psych_visiting_nurse_order_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
#   psych-visiting-nurse-order-form-01.json(様式 17)と psych-special-visiting-nurse-order-form-01.json(様式 17 の 2)を書き出す。
import sys
from form_sheet import KANJI_NAME, Flow, Sheet, tw, write_export
from gen_visiting_nurse_order_form import (CATEGORY, FS, L, PHONE, R, diagnosis_rows, patient_row, period, signature,
                                           title)

MULTI_REASONS = (
    ("violence", "暴力行為、著しい迷惑行為、器物破損行為等が認められる者"),
    ("physical", "利用者の身体的理由により一人の看護師等による訪問看護が困難と認められる者"),
    ("family", "利用者及びその家族それぞれへの支援が必要な者"),
)


def yes_no(s, y, x, prefix, label):
    """あり・なしの□。"""
    f = Flow(s, y, x, R - 10, FS)
    f.cb(f"{prefix}_yes", f"{label}：あり", "あり", after=40)
    f.cb(f"{prefix}_no", f"{label}：なし", "なし", after=0)


def multi_visit_reasons(s, y, x, size=15, step=27, right=R - 10):
    """複数名訪問の必要性の理由 1〜4。4 はその他の記入欄つき。"""
    for n, (code, text) in enumerate(MULTI_REASONS, start=1):
        f = Flow(s, y, x, right, size)
        f.cb(f"f_multi_reason_{code}", f"複数名訪問の理由：{text}", f"{'１２３'[n - 1]}．{text}", after=0)
        y += step
    f = Flow(s, y, x, right, size)
    f.cb("f_multi_reason_other", "複数名訪問の理由：その他", "４．その他（", after=0)
    f.tx("f_multi_reason_other_text", "複数名訪問の理由：その他の内容", None, end=size).t("）")
    return y + step


def build_form17():
    s = Sheet(field_pt=10)
    s.text(L, 30, "（別紙様式17）", 15)
    s.text(0, 62, "精神科訪問看護指示書", 28, align="center", w=1240)
    y = period(s, 116, "visit", "指示期間")
    top = y + 6
    y = patient_row(s, top, False)

    # ---- 患者住所・施設名 ----
    AX = 760
    s.hline(L, R, y)
    s.label(L, y, 230, y + 64, "患者住所", FS, align="left")
    s.vline(230, y, y + 64); s.vline(AX, y, y + 64)
    s.field("f_pt_address", "text", "患者住所", 240, y + 4, AX - 250, 30, initial_expression="%patient.address.first().text")
    f = Flow(s, y + 38, 420, AX - 10, FS)
    f.t("電話").gap(8).tx("f_pt_phone", "患者電話番号", None, h=26, initial_expression=PHONE)
    s.text(AX + 10, y + 6, "施設名", FS)
    s.field("f_pt_facility", "text", "施設名", AX + 10, y + 30, R - AX - 20, 30)
    y += 64
    y = diagnosis_rows(s, y, transfer=False)

    # ---- 現在の状況 ----
    VC, SC, X = 110, 330, 340
    status_top = y

    def row(y, height, caption, label_h=None):
        s.hline(VC if y > status_top else L, R, y, 1 if y > status_top else 2)
        s.label(VC, y, SC, y + (label_h or height), caption, FS, align="left")
        s.vline(SC, y, y + height, 1)
        return y + height

    s.field("f_condition", "textarea", "病状・治療状況", X, y + 6, R - X - 10, 76, transfer_kinds=["condition", "lab", "order"])
    y = row(y, 88, "病状・治療状況")
    s.field("f_meds", "textarea", "投与中の薬剤の用量・用法", X, y + 6, R - X - 10, 100, 9.5,
            initial_expression="%activeMedications", transfer_kinds=["prescription", "injection"])
    y = row(y, 112, "投与中の薬剤<br>の用量・用法")
    yes_no(s, y + 8, 620, "f_disclosure", "病名告知")
    y = row(y, 36, "病名告知")
    s.field("f_acceptance", "text", "治療の受け入れ", X, y + 4, R - X - 10, 28)
    y = row(y, 36, "治療の受け入れ")
    multi_top = y
    yes_no(s, y + 8, 620, "f_multi", "複数名訪問の必要性")
    s.text(X, y + 40, "理由：", 15)
    yy = multi_visit_reasons(s, y + 66, X + 30)
    y = row(multi_top, yy - multi_top + 4, "複数名訪問の必要性", label_h=36)
    yes_no(s, y + 8, 620, "f_short", "短時間訪問の必要性")
    y = row(y, 36, "短時間訪問の必要性")
    yes_no(s, y + 8, 620, "f_repeat", "複数回訪問の必要性")
    y = row(y, 36, "複数回訪問の必要性")
    f = Flow(s, y + 8, X, R - 10, FS)
    f.t("認知症の状況").gap(30)
    for code, grade in (("1", "Ⅰ"), ("2a", "Ⅱa"), ("2b", "Ⅱb"), ("3a", "Ⅲa"), ("3b", "Ⅲb"), ("4", "Ⅳ"), ("m", "Ｍ")):
        f.cb(f"f_dementia_{code}", f"認知症の状況：{grade}", grade, after=40)
    y = row(y, 36, "日常生活自立度")
    s.vline(VC, status_top, y, 1)
    s.vtext(L, status_top, VC, y, "現在の状況（該当項目に○等）", 15)

    # ---- 留意事項及び指示事項 ----
    s.hline(L, R, y)
    s.text(L + 10, y + 6, "精神訪問看護に関する留意事項及び指示事項", FS)
    y += 34
    TX = 450
    for n, (code, text) in enumerate((("rhythm", "生活リズムの確立"), ("skill", "家事能力、社会技能等の獲得"),
                                      ("relation", "対人関係の改善（家族含む）"), ("resource", "社会資源活用の支援"),
                                      ("medication", "薬物療法継続への援助"), ("physical", "身体合併症の発症・悪化の防止"),
                                      ("other", "その他")), start=1):
        f = Flow(s, y + 4, L + 30, TX - 10, FS)
        f.cb(f"f_note_{code}", f"留意事項及び指示事項：{text}", f"{n}　{text}", after=0)
        s.field(f"f_note_{code}_text", "text", f"留意事項及び指示事項：{text}の内容", TX, y + 1, R - TX - 10, 30)
        y += 34
    y += 4

    for id, caption in (("f_emergency", "緊急時の連絡先"), ("f_absent", "不在時の対応法"),
                        ("f_doctor_contact", "主治医との情報交換の手段")):
        s.hline(L, R, y, 1 if id == "f_absent" else 2, dashed=id == "f_absent")
        s.text(L + 10, y + 7, caption, FS)
        s.field(id, "text", caption, L + 240, y + 3, R - L - 250, 28)
        y += 34
    s.hline(L, R, y)
    s.text(L + 10, y + 6, "特記すべき留意事項", FS)
    s.field("f_special_note", "textarea", "特記すべき留意事項", L + 10, y + 32, R - L - 20, 56, 9.5,
            initial_expression="%allergies")
    y += 94
    s.rect(L, top, R, y)

    signature(s, y + 12, True, station="指定訪問看護ステーション", station_below=True,
              lead="上記のとおり、指定訪問看護の実施を指示いたします。")
    return s


def build_form17_2():
    s = Sheet(field_pt=10.5)
    y = title(s, 40, [("f_kind_special", "精神科特別訪問看護指示書", "精神科特別訪問看護指示書", 28),
                      ("f_kind_infusion", "在宅患者訪問点滴注射指示書", "在宅患者訪問点滴注射指示書", 24)], "（別紙様式17の２）")
    y += 10
    y = period(s, y, "special", "特別看護指示期間")
    y = period(s, y, "infusion", "点滴注射指示期間")
    top = y + 6
    y = patient_row(s, top, False)

    s.hline(L, R, y)
    s.text(L + 10, y + 8, "病状・主訴：", FS)
    s.field("f_condition", "textarea", "病状・主訴", L + 10, y + 34, R - L - 20, 76, transfer_kinds=["condition", "lab"])
    s.text(L + 10, y + 120, "一時的に訪問看護が頻回に必要な理由：", FS)
    s.field("f_reason", "textarea", "一時的に訪問看護が頻回に必要な理由", L + 10, y + 146, R - L - 20, 76)
    y += 232

    s.hline(L, R, y)
    heading = "留意事項及び指示事項"
    s.text(L + 10, y + 8, heading, FS)
    s.text(L + 10 + tw(heading, FS), y + 11, "（注：点滴注射薬の相互作用・副作用についての留意点があれば記載して下さい。）", 12)
    s.field("f_note", "textarea", "留意事項及び指示事項", L + 10, y + 36, R - L - 20, 96)
    y += 140
    s.text(L + 10, y, "（該当する項目にチェックしてください）", 14)
    y += 28
    X = L + 40
    bracket_top = y - 8
    s.text(X, y, "複数名訪問の必要性", 15)
    yes_no(s, y - 1, X + 220, "f_multi", "複数名訪問の必要性")
    y += 28
    s.text(X + 20, y, "理由：", 15)
    y = multi_visit_reasons(s, y, X + 80, step=28, right=R - 30)
    s.text(X, y, "短時間訪問の必要性", 15)
    yes_no(s, y - 1, X + 220, "f_short", "短時間訪問の必要性")
    y += 28
    f = Flow(s, y, X + 20, R - 30, 15)
    f.t("理由：（").tx("f_short_reason", "短時間訪問の理由", None, end=15).t("）")
    y += 30
    s.dashed_rect(L + 24, bracket_top, R - 24, y + 4)
    y += 22

    s.text(L + 10, y, "特に観察を要する項目（該当する項目にチェックしてください）", FS)
    y += 32
    for n, code, text, detail in ((1, "medication", "服薬確認", None),
                                  (2, "intake", "水分及び食物摂取の状況", None),
                                  (3, "mental", "精神症状", "観察が必要な事項："),
                                  (4, "physical", "身体症状", "観察が必要な事項："),
                                  (5, "other", "その他", "")):
        f = Flow(s, y, X, R - 30, 15)
        if detail is None:
            f.cb(f"f_observe_{code}", f"特に観察を要する項目：{text}", f"{n}　{text}", after=0)
        else:
            f.cb(f"f_observe_{code}", f"特に観察を要する項目：{text}", f"{n}　{text}（{detail}", after=0)
            f.tx(f"f_observe_{code}_text", f"特に観察を要する項目：{text}の内容", None, end=15).t("）")
        y += 30
    y += 4

    s.hline(L, R, y)
    s.text(L + 10, y + 8, "点滴注射指示内容（投与薬剤・投与量・投与方法等）", FS)
    s.field("f_infusion", "textarea", "点滴注射指示内容", L + 10, y + 36, R - L - 20, 96, transfer_kinds=["injection"])
    y += 140
    s.hline(L, R, y)
    s.text(L + 10, y + 8, "緊急時の連絡先等", FS)
    s.field("f_emergency", "textarea", "緊急時の連絡先等", L + 10, y + 36, R - L - 20, 50)
    y += 94
    s.rect(L, top, R, y)
    signature(s, y + 14, False)
    return s


if __name__ == "__main__":
    out_dir = sys.argv[1] if len(sys.argv) > 1 else None
    write_export(build_form17(), "psych-visiting-nurse-order-form-01", "精神科訪問看護指示書", CATEGORY, out_dir)
    write_export(build_form17_2(), "psych-special-visiting-nurse-order-form-01", "精神科特別訪問看護指示書", CATEGORY, out_dir)

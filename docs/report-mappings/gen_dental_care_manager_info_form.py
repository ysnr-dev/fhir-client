import base64, io, json, os, sys
# 指定居宅介護支援事業所向け診療情報提供書(歯科医師)(歯科の別紙様式 3 の 2)の様式テンプレートのエクスポートファイルを生成する。
# 紙面は同じディレクトリの dental-care-manager-info-form-01.pdf(厚生労働省「様式(歯科)」の該当ページ)をそのまま
# 150dpi の PNG にし、項目は PDF の文字の座標(pt)から置く。□ のチェック項目は PDF の □ の字面を紙面の順に拾って重ねる。
# 性別の「男・女」と生年月日の「明・大・昭 年 月 日」は塗りつぶして値を書く。
# 使い方: python3 gen_dental_care_manager_info_form.py [出力先ディレクトリ](既定 backend/db/seed_data/templates)
#   pypdfium2 と Pillow が要る(pip install pypdfium2 pillow)。
import pypdfium2 as pdfium
from form_rules import apply_rules

HERE = os.path.dirname(os.path.abspath(__file__))
PDF = os.path.join(HERE, "dental-care-manager-info-form-01.pdf")
SLUG = "dental-care-manager-info-form-01"
NAME = "指定居宅介護支援事業所向け診療情報提供書（歯科医師）"
W = 1240                      # ページ画像の幅(px)。A4 150dpi
PT_W, PT_H = 595.276, 841.89  # A4(pt)
SCALE = W / PT_W
H = round(PT_H * SCALE)
CB_PX = 22                    # チェック項目の一辺(px)。□ の字面(15px)を覆う。21px 未満は PDF でチェックの印が収まらない
FIELD_PT = 9.5                # 入力値の文字サイズ(pt)
LOW_FIELD_PT = 8.5            # 低い欄(行の間隔が狭いところ)の入力値の文字サイズ(pt)
KANJI_NAME = "%patient.name.where(extension.where(value = 'SYL').empty()).select(family + ' ' + given.first()).first()"
KANA_NAME = "%patient.name.where(extension.where(value = 'SYL').exists()).select(family + ' ' + given.first()).first()"
CATEGORY = {"code": "1c504eb2-1abb-426a-810f-5102cae33628", "name": "紹介状"}


def px(v):
    return round(v * SCALE)


def has_icd10(*prefixes):
    """継続中の確定病名に、ICD-10 がどれかで始まるものがあれば真。"""
    return "%diagnosisIcd10.exists(" + " or ".join(f"$this.startsWith('{p}')" for p in prefixes) + ")"


def boxes():
    """PDF の □ の字面(中心の pt)を紙面の順に返す。"""
    page = pdfium.PdfDocument(PDF)[0]
    text = page.get_textpage()
    found = []
    for i in range(text.count_chars()):
        if text.get_text_range(i, 1) == "□":
            left, bottom, right, top = text.get_charbox(i)
            found.append(((left + right) / 2, PT_H - (top + bottom) / 2))
    return found


class Sheet:
    def __init__(self):
        self.fields = []

    def field(self, id, type, label, x, y, w, h, font_size=FIELD_PT, **extra):
        """x・y・w・h は pt。"""
        assert not any(f["id"] == id for f in self.fields), f"id が重複: {id}"
        f = {"id": id, "type": type, "label": label, "page": 1, "x": px(x), "y": px(y), "w": px(w), "h": px(h),
             "font_size": font_size, "align": extra.pop("align", "left"), "required": extra.pop("required", False)}
        if extra.pop("mask", False):
            f["mask"] = True
        if type == "select":
            f["options"] = extra.pop("options")
        if type in ("text", "textarea"):
            f["initial_expression"] = extra.pop("initial_expression", "")
            f["transfer_kinds"] = extra.pop("transfer_kinds", [])
        elif type == "date":
            f["initial_expression"] = extra.pop("initial_expression", "")
            f["date_format"] = extra.pop("date_format", "wareki")
        elif type in ("checkbox", "select"):
            f["initial_expression"] = extra.pop("initial_expression", "")
        assert not extra, f"不明な指定: {extra}"
        assert f["x"] + f["w"] <= W and f["y"] + f["h"] <= H, f"ページからはみ出す: {id}"
        self.fields.append(f)

    def cb(self, id, label, center, expression=""):
        cx, cy = center
        self.field(id, "checkbox", label, (px(cx) - CB_PX / 2) / SCALE, (px(cy) - CB_PX / 2) / SCALE, CB_PX / SCALE, CB_PX / SCALE,
                   10, align="center", initial_expression=expression)

    def tx(self, id, label, x1, x2, base, expression="", **extra):
        """1 行の入力欄。x1〜x2 は左右端、base は行のベースライン(pt)。h は欄の高さ(行の間隔が狭いところは小さくする)。"""
        h = extra.pop("h", 13)
        # 低い欄(下線の上に書く行)は値が下線にかからないよう、下端をベースラインに寄せて文字も小さくする。
        low = h < 13
        bottom = base + (0.5 if low else 2.5)
        self.field(id, extra.pop("type", "text"), label, x1, bottom - h, x2 - x1, h, extra.pop("font_size", LOW_FIELD_PT if low else FIELD_PT),
                   initial_expression=expression, **extra)


# 紙面の □ の並び(上から、同じ行は左から)。boxes() の順と 1 対 1 に対応する。
CHECKS = [
    ("f_cond_hygiene", "病状、経過等：口腔衛生状態不良", "%oralFunction.low.hygiene"),
    ("f_cond_caries", "病状、経過等：う蝕等", "%oralCariesTeeth.exists($this > 0)"),
    ("f_cond_perio", "病状、経過等：歯周病", has_icd10("K05")),
    ("f_cond_mucosa", "病状、経過等：口腔粘膜疾患（潰瘍等）", has_icd10("K12", "K13")),
    ("f_cond_denture", "病状、経過等：義歯の問題", ""),
    ("f_cond_denture_new", "義歯の問題：義歯新製が必要な欠損", ""),
    ("f_cond_denture_broken", "義歯の問題：義歯破損・不適合等", ""),
    ("f_cond_swallow", "病状、経過等：摂食・嚥下機能の低下", "%oralFunction.low.swallowing"),
    ("f_cond_dry", "病状、経過等：口腔乾燥", "%oralFunction.low.dryness"),
    ("f_cond_etc", "病状、経過等：その他", ""),
    ("f_cond_disease", "病状、経過等：配慮すべき基礎疾患", "%conditions != ''"),
    ("f_tx_caries", "必要な歯科治療：う蝕治療", ""),
    ("f_tx_crown", "必要な歯科治療：冠・ブリッジ治療", ""),
    ("f_tx_denture", "必要な歯科治療：義歯の新製や修理等", ""),
    ("f_tx_perio", "必要な歯科治療：歯周病の治療", ""),
    ("f_tx_function", "必要な歯科治療：口腔機能の維持・向上", ""),
    ("f_tx_etc", "必要な歯科治療：その他", ""),
    ("f_svc_home", "利用すべきサービス：居宅療養管理指導", ""),
    ("f_svc_home_dentist", "居宅療養管理指導：歯科医師", ""),
    ("f_svc_home_hygienist", "居宅療養管理指導：歯科衛生士", ""),
    ("f_svc_etc", "利用すべきサービス：その他", ""),
    ("f_note_swallow", "その他留意点：摂食・嚥下機能", ""),
    ("f_note_aspiration", "その他留意点：誤嚥性肺炎", "%pastHistory.contains('誤嚥性肺炎') or %conditions.contains('誤嚥性肺炎')"),
    ("f_note_malnutrition", "その他留意点：低栄養", ""),
    ("f_note_etc", "その他留意点：その他", ""),
    ("f_link_none", "連携すべきサービス：特になし", ""),
    ("f_link_yes", "連携すべきサービス：あり", ""),
    ("f_social_none", "社会生活面の課題：特になし", ""),
    ("f_social_yes", "社会生活面の課題：あり", ""),
]


def build():
    s = Sheet()
    # 雛形の「令和 年 月 日」だけを隠す(下線にはかからない高さ)。
    s.field("f_written_date", "date", "記入日", 445, 86.5, 111, 10.5, align="right", mask=True, initial_expression="%today")
    s.tx("f_to_office", "情報提供先事業所", 110, 252, 107.2, h=10)
    s.tx("f_to_person", "担当", 52, 238, 118.1, h=10)

    s.tx("f_facility", "医療機関名", 374, 556, 129.1, "%facilityName", h=10)
    s.tx("f_facility_address", "医療機関所在地", 374, 556, 140.1, "%facilityAddress", h=10)
    s.tx("f_facility_phone", "電話番号", 374, 556, 151.2, "%facilityPhone", h=10)
    s.tx("f_facility_fax", "FAX 番号", 374, 556, 161.2, "%facilityFax", h=10)
    s.tx("f_dentist", "歯科医師氏名", 374, 556, 173.2, "%authorName", h=10)

    # ---- 基本情報 ----
    s.field("f_pt_kana", "text", "ふりがな", 156, 193.5, 160, 10.5, 8, initial_expression=KANA_NAME)
    s.field("f_pt_name", "text", "利用者氏名", 98, 208, 218, 19, 12, initial_expression=KANJI_NAME)
    s.field("f_pt_sex", "select", "性別", 321.5, 192, 27.5, 53, 12, align="center", mask=True, options=["男", "女"],
            initial_expression="%gender.select(iif($this = '男性', '男', iif($this = '女性', '女', {})))")
    s.field("f_pt_birth", "date", "生年月日", 97, 232.5, 161, 11, align="right", mask=True, initial_expression="%patient.birthDate")
    s.tx("f_pt_age", "年齢", 274.5, 294.5, 242.0, "%age", align="center")
    s.field("f_pt_postal", "text", "郵便番号", 354, 192.5, 120, 10.5, mask=True,
            initial_expression="%patient.address.first().postalCode.select('〒' + iif(length() = 7, substring(0, 3) + '-' + substring(3), $this))")
    s.field("f_pt_address", "textarea", "住所", 354, 204, 202, 27, initial_expression="%patient.address.first().text")
    s.field("f_pt_phone", "text", "連絡先", 402, 232.5, 154, 11, mask=True,
            initial_expression="%patient.telecom.where(system = 'phone').value.first()")

    # ---- 利用者の病状、経過等 ----
    s.field("f_purpose", "textarea", "情報提供の目的", 40, 281.5, 515, 19, LOW_FIELD_PT)
    centers = boxes()
    assert len(centers) == len(CHECKS), f"□ の数が合わない: PDF {len(centers)} / 項目 {len(CHECKS)}"
    for (id, label, expression), center in zip(CHECKS, centers):
        s.cb(id, label, center, expression)
    s.tx("f_cond_etc_text", "病状、経過等（その他）", 98, 428, 426.2)
    s.field("f_course", "textarea", "病状、経過等（経過）", 52, 430, 503, 16)
    s.tx("f_cond_disease_text", "配慮すべき基礎疾患", 158, 428, 457.6, "%conditions", transfer_kinds=["condition"])

    # ---- 介護サービスを利用する上での留意点、介護方法等 ----
    s.tx("f_tx_etc_text", "必要な歯科治療（その他）", 338, 468, 523.2)
    s.tx("f_svc_etc_text", "利用すべきサービス（その他）", 353, 443, 551.4)
    s.tx("f_note_etc_text", "その他留意点（その他）", 353, 443, 580.9)
    # 「あり（ ）」「必要な支援（ ）」は括弧が狭いので、括弧ごと塗りつぶして枠の右端まで書けるようにする。
    s.tx("f_link_text", "連携すべきサービス（あり）", 150, 553, 609.1, mask=True)
    s.tx("f_link_support", "連携すべきサービス（必要な支援）", 110, 553, 622.0, mask=True)

    # ---- 利用者の日常生活上の留意事項・社会生活面の課題と地域社会において必要な支援等 ----
    s.field("f_daily", "textarea", "利用者の日常生活上の留意事項", 40, 662, 515, 22)
    s.tx("f_social_text", "社会生活面の課題（あり）", 43, 543, 722.1)
    s.tx("f_social_support", "社会生活面の課題（必要な支援）", 123, 543, 735.2)
    s.field("f_remarks", "textarea", "特記事項", 40, 752, 515, 23)
    return s


def render():
    page = pdfium.PdfDocument(PDF)[0]
    # pdfium は端数を切り上げるので、右端・下端の余白を落として A4 150dpi の大きさにそろえる。
    image = page.render(scale=SCALE).to_pil().convert("L")
    assert image.size[0] >= W and image.size[1] >= H, f"ページ画像が小さい: {image.size}"
    image = image.crop((0, 0, W, H))
    buffer = io.BytesIO()
    image.save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


out_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "../../backend/db/seed_data/templates")
sheet = build()
png = render()
export = {
    "format": "document-form-template",
    "format_version": 1,
    "template": {
        "name": NAME,
        "file_name": f"{SLUG}.pdf",
        "content_type": "application/pdf",
        "file_category": CATEGORY,
        "layout": apply_rules(SLUG, {"schema_version": 1, "fields": sheet.fields}),
    },
    "pages": [{"page_number": 1, "content_type": "image/png", "width_px": W, "height_px": H,
               "width_pt": round(PT_W, 2), "height_pt": round(PT_H, 2), "data": base64.b64encode(png).decode()}],
}
out = os.path.join(out_dir, f"{SLUG}.json")
with open(out, "w", encoding="utf-8") as f:
    json.dump(export, f, ensure_ascii=False, indent=2)
print(f"{out}: {len(sheet.fields)} fields, page {len(png)} bytes")

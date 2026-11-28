import json
import os
# テンプレート(Questionnaire)と ThinReports レイアウト(.tlf)を組み立てる部品。
# gen_transfusion_consent.py・gen_restraint.py が使う。

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../backend/db/seed_data/templates")
FONT = ["IPAMincho"]

# ---- Questionnaire ----

def _control(code):
    return {"url": "http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl",
            "valueCodeableConcept": {"coding": [{"system": "http://hl7.org/fhir/CodeSystem/questionnaire-item-control",
                                                 "code": code}]}}

def _note(item, note):
    if note:
        item.setdefault("extension", []).append(
            {"url": "http://hl7.org/fhir/StructureDefinition/designNote", "valueMarkdown": note})
    return item

def group(link_id, text, items, enable_when=None):
    """enable_when は (choice の linkId, code)。JASPEHR は enableWhen を group にしか置けず、group は choice の子に置く。"""
    item = {"linkId": link_id, "type": "group", "text": text, "item": items}
    if enable_when:
        item["enableWhen"] = [{"question": enable_when[0], "operator": "=", "answerCoding": {"code": enable_when[1]}}]
    return item

def field(link_id, type_, text, note=None, initial=None, expression=None, calculated=None):
    """expression は初期値式、calculated は回答から求める計算式。"""
    item = {"linkId": link_id, "type": type_, "text": text}
    _note(item, note)
    for url, value in [("sdc-questionnaire-initialExpression", expression), ("sdc-questionnaire-calculatedExpression", calculated)]:
        if value:
            item.setdefault("extension", []).append(
                {"url": f"http://hl7.org/fhir/uv/sdc/StructureDefinition/{url}",
                 "valueExpression": {"language": "text/fhirpath", "expression": value}})
    if initial is not None:
        item["initial"] = [{"valueString": initial}]
    return item

def number(link_id, type_, text, unit, expression=None, calculated=None, decimals=None, min_value=None, max_value=None):
    """integer / decimal の項目。expression は初期値式、calculated は回答から求める計算式。"""
    item = {"linkId": link_id, "type": type_, "text": text, "extension": []}
    value_key = "valueInteger" if type_ == "integer" else "valueDecimal"
    if decimals is not None:
        item["extension"].append({"url": "http://hl7.org/fhir/StructureDefinition/maxDecimalPlaces", "valueInteger": decimals})
    if min_value is not None:
        item["extension"].append({"url": "http://hl7.org/fhir/StructureDefinition/minValue", value_key: min_value})
    if max_value is not None:
        item["extension"].append({"url": "http://hl7.org/fhir/StructureDefinition/maxValue", value_key: max_value})
    if unit:
        item["extension"].append({"url": "http://hl7.org/fhir/StructureDefinition/questionnaire-unit",
                                  "valueCoding": {"system": "http://unitsofmeasure.org", "code": unit, "display": unit}})
    for url, value in [("sdc-questionnaire-initialExpression", expression), ("sdc-questionnaire-calculatedExpression", calculated)]:
        if value:
            item["extension"].append({"url": f"http://hl7.org/fhir/uv/sdc/StructureDefinition/{url}",
                                      "valueExpression": {"language": "text/fhirpath", "expression": value}})
    return item

def choice(link_id, text, options, multiple=False, horizontal=True, note=None, children=None):
    """options は (code, display) の並び。multiple は check-box(JASPEHR は group 以外の repeats を弾くので itemControl だけで表す)。"""
    item = {"linkId": link_id, "type": "choice", "text": text,
            "extension": [_control("check-box" if multiple else "radio-button")]}
    if horizontal:
        item["extension"].append({"url": "http://hl7.org/fhir/StructureDefinition/questionnaire-choiceOrientation",
                                  "valueCode": "horizontal"})
    _note(item, note)
    item["answerOption"] = [{"valueCoding": {"code": code, "display": display}} for code, display in options]
    if children:
        item["item"] = children
    return item

LOINC = "http://loinc.org"
LOCAL_ITEM = "http://fhir-client.local/CodeSystem/observation-item"

def coded(item, system, code, display):
    """項目コード(Questionnaire.item.code)。回答から Observation を作るとき Observation.code になる。"""
    item["code"] = [{"system": system, "code": code, "display": display}]
    return item

def questionnaire(slug, name, title, description, category, items, extract_category=None):
    """extract_category を渡すと、項目コードを付けた設問の回答から Observation を作る(その category で)。"""
    code, display = category
    extensions = [{"url": "http://fhir-client.local/StructureDefinition/questionnaire-template-category",
                   "valueCoding": {"system": "http://fhir-client.local/CodeSystem/questionnaire-template-category",
                                   "code": code, "display": display}}]
    if extract_category:
        extensions += [
            {"url": "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-observationExtract", "valueBoolean": True},
            {"url": "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-observation-extract-category",
             "valueCodeableConcept": {"coding": [{"system": "http://terminology.hl7.org/CodeSystem/observation-category",
                                                  "code": extract_category}]}},
        ]
    return {
        "resourceType": "Questionnaire",
        "meta": {"profile": ["http://www.hosp.ncgm.go.jp/JASPEHR/fhir/StructureDefinition/jaspehr-questionnaire"]},
        "extension": extensions,
        "url": f"http://fhir-client.local/Questionnaire/{slug}",
        "version": "1.0.0",
        "name": name,
        "title": title,
        "status": "active",
        "subjectType": ["Patient"],
        "description": description,
        "item": items,
    }

# ---- .tlf ----

def text(x, y, w, h, s, size=9, align="left", valign="middle", id="", display=True):
    return {"id": id, "type": "text", "display": display, "description": "", "x": x, "y": y, "width": w, "height": h,
            "texts": s.split("\n"), "style": {"font-family": FONT, "font-size": size, "font-style": [], "color": "#000000",
                                              "text-align": align, "vertical-align": valign, "letter-spacing": "",
                                              "line-height": "", "line-height-ratio": ""}}

def block(id, x, y, w, h, size=9, multi=False):
    return {"id": id, "type": "text-block", "display": True, "description": "", "x": x, "y": y, "width": w, "height": h,
            "value": "", "multiple-line": multi, "format": {"base": "", "type": ""},
            "style": {"font-family": FONT, "font-size": size, "font-style": [], "color": "#000000", "text-align": "left",
                      "vertical-align": "top", "letter-spacing": "", "line-height": str(round(size * 1.4, 1)) if multi else "",
                      "line-height-ratio": "", "overflow": "truncate", "word-wrap": "break-word" if multi else "none"}}

def line(x1, y1, x2, y2, width=0.5):
    return {"id": "", "type": "line", "display": True, "description": "", "x1": x1, "y1": y1, "x2": x2, "y2": y2,
            "style": {"border-color": "#000000", "border-width": width, "border-style": "solid"}}

class Layout:
    """A4 縦。表(項目名の列 + 記入欄)を上から積む。"""

    def __init__(self, title, left=40.0, right=555.0, label_w=118.0):
        self.title = title
        self.L, self.R = left, right
        self.X = left + label_w
        self.items = []
        self.rules = []

    def add(self, *items):
        self.items.extend(items)

    def marks(self, link_id, options, x, y, h, gap, per_row=None, size=8.5):
        """選択肢を □ ラベル の並びで置き、選ばれたものだけ ■ を出す(マッピングの show)。"""
        per_row = per_row or len(options)
        for i, (code, label) in enumerate(options):
            xx = x + (i % per_row) * gap
            yy = y + (i // per_row) * h
            mark = f"mark_{link_id}_{code}".replace("-", "_")
            self.add(text(xx, yy, 11, h, "□", size + 1), text(xx, yy, 11, h, "■", size + 1, id=mark, display=False),
                     text(xx + 11, yy, gap - 12, h, label, size))
            self.rules.append({"linkId": link_id, "code": code, "show": [mark]})

    def row(self, y, h, label, label_size=8.5):
        """表の 1 行(上の罫線・項目名・列の区切り)。返り値は次の行の y。"""
        self.add(line(self.L, y, self.R, y), line(self.X, y, self.X, y + h),
                 text(self.L + 4, y, self.X - self.L - 8, h, label, label_size))
        return y + h

    def box(self, top, bottom):
        self.add(line(self.L, top, self.L, bottom), line(self.R, top, self.R, bottom), line(self.L, bottom, self.R, bottom))

    def value(self, id, y, h, size=8.5, x=None, w=None):
        x = self.X + 4 if x is None else x
        w = (self.R - x - 4) if w is None else w
        multi = h > 20
        self.add(block(id, x, y + (3 if multi else (h - 11) / 2), w, h - (6 if multi else 0) if multi else 11, size, multi))

    def write(self, slug):
        layout = {"version": "0.11.0", "title": self.title,
                  "report": {"paper-type": "A4", "orientation": "portrait", "margin": [0, 0, 0, 0]},
                  "state": {"layout-guides": []}, "items": self.items}
        with open(os.path.join(OUT_DIR, f"{slug}.tlf"), "w") as f:
            json.dump(layout, f, ensure_ascii=False, indent=2)
        with open(os.path.join(OUT_DIR, f"{slug}.mapping.json"), "w") as f:
            json.dump(self.rules, f, ensure_ascii=False, indent=2)

def write_questionnaire(slug, q):
    with open(os.path.join(OUT_DIR, f"{slug}.questionnaire.json"), "w") as f:
        json.dump(q, f, ensure_ascii=False, indent=2)
        f.write("\n")

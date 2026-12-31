# 様式テンプレート(文書テンプレートの「様式」)の生成スクリプトが共有する紙面の部品。
# 紙面は HTML で組み、Chrome のヘッドレスで A4 150dpi(1240x1754px)の PNG にする。
# 罫線・文字・□と入力欄は同じ座標から置くので、項目は必ず枠と□の上に乗る。
import base64, json, math, os, subprocess, tempfile
from form_rules import apply_rules

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
W, H = 1240, 1754
BOX = 16                  # □の一辺(px)
KANJI_NAME = "%patient.name.where(extension.where(value = 'SYL').empty()).select(family + ' ' + given.first()).first()"
TEMPLATES_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../backend/db/seed_data/templates")


CB_PAD = 5               # チェック項目が□の外へ広がる幅(px)
# 明朝(Hiragino Mincho ProN W3)の半角文字の送り幅(文字サイズに対する比)。無い文字は全角 1 字 = 文字サイズ。
HALF_WIDTHS = {
    " ": .34, "!": .34, '"': .34, "#": .68, "$": .63, "%": .83, "&": .81, "'": .19, "(": .32, ")": .32, "*": .40, "+": .68,
    ",": .32, "-": .33, ".": .32, "/": .40, ":": .32, ";": .32, "<": .50, "=": .68, ">": .50, "?": .60, "@": .85, "[": .32,
    "\\": .40, "]": .32, "^": .50, "_": .50, "`": .50, "{": .32, "|": .50, "}": .32, "~": .50,
    **{c: .59 for c in "0123456789"},
    "a": .55, "b": .61, "c": .53, "d": .61, "e": .54, "f": .33, "g": .54, "h": .62, "i": .30, "j": .30, "k": .56, "l": .30,
    "m": .90, "n": .62, "o": .59, "p": .60, "q": .60, "r": .42, "s": .45, "t": .34, "u": .60, "v": .56, "w": .80, "x": .54,
    "y": .55, "z": .50,
    "A": .74, "B": .67, "C": .71, "D": .77, "E": .64, "F": .60, "G": .76, "H": .80, "I": .36, "J": .48, "K": .71, "L": .59,
    "M": .93, "N": .80, "O": .80, "P": .62, "Q": .80, "R": .69, "S": .57, "T": .66, "U": .77, "V": .74, "W": 1.01, "X": .72,
    "Y": .72, "Z": .66,
}


def tw(s, size):
    """文字列の幅(px)。端数は切り上げる(重なるより空く方を選ぶ)。"""
    return math.ceil(sum(size * HALF_WIDTHS.get(c, 1) for c in s) - 1e-6)


def px(v):
    """項目の座標を整数にする(.5 は常に切り上げ、行ごとに丸めの向きが変わらないようにする)。"""
    return math.floor(v + 0.5)


class Sheet:
    """1 ページ分の紙面(HTML の部品)と項目。"""

    def __init__(self, field_pt=10, page=1):
        self.html = []
        self.fields = []
        self.field_pt = field_pt
        self.page = page

    def text(self, x, y, s, size, bold=False, align="left", w=None):
        style = f"left:{x}px;top:{y}px;font-size:{size}px;font-weight:{'bold' if bold else 'normal'};text-align:{align};"
        if w is not None:
            style += f"width:{w}px;"
        self.html.append(f'<div class="t" style="{style}">{s}</div>')

    def vtext(self, x1, y1, x2, y2, s, size):
        self.html.append(f'<div class="v" style="left:{x1}px;top:{y1}px;width:{x2 - x1}px;height:{y2 - y1}px">'
                         f'<span style="font-size:{size}px">{s}</span></div>')

    def label(self, x1, y1, x2, y2, s, size, align="center", pad=10):
        """枠の縦中央に見出しを置く(改行は <br>)。"""
        lines = s.count("<br>") + 1
        top = (y1 + y2) // 2 - lines * round(size * 1.3) // 2
        if align == "center":
            self.text(x1, top, s, size, align="center", w=x2 - x1)
        else:
            self.text(x1 + pad, top, s, size)

    def hline(self, x1, x2, y, width=2, dashed=False):
        if dashed:
            self.html.append(f'<div class="d" style="left:{x1}px;top:{y - width // 2}px;width:{x2 - x1}px;border-top-width:{width}px"></div>')
        else:
            self.html.append(f'<div class="l" style="left:{x1}px;top:{y - width // 2}px;width:{x2 - x1}px;height:{width}px"></div>')

    def vline(self, x, y1, y2, width=2):
        self.html.append(f'<div class="l" style="left:{x - width // 2}px;top:{y1}px;width:{width}px;height:{y2 - y1}px"></div>')

    def rect(self, x1, y1, x2, y2, width=2):
        self.hline(x1, x2, y1, width); self.hline(x1, x2, y2, width)
        self.vline(x1, y1, y2, width); self.vline(x2, y1, y2, width)

    def dashed_rect(self, x1, y1, x2, y2):
        self.html.append(f'<div class="dr" style="left:{x1}px;top:{y1}px;width:{x2 - x1}px;height:{y2 - y1}px"></div>')

    def box(self, x, y):
        self.html.append(f'<div class="b" style="left:{x:.1f}px;top:{y:.1f}px;width:{BOX}px;height:{BOX}px"></div>')

    def field(self, id, type, label, x, y, w, h, font_size=None, **extra):
        assert not any(f["id"] == id for f in self.fields), f"id が重複: {id}"
        f = {"id": id, "type": type, "label": label, "page": self.page, "x": px(x), "y": px(y), "w": px(w), "h": px(h),
             "font_size": font_size or self.field_pt, "align": extra.pop("align", "left"), "required": extra.pop("required", False)}
        if type in ("text", "textarea"):
            f["initial_expression"] = extra.pop("initial_expression", "")
            f["transfer_kinds"] = extra.pop("transfer_kinds", [])
        elif type == "date":
            f["initial_expression"] = extra.pop("initial_expression", "")
            f["date_format"] = extra.pop("date_format", "wareki")
        f.update(extra)
        assert f["x"] >= 0 and f["y"] >= 0 and f["x"] + f["w"] <= W and f["y"] + f["h"] <= H, f"ページからはみ出す: {id}"
        self.fields.append(f)


class Flow:
    """1 行を左から並べる。右端を越えたら止める(折り返さない)。"""

    def __init__(self, sheet, y, x, right, size):
        self.s, self.x, self.y, self.size, self.right = sheet, x, y, size, right
        self.ink = None   # この行で最後に置いた文字の右端

    def _fit(self, width):
        assert self.x + width <= self.right, f"1 行に収まらない: y={self.y} x={self.x} + {width} > {self.right}"

    def t(self, s, bold=False, size=None):
        size = size or self.size
        self._fit(tw(s, size))
        self.s.text(self.x, self.y + (self.size - size) * 0.65, s, size, bold)
        self.x += tw(s, size)
        self.ink = self.x
        return self

    def at(self, x):
        assert x >= self.x, f"前の部品と重なる: y={self.y} x={self.x} > {x}"
        self.x = x
        return self

    def gap(self, px):
        self.x += px
        return self

    def cb(self, id, label, caption=None, after=14, **extra):
        """□とチェック項目。チェック項目は□より CB_PAD 広いので、直前の文字と□の後ろの文字はその分だけ離す。"""
        if self.ink is not None:
            self.x = max(self.x, self.ink + CB_PAD + 1)
        width = BOX + CB_PAD + (tw(caption, self.size) if caption else 0)
        self._fit(width)
        self.x = px(self.x)
        top = px(self.y + (self.size * 1.3 - BOX) / 2)
        self.s.box(self.x, top)
        self.s.field(id, "checkbox", label, self.x - CB_PAD, top - CB_PAD, BOX + 2 * CB_PAD, BOX + 2 * CB_PAD, 10, align="center", **extra)
        self.x += BOX + CB_PAD
        if caption:
            self.s.text(self.x, self.y, caption, self.size)
            self.x += tw(caption, self.size)
            self.ink = self.x
        self.x += after
        return self

    def tx(self, id, label, w, **extra):
        """行の中の入力欄。w が None なら右端まで(end で閉じ括弧などの分を残す)。"""
        if w is None:
            w = self.right - extra.pop("end", 0) - self.x
        self._fit(w)
        h = extra.pop("h", round(self.size * 1.3) + 6)
        self.s.field(id, extra.pop("type", "text"), label, self.x + 2, self._field_top(h), w - 4, h, **extra)
        self.x += w
        return self

    def _field_top(self, h):
        return self.y + round(self.size * 0.65) - h / 2


class Row(Flow):
    """表の 1 行(高さ rh)。文字を行の縦中央に置き、入力欄の高さを行に収める。"""

    def __init__(self, sheet, y, x, right, size, rh):
        super().__init__(sheet, y + (rh - round(size * 1.3)) / 2, x, right, size)
        self.top, self.rh = y, rh

    def tx(self, id, label, w, **extra):
        extra.setdefault("h", self.rh - 4)
        return super().tx(id, label, w, **extra)

    def _field_top(self, h):
        """行の上下の罫線(太さ 2px)に乗らないよう、行の縦中央に置く。"""
        return self.top + (self.rh - h) / 2

    def paren(self, id, label, w=None, **extra):
        """（入力欄）。w が None なら閉じ括弧の分を残して右端まで。"""
        self.t("（")
        if w is None:
            extra["end"] = self.size + 2
        return self.tx(id, label, w, **extra).t("）")


def page_html(items):
    return f"""<!doctype html><html><head><meta charset="utf-8"><style>
html,body{{margin:0;padding:0;background:#fff;width:{W}px;height:{H}px;overflow:hidden}}
body{{position:relative;font-family:"Hiragino Mincho ProN","Yu Mincho",serif;color:#000}}
.t{{position:absolute;white-space:nowrap;line-height:1.3}}
.v{{position:absolute;display:flex;align-items:center;justify-content:center}}
.v span{{writing-mode:vertical-rl;letter-spacing:2px}}
.l{{position:absolute;background:#000}}
.d{{position:absolute;height:0;border-top:2px dashed #000}}
.dr{{position:absolute;box-sizing:border-box;border:2px dotted #000}}
.b{{position:absolute;box-sizing:border-box;border:1.5px solid #000}}
</style></head><body>{''.join(items)}</body></html>"""


def render(items):
    with tempfile.TemporaryDirectory() as tmp:
        html_path = os.path.join(tmp, "page.html")
        png_path = os.path.join(tmp, "page.png")
        with open(html_path, "w", encoding="utf-8") as f:
            f.write(page_html(items))
        subprocess.run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
                        f"--window-size={W},{H}", f"--screenshot={png_path}", f"file://{html_path}"],
                       check=True, capture_output=True)
        with open(png_path, "rb") as f:
            return f.read()


def write_export(sheets, slug, name, category, out_dir=None):
    """様式のエクスポートファイル(文書テンプレートの「様式」タブのインポートと同じ形)を書き出す。sheets は 1 枚か、ページ順の並び。"""
    sheets = sheets if isinstance(sheets, list) else [sheets]
    fields = [f for sheet in sheets for f in sheet.fields]
    ids = [f["id"] for f in fields]
    assert len(ids) == len(set(ids)), "ページをまたいで id が重複"
    assert len(fields) <= 300, f"項目が多すぎる: {len(fields)}"
    pngs = [render(sheet.html) for sheet in sheets]
    export = {
        "format": "document-form-template",
        "format_version": 1,
        "template": {
            "name": name,
            "file_name": f"{slug}.png",
            "content_type": "image/png",
            "file_category": category,
            "layout": apply_rules(slug, {"schema_version": 1, "fields": fields}),
        },
        "pages": [{"page_number": i + 1, "content_type": "image/png", "width_px": W, "height_px": H,
                   "width_pt": 595.28, "height_pt": 841.89, "data": base64.b64encode(png).decode()}
                  for i, png in enumerate(pngs)],
    }
    out = os.path.join(out_dir or TEMPLATES_DIR, f"{slug}.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(export, f, ensure_ascii=False, indent=2)
    print(f"{out}: {len(fields)} fields, pages {[len(png) for png in pngs]} bytes")
    return pngs

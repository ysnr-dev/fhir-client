#!/usr/bin/env python3
"""撮影のシーンと操作マニュアルが、fhir-client の今の画面に無いものを指していないかを調べる。

- シーン(shots/scenes, shots/lib)の文字列に出てくる CSS のクラス名が、frontend/src のどこにも無い
  → 画面の作り替えでシーンが止まる(か、別のものを撮る)
- 操作マニュアル(docs/manual/*.md)が「」で引いた画面の文言が、frontend/src にも backend にも無い
  → ボタンや項目の名前が変わった見込み(マスタの値・患者名など、ソースに無くて正しいものも混じる)

使い方: stale-refs.py [--labels] [<シーン名> ...]
  --labels … 文言の突き合わせも出す(件数が多いので既定は省く)
  シーン名を並べると、そのシーンとページだけを見る
fhir-client-docs の場所は FHIR_CLIENT_DOCS_DIR(既定は ../fhir-client-docs)。
"""
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(subprocess.check_output(
    ["git", "-C", str(Path(__file__).resolve().parent), "rev-parse", "--show-toplevel"], text=True).strip())
DOCS = Path(os.environ.get("FHIR_CLIENT_DOCS_DIR", ROOT.parent / "fhir-client-docs"))
SRC = ROOT / "frontend" / "src"

STRING = re.compile(r'"((?:[^"\\\n]|\\.)*)"|\'((?:[^\'\\\n]|\\.)*)\'|`((?:[^`\\]|\\.)*)`')
CLASS = re.compile(r"(?<![\w/])\.([a-z][a-z0-9]*(?:[-_]+[a-z0-9]+)+|[a-z]{3,})(?![\w(/.])")
QUOTED = re.compile(r"「([^」\n]{1,40})」")
# 撮影の部品が自分で差し込むクラス(画面には無い)
OWN_PREFIXES = ("shot-", "shots-")


def read_all(root, suffixes, skip=()):
    parts = []
    for path in root.rglob("*"):
        if path.suffix in suffixes and path.is_file() and not any(s in path.parts for s in skip):
            parts.append(path.read_text(encoding="utf-8", errors="ignore"))
    return "\n".join(parts)


def templated(name, front):
    """`karte-card--${kind}` のように、区切りの後ろをテンプレートで組み立てているクラス名か。"""
    return any(f"{name[:m.end()]}${{" in front for m in re.finditer(r"--|__", name))


def base_commit():
    """fhir-client-docs の最終コミットより前の、fhir-client の最後のコミット。"""
    since = subprocess.check_output(["git", "-C", str(DOCS), "log", "-1", "--format=%cI"], text=True).strip()
    return subprocess.check_output(
        ["git", "-C", str(ROOT), "rev-list", "-1", "--abbrev-commit", f"--before={since}", "HEAD"], text=True).strip()


def existed_at(base, name):
    return subprocess.run(["git", "-C", str(ROOT), "grep", "-q", "-F", name, base, "--", "frontend/src"]).returncode == 0


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    with_labels = "--labels" in sys.argv
    if not (DOCS / "shots").is_dir():
        sys.exit(f"fhir-client-docs が見つからない: {DOCS}(FHIR_CLIENT_DOCS_DIR で指定する)")

    front = read_all(SRC, {".ts", ".tsx", ".css"})
    words = set(re.findall(r"[A-Za-z][\w-]*", front))
    # 撮影の部品が画面に差し込む要素のクラス(lib の中で文字列として作っているもの)
    own_words = set(re.findall(r"className\s*=\s*[\"'`]([\w-]+)", read_all(DOCS / "shots" / "lib", {".mjs"})))

    scenes = sorted((DOCS / "shots" / "scenes").glob("*.mjs"))
    libs = sorted((DOCS / "shots" / "lib").glob("*.mjs"))
    if args:
        scenes = [p for p in scenes if p.stem in args]
        libs = []

    print("== シーンが使うクラス名で、frontend/src に無いもの ==")
    users = {}
    for path in libs + scenes:
        text = path.read_text(encoding="utf-8")
        names = set()
        for m in STRING.finditer(text):
            s = next(g for g in m.groups() if g is not None)
            if s.endswith((".mjs", ".md", ".webp", ".json")):
                continue
            names.update(CLASS.findall(s))
        for n in names:
            if n not in words and not n.startswith(OWN_PREFIXES) and not templated(n, front) and n not in own_words:
                users.setdefault(n, []).append(path.stem if path.parent.name == "scenes" else f"lib/{path.name}")
    base = base_commit()
    for name in sorted(users, key=lambda n: (not existed_at(base, n), n)):
        flag = "★ 前回の更新の時点にはあった " if existed_at(base, name) else ""
        print(f".{name}: {flag}{' '.join(users[name])}")
    print("なし" if not users else
          f"\n★ は基準({base})より後に画面から消えた名前で、シーンが止まるか別のものを撮る。"
          "\n★ の無いものは前からの残り。カンマで並べた代替の片方なら撮影は止まらないので、触るシーンのついでに消す。")

    if not with_labels:
        return
    back = read_all(ROOT / "backend", {".rb", ".csv", ".yml", ".json", ".tlf"}, skip=("tmp", "log", "vendor", "node_modules", "spec"))
    haystack = front + back
    pages = sorted((DOCS / "docs" / "manual").glob("*.md"))
    if args:
        pages = [p for p in pages if p.stem in args]
    print("\n== 操作マニュアルが「」で引いた文言で、ソースに無いもの(マスタの値・患者名・入力例は無くて正しい)==")
    for path in pages:
        labels = sorted(set(QUOTED.findall(path.read_text(encoding="utf-8"))))
        gone = [l for l in labels if l not in haystack]
        if gone:
            print(f"{path.name}: " + " ".join(f"「{l}」" for l in gone))


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""操作マニュアルのページ・目次・一覧・シーン・写真の対応が取れているかを調べる(mkdocs の --strict では出ないもの)。

- docs/manual/*.md が mkdocs.yml の nav と manual/index.md の一覧の両方に載っているか
- ページとシーン(shots/scenes/<名前>.mjs)が 1 対 1 か
- ページが使う写真があるか、どのページも使わない写真が残っていないか
- シーンが書き出す写真(shot("名前"))と、置いてある写真が合っているか

使い方: check-pages.py(問題があれば終了コード 1)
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
MANUAL = DOCS / "docs" / "manual"
IMG = MANUAL / "img"
SCENES = DOCS / "shots" / "scenes"


def main():
    if not MANUAL.is_dir():
        sys.exit(f"fhir-client-docs が見つからない: {DOCS}(FHIR_CLIENT_DOCS_DIR で指定する)")
    problems = []
    pages = {p.stem: p for p in MANUAL.glob("*.md") if p.stem != "index"}
    scenes = {p.stem: p for p in SCENES.glob("*.mjs")}
    nav = set(re.findall(r"manual/([\w-]+)\.md", (DOCS / "mkdocs.yml").read_text(encoding="utf-8")))
    index = set(re.findall(r"\]\(([\w-]+)\.md[#)]", (MANUAL / "index.md").read_text(encoding="utf-8")))

    def report(title, names):
        if names:
            problems.append(f"{title}: {' '.join(sorted(names))}")

    report("mkdocs.yml の nav に無いページ", set(pages) - nav)
    report("nav にあるがファイルが無い", nav - set(pages) - {"index"})
    report("manual/index.md の一覧に無いページ", set(pages) - index)
    report("一覧にあるがファイルが無い", index - set(pages))
    report("シーンの無いページ", set(pages) - set(scenes))
    report("ページの無いシーン", set(scenes) - set(pages))

    used = set()
    for name, path in pages.items():
        for ref in re.findall(r"\]\(img/([\w./-]+\.webp)\)", path.read_text(encoding="utf-8")):
            used.add(ref)
            if not (IMG / ref).is_file():
                problems.append(f"写真が無い: {name}.md → img/{ref}")
    on_disk = {str(p.relative_to(IMG)) for p in IMG.rglob("*.webp")}
    report("どのページも使わない写真(シーンから shot を消すか、ファイルを消す)", on_disk - used)

    for name, path in scenes.items():
        text = path.read_text(encoding="utf-8")
        if re.search(r"shot\(\s*[^\"'`\s]", text):
            continue  # 名前を組み立てて撮るシーンは突き合わせない
        shots = {f"{name}/{s}.webp" for s in re.findall(r"shot\(\s*[\"'`]([\w-]+)[\"'`]", text)}
        here = {f for f in on_disk if f.startswith(name + "/")}
        report(f"{name}: シーンが撮らないのに置いてある写真", here - shots)
        report(f"{name}: シーンが撮るのにまだ無い写真(撮影していない)", shots - here)

    print("\n".join(problems) if problems else f"問題なし(ページ {len(pages)}・シーン {len(scenes)}・写真 {len(on_disk)})")
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()

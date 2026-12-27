import { useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { EditorContent, Extension, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Color, FontSize, TextStyle } from "@tiptap/extension-text-style";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import { flattenPastedTables } from "../fhir/pastedTable";
import { normalizeImageFile } from "../fhir/schemaImage";
import {
  isKarteLinkHref,
  KARTE_LINK_ATTR,
  sanitizePastedKarteLinks,
} from "../fhir/karteLinkHelpers";

// 診療記録本文のリッチテキストエディタ(Tiptap)。
// 装飾はフォントサイズと文字色のみ(要件)。出力は HTML で、FHIR へは
// clinicalNoteHelpers の htmlToXhtml で XHTML 化して保存する。
// 画像は Binary を使わず data: URI のまま本文に埋め込む。

// 外(シェーマ挿入モーダルなど)からエディタを操作するためのハンドル。
export interface RichTextEditorHandle {
  // カーソル位置(未フォーカスなら文末)に画像を挿入する。
  insertImage: (dataUrl: string) => void;
}

interface RichTextEditorProps {
  // 非制御。初期値を渡し、変更は onChange で受け取る。
  // 編集ページは読込完了後にマウントするので初期値の再セットは不要。
  initialHtml: string;
  onChange: (html: string) => void;
  // 操作バーの左端・右端に差し込む要素(セクション種別の選択や並べ替え/削除ボタン)。
  // 呼び出し側が別の枠を作らずに済むよう、同じバーへ同居させるための口。
  // Tab で本文から本文へ移れるよう、操作バーの部品には tabIndex={-1} を付ける。
  leading?: ReactNode;
  trailing?: ReactNode;
  // 画像ボタンの右に差し込む追加ボタン(テンプレート記載など)。
  actions?: ReactNode;
  // false で本文を読み取り専用にする(テンプレート由来セクション)。
  // 装飾・画像ボタンも隠す。マウント後の切替は想定しない(呼び出し側が key で作り直す)。
  editable?: boolean;
  // 外部操作用ハンドル。prop 名 ref はコンポーネント参照と紛れるので分ける。
  apiRef?: Ref<RichTextEditorHandle>;
  // 記載している患者。貼り付けたリンクの患者と照合する。
  patientId: string;
}

// カルテ内リンク(fhir/karteLinkHelpers)。「リンク取得」でコピーしたものを貼ったときだけ
// リンクになり、外部 URL は文字のまま。編集中のクリックでは開かない。
const KarteLinkMark = Link.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      [KARTE_LINK_ATTR]: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute(KARTE_LINK_ATTR),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes[KARTE_LINK_ATTR] ? { [KARTE_LINK_ATTR]: attributes[KARTE_LINK_ATTR] } : {},
      },
    };
  },
}).configure({
  openOnClick: false,
  autolink: false,
  linkOnPaste: false,
  HTMLAttributes: { target: null, rel: null },
  isAllowedUri: (url) => isKarteLinkHref(url),
});

// Tab / Shift+Tab で同じフォーム内の前後のエディタ(SOAP の次のセクションなど)へ移る。
// 箇条書きの字下げ(ListItem の Tab)を優先させるため priority を既定(100)より下げる。
// 移り先が無いときはブラウザ既定のフォーカス移動に任せる。
const TabToSiblingEditor = Extension.create({
  name: "tabToSiblingEditor",
  priority: 50,
  addKeyboardShortcuts() {
    const move = (delta: 1 | -1) => {
      const dom = this.editor.view.dom;
      if (this.editor.view.composing) return false;
      const scope = dom.closest("form") ?? document;
      const editors = Array.from(
        scope.querySelectorAll<HTMLElement & { editor?: Editor }>(
          '.rich-text-editor .ProseMirror[contenteditable="true"]',
        ),
      );
      const target = editors[editors.indexOf(dom) + delta];
      if (!target?.editor) return false;
      target.editor.commands.focus("end");
      return true;
    };
    return {
      Tab: () => move(1),
      "Shift-Tab": () => move(-1),
    };
  },
});

// SchemaPaintModal の PEN_COLORS と同じパレット(アプリ内で装飾色を統一する)。code は本文に保存する色で、
// 紙(白地)で読める濃さ。暗い画面では index.css の --note-* に読み替えて描く(App.css の .rich-text)。
const TEXT_COLORS = [
  { code: "#d32f2f", label: "赤", shown: "var(--note-red)" },
  { code: "#1565c0", label: "青", shown: "var(--note-blue)" },
  { code: "#2e7d32", label: "緑", shown: "var(--note-green)" },
] as const;

const FONT_SIZES = [
  { value: "13px", label: "小" },
  { value: "18px", label: "大" },
  { value: "24px", label: "特大" },
] as const;

export function RichTextEditor({
  initialHtml,
  onChange,
  leading,
  trailing,
  actions,
  editable = true,
  apiRef,
  patientId,
}: RichTextEditorProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  // 装飾は使う機会が限られるため既定では畳んでおく。セクションが複数並ぶ画面で
  // ツールバーが場所を取り、本文が見渡しにくくなるのを避ける。
  const [toolbarOpen, setToolbarOpen] = useState(false);

  const editor = useEditor({
    extensions: [
      // 見出しは使わない(本文の文字の大きさは装飾で決める)。貼り付けた見出しは段落になる。
      StarterKit.configure({ link: false, heading: false }),
      KarteLinkMark,
      TabToSiblingEditor,
      TextStyle,
      Color,
      FontSize,
      // allowBase64 がないと data: URI の画像が黙って除去される
      Image.configure({ allowBase64: true, inline: false }),
    ],
    content: initialHtml,
    editable,
    // 「# 高血圧」「1. 」「> 」「---」などの記号を書式に置き換えず、打ったとおりの文字で残す。
    enableInputRules: false,
    enablePasteRules: false,
    editorProps: {
      // 別患者のカルテからコピーしたリンクは文字だけにし、表は行ごとの段落にする。
      transformPastedHTML: (html) => flattenPastedTables(sanitizePastedKarteLinks(html, patientId)),
    },
    onUpdate: ({ editor }) => onChange(editor.getHTML()),
  });

  // v3 の useEditor はトランザクションで再レンダーしないため、
  // ツールバーの活性表示は useEditorState で購読する。
  const toolbarState = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor?.isActive("bold") ?? false,
      color: (editor?.getAttributes("textStyle").color as string | undefined) ?? null,
      fontSize: (editor?.getAttributes("textStyle").fontSize as string | undefined) ?? null,
    }),
  });

  // シェーマ挿入(ClinicalNoteForm のモーダル)から画像を挿し込むための口。
  // 既存の画像ボタンと同じ経路(setImage)でカーソル位置に入れる。
  useImperativeHandle(
    apiRef,
    () => ({
      insertImage: (dataUrl: string) => {
        editor?.chain().focus().setImage({ src: dataUrl }).run();
      },
    }),
    [editor],
  );

  // editor 未初期化でも早期 return しない。leading/trailing にはセクションの操作
  // (種別変更・並べ替え・削除)が入るため、一瞬でも消えると操作を取りこぼす。
  async function handleImageSelect(file: File | undefined) {
    if (!file || !editor) return;
    try {
      // 既存のシェーマ画像と同じ縮小処理(長辺1600px・JPEG化)を通してから挿入する。
      // Base64 が Composition 本体に入るため、原寸のまま埋め込まない。
      const { dataUrl } = await normalizeImageFile(file);
      editor.chain().focus().setImage({ src: dataUrl }).run();
    } catch (e) {
      alert(e instanceof Error ? e.message : "画像を挿入できませんでした。");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  return (
    <div className="rich-text-editor">
      {/* 常時見えるのは装飾パネルの開閉と画像挿入だけ。装飾(太字・サイズ・色)は
          パネルを開いたときに出す。 */}
      <div className="rich-text-editor__bar">
        {leading}
        {editable && (
          <>
            <button
              type="button"
              className={`rich-text-editor__tool${toolbarOpen ? " is-active" : ""}`}
              title="文字装飾パネルの表示切替"
              tabIndex={-1}
              aria-expanded={toolbarOpen}
              onClick={() => setToolbarOpen((open) => !open)}
            >
              装飾 {toolbarOpen ? "▲" : "▼"}
            </button>
            <button
              type="button"
              className="rich-text-editor__tool"
              title="画像を挿入"
              tabIndex={-1}
              onClick={() => fileInputRef.current?.click()}
            >
              画像
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={(e) => void handleImageSelect(e.target.files?.[0])}
            />
          </>
        )}
        {actions}
        {trailing}
      </div>

      {toolbarOpen && editable && editor && (
        <div className="rich-text-editor__toolbar" role="toolbar">
          <button
            type="button"
            className={`rich-text-editor__tool${toolbarState.bold ? " is-active" : ""}`}
            title="太字"
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            B
          </button>
          <span className="rich-text-editor__separator" />
          <button
            type="button"
            className={`rich-text-editor__tool${toolbarState.fontSize === null ? " is-active" : ""}`}
            title="標準サイズ"
            onClick={() => editor.chain().focus().unsetFontSize().run()}
          >
            標準
          </button>
          {FONT_SIZES.map((size) => (
            <button
              key={size.value}
              type="button"
              className={`rich-text-editor__tool${toolbarState.fontSize === size.value ? " is-active" : ""}`}
              title={`フォントサイズ: ${size.label}`}
              style={{ fontSize: `min(${size.value}, 18px)` }}
              onClick={() => editor.chain().focus().setFontSize(size.value).run()}
            >
              {size.label}
            </button>
          ))}
          <span className="rich-text-editor__separator" />
          <button
            type="button"
            className={`rich-text-editor__swatch${toolbarState.color === null ? " is-active" : ""}`}
            style={{ backgroundColor: "var(--text)" }}
            title="文字色: 標準"
            onClick={() => editor.chain().focus().unsetColor().run()}
          />
          {TEXT_COLORS.map((color) => (
            <button
              key={color.code}
              type="button"
              className={`rich-text-editor__swatch${toolbarState.color === color.code ? " is-active" : ""}`}
              style={{ backgroundColor: color.shown }}
              title={`文字色: ${color.label}`}
              onClick={() => editor.chain().focus().setColor(color.code).run()}
            />
          ))}
          <span className="rich-text-editor__separator" />
          <button
            type="button"
            className="rich-text-editor__tool"
            title="装飾を解除"
            onClick={() => editor.chain().focus().unsetAllMarks().run()}
          >
            解除
          </button>
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}

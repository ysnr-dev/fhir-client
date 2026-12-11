import { useState } from "react";
import type { JfagyAllergen } from "../api/masterClient";
import { useJfagyAllergenGroups, useJfagyAllergenKinds, useJfagyAllergenSearch } from "../api/masterQueries";
import { allergenDomain, DOMAIN_LABELS } from "../fhir/allergyHelpers";
import { ErrorBanner } from "./ErrorBanner";
import { HelpTip } from "./HelpTip";
import { Modal } from "./Modal";

interface AllergenSearchModalProps {
  onSelect: (allergen: JfagyAllergen) => void;
  onClose: () => void;
}

// 分類の木で選んでいる範囲。空はすべて、1文字は領域(F/N)、4文字は群・6文字は種類のコードの先頭。
type Scope = string;

// 分類の木に出す領域。医薬品は医薬品の区分から選ぶので出さない。
const TREE_DOMAINS = ["F", "N"] as const;

function filtersFromScope(scope: Scope, mainOnly: boolean) {
  return {
    domain: scope.length === 1 ? scope : undefined,
    codePrefix: scope.length > 1 ? scope : undefined,
    mainOnly,
  };
}

function inScope(jfagyCode: string, scope: Scope): boolean {
  if (scope === "") return true;
  if (scope.length === 1) return allergenDomain(jfagyCode) === scope;
  return jfagyCode.startsWith(scope);
}

function groupPrefix(jfagyCode: string): string {
  return jfagyCode.slice(0, 4);
}

function kindPrefix(jfagyCode: string): string {
  return jfagyCode.slice(0, 6);
}

// 行頭の罫線の1桁。pipe=│(上の階層の兄弟が下に続く)、tee=├、elbow=└、blank=空き。
type Guide = "pipe" | "tee" | "elbow" | "blank";

interface TreeRow {
  allergen: JfagyAllergen;
  depth: number;
  // 検索結果には無いが、配下の行の位置を示すために補った上位の行
  heading: boolean;
  // 直後に配下の行が続く
  hasChildren: boolean;
  guides: Guide[];
}

// 検索結果(表示順は階層の深さ優先)を木の行にする。親が結果に無いときは見出し行として補う。
// 選んでいる範囲より上の階層は字下げにも見出しにも含めない。
// root(分類の木で選んだ群・種類)は、絞り込みで外れても配下が無くても選べるよう必ず先頭に出す。
function buildTreeRows(items: JfagyAllergen[], scope: Scope, root: JfagyAllergen | null): TreeRow[] {
  const rows: Omit<TreeRow, "hasChildren" | "guides">[] = [];
  const shown = new Set<string>();
  if (root && items[0]?.jfagy_code !== root.jfagy_code) {
    shown.add(root.jfagy_code);
    rows.push({ allergen: root, depth: 0, heading: true });
  }
  for (const item of items) {
    const ancestors = (item.path ?? []).filter((a) => inScope(a.jfagy_code, scope));
    ancestors.forEach((ancestor, depth) => {
      if (shown.has(ancestor.jfagy_code)) return;
      shown.add(ancestor.jfagy_code);
      rows.push({ allergen: ancestor, depth, heading: true });
    });
    shown.add(item.jfagy_code);
    rows.push({ allergen: item, depth: ancestors.length, heading: false });
  }

  // 罫線は下から見ていく。continues[k] は「この行より下に、親の木の k 桁目の兄弟がまだある」。
  const continues: boolean[] = [];
  const result: TreeRow[] = new Array(rows.length);
  for (let i = rows.length - 1; i >= 0; i--) {
    const { depth } = rows[i];
    const guides: Guide[] = [];
    for (let k = 0; k < depth; k++) {
      if (k === depth - 1) guides.push(continues[k] ? "tee" : "elbow");
      else guides.push(continues[k] ? "pipe" : "blank");
    }
    continues.length = Math.max(continues.length, depth);
    for (let k = depth; k < continues.length; k++) continues[k] = false;
    if (depth > 0) continues[depth - 1] = true;
    const next = rows[i + 1];
    result[i] = { ...rows[i], hasChildren: next !== undefined && next.depth > depth, guides };
  }
  return result;
}

export function AllergenSearchModal({ onSelect, onClose }: AllergenSearchModalProps) {
  const [name, setName] = useState("");
  const [scope, setScope] = useState<Scope>("");
  // 分類の木で選んだ群・種類そのもの(すべて・領域のときは null)
  const [scopeNode, setScopeNode] = useState<JfagyAllergen | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  // 既定では主要品目(MAINFLAG=1)に絞り、代表的なアレルゲンから選べるようにする。
  const [mainOnly, setMainOnly] = useState(true);
  const [page, setPage] = useState(1);

  const groups = useJfagyAllergenGroups(true);
  const { data, error, isFetching } = useJfagyAllergenSearch(
    name,
    filtersFromScope(scope, mainOnly),
    page,
    true,
  );

  function handleNameChange(value: string) {
    // 名前で探し始めたら分類の範囲を外して全体から探す。入力後に分類を選べばその中で絞り込める。
    if (!name && value) {
      setScope("");
      setScopeNode(null);
    }
    setName(value);
    setPage(1);
  }

  function handleScopeChange(next: Scope, node: JfagyAllergen | null = null) {
    setScope(next);
    setScopeNode(node);
    setPage(1);
  }

  function handleGroupSelect(group: JfagyAllergen) {
    const prefix = groupPrefix(group.jfagy_code);
    handleScopeChange(prefix, group);
    setExpandedGroups((prev) => new Set(prev).add(prefix));
  }

  function toggleGroup(prefix: string) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(prefix)) next.delete(prefix);
      else next.add(prefix);
      return next;
    });
  }

  function handleMainOnlyChange(value: boolean) {
    setMainOnly(value);
    setPage(1);
  }

  const groupItems = groups.data?.items ?? [];
  const rows = buildTreeRows(data?.items ?? [], scope, scopeNode);
  const hasNext = data ? page * data.per < data.total : false;

  return (
    <Modal title="アレルゲンを選択" onClose={onClose} className="modal--allergen">
      <div className="master-search__form">
        <div className="master-search__filters">
          <label>
            アレルゲン名
            <input
              type="text"
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="部分一致で検索(かな・全半角の違いは無視)"
            />
          </label>
        </div>
        <label className="master-search__checkbox">
          <input
            type="checkbox"
            checked={mainOnly}
            onChange={(e) => handleMainOnlyChange(e.target.checked)}
          />
          主要な品目のみ表示
          <HelpTip text="主要: J-FAGY が代表的なアレルゲンとして指定している品目" />
        </label>
      </div>
      <ErrorBanner error={error ?? groups.error} />
      <div className="allergen-browser">
        <nav className="allergen-browser__tree" aria-label="分類">
          <ul>
            <li>
              <TreeNodeButton label="すべて" selected={scope === ""} onClick={() => handleScopeChange("")} />
            </li>
            {TREE_DOMAINS.map((domain) => (
              <li key={domain}>
                <TreeNodeButton
                  label={DOMAIN_LABELS[domain]}
                  selected={scope === domain}
                  onClick={() => handleScopeChange(domain)}
                />
                <ul>
                  {groupItems
                    .filter((g) => allergenDomain(g.jfagy_code) === domain)
                    .map((group) => {
                      const prefix = groupPrefix(group.jfagy_code);
                      const expanded = expandedGroups.has(prefix);
                      return (
                        <li key={group.jfagy_code}>
                          <div className="allergen-browser__group">
                            <button
                              type="button"
                              className="allergen-browser__toggle"
                              aria-expanded={expanded}
                              aria-label={`${group.name}を${expanded ? "閉じる" : "開く"}`}
                              onClick={() => toggleGroup(prefix)}
                            >
                              <span aria-hidden="true">{expanded ? "▼" : "▶"}</span>
                            </button>
                            <TreeNodeButton
                              label={group.name}
                              selected={scope === prefix}
                              onClick={() => handleGroupSelect(group)}
                            />
                          </div>
                          {expanded && (
                            <KindList groupPrefix={prefix} scope={scope} onSelect={handleScopeChange} />
                          )}
                        </li>
                      );
                    })}
                </ul>
              </li>
            ))}
          </ul>
        </nav>
        <div className="allergen-browser__list">
          <div className="master-search__table-wrap allergen-browser__items">
            <table className="master-search__table">
              <tbody>
                {rows.map(({ allergen, depth, heading, hasChildren, guides }) => (
                  <tr
                    key={allergen.jfagy_code}
                    className={heading ? "master-search__row allergen-browser__heading" : "master-search__row"}
                    onClick={() => onSelect(allergen)}
                  >
                    <td className="allergen-browser__cell">
                      <div className="allergen-browser__line">
                        {guides.map((guide, k) => (
                          <span key={k} className={`allergen-browser__guide allergen-browser__guide--${guide}`} />
                        ))}
                        <span
                          className={
                            depth === 0 || hasChildren
                              ? "allergen-browser__name allergen-browser__name--parent"
                              : "allergen-browser__name"
                          }
                        >
                          {allergen.name}
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
                {data && rows.length === 0 && (
                  <tr>
                    <td className="master-search__empty">該当するアレルゲンがありません</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="master-search__pager">
            <button type="button" onClick={() => setPage((p) => p - 1)} disabled={page <= 1 || isFetching}>
              前へ
            </button>
            <span>{page} ページ目 (全 {data?.total ?? 0} 件)</span>
            <button type="button" onClick={() => setPage((p) => p + 1)} disabled={!hasNext || isFetching}>
              次へ
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function TreeNodeButton({ label, selected, onClick }: { label: string; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={selected ? "allergen-browser__node is-selected" : "allergen-browser__node"}
      aria-current={selected || undefined}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function KindList({
  groupPrefix,
  scope,
  onSelect,
}: {
  groupPrefix: string;
  scope: Scope;
  onSelect: (scope: Scope, node: JfagyAllergen) => void;
}) {
  const kinds = useJfagyAllergenKinds(groupPrefix, true);
  if (kinds.error) return <ErrorBanner error={kinds.error} />;
  if (kinds.isPending) return <p className="allergen-browser__loading">読み込み中…</p>;
  return (
    <ul className="allergen-browser__kinds">
      {(kinds.data?.items ?? []).map((kind) => {
        const prefix = kindPrefix(kind.jfagy_code);
        return (
          <li key={kind.jfagy_code}>
            <TreeNodeButton label={kind.name} selected={scope === prefix} onClick={() => onSelect(prefix, kind)} />
          </li>
        );
      })}
    </ul>
  );
}

import { useDeferredValue, useEffect, useRef } from "react";
import { scrollIntoViewVisibly } from "../lib/scroll";
import { ClinicalNoteDetailPanel } from "./ClinicalNoteDetailPanel";
import { VersionDiffView } from "./VersionDiffView";

/**
 * 編集している間に、ほかの人が同じ記録を更新していたときの差分。入力は下のフォームに残したまま、
 * 相手が変えたところと、このまま更新すると変わるところを出す。
 */
export function ClinicalNoteConflictPanel({
  opened,
  latest,
  mine,
  shownAt,
}: {
  /** 編集を始めたときの版。控えから復元したときは手元に無い。 */
  opened: fhir4.Composition | null;
  latest: fhir4.Composition;
  /** いま更新したら保存される内容。 */
  mine: fhir4.Composition;
  /** 版違いになった回数。増えるたびに画面内へ送る。 */
  shownAt: number;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    scrollIntoViewVisibly(ref.current, "center");
  }, [shownAt]);
  // 入力のたびに差分を取り直すので、打鍵を待たせない。
  const deferredMine = useDeferredValue(mine);

  return (
    <section className="note-conflict" aria-label="ほかの人の更新">
      <div className="error-banner" role="alert" ref={ref}>
        <p className="error-banner__line error-banner__line--error">
          編集している間に、この診療記録が更新されました。差分を確認し、必要なら本文を直してから更新してください。
        </p>
      </div>
      {opened && (
        <>
          <h3>ほかの人の更新</h3>
          <VersionDiffView
            before={<ClinicalNoteDetailPanel note={opened} hideCountersign />}
            after={<ClinicalNoteDetailPanel note={latest} hideCountersign />}
            context={1}
          />
        </>
      )}
      <h3>更新すると変わる内容</h3>
      <VersionDiffView
        before={<ClinicalNoteDetailPanel note={latest} hideCountersign />}
        after={<ClinicalNoteDetailPanel note={deferredMine} hideCountersign />}
        context={1}
      />
    </section>
  );
}

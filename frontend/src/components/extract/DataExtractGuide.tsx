import { useState, type ReactNode } from "react";
import { Modal } from "../Modal";

// データ抽出の使い方。中身は docs/data-extract-design.md の利用者向けの要約で、話題ごとに分け、左の一覧で切り替える。
// 画面の各所の「?」から、その場所の話題を開く(見出し=流れ、条件木=条件の組み方、「比較」の行=比較群と担当医、
// 結果の切替=内訳、クラスタの行=クラスタ)。機能を足したらここも直す。

export type GuideTopic =
  | "flow"
  | "conditions"
  | "records"
  | "breakdown"
  | "compare"
  | "cluster"
  | "indicator"
  | "event"
  | "output"
  | "notes";

const TOPICS: { key: GuideTopic; label: string }[] = [
  { key: "flow", label: "流れ" },
  { key: "conditions", label: "条件の組み方" },
  { key: "records", label: "記録の表" },
  { key: "breakdown", label: "内訳" },
  { key: "compare", label: "比較群と担当医" },
  { key: "cluster", label: "クラスタ" },
  { key: "indicator", label: "指標" },
  { key: "event", label: "イベント" },
  { key: "output", label: "保存と出力" },
  { key: "notes", label: "注意" },
];

function Term({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** 例の条件の 1 行(種類のバッジ + 中身)。 */
function Leaf({ kind, not, children }: { kind: string; not?: boolean; children: ReactNode }) {
  return (
    <li className={not ? "extract-guide__leaf extract-guide__leaf--not" : "extract-guide__leaf"}>
      {not && <span className="extract-guide__badge extract-guide__badge--not">除外</span>}
      <span className="extract-guide__badge">{kind}</span>
      <span>{children}</span>
    </li>
  );
}

function Example({ title, op, children }: { title: string; op: "AND" | "OR"; children: ReactNode }) {
  return (
    <div className="extract-guide__example">
      <p className="extract-guide__example-title">{title}</p>
      <div className="extract-guide__example-body">
        <span className="extract-guide__op">{op}</span>
        <ul>{children}</ul>
      </div>
    </div>
  );
}

function TopicBody({ topic }: { topic: GuideTopic }) {
  switch (topic) {
    case "flow":
      return (
        <>
          <p className="extract-guide__lead">
            条件に当てはまる患者を一覧にし、人数の内訳や CSV を出します。条件は保存して繰り返し使えます。
          </p>

          <section>
            <h3>「患者」タブ(条件で患者を抜き出す)</h3>
            <ol className="extract-guide__steps">
              <li>
                <strong>条件を足す</strong>「＋条件」で種類を選び、項目と期間を入れます。
              </li>
              <li>
                <strong>組み合わせる</strong>AND / OR を切り替え、必要なら「＋グループ」で入れ子にします。
              </li>
              <li>
                <strong>実行する</strong>条件ごとに当てはまった人数が条件の見出しに出ます。
              </li>
              <li>
                <strong>結果を見る</strong>一覧・内訳を切り替え、CSV / 明細CSV で書き出します。
              </li>
              <li>
                <strong>保存する</strong>同じ条件をいつでも呼び出せます。
              </li>
            </ol>
          </section>

          <section>
            <h3>記録のタブ(記録を 1 件 1 行の表にする)</h3>
            <ol className="extract-guide__steps">
              <li>
                <strong>記録</strong>何の記録を出すか(項目・テンプレート・種別など)と期間を選びます。
              </li>
              <li>
                <strong>患者</strong>必要なら「患者の条件」(「患者」タブに保存した条件)や患者フォルダで、誰の記録かを絞ります。
              </li>
              <li>
                <strong>比較</strong>必要なら比較群や担当医を決め、結果に「比較群」「担当医」の列を足します。
              </li>
              <li>
                <strong>表</strong>行の単位や出す列を選びます。この行の欄は実行し直さなくても結果に反映します。
              </li>
              <li>
                <strong>実行する</strong>一覧と内訳を切り替え、CSV で書き出します。条件は「保存した条件」の帯で保存します。
              </li>
            </ol>
          </section>
        </>
      );
    case "conditions":
      return (
        <>
          <section>
            <h3>条件の種類</h3>
            <table className="extract-guide__table">
              <tbody>
                <tr>
                  <th>患者属性</th>
                  <td>性別、年齢(以上・以下)</td>
                </tr>
                <tr>
                  <th>病名</th>
                  <td>
                    病名マスタから選ぶか ICD10 を入力(E11 と入れると E110〜E119 もまとめて探す)。状態、開始日 / 登録日の期間
                  </td>
                </tr>
                <tr>
                  <th>検査結果・バイタル</th>
                  <td>項目、値の範囲(8 以上 など)、期間</td>
                </tr>
                <tr>
                  <th>処方・注射</th>
                  <td>薬剤、または薬効分類(後から採用された薬も含む)。処方だけ / 注射だけ、期間</td>
                </tr>
                <tr>
                  <th>部門オーダー</th>
                  <td>
                    検体検査・放射線・内視鏡・手術などの種別、依頼 / 実施、期間、診療科。依頼は項目でも絞れる(検体検査・放射線・生理・内視鏡・処置・手術)
                  </td>
                </tr>
                <tr>
                  <th>入院</th>
                  <td>期間中に入院していた / 入院した / 退院した、診療科、病棟</td>
                </tr>
                <tr>
                  <th>外来受診</th>
                  <td>期間中の受診</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section>
            <h3>条件の言葉</h3>
            <dl className="extract-guide__terms">
              <Term name="AND">すべての条件に当てはまる患者</Term>
              <Term name="OR">どれか 1 つに当てはまる患者</Term>
              <Term name="除外">AND の中で、その条件に当てはまる患者を外す</Term>
              <Term name="直近 N 日">今日から N 日前まで。保存すると、実行した日に合わせて期間がずれる</Term>
              <Term name="件数(以上)">期間内にその件数以上の記録がある患者だけ</Term>
              <Term name="基準の条件">別の条件の記録の日から「X 日〜Y 日」の記録だけを数える(マイナスは前)</Term>
            </dl>
          </section>

          <section>
            <h3>組み方の例</h3>
            <div className="extract-guide__examples">
              <Example title="90 日間 HbA1c を測っていない糖尿病の患者" op="AND">
                <Leaf kind="病名">2 型糖尿病(状態: 継続)</Leaf>
                <Leaf kind="検査" not>
                  HbA1c(直近 90 日)
                </Leaf>
              </Example>
              <Example title="抗菌薬の注射が 30 日に 2 回以上" op="AND">
                <Leaf kind="処方・注射">薬効分類 61・62 / 区分: 注射 / 直近 30 日 / 件数 2 以上</Leaf>
              </Example>
              <Example title="退院後 30 日以内の再入院" op="AND">
                <Leaf kind="入院">退院した(直近 365 日)</Leaf>
                <Leaf kind="入院">入院した / 基準の条件: 上の退院・基準の日: 終了日・1〜30 日</Leaf>
              </Example>
              <Example title="内視鏡を依頼したが実施していない患者" op="AND">
                <Leaf kind="部門オーダー">内視鏡 / 依頼(直近 90 日)</Leaf>
                <Leaf kind="部門オーダー" not>
                  内視鏡 / 実施(直近 90 日)
                </Leaf>
              </Example>
            </div>
          </section>
        </>
      );
    case "records":
      return (
        <>
          <section>
            <h3>入院・外来の抽出</h3>
            <dl className="extract-guide__terms">
              <Term name="区分">入院・外来・救急から選ぶ。1 回の入院・受診が 1 行</Term>
              <Term name="入院">在院日数・病棟・病室・主治医・入院経路・退院先などの列つき。見方(入院していた / 入院した / 退院した)と病棟で絞れる</Term>
              <Term name="外来">受付の診療科・初再診・診察時間・担当医・診察室の列つき</Term>
              <Term name="救急">来院・トリアージ・診察開始・退室の時刻、来院から診察までの分、JTAS・来院方法・転帰・主訴の列つき</Term>
            </dl>
          </section>

          <section>
            <h3>病名の抽出</h3>
            <dl className="extract-guide__terms">
              <Term name="表">病名 1 件が 1 行。開始日・転帰・区分・疑い・病名管理番号・ICD10 の列つき</Term>
              <Term name="病名 / ICD10">「患者」タブの病名の条件と同じように選ぶ。選ばなければすべての病名</Term>
              <Term name="区分">保険病名・プロブレム・既往歴のどれかに絞る</Term>
              <Term name="疑い">疑い病名を含める / 除く / 疑いだけにする</Term>
            </dl>
          </section>

          <section>
            <h3>テンプレートの抽出</h3>
            <dl className="extract-guide__terms">
              <Term name="対象">「テンプレート」タブで選んだテンプレートの回答。版が違っても同じテンプレートならまとめて出す</Term>
              <Term name="表">回答 1 件が 1 行、項目が列。記入日時・記入者・診療科・版・状態の列つき</Term>
              <Term name="繰り返し">繰り返しのグループは「項目名_2」「項目名_3」… の列に分け、複数選択は「、」でつなぐ</Term>
              <Term name="患者の条件">「患者」タブに保存した条件を選ぶと、その条件に該当する患者の回答だけを出す</Term>
              <Term name="患者フォルダ">選んだ患者フォルダ(下位フォルダを含む)の患者の回答だけを出す。「患者」と両方選ぶと両方に入る患者</Term>
              <Term name="患者ごとに最新">期間内で患者ごとにいちばん新しい回答だけを出す</Term>
              <Term name="CSV">表と同じ列ですべての行を出す(画面は先頭 500 行まで)</Term>
            </dl>
          </section>

          <section>
            <h3>検査結果の抽出</h3>
            <dl className="extract-guide__terms">
              <Term name="項目">「検査項目」で検査結果項目を、「バイタル」で体温・血圧などを選んで足す</Term>
              <Term name="行">測定日時ごと / 日ごと(同じ日に複数あれば遅い時刻の値)/ 患者ごと</Term>
              <Term name="集計">患者ごとの行で、項目ごとに最初・最新・変化(最新 − 最初)・最大・最小・平均・件数を列にする(最初・最新は日時の列つき)</Term>
              <Term name="H/L">値の隣に H / L の列を出す(バイタルは施設のしきい値で判定)</Term>
              <Term name="単位">単位がそろわない項目は単位の列を出す</Term>
              <Term name="患者の条件 / 患者フォルダ">テンプレートの抽出と同じように、該当する患者の結果だけを出す</Term>
            </dl>
          </section>

          <section>
            <h3>投薬の抽出</h3>
            <dl className="extract-guide__terms">
              <Term name="表">処方・注射のオーダーの薬剤 1 件が 1 行。用量・用法・日数・処方区分・依頼科の列つき</Term>
              <Term name="薬剤 / 薬効分類">「患者」タブの処方・注射の条件と同じように選ぶ。選ばなければ期間内のすべての薬剤</Term>
              <Term name="区分">処方だけ・注射だけに絞る</Term>
              <Term name="期間">オーダー日で絞る</Term>
            </dl>
          </section>

          <section>
            <h3>細菌検査の抽出</h3>
            <dl className="extract-guide__terms">
              <Term name="表">分離菌 1 株が 1 行、抗菌薬が列。材料・培養・塗抹などの検体の列と、菌名・菌量・菌数・起炎性の列つき</Term>
              <Term name="感受性">抗菌薬の列に出す値(S/I/R・MIC)。両方選ぶと薬ごとに 2 列</Term>
              <Term name="分離菌なしの検体">培養陰性や塗抹のみの検体も 1 行出す</Term>
              <Term name="患者・菌ごとに初回">同じ患者の同じ菌は、いちばん古い 1 株だけを出す(感性率の集計向け)</Term>
              <Term name="患者の条件 / 患者フォルダ">テンプレートの抽出と同じように、該当する患者の結果だけを出す</Term>
            </dl>
          </section>

          <section>
            <h3>手術の抽出</h3>
            <dl className="extract-guide__terms">
              <Term name="表">手術 1 件が 1 行。時刻と所要時間(在室・麻酔・手術)、術式、麻酔方法、スタッフ、出血量などの列つき</Term>
              <Term name="期間">入室日で絞る</Term>
              <Term name="術式">選んだ術式・麻酔の手技料のどれかを含む手術(主術式でも 2 件目以降でも)</Term>
              <Term name="依頼科">手術を申し込んだ診療科で絞る</Term>
              <Term name="患者の条件 / 患者フォルダ">テンプレートの抽出と同じように、該当する患者の手術だけを出す</Term>
            </dl>
          </section>

          <section>
            <h3>部門実施の抽出</h3>
            <dl className="extract-guide__terms">
              <Term name="種別">放射線・生理・内視鏡・処置・輸血・リハビリ・栄養指導・服薬指導から 1 つ選ぶ</Term>
              <Term name="表">実施 1 件が 1 行。依頼項目・実施者・手技・薬剤・材料と、被曝線量などの測定値や実施単位数の列つき</Term>
              <Term name="期間">実施日で絞る</Term>
              <Term name="依頼科">オーダーを出した診療科で絞る</Term>
            </dl>
          </section>

          <section>
            <h3>有害事象の抽出</h3>
            <dl className="extract-guide__terms">
              <Term name="期間">発現日で絞る</Term>
              <Term name="用語">CTCAE の用語を選ぶと、その用語の記録だけを出す(複数選ぶとどれか)</Term>
              <Term name="治療">化学療法・放射線治療のどちらの有害事象かで絞る</Term>
              <Term name="行">1 件ごと / 患者・治療ごと(件数・最大 Grade と、用語ごとの最大 Grade の列)</Term>
            </dl>
          </section>

          <section>
            <h3>治療効果の抽出</h3>
            <dl className="extract-guide__terms">
              <Term name="期間">評価日で絞る</Term>
              <Term name="治療">化学療法・放射線治療のどちらの評価か、治療に結び付かない評価かで絞る</Term>
              <Term name="行">
                評価ごと(総合効果・径和・変化率) / 系列ごと(同じベースラインと比べる評価のまとまり。最良総合効果・増悪日・確定した奏効)。
                系列ごとは、期間に評価のある系列を、期間の外の評価も含めて数える
              </Term>
              <Term name="総合効果">評価ごとは評価の総合効果、系列ごとは最良総合効果で絞る(複数選ぶとどれか)</Term>
              <Term name="奏効率">
                系列ごとの件数の横に出す。効果判定のある系列のうち、最良総合効果が CR か PR の割合。「確定」は、28 日以上あけた後ろの評価でも奏効が続いた系列の割合
              </Term>
            </dl>
          </section>

          <section>
            <h3>パスの抽出</h3>
            <dl className="extract-guide__terms">
              <Term name="表">パスの適用 1 件が 1 行。日数(予定・実際・差)、入院、終了区分、評価の件数とバリアンスの内容の列つき</Term>
              <Term name="期間">期間中に適用していたパスを出す</Term>
              <Term name="パス">選んだパスの適用だけを出す</Term>
            </dl>
          </section>

          <section>
            <h3>薬剤師介入の抽出</h3>
            <dl className="extract-guide__terms">
              <Term name="表">処方監査 1 件が 1 行。監査日時・監査者・結果、介入種別・処方医の対応・介入内容と、処方・注射の薬剤の列つき</Term>
              <Term name="期間">監査した日で絞る</Term>
              <Term name="監査結果">既定は介入ありだけ。「すべて」で問題なしの監査も出す(介入率の分母)</Term>
              <Term name="介入種別">選んだ種別のどれかを含む監査を出す。種別ごとに数えるときは内訳の「分割」を使う</Term>
            </dl>
          </section>
        </>
      );
    case "breakdown":
      return (
        <section>
          <h3>記録のタブの内訳</h3>
          <dl className="extract-guide__terms">
            <Term name="期間">行か列で「期間」を選ぶと、その横で日付の列と刻み(年・年度・四半期・月・週・日)を選ぶ。「0 件の期間」で記録の無い期間も並べる</Term>
            <Term name="行 / 列">期間か分類の列を置く(診療科 × 術式のようなクロス集計)。比較群・担当医の列も選べる。年齢は 10 歳刻み</Term>
            <Term name="区切り">数値の列を行か列に置いたとき、「7,8」で 7未満・7以上8未満・8以上に分ける(0 件の区間も並べる)</Term>
            <Term name="値">件数か、数値の列の合計・平均・中央値・最小・最大(平均在院日数など)。件数なら割合も出せる</Term>
            <Term name="分割">麻酔方法・手技・比較群など、複数の値をつないだ列を値ごとに数える</Term>
            <Term name="推移のグラフ">行が期間のとき、列に分けなければ棒、列に分ければ列の値ごとの折れ線(8 系列まで)</Term>
            <Term name="一覧へ">数を押すと、その記録だけの一覧になる(フォルダ登録・CSV もその記録だけ)</Term>
            <Term name="内訳CSV">行・列・件数・患者数・集計値を 1 行ずつ出す。切り口は条件と一緒に保存される</Term>
          </dl>
        </section>
      );
    case "compare":
      return (
        <section>
          <h3>比較群と担当医</h3>
          <dl className="extract-guide__terms">
            <Term name="比較群">記録のタブの「比較」の行で、患者を比較群に分ける(8 つまで)。比較群ごとに名前と、条件 1 件・「患者」タブに保存した条件・患者フォルダ(下位フォルダを含む)のどれかを入れる</Term>
            <Term name="比較群の列">結果に「比較群」の列が足される。2 つ以上の比較群に入る患者は「、」でつなぎ、比較群に入らない患者は「(なし)」</Term>
            <Term name="比較群の期間">比較群の条件で期間を入れなければ、タブの期間で数える</Term>
            <Term name="比較群外を除く">どの比較群にも入らない患者の記録を出さない</Term>
            <Term name="人数">実行すると、比較群ごとの人数が結果の上に出る(患者・患者フォルダで絞った中で数える)</Term>
            <Term name="担当医">外来の担当医・入院の主治医・処方の依頼医から選ぶ。タブの期間の記録で最も多い医師(同数なら新しい方)を「担当医」の列に出す</Term>
            <Term name="例">比較群を薬効分類で分け、内訳で行=期間・列=比較群・値=検査値の平均・分割にすると、比較群ごとの推移の折れ線になる。行=担当医・列=検査値の最新(区切り)・行の中の割合にすると、医師ごとの達成率になる</Term>
            <Term name="院内共通の例">検査結果のタブに「HbA1c 8以上 薬効群別の推移」「医師別 HbA1c コントロール」を用意している</Term>
          </dl>
        </section>
      );
    case "cluster":
      return (
        <section>
          <h3>クラスタ</h3>
          <dl className="extract-guide__terms">
            <Term name="クラスタ">比べたい患者の集団(8 つまで)。「患者」タブに保存した条件・患者フォルダ(下位フォルダを含む)・条件 1 件のどれかで作る。名前は重ならないようにする</Term>
            <Term name="指標">クラスタごとに比べる記録(8 つまで)。病名・検査結果・処方 / 注射・部門オーダー・入院・外来の条件 1 件ずつ。期間を入れなければタブの期間で数える</Term>
            <Term name="結果の行">どれかのクラスタに入る患者 1 人が 1 行。「クラスタ」の列(2 つ以上に入れば「、」でつなぐ)と、指標ごとの件数・最新(検査結果は数値、単位は見出し)・最終日</Term>
            <Term name="患者">「患者」の行で選んだ条件・患者フォルダは、クラスタ全体をさらに絞る</Term>
            <Term name="概要">クラスタごとの人数、性別・年齢階級の人数と割合、平均・中央値の年齢、指標ごとの該当人数と割合・件数・最新の平均。右端の「いずれか」はすべての患者</Term>
            <Term name="重なり">2 つのクラスタの両方に入る患者の数。対角はそのクラスタの人数</Term>
            <Term name="一覧へ">概要・重なりの数を押すと、一覧をその患者に絞る(フォルダ登録・CSV もできる)</Term>
            <Term name="内訳">行=クラスタ・分割、列=検査結果の最新(区切り 7,8)・行の中の割合で、クラスタごとの達成率になる。値に最新の平均を選べばクラスタごとの平均になる</Term>
          </dl>
        </section>
      );
    case "indicator":
      return (
        <section>
          <h3>指標</h3>
          <dl className="extract-guide__terms">
            <Term name="分母">割合の母集団。条件 1 件・「患者」タブに保存した条件・患者フォルダ(下位フォルダを含む)のどれか</Term>
            <Term name="分子">分母のうち、この条件に当たる患者。条件 1 件か「患者」タブに保存した条件</Term>
            <Term name="期間と刻み">期間を刻み(月・四半期・年度・年)で区切り、刻みごとに分母と分子の条件を「その刻みを期間にして」実行する。条件に入れた期間は刻みに置き換わる。基準(〜日以内)を持つ条件は、窓の分だけ刻みの外も読む(退院が月内なら再入院は翌月でも数える)</Term>
            <Term name="割合">刻みごとの 分子の患者数 ÷ 分母の患者数。件数の割合は出せない</Term>
            <Term name="目標">目標の割合と向き(以上が良い / 以下が良い)。グラフに破線で出し、表に ○ × を付ける</Term>
            <Term name="結果の行">分母に入った患者 × 刻みが 1 行。「期間」「期間名」「分子」(該当 / 非該当)の列を持ち、比較群・担当医の列も付く</Term>
            <Term name="指標の見方">割合の推移の折れ線(比較群があれば群ごとにも)と、期間ごとの分母・分子・割合の表。数を押すと一覧をその行に絞る</Term>
            <Term name="内訳">行=期間・列=分子・行の中の割合が既定。列を担当医にすれば医師ごとの該当の割合になる</Term>
            <Term name="例">再入院率: 分母=入院(退院した)、分子=保存した条件「退院後30日以内の再入院」。達成率: 分母=HbA1c の測定、分子=HbA1c 7.0 未満</Term>
          </dl>
        </section>
      );
    case "event":
      return (
        <section>
          <h3>イベント</h3>
          <dl className="extract-guide__terms">
            <Term name="基準">基準イベントの条件 1 件。タブの期間内の最初の記録の日が患者の基準日(日 0)。入院・手術の実施など終了日を持つ種類は「基準の日」で終了日(退院日)にできる</Term>
            <Term name="結果">結果イベント。条件 1 件か死亡(患者の死亡日)。基準日の「数え始め」(既定 1 日後)以降の最初の記録の日がイベント日。条件の件数(以上)は使わず、値の範囲や項目はそのまま効く</Term>
            <Term name="最大追跡">基準日から何日まで追うか。無ければ今日まで。それまでに結果が無ければ「打ち切り」</Term>
            <Term name="結果の行">基準イベントのある患者 1 人が 1 行。基準日・イベント日・日数(結果があればイベント日まで、無ければ観察の終わりまで)・転帰(発生 / 打ち切り)・観察終了日</Term>
            <Term name="累積発生率">Kaplan-Meier の 1 − S(t)。全体と比較群ごと(7 群まで)の階段グラフと、人数・発生・打ち切り・50% に達した日数、節目の日数ごとの累積発生率(リスク集団)。群の人数を押すと一覧をその患者に絞る</Term>
            <Term name="内訳">行=日数(区切り 30,90,180)・列=転帰で日数の分布、列=比較群で群ごとの発生の数</Term>
            <Term name="例">退院から再入院まで: 基準=入院(退院した。基準の日=終了日)、結果=入院(入院した)、最大追跡 90 日。診断から腎症まで: 基準=2型糖尿病、結果=糖尿病性腎症</Term>
            <Term name="注意">死亡で結果が起こらなくなる競合は扱わない(死亡も打ち切り)。読み切れない条件があると結果は出ない</Term>
          </dl>
        </section>
      );
    case "output":
      return (
        <>
          <section>
            <h3>結果と出力</h3>
            <dl className="extract-guide__terms">
              <Term name="一覧">患者ごとの件数・最初と最後の日付・最新の値。氏名からカルテを開ける</Term>
              <Term name="内訳">性別 × 年齢階級の人数。条件を選んで月別・診療科別の件数も</Term>
              <Term name="出力項目">出す患者の列(カナ・住所 など)と条件ごとの列を選ぶ。実行し直さなくても反映</Term>
              <Term name="CSV">一覧と同じ列を患者 1 行で</Term>
              <Term name="明細CSV">当てはまった記録を 1 件 1 行で(検査の値・判定、薬の用量・日数 など)</Term>
              <Term name="保存 / 別名保存">今の条件を上書き / 院内共通・診療科・自分の条件として新しく保存(院内共通と診療科は医師のみ)</Term>
              <Term name="再読込">少し前に読んだ検索結果を捨てて読み直す(登録した直後のデータを含めたいとき)</Term>
            </dl>
          </section>

          <section>
            <h3>記録のタブの条件の保存</h3>
            <dl className="extract-guide__terms">
              <Term name="保存した条件">テンプレート・検査結果などのタブでも、入力した条件を名前を付けて保存し、次から選んで呼び出す</Term>
              <Term name="保存 / 別名保存">今の条件を上書き / 院内共通・診療科・自分の条件として新しく保存</Term>
              <Term name="保存するもの">期間・患者の条件・患者フォルダ・比較群・担当医・出力項目と、そのタブの入力欄(検査項目・薬剤・術式など)・内訳の切り口</Term>
            </dl>
          </section>

          <section>
            <h3>結果の患者をフォルダに入れる</h3>
            <dl className="extract-guide__terms">
              <Term name="フォルダ登録">どのタブでも、結果の患者を患者フォルダにまとめて入れる。既存のフォルダか、その場で作るフォルダを選ぶ</Term>
              <Term name="登録済み">すでにフォルダに入っている患者は飛ばす</Term>
              <Term name="その後">入れたフォルダは各タブの「患者フォルダ」の絞り込みに使える</Term>
            </dl>
          </section>
        </>
      );
    case "notes":
      return (
        <aside className="extract-guide__note">
          <h3>気をつけること</h3>
          <ul>
            <li>記録が多すぎて読み切れない条件があると、結果は出ません。期間を短くするか項目を絞ってください。</li>
            <li>外来受診は診療科で絞れません。</li>
            <li>入院の病棟は、転棟前にいた病棟でも当てはまります。</li>
            <li>部門オーダーの実施は、検体検査・細菌・病理・食事・放射線治療・他科依頼では選べません。</li>
            <li>細菌検査は診療科・材料・菌では絞れません。CSV に出してから絞ってください。</li>
            <li>比較群の条件が重すぎると結果は出ません。比較群の期間を短くするか、薬効分類を細かくしてください。</li>
            <li>担当医は、記録が多すぎて読み切れないときは読めた記録から決めます(画面に出ます)。記録に医師が無い患者は「(なし)」です。</li>
          </ul>
        </aside>
      );
  }
}

export function DataExtractGuide({ topic, onClose }: { topic: GuideTopic; onClose: () => void }) {
  const [current, setCurrent] = useState<GuideTopic>(topic);
  return (
    <Modal title="データ抽出の使い方" onClose={onClose} className="modal--wide">
      <div className="extract-guide__layout">
        <nav className="extract-guide__nav" aria-label="使い方の話題">
          {TOPICS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`extract-guide__nav-item${current === item.key ? " is-active" : ""}`}
              aria-current={current === item.key ? "true" : undefined}
              onClick={() => setCurrent(item.key)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="extract-guide">
          <TopicBody topic={current} />
        </div>
      </div>
    </Modal>
  );
}

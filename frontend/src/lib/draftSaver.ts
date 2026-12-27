// 入力途中の内容を、間を置いて控えに書き出す順番待ち(hooks/useFormDraft が使う)。
//
// 入力が止まって少し経ったら書き、打ち続けている間も一定の間隔で書く。書き込みは 1 本ずつ順に送り、
// 「保存できたので控えを消す」が先に送った書き込みに追い越されないようにする。

const IDLE_MS = 2_000;
const MAX_WAIT_MS = 15_000;

export interface DraftSaverIo<T> {
  save: (value: T) => Promise<void>;
  remove: () => Promise<void>;
}

export type DraftSaverState = { savedAt: Date | null; failed: boolean };

export class DraftSaver<T> {
  private readonly io: DraftSaverIo<T>;
  private readonly onState: (state: DraftSaverState) => void;
  /** まだ送っていない内容。value が null なら控えは要らない(入力が元に戻った)。 */
  private waiting: { value: T | null; since: number } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<void> = Promise.resolve();
  /** 控えが置いてあるか、置いてあるかもしれない。 */
  private stored: boolean;

  constructor(io: DraftSaverIo<T>, onState: (state: DraftSaverState) => void, stored = false) {
    this.io = io;
    this.onState = onState;
    this.stored = stored;
  }

  /** 控えが既に置いてあると分かったとき(前回の控えを読み込んだ)。 */
  markStored() {
    this.stored = true;
  }

  change(value: T | null) {
    const now = Date.now();
    this.waiting = { value, since: this.waiting?.since ?? now };
    this.stopTimer();
    const delay = Math.max(0, Math.min(IDLE_MS, this.waiting.since + MAX_WAIT_MS - now));
    this.timer = setTimeout(() => void this.flush().catch(() => undefined), delay);
  }

  /** まだ送っていない内容(控えが要らなければ null)。 */
  get unsent(): T | null {
    return this.waiting?.value ?? null;
  }

  /** 待たずに書き出す。書けなければ reject し、内容は次の書き出しまで持ち続ける。 */
  flush(): Promise<void> {
    this.stopTimer();
    const sending = this.waiting;
    if (!sending) return this.queue;
    this.waiting = null;
    const run = this.queue.then(async () => {
      try {
        if (sending.value === null) {
          if (this.stored) await this.io.remove();
          this.stored = false;
          this.onState({ savedAt: null, failed: false });
        } else {
          this.stored = true;
          await this.io.save(sending.value);
          this.onState({ savedAt: new Date(), failed: false });
        }
      } catch (error) {
        this.waiting ??= sending;
        this.onState({ savedAt: null, failed: true });
        throw error;
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** 控えを消す(本体を保存した・破棄した)。まだ送っていない内容も捨てる。消せなくても期限で消える。 */
  clear(): Promise<void> {
    this.stopTimer();
    this.waiting = null;
    this.queue = this.queue
      .then(async () => {
        // 送っている途中の書き込みが失敗して戻した内容も捨てる。
        this.waiting = null;
        this.stopTimer();
        if (this.stored) await this.io.remove();
        this.stored = false;
        this.onState({ savedAt: null, failed: false });
      })
      .catch(() => undefined);
    return this.queue;
  }

  private stopTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

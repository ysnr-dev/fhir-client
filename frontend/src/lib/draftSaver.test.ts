import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DraftSaver, type DraftSaverState } from "./draftSaver";

function setup(stored = false) {
  const log: string[] = [];
  const states: DraftSaverState[] = [];
  let failing = false;
  const saver = new DraftSaver<string>(
    {
      save: async (value) => {
        if (failing) throw new Error("offline");
        log.push(`save:${value}`);
      },
      remove: async () => {
        log.push("remove");
      },
    },
    (state) => states.push(state),
    stored,
  );
  return { saver, log, states, fail: (on: boolean) => (failing = on) };
}

describe("DraftSaver", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("入力が止まってから最後の内容だけを書く", async () => {
    const { saver, log } = setup();
    saver.change("a");
    await vi.advanceTimersByTimeAsync(1_000);
    saver.change("ab");
    await vi.advanceTimersByTimeAsync(1_900);
    expect(log).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(log).toEqual(["save:ab"]);
  });

  it("打ち続けていても一定の間隔で書く", async () => {
    const { saver, log } = setup();
    for (let i = 0; i < 20; i += 1) {
      saver.change(String(i));
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(log).toHaveLength(1);
  });

  it("入力が元に戻ったら、置いてある控えだけを消す", async () => {
    const none = setup();
    none.saver.change(null);
    await none.saver.flush();
    expect(none.log).toEqual([]);

    const some = setup(true);
    some.saver.change(null);
    await some.saver.flush();
    expect(some.log).toEqual(["remove"]);
  });

  it("消すのは送っている途中の書き込みの後で、以後は書かない", async () => {
    const { saver, log } = setup();
    saver.change("a");
    void saver.flush();
    saver.change("ab");
    await saver.clear();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(log).toEqual(["save:a", "remove"]);
  });

  it("書けなかった内容は持ち続け、次の書き出しで送る", async () => {
    const { saver, log, states, fail } = setup();
    fail(true);
    saver.change("a");
    await expect(saver.flush()).rejects.toThrow("offline");
    expect(saver.unsent).toBe("a");
    expect(states.at(-1)?.failed).toBe(true);
    fail(false);
    await saver.flush();
    expect(log).toEqual(["save:a"]);
    expect(saver.unsent).toBeNull();
  });

  it("書けないまま消したら、戻した内容も捨てる", async () => {
    const { saver, log, fail } = setup();
    fail(true);
    saver.change("a");
    const sending = saver.flush().catch(() => undefined);
    const clearing = saver.clear();
    await Promise.all([sending, clearing]);
    fail(false);
    await saver.flush();
    expect(log).toEqual(["remove"]);
  });
});

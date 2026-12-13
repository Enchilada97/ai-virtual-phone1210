import { cancelProactive } from "../proactive/runtime";
import { browserQueue, type Context, type Batch } from "./core";
import { scope, pendingState } from "./state";
import { loadChatMessages } from "../chat-storage";
import { personalPushFetch } from "../personal-push-cloud";

export const changed = "float-delay-update";
const mounted = new Set<string>();
export function markMounted(id: string) {
  mounted.add(id);
  return () => {
    mounted.delete(id);
  };
}
export const inRoom = (id: string) => mounted.has(id);
export function latest(id: string) {
  return loadChatMessages(id)
    .slice()
    .reverse()
    .find(
      (m) => !m.isRetracted && (m.role === "user" || m.role === "assistant"),
    );
}
export function controller(id: string, send: () => Promise<void>) {
  const { key, account } = scope(id);
  const ticket = key + ":ticket";
  const tasks = browserQueue(account, id, async (b) => {
    const m = latest(id);
    if (m?.role !== "user" || !b.ids.includes(m.id)) return;
    await send();
  });
  function locked<T>(fn: () => Promise<T>) {
    return navigator.locks.request(key + ":control", async () => {
      if (scope(id).key !== key) throw Error("账号已切换");
      try {
        return await fn();
      } finally {
        window.dispatchEvent(new Event(changed));
      }
    });
  }
  async function take() {
    const triggerKey = localStorage.getItem(ticket);
    if (!triggerKey) return;
    const r = await personalPushFetch("delayed", {
      method: "DELETE",
      body: JSON.stringify({ triggerKey }),
    });
    if (!r.ok || (await r.json()).taken !== true)
      throw Error("云端已接管或状态未知，暂停本地请求");
    localStorage.removeItem(ticket);
  }
  async function execute(b: Batch, manual: boolean) {
    const m = latest(id);
    if (!m || m.role !== "user" || !b.ids.includes(m.id)) {
      await take();
      await tasks.cancel(b.version);
      return;
    }
    await take();
    await tasks.fire(b.version, Date.now(), manual);
  }
  async function arm(b: Batch) {
    if (localStorage.getItem(key + ":cloud") === "true" && !b.hold) {
      const { armDelayed } = await import("../push-bailout-client");
      await armDelayed(id, b.due, (k) => localStorage.setItem(ticket, k));
    }
  }
  return {
    dismiss: () => locked(() => tasks.dismissFailure()),
    prune: (ids: string[]) =>
      locked(async () => {
        const b = pendingState(id)?.pending;
        if (!b || !b.ids.some((m) => ids.includes(m))) return;
        await take();
        const rest = await tasks.prune(ids);
        if (rest) await arm(rest);
      }),
    add: async (messageId: string, c: Context, manual: boolean) => {
      await cancelProactive(id);
      return locked(async () => {
        const s = pendingState(id);
        if (s?.uncertain || s?.running) throw Error("上次请求结果尚未确认");
        if (s?.closed.includes(messageId)) return;
        if (s?.pending?.ids.includes(messageId)) {
          if (manual) await execute(s.pending, true);
          return;
        }
        await take();
        const b = await tasks.add(messageId, c);
        if (!b) return;
        window.dispatchEvent(new Event(changed));
        if (manual) return execute(b, true);
        await arm(b);
      });
    },
    fire: async (version: number, manual = false) => {
      if (pendingState(id)?.pending?.version !== version) return;
      await cancelProactive(id);
      return locked(async () => {
        const b = pendingState(id)?.pending;
        if (!b || b.version !== version || (!manual && Date.now() < b.due))
          return;
        await execute(b, manual);
      });
    },
    cancel: (version: number) =>
      locked(async () => {
        if (pendingState(id)?.pending?.version !== version) return;
        await take();
        await tasks.cancel(version);
      }),
    delivered: (triggerKey: string) =>
      locked(async () => {
        if (localStorage.getItem(ticket) !== triggerKey) return;
        const b = pendingState(id)?.pending;
        if (b) await tasks.cancel(b.version);
        localStorage.removeItem(ticket);
      }),
  };
}

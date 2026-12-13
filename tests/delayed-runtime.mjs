import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { parseBehavior } from "../lib/delayed-reply/behavior.ts";
const data = new Map(),
  locks = new Map();
globalThis.localStorage = {
  getItem: (k) => data.get(k) ?? null,
  setItem: (k, v) => data.set(k, v),
  removeItem: (k) => data.delete(k),
};
globalThis.window = new EventTarget();
Object.defineProperty(navigator, "locks", {
  value: {
    request(key, fn) {
      const r = (locks.get(key) || Promise.resolve()).then(fn);
      locks.set(
        key,
        r.catch(() => {}),
      );
      return r;
    },
  },
});
const mocks = {
  "../proactive/runtime": "export const cancelProactive=async()=>{}",
  "../account-client": 'export const loadActiveAccountId=()=>"local_user"',
  "../chat-storage": "export const loadChatMessages=()=>globalThis.messages",
  "../personal-push-cloud":
    "export const personalPushFetch=()=>globalThis.take()",
  "../push-bailout-client":
    'export const armDelayed=async(id,due,reserve)=>reserve("delay:"+id)',
};
registerHooks({
  resolve(s, c, next) {
    if (Object.hasOwn(mocks, s))
      return {
        shortCircuit: true,
        url: "data:text/javascript," + encodeURIComponent(mocks[s]),
      };
    if (
      s.startsWith(".") &&
      (c.parentURL?.includes("/delayed-reply/")||c.parentURL?.includes("/proactive/")) &&
      !s.endsWith(".ts")
    )
      return next(s + ".ts", c);
    return next(s, c);
  },
});
const { controller } = await import("../lib/delayed-reply/runtime.ts");
const { pendingState, scope } = await import("../lib/delayed-reply/state.ts");
const c = {
  now: 0,
  localHour: 10,
  max: 480,
  min: 1,
  active: false,
  focus: 80,
  priority: 90,
  random: 0,
};
function fixture(id, cloud = true) {
  data.clear();
  globalThis.messages = [{ id: "a", role: "user" }];
  let calls = 0;
  if (cloud) localStorage.setItem(scope(id).key + ":cloud", "true");
  const api = controller(id, async () => {
    calls++;
  });
  return { api, count: () => calls, state: () => pendingState(id) };
}
test("cloud worker already owns request: no local call", async () => {
  const f = fixture("one");
  globalThis.take = async () => Response.json({ taken: false });
  await f.api.add("a", c, false);
  await assert.rejects(f.api.fire(1, true));
  assert.equal(f.count(), 0);
  await f.api.delivered("delay:one");
  await f.api.fire(1);
  assert.equal(f.state().pending, undefined);
  assert.equal(f.count(), 0);
});
test("network uncertainty blocks local takeover", async () => {
  const f = fixture("two");
  globalThis.take = async () => {
    throw Error("offline");
  };
  await f.api.add("a", c, false);
  await assert.rejects(f.api.fire(1, true));
  assert.equal(f.count(), 0);
});
test("append, manual takeover, stale foreground/background timers", async () => {
  const f = fixture("three");
  globalThis.take = async () => Response.json({ taken: true });
  await f.api.add("a", c, false);
  messages.push({ id: "b", role: "user" });
  await f.api.add("b", c, false);
  await Promise.all([f.api.fire(2, true), f.api.fire(1), f.api.fire(2)]);
  assert.equal(f.count(), 1);
});
test("retract last message and remove cloud snapshot", async () => {
  const f = fixture("four");
  globalThis.take = async () => Response.json({ taken: true });
  await f.api.add("a", c, false);
  await f.api.prune(["a"]);
  await f.api.fire(1);
  assert.equal(f.count(), 0);
  assert.equal(f.state().pending, undefined);
});
test("hold metadata is bounded and invisible; malformed output never needs repair", () => {
  const r = parseBehavior(
    '等会说。\n<phone-state>{"activity":"独处","hold":true,"minutes":900}</phone-state>',
    0,
  );
  assert.equal(r.clean, "等会说。");
  assert.equal(r.hint.expires, 480 * 60000);
  assert.equal(parseBehavior("好<phone-state>{oops", 0).clean, "好");
});

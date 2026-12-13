import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateCloud } from "../lib/proactive/cloud-policy.ts";
const now = Date.UTC(2026, 11, 13, 12);
const base = {
  version: 1,
  session: "s",
  expires: now + 86400000,
  timezone: "UTC",
  userTimezone: "UTC",
  lastInteraction: now - 4 * 3600000,
  lastContact: 0,
  attempts: 0,
  seen: [],
  daily: 6,
  gap: 60,
  limit: 2,
  initiative: 65,
  share: true,
  affection: true,
  quiet: "",
  events: [],
};
test("离线评估无动机不调用模型；命中动机才允许生成", () => {
  assert.equal(evaluateCloud(base, now, 0.9).kind, "wait");
  assert.equal(evaluateCloud(base, now, 0).kind, "send");
});
test("过期、版本不符、未回应上限停止评估", () => {
  for (const patch of [{ expires: now }, { version: 0 }, { attempts: 2 }])
    assert.equal(evaluateCloud({ ...base, ...patch }, now, 0).kind, "stop");
});
test("用户免打扰跨午夜与角色时区都遵守", () => {
  assert.equal(
    evaluateCloud({ ...base, quiet: "11:00-13:00" }, now, 0).kind,
    "wait",
  );
  assert.equal(
    evaluateCloud({ ...base, quiet: "23:00-13:00" }, now, 0).kind,
    "wait",
  );
  assert.equal(
    evaluateCloud({ ...base, timezone: "Pacific/Honolulu" }, now, 0).kind,
    "wait",
  );
});
test("忙碌日程和联系冷却不会发出请求", () => {
  assert.equal(
    evaluateCloud({ ...base, lastContact: now - 1000 }, now, 0).kind,
    "wait",
  );
  assert.equal(
    evaluateCloud(
      {
        ...base,
        events: [
          {
            id: "e",
            title: "会议",
            start: now - 60000,
            end: now + 60000,
            busy: true,
          },
        ],
      },
      now,
      0,
    ).kind,
    "wait",
  );
});
test("意图在窗口内一次触发，过期不补发", () => {
  const intent = {
    id: "a",
    topic: "答辩",
    due: now - 60000,
    expires: now + 60000,
  };
  assert.equal(evaluateCloud({ ...base, intent }, now, 0.9).kind, "send");
  assert.equal(
    evaluateCloud({ ...base, intent, seen: ["a"] }, now, 0.9).kind,
    "wait",
  );
  assert.equal(
    evaluateCloud(
      { ...base, intent: { ...intent, expires: now - 1 } },
      now,
      0.9,
    ).kind,
    "wait",
  );
});
test("日程不联系的随机结果也记为已评估，不能反复抽签", () => {
  const events = [
    {
      id: "a",
      title: "下班",
      start: now - 3600000,
      end: now - 60000,
      busy: true,
    },
  ];
  const r = evaluateCloud({ ...base, events }, now, 0.99);
  assert.equal(r.kind, "wait");
  assert.equal(r.event, "a");
  assert.equal(
    evaluateCloud({ ...base, events, seen: ["a"], affection: false }, now, 0)
      .kind,
    "wait",
  );
});

test("云端上下文保留原提示词并适配三种模型协议", async () => {
  const { injectCloudContext } =
    await import("../lib/proactive/cloud-policy.ts");
  const g = injectCloudContext(
    { systemInstruction: { parts: [{ text: "原人设" }] }, contents: [] },
    "gemini",
    "新动机",
  );
  assert.deepEqual(g.systemInstruction.parts, [
    { text: "原人设" },
    { text: "新动机" },
  ]);
  assert.equal("system_instruction" in g, false);
  const a = injectCloudContext(
    { system: [{ type: "text", text: "原人设" }] },
    "anthropic",
    "新动机",
  );
  assert.equal(a.system.length, 2);
  const o = injectCloudContext(
    { messages: [{ role: "user", content: "历史" }] },
    "openai",
    "新动机",
  );
  assert.equal(o.messages[1].content, "历史");
});

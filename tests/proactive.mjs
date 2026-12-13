import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, defaults, parseIntent } from "../lib/proactive/decision.ts";
const now = Date.UTC(2026, 11, 13, 12),
  s = {
    next: 0,
    last: 0,
    day: "2026-12-13",
    used: 0,
    anchor: "u",
    unanswered: 0,
    seen: [],
  };
const input = {
  now,
  day: s.day,
  hour: 12,
  lastUser: "u",
  unansweredUser: false,
  lastInteraction: now - 4 * 3600000,
  busy: false,
  locked: false,
  config: { ...defaults, enabled: true },
  state: s,
  random: 0,
};
test("正常可因想念联系，默认关闭不发送", () => {
  assert.equal(decide(input).send, true);
  assert.equal(decide({ ...input, config: defaults }).send, false);
});
test("延迟批次、未回复消息、工作、睡眠均拦截主动生成", () => {
  for (const patch of [
    { locked: true },
    { unansweredUser: true },
    { busy: true },
    { hour: 0 },
  ])
    assert.equal(decide({ ...input, ...patch }).send, false);
});
test("每日预算、冷却、未回复轮数上限", () => {
  for (const patch of [
    { used: 6 },
    { next: now + 1 },
    { last: now - 1 },
    { unanswered: 2 },
  ])
    assert.equal(decide({ ...input, state: { ...s, ...patch } }).send, false);
});
test("未来意图到期前不问，过期不问，新用户消息使意图失效", () => {
  const intent = parseIntent(
    '<contact-intent>{"topic":"答辩结果","afterMinutes":60}</contact-intent>',
    now,
    "u",
  ).intent;
  const x = {
    ...input,
    random: 1,
    lastInteraction: now,
    state: { ...s, intent },
  };
  assert.equal(decide(x).send, false);
  assert.equal(decide({ ...x, now: now + 2 * 3600000 }).send, true);
  assert.equal(decide({ ...x, now: now + 8 * 3600000 }).send, false);
  assert.equal(
    decide({ ...x, now: now + 2 * 3600000, lastUser: "new" }).send,
    false,
  );
});
test("分享事件只抽一次，已消费事件不再问", () => {
  const x = {
    ...input,
    config: { ...input.config, affection: false },
    event: { id: "e", topic: "下班" },
  };
  assert.equal(decide(x).send, true);
  assert.equal(decide({ ...x, state: { ...s, seen: ["e"] } }).send, false);
});
test("错误结构不触发修复调用", () => {
  assert.equal(parseIntent("好<contact-intent>{bad", now, "u").clean, "好");
  assert.equal(
    parseIntent(
      '<contact-intent>{"topic":"事","afterMinutes":"abc"}</contact-intent>',
      now,
      "u",
    ).intent,
    undefined,
  );
});

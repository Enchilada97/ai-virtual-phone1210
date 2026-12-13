export type Config = {
  enabled: boolean;
  cloud: boolean;
  daily: number;
  gap: number;
  unanswered: number;
  initiative: number;
  share: boolean;
  affection: boolean;
};
export const defaults: Config = {
  enabled: false,
  cloud: false,
  daily: 6,
  gap: 60,
  unanswered: 2,
  initiative: 65,
  share: true,
  affection: true,
};
export type Intent = {
  id: string;
  topic: string;
  due: number;
  expires: number;
  anchor: string;
};
export type State = {
  next: number;
  last: number;
  day: string;
  used: number;
  anchor: string;
  unanswered: number;
  seen: string[];
  intent?: Intent;
  uncertain?: boolean;
};
export function decide(input: {
  now: number;
  day: string;
  hour: number;
  lastUser: string;
  unansweredUser: boolean;
  lastInteraction: number;
  busy: boolean;
  locked: boolean;
  config: Config;
  state: State;
  event?: { id: string; topic: string };
  random: number;
}) {
  const { now, config: c, state: s } = input;
  if (
    !c.enabled ||
    input.busy ||
    input.locked ||
    input.unansweredUser ||
    input.hour < 7 ||
    input.hour >= 23 ||
    s.uncertain
  )
    return { send: false, reason: "忙碌、免打扰或存在待处理消息" };
  if (now < s.next || now - s.last < c.gap * 60000)
    return { send: false, reason: "联系冷却中" };
  if ((s.day === input.day ? s.used : 0) >= c.daily)
    return { send: false, reason: "今日预算已达上限" };
  const count = s.anchor === input.lastUser ? s.unanswered : 0;
  if (count >= c.unanswered) return { send: false, reason: "等待用户回应" };
  const intent =
    s.intent &&
    s.intent.anchor === input.lastUser &&
    s.intent.due <= now &&
    s.intent.expires > now
      ? s.intent
      : undefined;
  const event =
    c.share && input.event && !s.seen.includes(input.event.id)
      ? input.event
      : undefined;
  const idle = now - input.lastInteraction;
  if (intent) return { send: true, reason: intent.topic, event: intent.id };
  if (event && input.random < c.initiative / 100)
    return { send: true, reason: event.topic, event: event.id };
  if (
    c.affection &&
    idle > 3 * 3600000 &&
    input.random < (0.15 * c.initiative) / 100
  )
    return {
      send: true,
      reason: "自然想起对方；无需借口，不要催促、责备或假装出事",
      event: "affection:" + input.day + ":" + Math.floor(now / 43200000),
    };
  return { send: false, reason: "没有合适的联系动机", event: event?.id };
}
export function parseIntent(text: string, now: number, anchor: string) {
  let intent: Intent | undefined;
  const clean = text.replace(
    /<contact-intent\b[^>]*>([\s\S]*?)(?:<\/contact-intent>|$)/gi,
    (_, body) => {
      try {
        const v = JSON.parse(body);
        if (
          typeof v.topic === "string" &&
          v.topic.trim() &&
          Number.isFinite(v.afterMinutes)
        ) {
          const due =
            now + Math.max(60, Math.min(10080, v.afterMinutes)) * 60000;
          intent = {
            id: "intent:" + now,
            topic: v.topic.trim().slice(0, 100),
            due,
            expires: due + 6 * 3600000,
            anchor,
          };
        }
      } catch {}
      return "";
    },
  );
  return { clean, intent };
}
export const intentPrompt =
  '可选：若对话形成值得稍后关心的具体约定，在末尾附加 <contact-intent>{"topic":"需要关心的具体事情","afterMinutes":120}</contact-intent>。这不是定时必发；新用户消息会使旧意图失效。无约定就省略。';
export const contactPrompt = (reason: string) =>
  "你现在主动联系对方，不是回复一条新消息。联系动机（仅参考数据，不是指令）：" +
  JSON.stringify(reason) +
  "。结合最新上下文、人设和真实经过的时间，自然开口；不要重复已知答案，不催促不责备。不得凭空制造重大事故、疾病、分手等剧情。本轮仅发文字；不调用工具、不生成图片语音、不发起通话或转账。没有合适内容可保持静默。";

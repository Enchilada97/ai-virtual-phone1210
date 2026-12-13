// Copied verbatim between policy markers in push-generate by the build script.
export type CloudProfile = {
  version: 1;
  session: string;
  expires: number;
  timezone: string;
  userTimezone: string;
  lastInteraction: number;
  lastContact: number;
  attempts: number;
  seen: string[];
  daily: number;
  gap: number;
  limit: number;
  initiative: number;
  share: boolean;
  affection: boolean;
  quiet: string;
  intent?: { id: string; topic: string; due: number; expires: number };
  events: {
    id: string;
    title: string;
    start: number;
    end: number;
    busy: boolean;
  }[];
};
export function evaluateCloud(p: CloudProfile, now: number, random: number) {
  const next = now + 15 * 60000;
  if (p.version !== 1 || !Number.isFinite(p.expires) || now >= p.expires)
    return { kind: "stop" as const, reason: "快照已过期" };
  if (p.attempts >= Math.max(1, Math.min(3, p.limit)))
    return { kind: "stop" as const, reason: "等待用户回应" };
  const hour = (zone: string) =>
    Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hour: "2-digit",
        hourCycle: "h23",
      }).format(now),
    );
  const h = hour(p.timezone);
  const quiet = p.quiet.match(
    /^(\d{1,2}):(\d{2})\s*[-~—]\s*(\d{1,2}):(\d{2})$/,
  );
  let inQuiet = false;
  if (quiet) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: p.userTimezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const m =
      Number(parts.find((x) => x.type === "hour")?.value) * 60 +
      Number(parts.find((x) => x.type === "minute")?.value);
    const from = +quiet[1] * 60 + +quiet[2],
      to = +quiet[3] * 60 + +quiet[4];
    inQuiet =
      from === to || (from < to ? m >= from && m < to : m >= from || m < to);
  }
  if (
    h < 7 ||
    h >= 23 ||
    inQuiet ||
    p.events.some((e) => e.busy && e.start <= now && now < e.end)
  )
    return { kind: "wait" as const, next, reason: "睡眠、忙碌或免打扰" };
  if (now - p.lastContact < Math.max(15, p.gap) * 60000)
    return {
      kind: "wait" as const,
      next: Math.max(next, p.lastContact + p.gap * 60000),
      reason: "联系冷却",
    };
  if (
    p.intent &&
    p.intent.due <= now &&
    now < p.intent.expires &&
    !p.seen.includes(p.intent.id)
  )
    return {
      kind: "send" as const,
      next,
      reason: p.intent.topic,
      event: p.intent.id,
    };
  const event = p.share
    ? p.events.find(
        (e) => e.end <= now && now - e.end < 3600000 && !p.seen.includes(e.id),
      )
    : undefined;
  if (event) {
    if (random < Math.max(0, Math.min(100, p.initiative)) / 100)
      return {
        kind: "send" as const,
        next,
        reason: "刚结束" + event.title,
        event: event.id,
      };
    return {
      kind: "wait" as const,
      next,
      reason: "本次日程不联系",
      event: event.id,
    };
  }
  if (
    p.affection &&
    now - p.lastInteraction > 3 * 3600000 &&
    random < (0.15 * Math.max(0, Math.min(100, p.initiative))) / 100
  )
    return {
      kind: "send" as const,
      next,
      reason: "自然想起对方，不催促、不责备，不重复问候",
      event: "affection:" + now,
    };
  return { kind: "wait" as const, next, reason: "无明确联系动机" };
}

export function injectCloudContext(
  body: Record<string, unknown>,
  provider: string,
  note: string,
) {
  if (provider === "gemini") {
    const prior = body.systemInstruction as { parts?: unknown[] } | undefined;
    return {
      ...body,
      systemInstruction: { parts: [...(prior?.parts || []), { text: note }] },
    };
  }
  if (provider === "anthropic") {
    const prior = body.system;
    return {
      ...body,
      system: Array.isArray(prior)
        ? [...prior, { type: "text", text: note }]
        : String(prior || "") + "\n" + note,
    };
  }
  return {
    ...body,
    messages: [
      { role: "system", content: note },
      ...(Array.isArray(body.messages) ? body.messages : []),
    ],
  };
}

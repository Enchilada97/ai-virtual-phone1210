export type Hint = {
  activity: string;
  expires: number;
  hold: boolean;
  delay: number;
};
export const behaviorPrompt =
  '本轮回复正常结束后可另起一行附加一条机器状态：<phone-state>{"activity":"简短当前活动","minutes":15,"hold":false}</phone-state>。仅描述当前已确定的活动及预计剩余分钟数（1至480）。没有可靠状态则省略。仅明确需要独处或暂停交谈时 hold 为 true，勿将寡言等同于冷淡。不要在正文中解释这些字段。';
export function parseBehavior(text: string, now: number) {
  let hint: Hint | undefined;
  const clean = text.replace(
    /<phone-state\b[^>]*>([\s\S]*?)(?:<\/phone-state>|$)/gi,
    (_, body: string) => {
      try {
        const v = JSON.parse(body);
        if (
          typeof v.activity === "string" &&
          v.activity.trim() &&
          Number.isFinite(v.minutes)
        ) {
          const delay = Math.min(480, Math.max(1, Math.round(v.minutes)));
          hint = {
            activity: v.activity
              .replace(/[<>\r\n]/g, "")
              .trim()
              .slice(0, 36),
            delay,
            expires: now + delay * 60000,
            hold: v.hold === true,
          };
        }
      } catch {
        /* optional metadata; never request a repair */
      }
      return "";
    },
  );
  return { clean: clean.trimEnd(), hint };
}

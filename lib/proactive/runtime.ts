import {isPersonalPushCloudActive} from "../personal-push-cloud";
import { isWithinPushQuietHours } from "../push-client";
import { scope, occupied, read } from "../delayed-reply/state";
import { latest, changed } from "../delayed-reply/runtime";
import { loadChatMessages, loadChatSessions } from "../chat-storage";
import { loadCharacters } from "../character-storage";
import { loadOwnerCalendarPlans } from "../calendar-storage";
import { personalPushFetch } from "../personal-push-cloud";
import { config, state, save, log } from "./storage";
import { decide } from "./decision";
const checking = new Set<string>();
let lastPoll = 0;
export async function cancelProactive(id: string) {
  const { key } = scope(id),
    marker = key + ":proactive-ticket";
  if (!localStorage.getItem(marker) && !isPersonalPushCloudActive()) return;
  await navigator.locks.request(key + ":control", async () => {
    const ticket = localStorage.getItem(marker);
    if (!ticket && !isPersonalPushCloudActive()) return;
    const r = await personalPushFetch(!ticket||ticket.startsWith("auto:")?"autonomy":"delayed", {
      method: "DELETE",
      body: JSON.stringify(ticket?{triggerKey:ticket}:{sessionId:id}),
    });
    if (!r.ok || (await r.json()).taken !== true)
      throw Error("主动消息已由云端接管或状态未知");
    localStorage.removeItem(marker);
    localStorage.removeItem(key+":autonomy-anchor");
  });
}
export async function delivered(id: string, key: string) {
  if(key.startsWith("auto:"))return;
  if (localStorage.getItem(scope(id).key + ":proactive-ticket") === key)
    localStorage.removeItem(scope(id).key + ":proactive-ticket");
}
export async function pollProactive(
  now: number,
  send: (id: string, reason: string) => Promise<boolean>,
  busy: (id: string) => boolean,
) {
  if (!navigator.locks || now - lastPoll < 60000) return;
  lastPoll = now;
  for (const session of loadChatSessions()) {
    if (
      session.isGroup ||
      !config(session.id).enabled ||
      checking.has(session.id)
    )
      continue;
    const id = session.id,
      account = scope(id).account;
    checking.add(id);
    void navigator.locks
      .request(scope(id).key + ":control", async () => {
        // Shared with delayed replies; reserve before any model request.
        if (scope(id).account !== account) return;
        const c = config(id),
          s = state(id),
          key = scope(id).key;
        if (localStorage.getItem(key + ":proactive-ticket")) return;
        if(c.cloud){
          const last=latest(id);
          const user=loadChatMessages(id).slice().reverse().find(m=>m.role==="user");
          if(!last||last.role==="user"||occupied(id)||busy(id)||s.uncertain)return;
          const anchor=JSON.stringify([user?.id||"",c]);
          if(localStorage.getItem(key+":autonomy-anchor")===anchor)return;
          try{
            const {armAutonomy}=await import("../push-bailout-client");
            await armAutonomy(id,k=>localStorage.setItem(key+":proactive-ticket",k));
            localStorage.setItem(key+":autonomy-anchor",anchor);
            log(id,"已同步24小时内有效的自主生活快照；云端规则评估不请求模型");
          }catch(e){s.uncertain=true;save(id,s);log(id,String(e))}
          return;
        }
        const char = loadCharacters().find((ch) => ch.id === session.contactId);
        if (!char) return;
        const parts = new Intl.DateTimeFormat("en-CA", {
          timeZone: char.timeZone || undefined,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }).formatToParts(now);
        const get = (k: string) => parts.find((p) => p.type === k)?.value || "";
        const day = [get("year"), get("month"), get("day")].join("-"),
          hour = Number(get("hour"));
        const minutes = hour * 60 + Number(get("minute")),
          mins = (v: string) =>
            Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
        const items = loadOwnerCalendarPlans("character", char.id)
          .flatMap((p) => p.items)
          .filter((i) => i.date === day);
        const active = items.find(
          (i) => mins(i.startTime) <= minutes && mins(i.endTime) > minutes,
        );
        const ended = items
          .filter(
            (i) => mins(i.endTime) <= minutes && minutes - mins(i.endTime) < 60,
          )
          .at(-1);
        const messages = loadChatMessages(id).filter((m) => !m.isRetracted);
        const user = messages
          .slice()
          .reverse()
          .find((m) => m.role === "user");
        const last = latest(id);
        const result = decide({
          now,
          day,
          hour,
          lastUser: user?.id || "",
          unansweredUser: last?.role === "user",
          lastInteraction: last ? Date.parse(last.createdAt) : now,
          busy:
            isWithinPushQuietHours(now) ||
            busy(id) ||
            (!!active && /会议|驾驶|睡|实验|上课|录音/.test(active.title)),
          locked: occupied(id),
          config: c,
          state: s,
          event: ended
            ? { id: ended.id, topic: "刚结束" + ended.title }
            : undefined,
          random: Math.random(),
        });
        if (!result.send) {
          if (result.event) s.seen = [...s.seen, result.event].slice(-50);
          if (now >= s.next) {
            s.next = now + 15 * 60000;
            save(id, s);
            log(id, result.reason);
          }
          return;
        }
        await navigator.locks.request(
          "float:proactive:budget:" + account,
          async () => {
            const budgetKey = "float:proactive:budget:" + account;
            const global = read<{ day: string; used: number }>(budgetKey);
            // Account-wide ceiling uses a single UTC day across all character timezones.
            const globalDay = new Date(now).toISOString().slice(0, 10);
            if (global?.day === globalDay && global.used >= 20) {
              s.next = now + 3600000;
              save(id, s);
              log(id, "全角色每日20次请求预算已用完");
              return;
            }
            localStorage.setItem(
              budgetKey,
              JSON.stringify({
                day: globalDay,
                used: (global?.day === globalDay ? global.used : 0) + 1,
              }),
            );
            s.used = (s.day === day ? s.used : 0) + 1;
            s.day = day;
            s.unanswered = s.anchor === user?.id ? s.unanswered + 1 : 1;
            s.anchor = user?.id || "";
            s.last = now;
            s.next = now + c.gap * 60000;
            s.seen = [...s.seen, result.event || ""].slice(-50);
            delete s.intent;
            save(id, s);
            log(id, "预留一次请求预算：" + result.reason);
          },
        );
        if (s.last !== now) return;
        try {
          if (c.cloud) {
            const { armProactive } = await import("../push-bailout-client");
            await armProactive(id, result.reason, (k) =>
              localStorage.setItem(key + ":proactive-ticket", k),
            );
          } else {
            if (!(await send(id, result.reason))) throw Error("主动生成未确认");
          }
          log(id, c.cloud ? "已预约个人云单次执行" : "主动生成结束");
        } catch (e) {
          s.uncertain = true;
          save(id, s);
          log(id, "未确认，不自动重试：" + String(e));
        }
        window.dispatchEvent(new Event(changed));
      })
      .catch((e) => log(id, String(e)))
      .finally(() => checking.delete(id));
  }
}

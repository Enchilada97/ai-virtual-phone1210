"use client";
import { useEffect, useState } from "react";
import { loadActiveAccountId } from "@/lib/account-client";
import { loadOwnerCalendarPlans } from "@/lib/calendar-storage";
import { loadChatMessages } from "@/lib/chat-storage";
import type { Character } from "@/lib/character-types";
import type { Context } from "@/lib/delayed-reply/core";

import {
  controller,
  changed,
  markMounted,
  latest,
} from "@/lib/delayed-reply/runtime";
import type { Hint } from "@/lib/delayed-reply/behavior";
import { read as readValue, scope } from "@/lib/delayed-reply/state";
import { isPersonalPushCloudActive } from "@/lib/personal-push-cloud";

function context(id: string, char: Character, max: number): Context {
  const now = Date.now();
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
  const date = [get("year"), get("month"), get("day")].join("-");
  const hour = Number(get("hour")),
    current = hour * 60 + Number(get("minute"));
  const mins = (t: string) =>
    Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const item = loadOwnerCalendarPlans("character", char.id)
    .flatMap((p) => p.items)
    .find(
      (i) =>
        i.date === date &&
        mins(i.startTime) <= current &&
        current < mins(i.endTime),
    );
  const end = item ? now + (mins(item.endTime) - current) * 60000 : 0;
  const history = loadChatMessages(id);
  const last = history
    .slice()
    .reverse()
    .find((m) => m.role === "assistant");
  const active = !!last && now - Date.parse(last.createdAt) < 180000;
  const persona = char.persona + " " + (char.personality || "");
  const late = /晚睡|夜猫|熬夜/.test(persona);
  const wake = late ? 10 : 7;
  const sleeping = item
    ? /睡觉|睡眠|午睡|就寝/.test(item.title)
    : !active && hour >= (late ? 2 : 0) && hour < wake;
  const key = scope(id).key;
  const hint = readValue<Hint>(key + ":hint");
  const urgent = /急事|快回我|出事了|急用/.test(latest(id)?.content || "");
  return {
    now,
    urgent,
    min: 1,
    hint: urgent ? undefined : hint,
    max: urgent && !sleeping && !item ? Math.min(max, 3) : max,
    localHour: hour,
    active,
    random: Math.random(),
    focus: /专注|严谨|自律/.test(persona) ? 95 : 55,
    priority: /秒回|随时回复/.test(persona) ? 100 : 75,
    wakeAt: sleeping ? end || now + (wake * 60 - current) * 60000 : undefined,
    calendar: item
      ? {
          title: item.title,
          end,
          busy: /会议|驾驶|上课|实验|录音|面试|汇报/.test(item.title),
        }
      : undefined,
  };
}

export function useDelayedReply(
  id: string,
  char: Character | null | undefined,
  run: (delayed?: boolean) => Promise<void>,
  busy: boolean,
  toast: (msg: string) => void,
) {
  const account =
    typeof window === "undefined" ? "" : loadActiveAccountId() || "local_user";
  const key = "float:delayed:v1:" + JSON.stringify([account, id]);
  const pref = key + ":max";
  const [, refresh] = useState(0);
  const [expanded, expand] = useState(false);
  const [hidden, hide] = useState(false);
  function read(k: string) {
    try {
      return JSON.parse(localStorage.getItem(k) || "null");
    } catch {
      return null;
    }
  }
  const max =
    char && typeof navigator !== "undefined" && navigator.locks
      ? Number(read(pref)) || 0
      : 0;
  const state = read(key);
  const pending = max ? state?.pending : null;
  const tasks = () => controller(id, () => run(true));
  const [issue, setIssue] = useState("");
  const cloud = !!read(key + ":cloud");
  function update() {
    refresh((n) => n + 1);
  }
  function error(e: unknown) {
    const message = e instanceof Error ? e.message : "延迟回复未确认";
    setIssue(message);
    toast(message);
    update();
  }
  async function fire(version: number, manual: boolean) {
    if (busy) return;
    try {
      await tasks().fire(version, manual);
      setIssue("");
    } catch (e) {
      error(e);
    }
  }
  async function add(messageId: string, immediate = false) {
    if (!max || !char) return;
    try {
      await tasks().add(messageId, context(id, char, max), immediate);
      setIssue("");
    } catch (e) {
      error(e);
    }
  }
  async function manual() {
    if (!max) return run();
    const m = latest(id);
    if (!m || m.role !== "user") return;
    await add(m.id, true);
  }
  useEffect(() => {
    hide(false);
    expand(false);
    setIssue("");
    const leave = max ? markMounted(id) : undefined;
    window.addEventListener("storage", update);
    window.addEventListener(changed, update);
    return () => {
      leave?.();
      window.removeEventListener("storage", update);
      window.removeEventListener(changed, update);
    };
  }, [key, max, id]);
  useEffect(() => {
    if (!pending || busy || issue || state?.running || state?.uncertain) return;
    const timer = setTimeout(
      () => {
        if (Date.now() >= pending.due) void fire(pending.version, false);
        else update();
      },
      Math.max(100, Math.min(15000, pending.due - Date.now())),
    );
    return () => clearTimeout(timer);
  });
  async function cancel() {
    try {
      if (pending) await tasks().cancel(pending.version);
      setIssue("");
      update();
      return true;
    } catch (e) {
      error(e);
      return false;
    }
  }
  const panel =
    char && typeof navigator !== "undefined" && navigator.locks ? (
      <div
        style={{
          textAlign: "center",
          fontSize: 12,
          padding: "4px 8px",
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          aria-label="延迟回复设置"
          onClick={() => {
            if (hidden) hide(false);
            else expand(!expanded);
          }}
        >
          {pending && !hidden
            ? pending.activity +
              " · " +
              (pending.hold
                ? "暂不回复"
                : "预计 " +
                  Math.max(0, Math.ceil((pending.due - Date.now()) / 60000)) +
                  " 分钟后回复")
            : max
              ? "◷ 延迟回复"
              : "◷ 回复设置"}
        </button>
        {pending && !hidden && (
          <>
            {" "}
            <button type="button" onClick={() => void manual()}>
              立即回复
            </button>
            <button
              type="button"
              aria-label="隐藏倒计时"
              onClick={() => {
                hide(true);
                expand(false);
              }}
            >
              {" "}
              ×{" "}
            </button>
          </>
        )}
        {issue && <div role="status">{issue}</div>}
        {max > 0 && !busy && (state?.running || state?.uncertain) && (
          <button
            type="button"
            onClick={() =>
              void tasks()
                .dismiss()
                .then(() => setIssue(""))
                .catch(error)
            }
          >
            确认已检查记录，结束未确认批次（不重发）
          </button>
        )}
        {expanded && (
          <div>
            延迟上限（睡眠除外）
            <select
              value={max}
              onChange={async (e) => {
                const value = Number(e.target.value);
                if (!value && !(await cancel())) return;
                localStorage.setItem(pref, String(value));
                update();
              }}
            >
              <option value={0}>关闭</option>
              {[1, 5, 15, 30, 60, 120, 240, 480].map((v) => (
                <option key={v} value={v}>
                  {v} 分钟
                </option>
              ))}
            </select>
            {max > 0 && isPersonalPushCloudActive() && (
              <label>
                <input
                  type="checkbox"
                  checked={cloud}
                  disabled={!!pending}
                  onChange={(e) => {
                    localStorage.setItem(
                      key + ":cloud",
                      JSON.stringify(e.target.checked),
                    );
                    update();
                  }}
                />
                个人云接管（需新版云函数及定时扫描；上传本轮模型请求快照）
              </label>
            )}
            {pending && (
              <button type="button" onClick={() => void cancel()}>
                取消本次回复
              </button>
            )}
          </div>
        )}
      </div>
    ) : null;
  function prune(ids: string[]) {
    if (max) void tasks().prune(ids).catch(error);
  }
  return { enabled: !!max, add, manual, panel, prune, cancel };
}

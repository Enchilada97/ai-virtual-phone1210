"use client";
import { useEffect, useState } from "react";
import {
  config,
  configKey,
  state,
  save,
  log,
  stateKey,
} from "@/lib/proactive/storage";
import { read } from "@/lib/delayed-reply/state";
import { cancelProactive } from "@/lib/proactive/runtime";
import { isPersonalPushCloudActive } from "@/lib/personal-push-cloud";
import type { Config } from "@/lib/proactive/decision";

export function ProactiveSettings({ id }: { id: string }) {
  const [open, setOpen] = useState(false),
    [value, setValue] = useState(() => config(id)),
    [error, setError] = useState("");
  useEffect(() => {
    setValue(config(id));
    setOpen(false);
    setError("");
  }, [id]);
  async function change(patch: Partial<Config>) {
    try {
      await cancelProactive(id);
      const next = { ...config(id), ...patch };
      localStorage.setItem(configKey(id), JSON.stringify(next));
      setValue(next);
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }
  const s = state(id);
  return (
    <div style={{ fontSize: 12, padding: "4px 8px", flexShrink: 0 }}>
      <button type="button" onClick={() => setOpen(!open)}>
        主动联系 · {value.enabled ? "已开启" : "关闭"}
      </button>
      {open && (
        <div
          style={{
            display: "grid",
            gap: 8,
            padding: 12,
            maxHeight: "40vh",
            overflowY: "auto",
          }}
        >
          <label>
            <input
              type="checkbox"
              checked={value.enabled}
              onChange={(e) => void change({ enabled: e.target.checked })}
            />
            允许角色自主联系（文字）
          </label>
          <label>
            每日最多{" "}
            <input
              type="number"
              min={1}
              max={20}
              value={value.daily}
              onChange={(e) =>
                void change({
                  daily: Math.max(1, Math.min(20, Number(e.target.value) || 1)),
                })
              }
            />{" "}
            次请求；所有角色合计20次
          </label>
          <label>
            最短间隔{" "}
            <input
              type="number"
              min={15}
              max={1440}
              value={value.gap}
              onChange={(e) =>
                void change({
                  gap: Math.max(
                    15,
                    Math.min(1440, Number(e.target.value) || 60),
                  ),
                })
              }
            />{" "}
            分钟
          </label>
          <label>
            未回复连续上限{" "}
            <select
              value={value.unanswered}
              onChange={(e) =>
                void change({ unanswered: Number(e.target.value) })
              }
            >
              {[1, 2, 3].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label>
            主动性{" "}
            <input
              type="range"
              min={0}
              max={100}
              value={value.initiative}
              onChange={(e) =>
                void change({ initiative: Number(e.target.value) })
              }
            />
            {value.initiative}
          </label>
          <label>
            <input
              type="checkbox"
              checked={value.share}
              onChange={(e) => void change({ share: e.target.checked })}
            />
            日程结束后分享
          </label>
          <label>
            <input
              type="checkbox"
              checked={value.affection}
              onChange={(e) => void change({ affection: e.target.checked })}
            />
            想念与久未联系
          </label>
          {isPersonalPushCloudActive() && (
            <label>
              <input
                type="checkbox"
                checked={value.cloud}
                onChange={(e) => void change({ cloud: e.target.checked })}
              />
              个人云持续评估（上传24小时有效快照，需新版云函数及数据库）
            </label>
          )}
          <span>
            本地或云端每15分钟评估动机；角色时间07—23点可联系。离线快照最长有效24小时，不凭空生成新生活事件。
          </span>
          <span>
            本地生成预留（云端额度以数据库为准）：{s.used} 次（{s.day || "尚未使用"}
            ）；预留失败也不返还预算，避免费用不明时重复请求。
          </span>
          {s.uncertain && (
            <button
              type="button"
              onClick={() => {
                save(id, {
                  ...s,
                  uncertain: false,
                  next: Date.now() + 3600000,
                });
                log(id, "用户确认结果，暂停一小时后恢复");
                setValue({ ...value });
              }}
            >
              已核对记录，解除未确认状态（不重试）
            </button>
          )}
          <details>
            <summary>最近决策记录</summary>
            {(
              read<{ at: number; reason: string }[]>(stateKey(id) + ":log") ||
              []
            )
              .slice()
              .reverse()
              .map((x, i) => (
                <div key={i}>
                  {new Date(x.at).toLocaleString()} · {x.reason}
                </div>
              ))}
          </details>
          {error && <span role="alert">{error}</span>}
        </div>
      )}
    </div>
  );
}

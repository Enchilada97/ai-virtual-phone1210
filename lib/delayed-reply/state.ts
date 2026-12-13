import {parseIntent} from "../proactive/decision";
import {state as proactiveState,save as saveProactive} from "../proactive/storage";
import {loadChatMessages} from "../chat-storage";
import { loadActiveAccountId } from "../account-client";
import { parseBehavior } from "./behavior";
import type { State } from "./core";
export function scope(id: string) {
  const account = loadActiveAccountId() || "local_user";
  return { account, key: "float:delayed:v1:" + JSON.stringify([account, id]) };
}
export function read<T>(key: string): T | undefined {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? undefined;
  } catch {
    return undefined;
  }
}
export function pendingState(id: string) {
  return read<State>(scope(id).key);
}
export function occupied(id: string) {
  const s = pendingState(id);
  return !!(s?.pending || s?.running || s?.uncertain);
}
export function acceptBehavior(id: string, text: string) {
  const anchor=loadChatMessages(id).slice().reverse().find(m=>m.role==="user")?.id||"";
  const intent=parseIntent(text,Date.now(),anchor);
  if(intent.intent){const s=proactiveState(id);s.intent=intent.intent;saveProactive(id,s)}
  const { clean, hint } = parseBehavior(intent.clean, Date.now());
  try {
    const key = scope(id).key + ":hint";
    if (hint) localStorage.setItem(key, JSON.stringify(hint));
    else localStorage.removeItem(key);
  } catch {
    /* unavailable storage is not a generation failure */
  }
  return clean;
}

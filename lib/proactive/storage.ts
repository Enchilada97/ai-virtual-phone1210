import { scope, read } from "../delayed-reply/state";
import { defaults, type Config, type State } from "./decision";
export const configKey = (id: string) => scope(id).key + ":proactive-config";
export const stateKey = (id: string) => scope(id).key + ":proactive";
export function config(id: string) {
  return { ...defaults, ...read<Config>(configKey(id)) };
}
export const state = (id: string): State =>
  read<State>(stateKey(id)) || {
    next: 0,
    last: 0,
    day: "",
    used: 0,
    anchor: "",
    unanswered: 0,
    seen: [],
  };
export function save(id: string, s: State) {
  localStorage.setItem(stateKey(id), JSON.stringify(s));
}
export function log(id: string, reason: string) {
  const key = stateKey(id) + ":log",
    items = read<{ at: number; reason: string }[]>(key) || [];
  localStorage.setItem(
    key,
    JSON.stringify([...items, { at: Date.now(), reason }].slice(-30)),
  );
}

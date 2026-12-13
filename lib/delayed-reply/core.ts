const minute = 60000;
export type Context = {
  now: number;
  min: number;
  max: number;
  localHour: number;
  wakeAt?: number;
  calendar?: { title: string; end: number; busy: boolean };
  hint?: { activity: string; expires: number; hold: boolean; delay?: number };
  urgent?: boolean;
  active: boolean;
  focus: number;
  priority: number;
  random: number;
};
export function plan(c: Context) {
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const max = Math.min(480, Math.max(1, c.max));
  const min = Math.min(max, Math.max(1, c.min));
  const event = c.calendar && c.calendar.end > c.now ? c.calendar : undefined;
  const hint = c.hint && c.hint.expires > c.now ? c.hint : undefined;
  const jitter = clamp(c.random);
  if (c.wakeAt && c.wakeAt > c.now)
    return {
      activity: "睡眠中",
      due: c.wakeAt + minute * Math.ceil(Math.max(min, 1 + 10 * jitter)),
      hold: false,
    };
  const focus = clamp(c.focus / 100),
    priority = clamp(c.priority / 100);
  const delay = event?.busy
    ? (event.end - c.now) / minute + 1 + jitter * 6
    : c.active
      ? 1 + 2 * jitter
      : (c.localHour >= 9 && c.localHour < 18 ? 12 : 5) *
        (1 + focus * 2) *
        (1 - priority * 0.6) *
        (0.5 + jitter);
  const hold = !!hint?.hold;
  const remaining = hint ? (hint.expires - c.now) / minute : 0;
  const adjusted = hold
    ? Math.max(remaining, delay)
    : !event && hint && !c.active
      ? Math.max(delay, remaining * 0.5)
      : delay;
  return {
    activity:
      event?.title || hint?.activity || (c.active ? "聊天中" : "日常活动"),
    due: c.now + minute * Math.ceil(Math.min(max, Math.max(min, adjusted))),
    hold,
  };
}
export type Batch = ReturnType<typeof plan> & {
  ids: string[];
  version: number;
};
export type State = {
  version: number;
  pending?: Batch;
  running?: Batch;
  uncertain?: Batch;
  closed: string[];
};
type Ports = {
  exclusive: <T>(fn: () => T) => Promise<T>;
  read: () => State | undefined;
  write: (s: State) => void;
  send: (batch: Batch) => Promise<void>;
};
// One instance per account/session. send must resolve only after the reply is saved.
export function queue(p: Ports) {
  function change<T>(fn: (s: State) => T) {
    return p.exclusive(() => {
      const s: State = p.read() ?? { version: 0, closed: [] };
      const result = fn(s);
      p.write(s);
      return result;
    });
  }
  function add(id: string, c: Context) {
    return change((s) => {
      if (
        s.closed.includes(id) ||
        [s.running, s.pending, s.uncertain].some((b) => b?.ids.includes(id))
      )
        return;
      const b = s.pending;
      if (b) {
        b.ids.push(id);
        b.version = ++s.version;
        if (c.urgent && !c.wakeAt && !c.calendar?.busy) {
          b.due = Math.min(
            b.due,
            c.now + minute * Math.max(1, Math.min(c.max, 3)),
          );
          b.hold = false;
        }
      } else s.pending = { ...plan(c), ids: [id], version: ++s.version };
      return s.pending;
    });
  }
  async function fire(version: number, now: number, manual = false) {
    const batch = await change((s) => {
      const b = s.pending;
      if (
        !b ||
        s.running ||
        s.uncertain ||
        b.version !== version ||
        (!manual && now < b.due)
      )
        return;
      delete s.pending;
      s.running = b;
      return b;
    });
    if (!batch) return false;
    try {
      await p.send(batch);
    } catch (error) {
      await change((s) => {
        s.uncertain = batch;
        delete s.running;
      });
      throw error;
    }
    await change((s) => {
      s.closed = [...s.closed, ...batch.ids].slice(-512);
      delete s.running;
    });
    return true;
  }
  function cancel(version: number) {
    return change((s) => {
      if (s.pending?.version !== version) return false;
      s.closed = [...s.closed, ...s.pending.ids].slice(-512);
      delete s.pending;
      return true;
    });
  }
  function prune(ids: string[]) {
    return change((s) => {
      const b = s.pending;
      if (!b) return;
      b.ids = b.ids.filter((id) => !ids.includes(id));
      b.version = ++s.version;
      if (!b.ids.length) delete s.pending;
      else return b;
    });
  }
  // Caller holds the session control lock. No live execution can coexist.
  function dismissFailure() {
    return change((s) => {
      const b = s.running || s.uncertain;
      if (!b) return;
      s.closed = [...s.closed, ...b.ids].slice(-512);
      delete s.running;
      delete s.uncertain;
    });
  }
  return { add, fire, cancel, prune, dismissFailure };
}
export function browserQueue(
  account: string,
  session: string,
  send: Ports["send"],
) {
  const key = "float:delayed:v1:" + JSON.stringify([account, session]);
  if (!account || !session || !navigator.locks) throw Error("无法安全锁定会话");
  return queue({
    send,
    exclusive: (fn) => navigator.locks.request(key, fn),
    read: () => JSON.parse(localStorage.getItem(key) ?? "null"),
    write: (s) => localStorage.setItem(key, JSON.stringify(s)),
  });
}

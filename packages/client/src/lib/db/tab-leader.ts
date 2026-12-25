import type { LeaderElection } from "@tanstack/offline-transactions";

const LOCK = "offline-executor-leader";
const CHANNEL = "outbox-leader";
const SILENT_MS = 5_000;
const REJOIN_MS = 10_000;

type Message = "who leads?" | "I do";

export type TabLeader = LeaderElection & {
  /** Whether another tab is in line to lead. */
  isWanted: () => Promise<boolean>;
  /** Lets the next tab in line lead, and gets back in line once it has had time to. */
  stepDown: () => void;
  /** Leads in place of a tab that no longer answers. */
  checkLeader: () => void;
  /** Asks the browser, as a tab just woken still counts itself the leader for a moment. */
  stillLeads: () => Promise<boolean>;
};

/**
 * The library's own election asks once and gives up when another tab leads, so no tab takes over
 * when the leader closes. This one waits in line for the lock, and takes over the moment it goes.
 *
 * A phone suspends a tab in the background with its lock still held. Chrome says so first, so the
 * tab lets go. iOS stops its process without a word: a tab on screen asks whether the leader is
 * still there, and steals the lock from one that doesn't answer, which finds that out as it wakes.
 */
const createTabLeader = (): TabLeader => {
  let release: (() => void) | null = null;
  let clientId: Promise<string | undefined>;
  let request: AbortController | null = null;
  let silence: ReturnType<typeof setTimeout> | null = null;
  let channel: BroadcastChannel | null = null;
  const listeners = new Set<(isLeader: boolean) => void>();
  const announce = (isLeader: boolean) => {
    for (const listener of listeners) listener(isLeader);
  };
  const say = (message: Message) => channel?.postMessage(message);
  const heardLeader = () => {
    if (silence) clearTimeout(silence);
    silence = null;
  };

  const holder = async () => {
    const { held = [] } = await navigator.locks.query();
    return held.find((lock) => lock.name === LOCK)?.clientId;
  };

  const lose = (lost: (() => void) | null) => {
    if (!lost || release !== lost) return;
    release = null;
    announce(false);
  };

  const hold = () => {
    heardLeader();
    request = null;
    clientId = holder();
    return new Promise<void>((resolve) => {
      release = resolve;
    });
  };

  const lead = async (options: LockOptions, granted: (lock: Lock | null) => void) => {
    let mine: typeof release = null;
    try {
      await navigator.locks.request(LOCK, options, (lock) => {
        const holding = lock ? hold() : undefined;
        if (lock) mine = release;
        granted(lock);
        return holding;
      });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) throw err;
      // Out of line, or the lock was stolen
      if (!mine) return;
      lose(mine);
      waitInLine();
    }
  };

  const startLeading = () => {
    say("I do");
    announce(true);
  };

  const waitInLine = () => {
    if (release || request) return;
    request = new AbortController();
    void lead({ signal: request.signal }, startLeading);
  };

  const takeOver = () => {
    if (release || document.visibilityState !== "visible") return;
    console.warn("[outbox] the leading tab doesn't answer, leading in its place");
    request?.abort();
    request = new AbortController();
    void lead({ steal: true }, startLeading);
  };

  const checkLeader = () => {
    if (release || silence || !channel || document.visibilityState !== "visible") return;
    const askedAt = Date.now();
    silence = setTimeout(() => {
      silence = null;
      // Late, this tab was itself suspended, and the answer may be waiting behind this
      if (Date.now() - askedAt > SILENT_MS * 2) checkLeader();
      else takeOver();
    }, SILENT_MS);
    say("who leads?");
  };

  const listen = () => {
    channel = new BroadcastChannel(CHANNEL);
    channel.addEventListener("message", ({ data }: MessageEvent<Message>) => {
      if (data === "I do") heardLeader();
      else if (release) say("I do");
    });
    document.addEventListener("visibilitychange", checkLeader);
    document.addEventListener("freeze", () => {
      letGo();
      // Granted to a frozen tab, the lock would be stuck again
      request?.abort();
      request = null;
    });
    document.addEventListener("resume", waitInLine);
  };

  const letGo = () => {
    if (!release) return false;
    const releaseLock = release;
    lose(release);
    releaseLock();
    return true;
  };

  return {
    async requestLeadership() {
      if (release) return true;
      listen();
      const granted = await new Promise<boolean>((answer) => {
        void lead({ ifAvailable: true }, (lock) => answer(lock !== null));
      });
      if (granted) return true;
      waitInLine();
      checkLeader();
      return false;
    },
    releaseLeadership: () => void letGo(),
    isLeader: () => release !== null,
    onLeadershipChange(listener) {
      listeners.add(listener);
      // Granted before this subscriber arrived; the executor ignores a repeat of what it knows
      if (release) queueMicrotask(() => listener(true));
      return () => listeners.delete(listener);
    },
    async isWanted() {
      const { pending = [] } = await navigator.locks.query();
      return pending.some((request) => request.name === LOCK);
    },
    stepDown() {
      if (letGo()) setTimeout(waitInLine, REJOIN_MS);
    },
    checkLeader,
    async stillLeads() {
      const mine = release;
      if (mine && (await holder()) !== (await clientId) && release === mine) {
        letGo();
        waitInLine();
      }
      return release !== null;
    },
  };
};

/** Undefined where there are no Web Locks, which leaves the library its BroadcastChannel election. */
export const tabLeader = () =>
  typeof navigator !== "undefined" && "locks" in navigator ? createTabLeader() : undefined;

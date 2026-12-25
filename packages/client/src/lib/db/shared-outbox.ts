import {
  OfflineExecutor,
  OfflineTransactionAPI,
  OutboxManager,
  type CreateOfflineTransactionOptions,
  type KeyScheduler,
  type OfflineConfig,
  type OfflineTransaction,
} from "@tanstack/offline-transactions";
import { createTransaction, DuplicateTransactionIdError, type PendingMutation } from "@tanstack/db";
import { nextQueueTime, type OutboxStorage } from "~/lib/db/outbox-storage";
import { refetchLater, writeAccepted } from "~/lib/db/synced-writes";
import type { TabLeader } from "~/lib/db/tab-leader";

type Settlement = { type: "settled"; id: string; error?: { name: string; message: string } };
type Message = { type: "queued" } | Settlement;

type Unsettled = { mutations: PendingMutation[]; metadata: unknown };

type ExecutorInternals = {
  loadAndReplayTransactions?: () => Promise<void>;
  scheduler: KeyScheduler;
};

type SharedOutboxConfig = OfflineConfig & {
  storage?: OutboxStorage;
  leaderElection?: TabLeader;
  canSend: (metadata: unknown) => boolean;
};

const CHANNEL = "outbox";
const SETTLED_REMEMBERED = 1000;
const HELD_RECHECK_MS = 250;
const REPLAY_RETRY_MS = 5_000;

const QUEUED: Message = { type: "queued" };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A tab that slept as another took the lead still counts itself the leader as it wakes. It would
 * send what the other has since sent, and take an edit it was sending, now gone from the outbox,
 * for one refused.
 */
const onlyWhileLeading = (
  leader: TabLeader | undefined,
  mutationFns: OfflineConfig["mutationFns"],
) =>
  Object.fromEntries(
    Object.entries(mutationFns).map(([name, send]): [string, typeof send] => [
      name,
      async (params) => {
        if (leader && !(await leader.stillLeads())) throw new Error("Another tab leads now");
        try {
          return await send(params);
        } catch (err) {
          await leader?.stillLeads();
          throw err;
        }
      },
    ]),
  );

/**
 * The library's executor only queues in the leader: anywhere else, or before the leader is known,
 * it sends an edit straight away and drops it if it can't. Here every tab, the leader too, saves
 * the edit to the outbox's localStorage journal, which has landed before the tab can close, and
 * tells the others, which show it. The leader picks it up, sends it, and tells the others once the
 * server has it.
 */
export class SharedOutboxExecutor extends OfflineExecutor {
  readonly #outbox: OutboxManager | null;
  readonly #mutationFns: OfflineConfig["mutationFns"];
  readonly #canSend: (metadata: unknown) => boolean;
  readonly #leader: TabLeader | undefined;
  readonly #channel: BroadcastChannel | null = null;
  readonly #unsettled = new Map<string, Unsettled>();
  readonly #restored = new Set<string>();
  readonly #settledElsewhere = new Set<string>();
  #reading: Promise<void> | null = null;
  #readAgain = false;
  #replayTimer: ReturnType<typeof setTimeout> | null = null;
  #steppingDown = false;

  constructor(config: SharedOutboxConfig) {
    // Set once this executor exists: the library calls it from the constructor's async start
    const leading = { onLead: () => {}, onLost: () => {}, onUnread: () => {} };
    const { storage, leaderElection } = config;
    const leads = () => leaderElection?.isLeader() ?? true;
    super({
      ...config,
      mutationFns: storage
        ? onlyWhileLeading(leaderElection, config.mutationFns)
        : config.mutationFns,
      // The library replays only the edits it lists and settles none it doesn't, so when IndexedDB
      // can't be read it sends what the journal holds. Rejecting instead, as the tab starts
      // leading, would fail every edit made in it.
      storage: storage && {
        ...storage,
        keys: () =>
          storage.keys().catch((err: unknown) => {
            console.warn("[outbox] couldn't read the outbox to send it:", err);
            leading.onUnread();
            return storage.journaledKeys();
          }),
        // An edit still on its way as this tab lost the lead is the next leader's now: what this
        // one saves about its attempt could land once the next has sent it, and queue it again
        get: (key) => (leads() ? storage.get(key) : Promise.resolve(storage.lastSeen(key))),
        set: (key, value) => (leads() ? storage.set(key, value) : Promise.resolve()),
      },
      onLeadershipChange: (isLeader) => {
        config.onLeadershipChange?.(isLeader);
        if (isLeader) leading.onLead();
        else leading.onLost();
      },
    });
    this.#leader = leaderElection;
    leading.onLead = () => {
      // Queued when it last led, and maybe sent by another tab since; the replay lists what's left
      this.#scheduler.removePendingTransactions(this.#scheduled().map(({ id }) => id));
      // The library replays the outbox itself; this settles what it no longer holds
      void this.#settleSent();
      // The last leader may have sent edits and gone before it said so
      this.#channel?.postMessage(QUEUED);
    };
    leading.onLost = () => this.#leaveToNextLeader();
    leading.onUnread = () => this.#replayLater();
    storage?.onFailure(() => void this.#stepDownIfWanted());
    this.#mutationFns = config.mutationFns;
    this.#canSend = config.canSend;
    const { collections } = config;
    this.#outbox = storage
      ? new OutboxManager(
          {
            ...storage,
            // Only an edit that didn't fit the journal waits for IndexedDB; tell the others again
            // once it has landed there
            set: async (key, value) => {
              if (!(await storage.keep(key, value))) this.#channel?.postMessage(QUEUED);
              // Only the leader can: it removes the edit itself, and after this
              else if (this.isOfflineEnabled) await storage.set(key, value);
            },
          },
          collections,
        )
      : null;
    // The prerender runs in Node, with no other tabs to hear from
    if (!this.#outbox || typeof window === "undefined") return;
    this.#channel = new BroadcastChannel(CHANNEL);
    this.#channel.addEventListener("message", ({ data }: MessageEvent<Message>) => {
      if (data.type === "settled") void this.#settle(data);
      else this.#pickUp();
    });
    // Frozen, it may have missed the leader settling its edits
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.#unsettled.size > 0) this.#pickUp();
    });
    this.waitForInit().then(() => {
      if (!this.isOfflineEnabled) this.#pickUp();
    }, console.error);
  }

  override createOfflineTransaction(options: CreateOfflineTransactionOptions) {
    const mutationFn = this.#mutationFns[options.mutationFnName];
    if (!this.#outbox || !mutationFn) return super.createOfflineTransaction(options);
    return new OfflineTransactionAPI(
      options,
      mutationFn,
      (transaction) => this.#queue(transaction),
      this,
    );
  }

  override resolveTransaction(id: string, result: unknown) {
    this.#forget(id);
    super.resolveTransaction(id, result);
    this.#announce({ type: "settled", id });
  }

  override rejectTransaction(id: string, error: Error) {
    this.#forget(id);
    super.rejectTransaction(id, error);
    this.#announce({ type: "settled", id, error: { name: error.name, message: error.message } });
  }

  override getPendingCount() {
    if (!this.isOfflineEnabled) return this.#unsettled.size;
    // An edit made here is saved before the library lists it
    return Math.max(super.getPendingCount(), this.#unsettled.size);
  }

  /** The library starts on no more edits while this is false. */
  override isOnline() {
    return !this.#steppingDown && super.isOnline();
  }

  get #scheduler() {
    return (this as unknown as ExecutorInternals).scheduler;
  }

  #scheduled() {
    return this.#scheduler.getAllPendingTransactions();
  }

  /**
   * Takes the edits the account now signed in can't send off screen and out of the queue, where
   * they'd hold up its own, and lists the ones it now can: they stay in the outbox for theirs.
   */
  accountChanged() {
    this.#takeOffHeld();
    this.#pickUp();
  }

  #takeOffHeld() {
    const held = this.#scheduled()
      .filter((transaction) => !this.#canSend(transaction.metadata))
      .map((transaction) => transaction.id);
    const unqueued = this.#scheduler.removePendingTransactions(held);
    const shown = [...this.#unsettled].filter(([, { metadata }]) => !this.#canSend(metadata));
    for (const id of new Set([...unqueued, ...shown.map(([id]) => id)])) this.#hide(id);
    // The one being sent stays until its attempt ends; refused, it would go back to the head of
    // the queue and hold up every edit behind it
    if (unqueued.length < held.length) setTimeout(() => this.#takeOffHeld(), HELD_RECHECK_MS);
  }

  /** Off screen, with no word to the other tabs: the edit isn't settled, only waiting. */
  #hide(id: string) {
    this.#forget(id);
    super.resolveTransaction(id, undefined);
  }

  #forget(id: string) {
    this.#unsettled.delete(id);
    this.#restored.delete(id);
  }

  async #queue(transaction: OfflineTransaction) {
    const { id, mutations, metadata } = transaction;
    this.#unsettled.set(id, { mutations, metadata });
    // Saved to the journal as it's called, so the others can read it once they hear
    const adding = this.#outbox!.add({ ...transaction, createdAt: nextQueueTime() });
    this.#channel?.postMessage(QUEUED);
    this.#leader?.checkLeader();
    await adding;
    if (this.isOfflineEnabled) this.#pickUp();
  }

  /** Another tab may still reach the storage this one can't. */
  async #stepDownIfWanted() {
    const leader = this.#leader;
    if (!leader || !this.isOfflineEnabled || !(await leader.isWanted()) || this.#steppingDown)
      return;
    this.#steppingDown = true;
    // The next leader would send it again
    while (this.getRunningCount() > 0) await wait(HELD_RECHECK_MS);
    leader.stepDown();
    this.#steppingDown = false;
  }

  /** The next leader sends what this tab had queued, and its word on each settles it here. */
  #leaveToNextLeader() {
    for (const { id, mutations, metadata, outboxPhase } of this.#scheduled())
      if (!outboxPhase) this.#unsettled.set(id, { mutations, metadata });
  }

  #announce(settlement: Settlement) {
    if (this.isOfflineEnabled) this.#channel?.postMessage(settlement);
  }

  /**
   * Also settles this tab's edits that are gone from the outbox: the leader sent them, and this tab
   * missed its word, closed or frozen.
   */
  #pickUp() {
    if (this.#reading) {
      this.#readAgain = true;
      return;
    }
    this.#reading = this.#read()
      .catch((err: unknown) => console.warn("[outbox] couldn't read the outbox:", err))
      .finally(() => {
        this.#reading = null;
        if (!this.#readAgain) return;
        this.#readAgain = false;
        this.#pickUp();
      });
  }

  async #read() {
    if (this.isOfflineEnabled) {
      const settling = this.#settleSent();
      await this.#replay();
      return settling;
    }
    const known = [...this.#unsettled.keys()];
    const queued = await this.#outbox!.getAll();
    this.#settleGone(known, queued);
    for (const transaction of queued) this.#restore(transaction);
  }

  /** Leading, only edits it made, or showed before it led, are in `#unsettled`. */
  async #settleSent() {
    const known = [...this.#unsettled.keys()];
    if (known.length === 0) return;
    try {
      this.#settleGone(known, await this.#outbox!.getAll());
    } catch (err) {
      console.warn("[outbox] couldn't read the outbox:", err);
    }
  }

  #replayLater() {
    if (this.#replayTimer) return;
    this.#replayTimer = setTimeout(() => {
      this.#replayTimer = null;
      if (this.isOfflineEnabled) this.#pickUp();
    }, REPLAY_RETRY_MS);
  }

  // What the library runs as a tab becomes the leader. Private in the library, which has no way to
  // add to a running executor's queue from storage.
  #replay() {
    const executor = this as unknown as ExecutorInternals;
    if (!executor.loadAndReplayTransactions)
      throw new Error("@tanstack/offline-transactions no longer replays the outbox this way");
    return executor.loadAndReplayTransactions();
  }

  /** Maybe refused, so the server's copy decides, not the edit. */
  #settleGone(known: string[], queued: OfflineTransaction[]) {
    const ids = new Set(queued.map((t) => t.id));
    for (const id of known) {
      const unsettled = this.#unsettled.get(id);
      if (!unsettled || ids.has(id)) continue;
      this.resolveTransaction(id, undefined);
      refetchLater(...new Set(unsettled.mutations.map((m) => m.collection)));
    }
  }

  #restore({ id, mutations, metadata, outboxPhase }: OfflineTransaction) {
    if (outboxPhase || mutations.length === 0) return;
    if (this.#unsettled.has(id) || this.#settledElsewhere.has(id)) return;
    const restoration = createTransaction({ id, autoCommit: false, mutationFn: async () => {} });
    restoration.applyMutations(mutations);
    try {
      for (const { collection } of mutations)
        if (collection._state.trackTransaction(restoration))
          collection._state.recomputeOptimisticState(true);
    } catch (err) {
      restoration.rollback({ isSecondaryRollback: true });
      if (!(err instanceof DuplicateTransactionIdError))
        console.warn(`[outbox] couldn't show queued edit ${id}:`, err);
      return;
    }
    this.registerRestorationTransaction(id, restoration);
    this.#unsettled.set(id, { mutations, metadata });
    this.#restored.add(id);
  }

  /** The leader settled an edit: the server's copy reaches this tab by its live events, later. */
  async #settle({ id, error }: Settlement) {
    const unsettled = this.#unsettled.get(id);
    if (!unsettled) {
      this.#settledElsewhere.add(id);
      if (this.#settledElsewhere.size > SETTLED_REMEMBERED)
        this.#settledElsewhere.delete(this.#settledElsewhere.values().next().value!);
      return;
    }
    if (error) {
      this.rejectTransaction(id, Object.assign(new Error(error.message), { name: error.name }));
      return;
    }
    try {
      for (const mutation of unsettled.mutations) await writeAccepted(mutation);
    } catch (err) {
      console.warn(`[outbox] couldn't keep settled edit ${id} until its live event:`, err);
    }
    this.resolveTransaction(id, undefined);
  }
}

import { defineRelations, sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  uniqueIndex,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";
import {
  pk,
  string,
  nullableString,
  oneOf,
  fk,
  nullableFk,
  createdAt,
  updatedAt,
  int,
  json,
  nullableJson,
  nullableOneOf,
  bool,
} from "./columns";
import type { PushTrigger } from "@newtab-todo/shared/push-payload";
import {
  MAX_FILE_BYTES,
  MAX_FILE_NAME,
  MAX_NAME,
  MAX_SHORT,
  MAX_SORT_KEY,
  MAX_TEXT,
  MAX_TITLE,
} from "@newtab-todo/shared/field-limits";

/** isSortKey (shared/sort-order.ts) in SQL: null, or a key fractional-indexing makes. */
const sortOrderIsAKey = (key: AnySQLiteColumn) => {
  const integerLength = sql`CASE WHEN ${key} GLOB '[a-z]*' THEN unicode(${key}) - 95 ELSE 92 - unicode(${key}) END`;
  return check(
    "sort_order_is_a_key",
    sql`${key} IS NULL OR (length(${key}) <= ${sql.raw(String(MAX_SORT_KEY))}
      AND ${key} GLOB '[A-Za-z]*' AND ${key} NOT GLOB '*[^0-9A-Za-z]*'
      AND ${key} <> 'A00000000000000000000000000'
      AND (length(${key}) = ${integerLength}
        OR (length(${key}) > ${integerLength} AND ${key} NOT GLOB '*0')))`,
  );
};

/** The API's limit (shared/field-limits.ts) in SQL, which counts code points as it does. */
const atMost = (name: string, column: AnySQLiteColumn, max: number) =>
  check(name, sql`length(${column}) <= ${sql.raw(String(max))}`);

export const categories = sqliteTable(
  "categories",
  {
    id: pk(),
    userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
    name: string("name"),
    color: nullableString("color"),
    sortOrder: nullableString("sort_order"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    // Deleting hides a list rather than removing it, so Undo brings back its collaborators and
    // its tasks for everyone
    deletedAt: nullableString("deleted_at"),
    deletion: nullableJson<CategoryDeletion>("deletion"),
  },
  (t) => [
    sortOrderIsAKey(t.sortOrder),
    atMost("category_name_length", t.name, MAX_NAME),
    index("categories_user_idx").on(t.userId),
  ],
);

/** What deleting a list changed beyond the list itself, so Undo can put exactly that back. */
export type CategoryDeletion = {
  deletedTaskIds: string[];
  movedTaskIds: string[];
  unfiledShares: { taskId: string; sharedWithUserId: string }[];
};

export const taskStatuses = ["todo", "in_progress", "done"] as const;

export const tasks = sqliteTable(
  "tasks",
  {
    id: pk(),
    userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
    categoryId: nullableFk("category_id", () => categories.id, { onDelete: "set null" }),
    assigneeId: nullableFk("assignee_id", () => users.id, { onDelete: "set null" }),
    // Who sent it with "Send to", which makes it the recipient's own; set by the server only
    sentById: nullableFk("sent_by_id", () => users.id, { onDelete: "set null" }),
    parentId: nullableFk("parent_id", (): AnySQLiteColumn => tasks.id, { onDelete: "cascade" }),
    title: string("title"),
    description: nullableString("description"),
    status: oneOf("status", taskStatuses).default("todo"),
    dueDate: nullableString("due_date"),
    sortOrder: nullableString("sort_order"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    editedAt: nullableString("edited_at"),
    completedAt: nullableString("completed_at"),
    // Deleting hides a task rather than removing it, so Undo restores it for everyone
    deletedAt: nullableString("deleted_at"),
    // Only for live_subtask_has_live_parent, never sent
    live: integer("live").generatedAlwaysAs(sql`CASE WHEN deleted_at IS NULL THEN 1 END`, {
      mode: "virtual",
    }),
    // Only for subtask_has_top_level_parent, never sent
    topLevel: integer("top_level").generatedAlwaysAs(sql`CASE WHEN parent_id IS NULL THEN 1 END`, {
      mode: "virtual",
    }),
    hasParent: integer("has_parent").generatedAlwaysAs(
      sql`CASE WHEN parent_id IS NOT NULL THEN 1 END`,
      { mode: "virtual" },
    ),
  },
  (t) => [
    // A subtask goes wherever its parent is; a list of its own would add that list's people to it
    check("subtask_has_no_list", sql`${t.parentId} IS NULL OR ${t.categoryId} IS NULL`),
    sortOrderIsAKey(t.sortOrder),
    atMost("task_title_length", t.title, MAX_TITLE),
    atMost("task_description_length", t.description, MAX_TEXT),
    // A live subtask under a deleted parent is shown nowhere, and the purge would take it with the
    // parent. A deleted subtask's live is null, which a foreign key doesn't check.
    uniqueIndex("tasks_id_live_idx").on(t.id, t.live),
    foreignKey({
      name: "live_subtask_has_live_parent",
      columns: [t.parentId, t.live],
      foreignColumns: [t.id, t.live],
    }),
    // Subtasks can't have subtasks. A task without a parent has null has_parent, which a foreign
    // key doesn't check.
    uniqueIndex("tasks_id_top_level_idx").on(t.id, t.topLevel),
    // For task_event_subtask_of_task
    uniqueIndex("tasks_id_parent_idx").on(t.id, t.parentId),
    foreignKey({
      name: "subtask_has_top_level_parent",
      columns: [t.parentId, t.hasParent],
      foreignColumns: [t.id, t.topLevel],
    }),
    // For task_access's owner, list and subtask paths
    index("tasks_user_idx").on(t.userId),
    index("tasks_category_idx").on(t.categoryId),
    index("tasks_parent_idx").on(t.parentId),
  ],
);

export const users = sqliteTable(
  "users",
  {
    id: pk(),
    name: string("name"),
    username: string("username").unique(),
    passwordHash: string("password_hash"),
    avatarUrl: nullableString("avatar_url"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [atMost("user_name_length", t.name, MAX_NAME)],
);

export const sessions = sqliteTable("sessions", {
  id: pk(),
  userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
  expiresAt: string("expires_at"),
  createdAt: createdAt(),
});

export const tokenKinds = ["mcp", "widget"] as const;

// A personal access token for /mcp, which only it accepts, or the Android widget's, for its few
// routes. Stored as its hash, so a copy of the database lets no one in; the hint is its last
// characters, for telling tokens apart in Settings.
export const mcpTokens = sqliteTable(
  "mcp_tokens",
  {
    id: pk(),
    userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
    name: string("name"),
    tokenHash: string("token_hash"),
    hint: string("hint"),
    canWrite: bool("can_write"),
    // What it opens: /mcp, or the routes the Android widget calls (mcp/caller.ts)
    kind: oneOf("kind", tokenKinds).default("mcp"),
    // The app's sign-in on the phone that approved the widget: signing out there clears it. Updated
    // with the session's id, which changes when a stored token is hashed (session.repo.ts)
    sessionId: nullableFk("session_id", () => sessions.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    expiresAt: string("expires_at"),
    lastUsedAt: nullableString("last_used_at"),
    createdAt: createdAt(),
  },
  (t) => [
    atMost("mcp_token_name_length", t.name, MAX_NAME),
    check("mcp_token_kind", sql`${t.kind} IN ${sql.raw(`('${tokenKinds.join("', '")}')`)}`),
    check("widget_token_has_session", sql`${t.kind} <> 'widget' OR ${t.sessionId} IS NOT NULL`),
    uniqueIndex("mcp_tokens_hash_idx").on(t.tokenHash),
    index("mcp_tokens_user_idx").on(t.userId),
    // One widget token per sign-in; NULLs, which Claude's tokens hold, are always distinct
    uniqueIndex("mcp_tokens_one_per_session").on(t.sessionId),
  ],
);

export const notes = sqliteTable(
  "notes",
  {
    id: pk(),
    userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
    title: string("title"),
    content: nullableString("content"),
    taskId: fk("task_id", () => tasks.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    atMost("note_title_length", t.title, MAX_TITLE),
    atMost("note_content_length", t.content, MAX_TEXT),
    index("notes_user_idx").on(t.userId),
    index("notes_task_idx").on(t.taskId),
  ],
);

export const messages = sqliteTable(
  "messages",
  {
    id: pk(),
    taskId: string("task_id"),
    userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
    content: string("content"),
    editedAt: nullableString("edited_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    // By the server's clock as it arrives: one written offline arrives after messages written
    // later, and has to be unread to whoever read those
    receivedAt: createdAt("received_at"),
    // Only for message_on_top_level_task, never sent
    onTopLevel: integer("on_top_level").generatedAlwaysAs(sql`1`, { mode: "virtual" }),
  },
  (t) => [
    // A subtask has no people of its own, so its conversation is its parent's
    foreignKey({
      name: "message_on_top_level_task",
      columns: [t.taskId, t.onTopLevel],
      foreignColumns: [tasks.id, tasks.topLevel],
    }).onDelete("cascade"),
    atMost("message_content_length", t.content, MAX_TEXT),
    check("message_says_something", sql`trim(${t.content}) <> ''`),
    index("messages_task_idx").on(t.taskId),
    index("messages_user_idx").on(t.userId),
  ],
);

/** How far each person has read a task's conversation: the newest message's `received_at` they've seen. */
export const threadReads = sqliteTable(
  "thread_reads",
  {
    userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
    taskId: string("task_id"),
    readAt: string("read_at"),
    // Only for thread_read_on_top_level_task, never sent
    onTopLevel: integer("on_top_level").generatedAlwaysAs(sql`1`, { mode: "virtual" }),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.taskId] }),
    foreignKey({
      name: "thread_read_on_top_level_task",
      columns: [t.taskId, t.onTopLevel],
      foreignColumns: [tasks.id, tasks.topLevel],
    }).onDelete("cascade"),
    index("thread_reads_task_idx").on(t.taskId),
  ],
);

export const attachments = sqliteTable(
  "attachments",
  {
    id: pk(),
    taskId: fk("task_id", () => tasks.id, { onDelete: "cascade" }),
    uploaderId: fk("uploader_id", () => users.id, { onDelete: "cascade" }),
    name: string("name"),
    mimeType: string("mime_type"),
    size: int("size"),
    thumbhash: nullableString("thumbhash"),
    hasThumb: bool("has_thumb").default(false),
    uploadedAt: nullableString("uploaded_at"),
    // The bytes are gone and the row stays, so a late retry of its insert is refused
    purgedAt: nullableString("purged_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: nullableString("deleted_at"),
  },
  (t) => [
    check("attachment_size", sql`${t.size} BETWEEN 1 AND ${sql.raw(String(MAX_FILE_BYTES))}`),
    check(
      "attachment_purged_once_uploaded_and_deleted",
      sql`${t.purgedAt} IS NULL OR (${t.uploadedAt} IS NOT NULL AND ${t.deletedAt} IS NOT NULL)`,
    ),
    atMost("attachment_name_length", t.name, MAX_FILE_NAME),
    atMost("attachment_mime_type_length", t.mimeType, MAX_SHORT),
    atMost("attachment_thumbhash_length", t.thumbhash, MAX_SHORT),
    index("attachments_task_idx").on(t.taskId),
    index("attachments_uploader_idx").on(t.uploaderId),
  ],
);

export const sharePermissions = ["view", "edit"] as const;

export const taskShares = sqliteTable(
  "task_shares",
  {
    id: pk(),
    taskId: fk("task_id", () => tasks.id, { onDelete: "cascade" }),
    sharedWithUserId: fk("shared_with_user_id", () => users.id, { onDelete: "cascade" }),
    categoryId: nullableFk("category_id", () => categories.id, { onDelete: "set null" }),
    permission: oneOf("permission", sharePermissions).default("edit"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("task_shares_task_user_idx").on(t.taskId, t.sharedWithUserId),
    index("task_shares_user_idx").on(t.sharedWithUserId),
    // On category_id alone, SQLite would pick it over the unique index when reachRepo.read looks up
    // each task's share in a list, and read every share in the list for every task
    index("task_shares_category_idx").on(t.categoryId, t.taskId),
  ],
);

export const taskEventKinds = [
  "created",
  "sent",
  "changed",
  "deleted",
  "restored",
  "shared",
  "unshared",
  "attached",
  "detached",
] as const;
// A task's own columns, by their names in the API, and a share's permission
export const taskEventFields = [
  "title",
  "description",
  "status",
  "dueDate",
  "assigneeId",
  "categoryId",
  "permission",
] as const;

/** What happened to a task, by whom and when: one row per change, never edited. */
export const taskEvents = sqliteTable(
  "task_events",
  {
    // In the order they were written, which breaks a tie between two at the same time
    id: integer("id").primaryKey({ autoIncrement: true }),
    taskId: string("task_id"),
    subtaskId: nullableString("subtask_id"),
    // The history outlives its people's accounts, as "Someone"
    userId: nullableFk("user_id", () => users.id, { onDelete: "set null" }),
    kind: oneOf("kind", taskEventKinds),
    field: nullableOneOf("field", taskEventFields),
    before: nullableString("before"),
    after: nullableString("after"),
    aboutUserId: nullableFk("about_user_id", () => users.id, { onDelete: "set null" }),
    attachmentId: nullableFk("attachment_id", () => attachments.id, { onDelete: "cascade" }),
    at: string("at"),
    // Only for task_event_on_top_level_task, never sent
    onTopLevel: integer("on_top_level").generatedAlwaysAs(sql`1`, { mode: "virtual" }),
  },
  (t) => [
    // A subtask's history is its parent's, as its conversation is
    foreignKey({
      name: "task_event_on_top_level_task",
      columns: [t.taskId, t.onTopLevel],
      foreignColumns: [tasks.id, tasks.topLevel],
    }).onDelete("cascade"),
    foreignKey({
      name: "task_event_subtask_of_task",
      columns: [t.subtaskId, t.taskId],
      foreignColumns: [tasks.id, tasks.parentId],
    }).onDelete("cascade"),
    check("task_event_field_only_changed", sql`(${t.kind} = 'changed') = (${t.field} IS NOT NULL)`),
    check(
      "task_event_values_only_changed",
      sql`${t.kind} = 'changed' OR (${t.before} IS NULL AND ${t.after} IS NULL)`,
    ),
    check(
      "task_event_about_someone",
      sql`${t.aboutUserId} IS NULL OR ${t.kind} IN ('sent', 'shared', 'unshared')
        OR ${t.field} = 'permission'`,
    ),
    check(
      "task_event_attachment_only_files",
      sql`(${t.attachmentId} IS NOT NULL) = (${t.kind} IN ('attached', 'detached'))`,
    ),
    atMost("task_event_before_length", t.before, MAX_TEXT),
    atMost("task_event_after_length", t.after, MAX_TEXT),
    // A retried add mustn't record it twice
    uniqueIndex("task_events_created_once_idx")
      .on(t.taskId, sql`coalesce(${t.subtaskId}, '')`)
      .where(sql`${t.kind} IN ('created', 'sent')`),
    index("task_events_task_idx").on(t.taskId, t.at),
    index("task_events_subtask_idx").on(t.subtaskId),
    index("task_events_user_idx").on(t.userId),
    index("task_events_about_user_idx").on(t.aboutUserId),
    index("task_events_attachment_idx").on(t.attachmentId),
  ],
);

// Only an extension subscription (userVisibleOnly: false) may receive pushes that show nothing.
export const pushSubscriptionKinds = ["web", "extension"] as const;

export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: pk(),
    userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
    endpoint: string("endpoint").unique(),
    p256dh: string("p256dh"),
    auth: string("auth"),
    kind: oneOf("kind", pushSubscriptionKinds).default("web"),
    // The device that subscribed, so a change it made isn't announced back to it
    deviceId: nullableString("device_id"),
    createdAt: createdAt(),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

// Kept apart from push_subscriptions, whose row is replaced on every upload and deleted when a
// device turns push off
export const pushPreferences = sqliteTable(
  "push_preferences",
  {
    userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
    deviceId: string("device_id"),
    muted: json<PushTrigger[]>("muted"),
    // Off lets an idle phone hold its pushes until it next wakes, saving battery
    urgent: bool("urgent").default(true),
  },
  (t) => [primaryKey({ columns: [t.userId, t.deviceId] })],
);

// Two rows per connection (A→B and B→A) for simple WHERE userId = me queries.
export const contacts = sqliteTable(
  "contacts",
  {
    id: pk(),
    userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
    contactUserId: fk("contact_user_id", () => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    check("contact_is_someone_else", sql`${t.userId} <> ${t.contactUserId}`),
    uniqueIndex("contacts_user_contact_idx").on(t.userId, t.contactUserId),
  ],
);

type ContactRow = typeof contacts.$inferSelect;
type CollaboratorRow = typeof categoryCollaborators.$inferSelect;
type ShareRow = typeof taskShares.$inferSelect;
// With what leaving the list took out of it, for Undo to put back; older records have none
type RemovedCollaborator = CollaboratorRow & {
  left?: { movedTaskIds: string[]; unfiledTaskIds: string[] };
};

// Removing a contact deletes both rows, the lists they shared and the tasks they shared; this
// keeps them for Undo
export const removedContacts = sqliteTable("removed_contacts", {
  // The remover's contact row id, which their Undo names
  id: pk(),
  userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
  contacts: json<ContactRow[]>("contacts"),
  collaborators: json<RemovedCollaborator[]>("collaborators"),
  // Records made before tasks were unshared have none
  shares: json<ShareRow[]>("shares").default([]),
  removedAt: createdAt("removed_at"),
});

export const inviteTokens = sqliteTable("invite_tokens", {
  id: pk(),
  createdByUserId: fk("created_by_user_id", () => users.id, { onDelete: "cascade" }),
  expiresAt: string("expires_at"),
  usedAt: nullableString("used_at"),
  usedByUserId: nullableFk("used_by_user_id", () => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const categoryCollaborators = sqliteTable(
  "category_collaborators",
  {
    id: pk(),
    categoryId: fk("category_id", () => categories.id, { onDelete: "cascade" }),
    userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
    addedAt: createdAt("added_at"),
  },
  (t) => [
    uniqueIndex("category_collaborators_cat_user_idx").on(t.categoryId, t.userId),
    index("category_collaborators_user_idx").on(t.userId),
  ],
);

// A list's owner removing someone keeps what that changed, so Undo can put exactly that back
export const removedCollaborators = sqliteTable(
  "removed_collaborators",
  {
    // The collaborator row's id, which Undo brings back with it
    id: pk(),
    categoryId: fk("category_id", () => categories.id, { onDelete: "cascade" }),
    userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
    addedAt: string("added_at"),
    movedTaskIds: json<string[]>("moved_task_ids"),
    unfiledTaskIds: json<string[]>("unfiled_task_ids"),
    removedAt: createdAt("removed_at"),
  },
  (t) => [uniqueIndex("removed_collaborators_cat_user_idx").on(t.categoryId, t.userId)],
);

export const notificationQueueTypes = ["reminder-due", "overdue-digest"] as const;

export const notificationQueue = sqliteTable(
  "notification_queue",
  {
    id: pk(),
    userId: fk("user_id", () => users.id, { onDelete: "cascade" }),
    type: oneOf("type", notificationQueueTypes),
    taskId: nullableFk("task_id", () => tasks.id, { onDelete: "cascade" }),
    scheduledFor: string("scheduled_for"),
    sentAt: nullableString("sent_at"),
    createdAt: createdAt(),
  },
  (t) => [
    // The cron sends a reminder with its task's title and due date; a digest covers many tasks
    check(
      "only_reminders_have_a_task",
      sql`(${t.type} = 'reminder-due') = (${t.taskId} IS NOT NULL)`,
    ),
    // A task has one reminder to send, the target of the upsert that schedules it
    uniqueIndex("notification_queue_pending_reminder_idx")
      .on(t.taskId)
      .where(sql`${t.type} = 'reminder-due' AND ${t.sentAt} IS NULL`),
    // A digest is scheduled for the day whose overdue tasks it covers, and the cron claims a
    // user's day by inserting it, so two runs at once can't both send one
    uniqueIndex("notification_queue_digest_day_idx")
      .on(t.userId, sql`substr(${t.scheduledFor}, 1, 10)`)
      .where(sql`${t.type} = 'overdue-digest'`),
    index("notification_queue_task_idx").on(t.taskId),
  ],
);

// Usage counts per UTC day, with nothing about who: enough to see which features get used
export const metricCounts = sqliteTable(
  "metric_counts",
  {
    name: string("name"),
    day: string("day"),
    count: int("count").default(0),
  },
  (t) => [primaryKey({ columns: [t.name, t.day] })],
);

export { listMembers, taskAccess } from "./views";

export const relations = defineRelations(
  {
    tasks,
    users,
    notes,
    messages,
    threadReads,
    taskEvents,
    attachments,
    categories,
    pushSubscriptions,
    pushPreferences,
    sessions,
    mcpTokens,
    taskShares,
    contacts,
    removedContacts,
    inviteTokens,
    categoryCollaborators,
    removedCollaborators,
    notificationQueue,
    metricCounts,
  },
  (r) => ({
    users: {
      tasks: r.many.tasks({ from: r.users.id, to: r.tasks.userId }),
      notes: r.many.notes(),
      categories: r.many.categories(),
      sessions: r.many.sessions(),
      sharedTasks: r.many.taskShares(),
      categoryCollaborations: r.many.categoryCollaborators(),
    },
    sessions: {
      user: r.one.users({
        from: r.sessions.userId,
        to: r.users.id,
        optional: false,
      }),
    },
    categories: {
      user: r.one.users({
        from: r.categories.userId,
        to: r.users.id,
        optional: false,
      }),
      tasks: r.many.tasks(),
      collaborators: r.many.categoryCollaborators(),
    },
    tasks: {
      user: r.one.users({
        from: r.tasks.userId,
        to: r.users.id,
        optional: false,
      }),
      category: r.one.categories({
        from: r.tasks.categoryId,
        to: r.categories.id,
      }),
      assignee: r.one.users({
        from: r.tasks.assigneeId,
        to: r.users.id,
      }),
      sentBy: r.one.users({
        from: r.tasks.sentById,
        to: r.users.id,
      }),
      parent: r.one.tasks({
        from: r.tasks.parentId,
        to: r.tasks.id,
      }),
      subtasks: r.many.tasks(),
      notes: r.many.notes(),
      messages: r.many.messages(),
      attachments: r.many.attachments(),
      shares: r.many.taskShares(),
    },
    taskShares: {
      task: r.one.tasks({
        from: r.taskShares.taskId,
        to: r.tasks.id,
        optional: false,
      }),
      sharedWithUser: r.one.users({
        from: r.taskShares.sharedWithUserId,
        to: r.users.id,
        optional: false,
      }),
      category: r.one.categories({
        from: r.taskShares.categoryId,
        to: r.categories.id,
      }),
    },
    attachments: {
      user: r.one.users({
        from: r.attachments.uploaderId,
        to: r.users.id,
        optional: false,
      }),
      task: r.one.tasks({
        from: r.attachments.taskId,
        to: r.tasks.id,
        optional: false,
      }),
    },
    messages: {
      user: r.one.users({
        from: r.messages.userId,
        to: r.users.id,
        optional: false,
      }),
      task: r.one.tasks({
        from: r.messages.taskId,
        to: r.tasks.id,
        optional: false,
      }),
    },
    taskEvents: {
      task: r.one.tasks({
        from: r.taskEvents.taskId,
        to: r.tasks.id,
        optional: false,
      }),
      subtask: r.one.tasks({
        from: r.taskEvents.subtaskId,
        to: r.tasks.id,
      }),
      user: r.one.users({
        from: r.taskEvents.userId,
        to: r.users.id,
      }),
      aboutUser: r.one.users({
        from: r.taskEvents.aboutUserId,
        to: r.users.id,
      }),
      attachment: r.one.attachments({
        from: r.taskEvents.attachmentId,
        to: r.attachments.id,
      }),
    },
    threadReads: {
      task: r.one.tasks({
        from: r.threadReads.taskId,
        to: r.tasks.id,
        optional: false,
      }),
    },
    notes: {
      user: r.one.users({
        from: r.notes.userId,
        to: r.users.id,
        optional: false,
      }),
      task: r.one.tasks({
        from: r.notes.taskId,
        to: r.tasks.id,
        optional: false,
      }),
    },
    contacts: {
      user: r.one.users({
        from: r.contacts.userId,
        to: r.users.id,
        optional: false,
      }),
      contactUser: r.one.users({
        from: r.contacts.contactUserId,
        to: r.users.id,
        optional: false,
      }),
    },
    inviteTokens: {
      createdByUser: r.one.users({
        from: r.inviteTokens.createdByUserId,
        to: r.users.id,
        optional: false,
      }),
      usedByUser: r.one.users({
        from: r.inviteTokens.usedByUserId,
        to: r.users.id,
      }),
    },
    categoryCollaborators: {
      category: r.one.categories({
        from: r.categoryCollaborators.categoryId,
        to: r.categories.id,
        optional: false,
      }),
      user: r.one.users({
        from: r.categoryCollaborators.userId,
        to: r.users.id,
        optional: false,
      }),
    },
    notificationQueue: {
      user: r.one.users({
        from: r.notificationQueue.userId,
        to: r.users.id,
        optional: false,
      }),
      task: r.one.tasks({
        from: r.notificationQueue.taskId,
        to: r.tasks.id,
      }),
    },
  }),
);

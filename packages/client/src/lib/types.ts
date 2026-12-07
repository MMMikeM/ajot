import type { TaskWithRelations } from "@newtab-todo/server/db/task.repo";
import type { CategoryWithCollaborators } from "@newtab-todo/server/db/category.repo";
import type { NoteSelect } from "@newtab-todo/server/db/note.repo";
import type { ContactWithUser } from "@newtab-todo/server/db/contact.repo";
import type { Attachment as AttachmentRow } from "@newtab-todo/server/db/attachment.repo";
import type { Message as MessageRow } from "@newtab-todo/server/db/message.repo";
import type { ThreadRead as ThreadReadRow } from "@newtab-todo/server/db/thread-read.repo";

export type Task = TaskWithRelations;
export type Category = CategoryWithCollaborators;
export type Note = NoteSelect;
export type Contact = ContactWithUser;
export type Attachment = AttachmentRow;
export type Message = MessageRow;
/** How far you've read a task's conversation, under the task's id */
export type ThreadRead = ThreadReadRow;

/** Someone a task can be shared with as it's added: one of your contacts. */
export type Taggable = { id: string; name: string; username: string };

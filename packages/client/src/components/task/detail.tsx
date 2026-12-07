import { useRef, useState } from "react";
import { CalendarDays, Link, Trash2 } from "lucide-react";
import type { Task } from "~/lib/types";
import { useNotes, updateTask } from "~/lib/db/hooks";
import { useOptimisticUserId } from "~/lib/auth/current-user";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
} from "~/components/ui/drawer";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Textarea } from "~/components/ui/field";
import { MAX_TEXT, MAX_TITLE } from "@newtab-todo/shared/field-limits";
import { cn } from "~/lib/utils";
import { formatDueDateTime } from "~/lib/dates";
import { linksIn } from "~/lib/links";
import { autoGrow } from "~/lib/auto-grow";
import { keepOpenOnToastPress } from "~/components/sheet-open-change";
import { dockedSheet } from "~/components/docked-sheet";
import { canDeleteTask, canEditTask, grants } from "@newtab-todo/shared/task-access";
import { useCategoriesById } from "~/lib/hooks/use-categories-by-id";
import { holders } from "~/lib/task-holders";
import { ownerNameOf } from "~/lib/people";
import { usePeople } from "~/lib/hooks/use-people";
import { isReadyToTick } from "~/lib/ready-to-tick";
import { useTasks } from "~/lib/db/hooks";
import { useTaskActions } from "~/components/task/use-actions";
import { AddRow, DetailRow, ItemRow, lineButton } from "~/components/task/detail-row";
import { Notes, Subtasks } from "~/components/task/detail-items";
import { Attachments } from "~/components/task/detail-attachments";
import {
  Composer,
  ParentThreadLink,
  Thread,
  type ThreadPeople,
} from "~/components/task/detail-thread";
import { useAttachmentsConfig } from "~/lib/attachments/config";
import { useAttachFromPasteAndDrop } from "~/lib/hooks/use-attach-from-paste-and-drop";
import {
  AssigneeField,
  ListChip,
  ParentCrumb,
  SharingField,
  SubtaskSharing,
  useListFiling,
  useSharing,
} from "~/components/task/detail-people";

/**
 * A field's text, following the task's while it isn't being edited. A blur saves only what the
 * user changed since focusing it, so focusing and leaving never writes back text another device
 * has replaced meanwhile.
 */
const useTaskText = (saved: string) => {
  const [text, setText] = useState(saved);
  const [atFocus, setAtFocus] = useState<string | null>(null);
  if (atFocus === null && text !== saved) setText(saved);
  return {
    text,
    setText,
    onFocus: () => setAtFocus(text),
    onBlur: (save: (text: string) => void) => {
      if (atFocus !== null && text !== atFocus) save(text);
      setAtFocus(null);
    },
  };
};

// Underlined only while editing, so the title and details read as text, not a form
const quietField = "border-transparent focus-visible:border-hint";

function TaskDetail({
  taskId,
  at,
  open,
  onClose,
  onOpenTask,
}: {
  taskId: string | null;
  at?: "conversation";
  open: boolean;
  onClose: () => void;
  onOpenTask: (taskId: string) => void;
}) {
  const { data: allTasks, isLoading: tasksLoading } = useTasks();

  if (!taskId || !open) return null;

  const task = allTasks?.find((t) => t.id === taskId);

  if (tasksLoading || !task) return null;

  return (
    <Drawer
      open={open}
      onOpenChange={keepOpenOnToastPress((next) => {
        if (!next) onClose();
      })}
    >
      {/* On touch its top leaves room for the toast viewport, which moves above an open sheet */}
      <DrawerContent
        className={cn(
          "max-h-[calc(100dvh-max(env(safe-area-inset-top,0px),var(--banner-h,0px))-4.5rem)]",
          dockedSheet,
        )}
      >
        <DrawerHeader className="sr-only">
          <DrawerTitle>{task.title}</DrawerTitle>
          <DrawerDescription>Task details</DrawerDescription>
        </DrawerHeader>
        {/* Keyed: the parent's crumb swaps the task under a sheet that stays open, and the drafts
            of the one it came from must not save onto the next */}
        <TaskDetailContent
          key={task.id}
          task={task}
          parent={allTasks?.find((t) => t.id === task.parentId)}
          // From the live collection, not task.subtasks: that embedded copy only refreshes
          // on a server refetch
          subtasks={(allTasks ?? []).filter((t) => t.parentId === task.id)}
          at={at}
          onClose={onClose}
          onOpenTask={onOpenTask}
        />
      </DrawerContent>
    </Drawer>
  );
}

const TaskDetailContent = ({
  task,
  parent,
  subtasks,
  at,
  onClose,
  onOpenTask,
}: {
  task: Task;
  parent?: Task;
  subtasks: Task[];
  at?: "conversation";
  onClose: () => void;
  onOpenTask: (taskId: string) => void;
}) => {
  const userId = useOptimisticUserId();
  const { handleToggle, handleDelete } = useTaskActions();
  const title = useTaskText(task.title);
  const description = useTaskText(task.description ?? "");
  const isDone = task.status === "done";
  const isTopLevel = !task.parentId;
  const dateRef = useRef<HTMLInputElement>(null);

  const { data: allNotes = [] } = useNotes();
  const notes = allNotes.filter((n) => n.taskId === task.id);
  const filing = useListFiling(task);
  const lists = useCategoriesById();
  const sharing = useSharing(task, lists, parent);
  const people = usePeople();
  const ownerName = ownerNameOf(task, people);
  const held = holders(task, lists, parent);
  const canEdit = canEditTask(held, userId);
  const root = parent ?? task;
  const rootOwnerName = parent ? ownerNameOf(parent, people) : ownerName;
  const threadPeople: ThreadPeople = {
    others: [
      ...(rootOwnerName ? [{ id: root.userId, name: rootOwnerName }] : []),
      ...sharing.others,
    ].filter((person) => person.id !== userId),
    listName: sharing.sharedList?.name,
  };
  const attachments = useAttachmentsConfig();
  const dragging = useAttachFromPasteAndDrop(task.id, canEdit ? attachments?.maxBytes : undefined);

  return (
    <>
      <div className="relative mx-auto flex w-full max-w-2xl flex-col gap-3 px-6 pt-1 pb-[max(1rem,env(safe-area-inset-bottom))] touch:gap-2 touch:px-5">
        {dragging && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-2 z-10 flex justify-center rounded-xl border-2 border-dashed border-primary/50 bg-popover/90"
          >
            {/* Sticky, so on a long task it stays in the part of the sheet on screen */}
            <span className="sticky top-1/2 h-fit text-sm font-medium text-primary">
              Drop to attach
            </span>
          </div>
        )}
        <div className="flex flex-col">
          <div className="flex items-center gap-3">
            {isTopLevel ? (
              <ListChip filing={filing} />
            ) : (
              <ParentCrumb parent={parent} onOpen={onOpenTask} />
            )}
            {canDeleteTask(held, userId) && (
              <Button
                variant="subtle"
                intent="destructive"
                size="default"
                icon
                bleed="end"
                aria-label={isTopLevel ? "Delete task" : "Delete subtask"}
                title={isTopLevel ? "Delete task" : "Delete subtask"}
                onClick={() => {
                  handleDelete(task);
                  onClose();
                }}
                className="ml-auto"
              >
                <Trash2 className="touch:size-4.5" />
              </Button>
            )}
          </div>

          {/* A textarea so long titles wrap; Enter commits like a single-line field */}
          <div className="flex items-start gap-3">
            <Checkbox
              checked={isDone}
              readOnly={!canEdit}
              onCheckedChange={() => handleToggle(task)}
              aria-label="Mark done"
              className={cn(
                "mt-3 touch:mt-2.75 touch:size-4.5 touch:after:-inset-y-3.5 touch:after:-right-3 touch:after:-left-4",
                canEdit && isReadyToTick(task, subtasks) && "border-primary",
              )}
            />
            {/* Bare control + aria-label: a raw <textarea> doesn't register with Base UI's
              Field, so a FieldLabel wouldn't be associated with it */}
            <div className="flex min-w-0 flex-1 flex-col">
              <Textarea
                ref={autoGrow}
                aria-label="Title"
                readOnly={!canEdit}
                rows={1}
                maxLength={MAX_TITLE}
                enterKeyHint="done"
                value={title.text}
                onChange={(e) => {
                  title.setText(e.target.value.replace(/\n/g, " "));
                  autoGrow(e.target);
                }}
                onFocus={title.onFocus}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}
                onBlur={() =>
                  title.onBlur((text) => {
                    const trimmed = text.trim();
                    if (trimmed && trimmed !== task.title) updateTask(task.id, { title: trimmed });
                  })
                }
                className={cn(
                  "py-2 text-lg leading-snug font-semibold md:text-lg",
                  quietField,
                  isDone && "text-muted-foreground line-through",
                )}
              />
              {!sharing.isOwner && ownerName && (
                <p className="text-sm text-hint">
                  <span dir="auto">{ownerName}</span>’s task
                </p>
              )}
              {sharing.isOwner && task.sentBy && (
                <p className="text-sm text-hint">
                  Sent by <span dir="auto">{task.sentBy.name}</span>
                </p>
              )}
            </div>
          </div>

          {(canEdit || !!task.description) && (
            <DetailRow>
              <Textarea
                ref={autoGrow}
                aria-label="Details"
                value={description.text}
                maxLength={MAX_TEXT}
                readOnly={!canEdit}
                onChange={(e) => {
                  description.setText(e.target.value);
                  autoGrow(e.target);
                }}
                onFocus={description.onFocus}
                onBlur={() =>
                  description.onBlur((text) => {
                    const val = text.trim() || null;
                    if (val !== (task.description ?? null))
                      updateTask(task.id, { description: val });
                  })
                }
                placeholder="Add details"
                rows={1}
                className={cn("py-1.5 text-muted-foreground", quietField)}
              />
            </DetailRow>
          )}
          <LinkRows text={description.text} />

          {/* Hidden native picker: the browser supplies the date UI. Absolute, so it takes no
            gap in the column; the picker opens where it sits, by the date line. */}
          <input
            ref={dateRef}
            type="datetime-local"
            step="1800"
            value={task.dueDate ?? ""}
            tabIndex={-1}
            aria-hidden
            onChange={(e) => updateTask(task.id, { dueDate: e.target.value || null })}
            className="invisible absolute size-0"
          />

          <div className="flex flex-col empty:hidden">
            {task.dueDate ? (
              <DueDateRow
                dueDate={task.dueDate}
                canEdit={canEdit}
                onPick={() => dateRef.current?.showPicker()}
                onClear={() => updateTask(task.id, { dueDate: null })}
              />
            ) : (
              canEdit && (
                <AddRow icon={<CalendarDays />} onClick={() => dateRef.current?.showPicker()}>
                  Add a date
                </AddRow>
              )
            )}
            {isTopLevel ? (
              <SharingField task={task} sharing={sharing} />
            ) : (
              parent && <SubtaskSharing parent={parent} sharing={sharing} people={people} />
            )}
            <AssigneeField task={task} sharing={sharing} />
          </div>
        </div>

        {isTopLevel && (
          <Subtasks task={task} subtasks={subtasks} canAdd={canEdit} onToggle={handleToggle} />
        )}

        <Notes taskId={task.id} notes={notes} onlyYou={threadPeople.others.length > 0} />

        <Attachments
          taskId={task.id}
          canAttach={canEdit}
          grant={grants(held).find((grant) => grant.userId === userId)}
        />

        {isTopLevel ? (
          <Thread task={task} people={threadPeople} openAtEnd={at === "conversation"} />
        ) : (
          parent &&
          threadPeople.others.length > 0 && (
            <ParentThreadLink parent={parent} onOpen={() => onOpenTask(parent.id)} />
          )
        )}
      </div>
      {isTopLevel && <Composer task={task} people={threadPeople} />}
    </>
  );
};

/** The details' web addresses, which can't be followed from inside the field. */
const LinkRows = ({ text }: { text: string }) => {
  const links = linksIn(text);
  if (links.length === 0) return null;
  return (
    <DetailRow icon={<Link />} label="Links">
      {links.map((link) => (
        <ItemRow key={link.href}>
          <a
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            title={link.href}
            className={cn(lineButton, "min-w-0 flex-1 text-primary")}
          >
            <span dir="auto" className="truncate leading-7 touch:leading-8">
              {link.label}
            </span>
          </a>
        </ItemRow>
      ))}
    </DetailRow>
  );
};

const DueDateRow = ({
  dueDate,
  canEdit,
  onPick,
  onClear,
}: {
  dueDate: string;
  canEdit: boolean;
  onPick: () => void;
  onClear: () => void;
}) => {
  const label = formatDueDateTime(dueDate);
  return (
    <DetailRow icon={<CalendarDays />} content={canEdit ? "stack" : "line"}>
      {canEdit ? (
        <div className="flex items-center">
          <button
            type="button"
            onClick={onPick}
            aria-label={`Due date: ${label}`}
            className={cn(lineButton, "h-9 flex-1 text-date touch:h-11")}
          >
            {label}
          </button>
          <Button variant="subtle" size="sm" bleed="end" onClick={onClear}>
            Clear
          </Button>
        </div>
      ) : (
        <span className="text-date">{label}</span>
      )}
    </DetailRow>
  );
};

export default TaskDetail;

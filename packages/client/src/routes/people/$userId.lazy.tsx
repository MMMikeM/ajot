import { useEffect } from "react";
import { DragDropProvider } from "@dnd-kit/react";
import { createLazyFileRoute, Link, Outlet, useNavigate } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { CategorySidebar } from "~/components/category-nav/CategorySidebar";
import { AddTaskInput } from "~/components/task/add-input";
import { Button } from "~/components/ui/button";
import { listRowVariants } from "~/components/ui/list-row";
import { useOptimisticUserId } from "~/lib/auth/current-user";
import { addTask } from "~/lib/db/add-task";
import { useContacts, useTasks } from "~/lib/db/hooks";
import { useThreadSummaries, type ThreadSummary } from "~/lib/db/thread-summaries";
import { formatLastWritten } from "~/lib/dates";
import { useCategoriesById } from "~/lib/hooks/use-categories-by-id";
import { useIsDesk } from "~/lib/hooks/use-is-desk";
import { usePeople } from "~/lib/hooks/use-people";
import { othersOnThread } from "~/lib/people";
import type { Taggable, Task } from "~/lib/types";
import { cn } from "~/lib/utils";

export const Route = createLazyFileRoute("/people/$userId")({
  component: PersonPage,
});

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

type Conversation = { task: Task; thread: ThreadSummary };

/** Every task with a conversation this person is in, the one that moved last first. */
const useConversationsWith = (userId: string): Conversation[] => {
  const me = useOptimisticUserId();
  const threads = useThreadSummaries();
  const { data: tasks = [] } = useTasks();
  const lists = useCategoriesById();
  const people = usePeople();
  return tasks
    .flatMap((task) => {
      const thread = threads.get(task.id);
      if (!thread || task.parentId) return [];
      const others = othersOnThread(task, lists, people, me);
      return others.some((person) => person.id === userId) ? [{ task, thread }] : [];
    })
    .sort((a, b) => b.thread.last.createdAt.localeCompare(a.thread.last.createdAt));
};

function PersonPage() {
  const { userId } = Route.useParams();
  const navigate = useNavigate();
  const isDesk = useIsDesk();
  const me = useOptimisticUserId();
  const { data: contacts = [], isLoading } = useContacts();
  const contact = contacts.find((c) => c.contactUserId === userId)?.contactUser;
  const conversations = useConversationsWith(userId);

  // Removed, here or on another device
  useEffect(() => {
    if (!isLoading && !contact) void navigate({ to: "/people", replace: true });
  }, [isLoading, contact, navigate]);

  if (!contact) return null;
  const name = firstName(contact.name);

  const start = async (title: string, shareWith: Taggable[]) => {
    const taskId = await addTask(title, null, null, null, undefined, shareWith);
    void navigate({
      to: "/people/$userId/task/$taskId",
      params: { userId, taskId },
      search: { at: "conversation" },
    });
  };

  const said = ({ last }: ThreadSummary) => {
    if (last.userId === me) return `You: ${last.content}`;
    if (last.userId === userId) return last.content;
    return `${firstName(last.user.name)}: ${last.content}`;
  };

  return (
    <>
      {isDesk && (
        <DragDropProvider>
          <CategorySidebar reorderable={false} />
        </DragDropProvider>
      )}
      {/* On touch the page fills the screen: the conversations scroll and capture sits at the foot,
          as on a list */}
      <div className="flex flex-col gap-4 pt-1 touch:min-h-0 touch:flex-1">
        <div className="flex items-center gap-1">
          <Button
            variant="subtle"
            size="sm"
            icon
            onClick={() => navigate({ to: "/people" })}
            aria-label="Back to people"
            bleed="start"
          >
            <ChevronLeft className="size-5" />
          </Button>
          <h2 dir="auto" className="min-w-0 truncate font-display text-3xl text-foreground">
            {contact.name}
          </h2>
        </div>

        <div className="touch:order-2 touch:-mx-(--gutter) touch:shrink-0 touch:border-t touch:border-ghost touch:px-(--gutter) touch:pt-2 touch:pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] touch:focus-within:pb-3">
          <AddTaskInput
            key={userId}
            onAdd={(title, shareWith) => void start(title, shareWith)}
            contacts={contacts.map(({ contactUser }) => contactUser)}
            sharedFirst={[contact]}
            // The chip already names them, and the whole sentence is cut off on a phone
            placeholder="Start something…"
          />
        </div>

        <div className="touch:-mx-2 touch:min-h-0 touch:flex-1 touch:overflow-y-auto touch:px-2">
          {conversations.length === 0 ? (
            <p className="py-2 text-sm text-hint">
              Nothing to talk about with <span dir="auto">{name}</span> yet.
            </p>
          ) : (
            <ul aria-label={`Conversations with ${contact.name}`} className="-mx-2 flex flex-col">
              {conversations.map(({ task, thread }) => (
                <li key={task.id}>
                  <Link
                    to="/people/$userId/task/$taskId"
                    params={{ userId, taskId: task.id }}
                    search={{ at: "conversation" }}
                    className={cn(
                      listRowVariants(),
                      "items-start outline-none focus-visible:bg-muted touch:min-h-14 touch:py-2.5",
                    )}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span
                        dir="auto"
                        className="truncate text-sm font-medium text-foreground touch:text-base"
                      >
                        {task.title}
                      </span>
                      <span dir="auto" className="truncate text-sm text-muted-foreground">
                        {said(thread)}
                      </span>
                    </span>
                    <time
                      dateTime={thread.last.createdAt}
                      className="shrink-0 pt-0.5 text-xs text-hint tabular-nums"
                    >
                      {formatLastWritten(thread.last.createdAt)}
                    </time>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <Outlet />
    </>
  );
}

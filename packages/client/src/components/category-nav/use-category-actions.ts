import { useState } from "react";
import { usePeople } from "~/lib/hooks/use-people";
import { Toast } from "@base-ui/react/toast";
import { compareSortOrder } from "@newtab-todo/shared/sort-order";
import {
  useTasks,
  useCategories,
  addCategory,
  updateCategory,
  deleteCategory,
} from "~/lib/db/hooks";
import { onRefused } from "~/lib/db/offline";
import { useActiveCategoryId, setActiveCategoryId } from "~/lib/state/active-category";
import { useCurrentUserId, useOptimisticUserId } from "~/lib/auth/current-user";
import { categoriesById } from "~/lib/task-holders";
import { leaveList } from "~/lib/db/share-list";
import { pushUndoToast, quoted, tellRefused, type NamedTitle } from "~/lib/undo-toast";
import { countOpenTasksByCategory } from "~/lib/effective-category";
import type { CategoryTaskAction } from "~/lib/constants";
import type { Category } from "~/lib/types";
import type { PendingCategoryDelete } from "./DeleteCategoryDialog";

export const useCategoryActions = () => {
  const { data: rawCategories } = useCategories();
  const { data: allTasks } = useTasks();
  const activeCategoryId = useActiveCategoryId();
  const authUserId = useCurrentUserId();
  const currentUserId = useOptimisticUserId();
  const people = usePeople();
  const toastManager = Toast.useToastManager();
  const [pendingDelete, setPendingDelete] = useState<PendingCategoryDelete | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const categories = rawCategories
    ? [...rawCategories].sort((a, b) => compareSortOrder(a.sortOrder, b.sortOrder))
    : [];

  const openCounts = countOpenTasksByCategory(
    allTasks ?? [],
    currentUserId,
    categoriesById(categories),
  );
  const inboxCount = openCounts.get(null) ?? 0;

  const handleAdd = (name: string) => {
    const cat = addCategory({
      name,
      userId: currentUserId,
      color: null,
      sortOrder: null,
    });
    setActiveCategoryId(cat.id);
  };

  const handleRename = (id: string, name: string) => updateCategory(id, { name });

  const handleSetColor = (id: string, color: string | null) => updateCategory(id, { color });

  const openAnotherThan = (id: string) =>
    setActiveCategoryId(categories.find((c) => c.id !== id)?.id ?? null);

  const deleteAndMoveOn = (cat: Category, tasks: CategoryTaskAction, title: NamedTitle) => {
    const wasActive = cat.id === activeCategoryId;
    const { transaction, undo } = deleteCategory(cat.id, tasks);
    const undoToastId = pushUndoToast(title, () => {
      undo().catch((err) => console.error("[category] restore failed:", err));
      if (wasActive) setActiveCategoryId(cat.id);
    });
    onRefused(transaction, () => {
      toastManager.close(undoToastId);
      toastManager.add({ title: `Couldn't delete “${cat.name}”. Try again.` });
      if (wasActive) setActiveCategoryId(cat.id);
    });
    if (wasActive) openAnotherThan(cat.id);
  };

  const handleDelete = (id: string) => {
    const cat = categories.find((c) => c.id === id);
    if (!cat) return;

    const categoryTasks = (allTasks ?? []).filter((t) => t.categoryId === id);
    if (categoryTasks.length > 0) {
      setPendingDelete({ category: cat, tasks: categoryTasks });
      setConfirmingDelete(true);
      return;
    }

    deleteAndMoveOn(cat, "uncategorise", quoted(cat.name, " deleted"));
  };

  const confirmDelete = (tasks: CategoryTaskAction) => {
    setConfirmingDelete(false);
    if (!pendingDelete) return;
    const { category } = pendingDelete;
    deleteAndMoveOn(
      category,
      tasks,
      quoted(
        category.name,
        tasks === "delete" ? " and its tasks deleted" : " deleted, tasks in Inbox",
      ),
    );
  };

  const handleLeave = (categoryId: string) => {
    if (!authUserId) return;
    const name = categories.find((c) => c.id === categoryId)?.name;
    const wasActive = categoryId === activeCategoryId;
    onRefused(leaveList(categoryId), (err) => {
      tellRefused(name ? `Couldn't leave “${name}”.` : "Couldn't leave the list.")(err);
      if (wasActive) setActiveCategoryId(categoryId);
    });
    if (wasActive) openAnotherThan(categoryId);
  };

  return {
    categories,
    activeCategoryId,
    currentUserId,
    people,
    inboxCount,
    openCounts,
    handleAdd,
    handleRename,
    handleSetColor,
    handleDelete,
    handleLeave,
    deleteDialog: {
      request: pendingDelete,
      open: confirmingDelete,
      onOpenChange: setConfirmingDelete,
      onConfirm: confirmDelete,
      currentUserId,
    },
  };
};

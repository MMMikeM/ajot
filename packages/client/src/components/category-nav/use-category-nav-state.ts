import { useEffect, useEffectEvent, useRef, useState, type FocusEvent } from "react";
import { categoriesCollection } from "~/lib/db/collections";
import { useCategories } from "~/lib/db/hooks";
import { useTextEdit } from "~/lib/hooks/use-text-edit";
import { useNavContext } from "~/lib/state/nav-context";

export const useCategoryNavState = (onRename: (id: string, name: string) => void) => {
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [renameId, setRenameId] = useState("");
  const [sharingCategoryId, setSharingCategoryId] = useState<string | null>(null);
  const renameRef = useRef<HTMLInputElement>(null);
  const { data: lists = [] } = useCategories();
  const rename = useTextEdit({
    saved: lists.find((list) => list.id === renameId)?.name ?? "",
    save: (name) => onRename(renameId, name),
    isThere: () => categoriesCollection.has(renameId),
  });
  const renamingId = rename.editing ? renameId : null;

  useEffect(() => {
    if (renamingId) renameRef.current?.focus();
  }, [renamingId]);

  // The phone's lists close with the field still in use, and it gets no blur
  const { navOpen } = useNavContext();
  const finishRename = useEffectEvent(rename.finish);
  useEffect(() => {
    if (!navOpen) finishRename();
  }, [navOpen]);

  const submitRename = (blur?: FocusEvent<HTMLElement>) =>
    blur ? rename.onBlur(blur) : rename.finish();

  const startRename = (id: string, name: string) => {
    rename.finish();
    setRenameId(id);
    rename.start(name);
  };

  return {
    adding,
    setAdding,
    newName,
    setNewName,
    renamingId,
    renameValue: rename.text,
    setRenameValue: rename.setText,
    sharingCategoryId,
    setSharingCategoryId,
    submitRename,
    startRename,
    renameRef,
  };
};

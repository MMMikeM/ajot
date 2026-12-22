import { MAX_TEXT, MAX_TITLE, cutTo } from "@newtab-todo/shared/field-limits";
import type { SharedText } from "@newtab-todo/shared/share-target";
import { linksIn, withoutLinks } from "~/lib/links";
import type { KeptShare } from "~/lib/share-store";

// Apps that send only `text` end it with the address, when they send one
const ADDRESS_AT_END = /(?:^|\s)(https?:\/\/\S+)$/i;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const filesHeading = (files: { name: string }[]) =>
  files.length > 1 ? `${files.length} files` : (files[0]?.name ?? "");

const holdsAddress = (text: string, address: string) => {
  const href = linksIn(address)[0]?.href;
  return href ? linksIn(text).some((link) => link.href === href) : text.includes(address);
};

const isOnlyAddress = (text: string) => /^https?:\/\/\S+$/i.test(text);

/** The first line that says something besides its addresses, without them. */
const firstWords = (text: string) => {
  for (const line of text.split("\n")) {
    if (linksIn(line).length === 0) {
      if (line.trim()) return oneLine(line);
      continue;
    }
    const words = oneLine(withoutLinks(line)).replace(/ ([.,;:!?])/g, "$1");
    if (/[\p{L}\p{N}]/u.test(words)) return words;
  }
  return "";
};

/**
 * The task for something shared to Ajot: its title, else the text's first words, else a short form
 * of the address, else what files came. The rest of the text and every address go in the details,
 * the only place the task's sheet makes links from. Undefined when nothing came.
 */
export const taskFromShare = ({
  title = "",
  text = "",
  url = "",
  files = [],
}: SharedText & { files?: { name: string }[] }) => {
  const body = text.trim();
  const name = oneLine(title);
  const addressAtEnd = body.match(ADDRESS_AT_END)?.[1] ?? "";
  const link = url.trim() || addressAtEnd || (isOnlyAddress(name) ? name : "");
  const endsWithLink = addressAtEnd !== "" && holdsAddress(addressAtEnd, link);
  const rest = endsWithLink ? body.slice(0, -addressAtEnd.length).trim() : body;
  const nameIsLink = isOnlyAddress(name) && holdsAddress(link, name);
  const heading =
    (nameIsLink ? "" : name) ||
    firstWords(rest) ||
    linksIn(`${link}\n${rest}`)[0]?.label ||
    link ||
    filesHeading(files);
  if (!heading) return undefined;
  const details = [
    oneLine(rest) === heading ? "" : rest,
    link === heading || (link && holdsAddress(rest, link)) ? "" : link,
  ]
    .filter(Boolean)
    .join("\n\n");
  return {
    title: cutTo(heading, MAX_TITLE),
    description: details ? cutTo(details, MAX_TEXT) : null,
  };
};

/** The share a page's address opens, if it's the share page; an extension's routes are in its hash. */
export const shareIdIn = (
  address: { pathname: string; search: string; hash: string },
  hashRouted: boolean,
) => {
  const [pathname, query = ""] = hashRouted
    ? address.hash.slice(1).split("?", 2)
    : [address.pathname, address.search.slice(1)];
  return pathname === "/share" ? new URLSearchParams(query).get("id") : null;
};

/**
 * The task for a kept share. The menu's are already the task it made, title and details, and read
 * as a share, a link's address would be dropped from details that repeat its title.
 */
export const taskOfKept = (kept: KeptShare, files: { name: string }[]) => {
  if (!kept.to) return taskFromShare({ ...kept, files });
  if (!kept.title) return undefined;
  return {
    title: cutTo(kept.title, MAX_TITLE),
    description: kept.text ? cutTo(kept.text, MAX_TEXT) : null,
  };
};

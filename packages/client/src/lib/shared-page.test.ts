import { expect, test } from "vite-plus/test";
import { shareIdIn, taskFromShare } from "~/lib/shared-page";

test("Chrome sharing a page: its title, and the address it puts in the text", () => {
  expect(
    taskFromShare({ title: "Local-first software", text: "https://inkandswitch.com/lf/" }),
  ).toEqual({ title: "Local-first software", description: "https://inkandswitch.com/lf/" });
});

test("shared text with its address after it: the text leads, both are kept", () => {
  expect(
    taskFromShare({ text: "Check the luggage allowance\nbefore booking https://a.test/fares" }),
  ).toEqual({
    title: "Check the luggage allowance",
    description: "Check the luggage allowance\nbefore booking\n\nhttps://a.test/fares",
  });
});

test("only an address: a short form is the title, and the details keep it to open", () => {
  const task = { title: "a.test/x", description: "https://a.test/x" };
  expect(taskFromShare({ text: "https://a.test/x" })).toEqual(task);
  expect(taskFromShare({ url: "https://a.test/x" })).toEqual(task);
  expect(taskFromShare({ title: "https://a.test/x", text: "https://a.test/x" })).toEqual(task);
});

test.each([
  ["Look https://a.test/x via @App", "Look via @App"],
  ["Look (https://a.test/x).", "Look."],
  ["https://a.test/x\nLook at this", "Look at this"],
])("an address before the end, %j: the title leaves it out, the details keep it", (text, title) => {
  expect(taskFromShare({ text })).toEqual({ title, description: text });
  expect(taskFromShare({ text, url: "https://a.test/x" })).toEqual({ title, description: text });
});

test("an address that starts another one leaves the other whole", () => {
  expect(
    taskFromShare({ title: "Fares", text: "See https://a.test/xy and https://a.test/x" }),
  ).toEqual({ title: "Fares", description: "See https://a.test/xy and\n\nhttps://a.test/x" });
});

test("the share page's own share, in the PWA's path and in an extension's hash", () => {
  expect(shareIdIn(new URL("https://ajot.test/share?id=a1"), false)).toBe("a1");
  expect(shareIdIn(new URL("chrome-extension://x/index.html#/share?id=a1"), true)).toBe("a1");
  expect(shareIdIn(new URL("https://ajot.test/?id=a1"), false)).toBeNull();
});

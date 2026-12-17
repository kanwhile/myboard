import { expect, test } from "bun:test";
import { latestOnly } from "../public/format.ts";

/**
 * Pure helpers of the page (public/format.ts). The page refetches on every
 * pushed change, so loads overlap; only the newest one may land.
 */

test("a response that arrives after a newer request started is stale", () => {
  const begin = latestOnly();

  const first = begin();
  const second = begin();

  expect(first()).toBe(false);
  expect(second()).toBe(true);
});

test("each guard counts its own requests", () => {
  const inbox = latestOnly();
  const queue = latestOnly();

  const fromInbox = inbox();
  queue();

  expect(fromInbox()).toBe(true);
});

import { expect, it } from "vitest";
import { supportLinks } from "../src/support-links";

it("opens an editable issue with only static questions and no attached diagnostics", () => {
  const draft = new URL(supportLinks.feedback);
  expect(draft.origin + draft.pathname).toBe("https://github.com/DevaanshMann/StackReel/issues/new");
  expect([...draft.searchParams]).toEqual([
    ["body", "What were you trying to do?\n\nWhat happened? What did you expect?\n\nHow can we reproduce it?"],
  ]);
  expect(draft.hash).toBe("");
});

it("links directly to the public privacy policy without tracking parameters", () => {
  expect(supportLinks.privacy).toBe("https://github.com/DevaanshMann/StackReel/blob/main/docs/privacy.md");
});

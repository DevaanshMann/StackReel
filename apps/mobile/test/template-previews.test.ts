import { expect, it } from "vitest";
import { mobileTemplates } from "../src/template-editor";
import { templatePosters, templatePreviews } from "../src/template-previews";

it.each(mobileTemplates)("bundles the matching gallery movie and poster for $name", ({ id }) => {
  // Vite resolves the same static import to a URL that Metro resolves to a native asset ID.
  expect(templatePosters[id]).toEqual(expect.stringContaining(`/assets/previews/${id}.jpg`));
  expect(templatePreviews[id]).toEqual(expect.stringContaining(`/assets/previews/${id}.mp4`));
});

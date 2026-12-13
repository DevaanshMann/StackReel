import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { checkSourceMap, collectNotices } from "../scripts/generate-notices.mjs";
import notices from "../src/notices.json";

it("ships the current locked package versions with their complete notices and deduplicates identical text", () => {
  expect(notices).toEqual(collectNotices());
  expect(new Set(notices.map(({ text }) => text)).size).toBe(notices.length);
  const mobile = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  for (const name of Object.keys(mobile.dependencies).filter((key) => !key.startsWith("@stackreel/"))) {
    const pkg = JSON.parse(readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), "utf8"));
    expect(notices.some(({ title }) => title.split(", ").includes(`${name}@${pkg.version}`))).toBe(true);
  }
  const react = notices.find(({ title }) => title.split(", ").some((part) => part.startsWith("react@")));
  expect(react.text).toContain("Copyright (c) Meta Platforms");
  expect(react.text).toContain("Permission is hereby granted");
  const slider = notices.find(({ title }) => title.includes("@react-native-community/slider@"));
  expect(slider.text).toContain("Copyright (c) 2019 react-native-community");
});

it("includes the shipped font terms, soundtrack dedication, and the native video renderer", () => {
  for (const family of ["Inter", "Playfair Display", "Space Mono"]) {
    const item = notices.find(({ title }) => title.startsWith(family + " "));
    expect(item.text).toContain("SIL OPEN FONT LICENSE Version 1.1");
  }
  expect(notices.find(({ title }) => title.startsWith("Roboto Medium ")).text).toContain("Copyright 2011 Google Inc.");
  expect(notices.find(({ title }) => title.includes("Daybreak")).text).toContain("CC0 1.0 Universal");
  const media3 = notices.find(({ title }) => title.startsWith("AndroidX Media3 "));
  expect(media3.text).toContain("END OF TERMS AND CONDITIONS");
});

it("checks sourced scoped and unscoped packages, including exact pnpm versions and indexed source maps", () => {
  const example = [{ title: "@example/fonts@1.3.2, soundtrack@2.0.1", text: "notice" }];
  const map = {
    sections: [
      { map: { sources: ["/node_modules/.pnpm/@example+fonts@1.3.2_peer@3/node_modules/@example/fonts/font.js"] } },
      {
        map: {
          sources: [
            "node_modules/soundtrack/index.js",
            "/apps/mobile/index.ts",
            "/node_modules/@stackreel/ui/index.js",
          ],
        },
      },
    ],
  };
  expect(() => checkSourceMap(map, example)).not.toThrow();
  expect(() => checkSourceMap({ sources: ["node_modules/new-module/index.js"] }, example)).toThrow("new-module");
  expect(() =>
    checkSourceMap({ sources: ["/node_modules/.pnpm/soundtrack@1.9.0/node_modules/soundtrack/index.js"] }, example),
  ).toThrow("soundtrack@1.9.0");
});

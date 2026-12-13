import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const mobile = dirname(scriptDir);
const root = resolve(mobile, "../..");
const fonts = join(root, "modules/stackreel-engine/ios/Sources/StackReelComposition/Resources/Fonts");
const output = join(mobile, "src/notices.json");

// These transitive modules occur in the production Metro source map. Direct mobile dependencies
// and Expo native modules are included automatically. Use --check-map on a new native build to
// detect additions, including modules that Metro injects independently of app imports.
const runtimePackages = new Set([
  "@babel/runtime",
  "@expo/cli",
  "@react-native/asset-utils",
  "@react-native/js-polyfills",
  "@react-native/normalize-colors",
  "@react-native/virtualized-lists",
  "@ungap/structured-clone",
  "base64-js",
  "flow-enums-runtime",
  "immer",
  "invariant",
  "memoize-one",
  "nullthrows",
  "promise",
  "regenerator-runtime",
  "scheduler",
  "stacktrace-parser",
  "whatwg-fetch",
  "whatwg-url-minimum",
  "zod",
]);

const read = (file) => readFileSync(file, "utf8").replace(/\r\n?/g, "\n").trim();
const manifest = (dir) => JSON.parse(read(join(dir, "package.json")));
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function dependencyDir(parent, name) {
  // pnpm links workspace packages and installed packages' dependencies at different depths.
  for (let dir = parent; ; dir = dirname(dir)) {
    const dependency = join(dir, "node_modules", name);
    if (existsSync(join(dependency, "package.json"))) return realpathSync(dependency);
    if (dir === root || dirname(dir) === dir) throw new Error(`Install the locked dependency ${name} for ${parent}`);
  }
}

function licenseFor(dir, pkg) {
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((file) => file.isFile() && /^(?:licen[cs]es?|copying|notices?|copyright)(?:$|[.-])/i.test(file.name))
    .map((file) => file.name)
    .sort();
  if (files.length) return files.map((file) => read(join(dir, file))).join("\n\n");

  // These subpackages publish the parent react-native repository's MIT license by reference.
  if (
    pkg.name.startsWith("@react-native/") &&
    pkg.license === "MIT" &&
    /github\.com\/(?:facebook|react)\/react-native/.test(pkg.repository?.url ?? "")
  ) {
    return read(join(dependencyDir(mobile, "react-native"), "LICENSE"));
  }
  // https://github.com/callstack/react-native-slider/blob/v5.2.1/LICENSE.md is omitted from the npm tarball.
  if (pkg.name === "@react-native-community/slider" && pkg.version === "5.2.1") {
    return read(join(scriptDir, "licenses/react-native-slider-5.2.1.txt"));
  }
  throw new Error(`Missing upstream license for ${pkg.name}@${pkg.version}`);
}

export function collectNotices() {
  const groups = new Map();
  function add(title, text) {
    if (!groups.has(text)) groups.set(text, new Set());
    groups.get(text).add(title);
  }
  const direct = new Set(Object.keys(manifest(mobile).dependencies));
  const pending = [mobile];
  const seen = new Set();
  while (pending.length) {
    const dir = pending.pop();
    if (seen.has(dir)) continue;
    seen.add(dir);
    const pkg = manifest(dir);
    if (
      !pkg.name.startsWith("@stackreel/") &&
      (direct.has(pkg.name) || runtimePackages.has(pkg.name) || existsSync(join(dir, "expo-module.config.json")))
    ) {
      add(`${pkg.name}@${pkg.version}`, licenseFor(dir, pkg));
    }
    for (const name of Object.keys(pkg.dependencies ?? {})) pending.push(dependencyDir(dir, name));
  }

  const { expo } = JSON.parse(read(join(mobile, "app.json")));
  add(`${expo.name} ${expo.version}`, read(join(root, "LICENSE")));

  for (const [title, file] of [
    ["Inter 4.1", "Inter-OFL.txt"],
    ["Playfair Display 1.203", "PlayfairDisplay-OFL.txt"],
    ["Space Mono 1.003", "SpaceMono-OFL.txt"],
  ])
    add(title, read(join(fonts, file)));

  add(
    "Daybreak (CC0 1.0)",
    read(join(mobile, "assets/music/README.md"))
      .replace(/^# Daybreak\s+/, "")
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)"),
  );
  const gradle = read(join(root, "modules/stackreel-engine/android/build.gradle"));
  const version = gradle.match(/def media3Version = '([^']+)'/)?.[1];
  if (!version) throw new Error("Cannot identify the AndroidX Media3 release");
  // https://github.com/androidx/media/blob/1.10.1/LICENSE
  const apache = read(join(scriptDir, "licenses/Apache-2.0.txt"));
  add(`AndroidX Media3 ${version}`, apache);
  // The Android release also packages Roboto Medium (version and copyright from its TTF name table).
  // https://github.com/googlefonts/roboto-2/blob/main/LICENSE
  add("Roboto Medium 2.137", `Copyright 2011 Google Inc. All Rights Reserved.\n\n${apache}`);

  return Array.from(groups, ([text, titles]) => ({ title: [...titles].sort(compare).join(", "), text })).sort((a, b) =>
    compare(a.title, b.title),
  );
}

export function checkSourceMap(map, notices) {
  const titles = notices.flatMap(({ title }) => title.split(", "));
  for (const source of map.sources ?? []) {
    const path = "/" + source.replaceAll("\\", "/");
    const marker = "/node_modules/";
    const index = path.lastIndexOf(marker);
    if (index === -1) continue;
    const name = path.slice(index + marker.length).match(/^((?:@[^/]+\/)?[^/]+)/)?.[1];
    if (!name || name.startsWith("@stackreel/")) continue;
    // pnpm encodes a dependency's version in its store directory. Hoisted Metro
    // paths can omit the version, in which case only the package name is known.
    const store = path.slice(0, index).split("/").at(-1);
    const prefix = name.replace("/", "+") + "@";
    const version = store.startsWith(prefix) ? store.slice(prefix.length).split(/[_()]/)[0] : undefined;
    const matches = version
      ? titles.includes(name + "@" + version)
      : titles.some((title) => title.startsWith(name + "@"));
    if (!matches) throw new Error(`Unlisted bundled package: ${name}${version ? "@" + version : ""}`);
  }
  for (const section of map.sections ?? []) checkSourceMap(section.map, notices);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const flags = process.argv.slice(2);
  const notices = collectNotices();
  const json = JSON.stringify(notices, null, 2) + "\n";
  if (flags[0] === "--check-map" && flags.length === 2) {
    checkSourceMap(JSON.parse(read(resolve(flags[1]))), notices);
  } else if (flags.length === 1 && flags[0] === "--check") {
    if (readFileSync(output, "utf8") !== json) throw new Error("Regenerate apps/mobile/src/notices.json");
  } else if (flags.length === 0) {
    writeFileSync(output, json);
  } else {
    throw new Error("Use generate-notices.mjs [--check | --check-map <Metro source map>]");
  }
}

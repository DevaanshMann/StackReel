import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { expect, it } from "vitest";

it("allows legacy gallery saves and keeps Android video imports on the system picker", () => {
  const cli = createRequire(import.meta.url).resolve("expo/bin/cli");
  const config = execFileSync(process.execPath, [cli, "config", "--type", "introspect", "--json"], {
    cwd: new URL("../", import.meta.url),
    encoding: "utf8",
    env: { ...process.env, EXPO_OFFLINE: "1", EXPO_NO_TELEMETRY: "1" },
  });
  const { manifest } = JSON.parse(config)._internal.modResults.android.manifest;
  const permissions = manifest["uses-permission"].map((entry) => entry.$);
  const storage = permissions.filter((entry) => /_EXTERNAL_STORAGE$|\.READ_MEDIA_/.test(entry["android:name"]));

  expect(storage.filter((entry) => entry["tools:node"] !== "remove")).toEqual([
    {
      "android:name": "android.permission.WRITE_EXTERNAL_STORAGE",
      "android:maxSdkVersion": "29",
      "tools:node": "replace",
    },
  ]);
  for (const name of [
    "android.permission.READ_EXTERNAL_STORAGE",
    "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
  ]) {
    expect(storage).toContainEqual({ "android:name": name, "tools:node": "remove" });
  }
  expect(manifest.application[0].$["android:requestLegacyExternalStorage"]).toBe("true");
});

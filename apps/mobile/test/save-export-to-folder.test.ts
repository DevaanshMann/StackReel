import { beforeEach, expect, it, vi } from "vitest";
import { saveExportToDirectory } from "@stackreel/engine";
import { Directory } from "expo-file-system";
import { saveExportToFolder } from "../src/save-export-to-folder";

vi.mock("@stackreel/engine", () => ({ saveExportToDirectory: vi.fn() }));
vi.mock("expo-file-system", () => ({ Directory: { pickDirectoryAsync: vi.fn() } }));

const folder = { uri: "content://provider/tree/selected-folder" } as Directory;
const cached = "file:///cache/export-1.mp4";
const save = () => saveExportToFolder(cached, "Balcony / terrace.mp4", () => true);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(Directory.pickDirectoryAsync).mockResolvedValue(folder);
});

it("saves the cached export to the user-selected tree with a valid filename", async () => {
  await expect(save()).resolves.toBe(true);
  expect(saveExportToDirectory).toHaveBeenCalledWith(cached, folder.uri, "Balcony - terrace");
});

it("leaves the folder untouched if the picker is cancelled or the draft closes", async () => {
  vi.mocked(Directory.pickDirectoryAsync).mockRejectedValueOnce({ code: "ERR_PICKER_CANCELLED" });
  await expect(save()).resolves.toBe(false);
  await expect(saveExportToFolder(cached, "Balcony", () => false)).resolves.toBe(false);
  expect(saveExportToDirectory).not.toHaveBeenCalled();
});

it("passes document-provider failures back to the export sheet", async () => {
  vi.mocked(saveExportToDirectory).mockRejectedValueOnce(new Error("No space left"));
  await expect(save()).rejects.toThrow("No space left");
});

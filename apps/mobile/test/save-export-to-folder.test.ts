import { beforeEach, expect, it, vi } from "vitest";
import { saveExportToFolder } from "../src/save-export-to-folder";

const files = vi.hoisted(() => ({
  pick: vi.fn(),
  create: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  closeSource: vi.fn(),
  closeDestination: vi.fn(),
  deleteDestination: vi.fn(),
}));

vi.mock("expo-file-system", () => ({
  Directory: { pickDirectoryAsync: files.pick },
  FileMode: { ReadOnly: "r", WriteOnly: "w" },
  File: class {
    open() {
      return { readBytes: files.read, close: files.closeSource };
    }
  },
}));

const save = () => saveExportToFolder("file:///cache/export-1.mp4", "Balcony / terrace.mp4", () => true);

beforeEach(() => {
  vi.resetAllMocks();
  files.pick.mockResolvedValue({ createFile: files.create });
  files.create.mockReturnValue({
    open: () => ({ writeBytes: files.write, close: files.closeDestination }),
    delete: files.deleteDestination,
  });
});

it("writes the MP4 in chunks to a new document in the chosen folder", async () => {
  const first = Uint8Array.of(1, 2);
  const second = Uint8Array.of(3);
  files.read.mockResolvedValueOnce(first).mockResolvedValueOnce(second).mockResolvedValueOnce(new Uint8Array());
  await expect(save()).resolves.toBe(true);
  expect(files.create).toHaveBeenCalledWith("Balcony - terrace.mp4", "video/mp4");
  expect(files.write.mock.calls).toEqual([[first], [second]]);
  expect(files.closeDestination).toHaveBeenCalledOnce();
  expect(files.closeSource).toHaveBeenCalledOnce();
});

it("leaves the folder untouched when the system picker is cancelled or the draft closes", async () => {
  files.pick.mockRejectedValueOnce({ code: "ERR_PICKER_CANCELLED" });
  await expect(save()).resolves.toBe(false);
  await expect(saveExportToFolder("file:///cache/export-1.mp4", "Balcony", () => false)).resolves.toBe(false);
  expect(files.create).not.toHaveBeenCalled();
});

it("closes both files and removes the new partial document when the provider fails", async () => {
  files.read.mockResolvedValueOnce(Uint8Array.of(1));
  files.write.mockRejectedValueOnce(new Error("No space left"));
  await expect(save()).rejects.toThrow("No space left");
  expect(files.closeSource).toHaveBeenCalledOnce();
  expect(files.closeDestination).toHaveBeenCalledOnce();
  expect(files.deleteDestination).toHaveBeenCalledOnce();
});

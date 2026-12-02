import { Directory, File, FileMode } from "expo-file-system";

export async function saveExportToFolder(uri: string, title: string, isCurrent: () => boolean): Promise<boolean> {
  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync();
  } catch (cause) {
    if (typeof cause === "object" && cause !== null && "code" in cause && cause.code === "ERR_PICKER_CANCELLED") {
      return false;
    }
    throw cause;
  }
  if (!isCurrent()) return false;

  const name =
    title
      .replace(/\p{Cc}|[/\\:*?"<>|]/gu, "-")
      .replace(/\.mp4$/i, "")
      .trim()
      .slice(0, 50) || "StackReel";
  const source = new File(uri).open(FileMode.ReadOnly);
  let destination: File | undefined;
  try {
    // The document provider allocates a new file, including when the same reel is saved again.
    destination = folder.createFile(`${name}.mp4`, "video/mp4");
    const writer = destination.open(FileMode.WriteOnly);
    try {
      const chunkSize = 1024 * 1024;
      for (;;) {
        const chunk = await source.readBytes(chunkSize);
        if (chunk.length === 0) break;
        await writer.writeBytes(chunk);
      }
    } finally {
      writer.close();
    }
  } catch (cause) {
    try {
      destination?.delete();
    } catch {
      // The document provider may have become unavailable during the write.
    }
    throw cause;
  } finally {
    source.close();
  }
  return true;
}

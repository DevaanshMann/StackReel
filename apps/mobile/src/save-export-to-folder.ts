import { saveExportToDirectory } from "@stackreel/engine";
import { Directory } from "expo-file-system";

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
  await saveExportToDirectory(uri, folder.uri, name);
  return true;
}

package com.stackreel.engine

import java.io.File
import java.io.IOException
import java.util.UUID

/** Only finished movies leave the staging directory, which lives on the same volume. */
internal class ExportFiles(private val directory: File) {
  private val pending = File(directory, "in-progress")
  private val name = "${UUID.randomUUID()}.mp4"
  val workingFile = File(pending, name)

  init {
    recover(directory)
    if (!pending.isDirectory && !pending.mkdirs()) throw IOException("Cannot create the export directory.")
  }

  fun publish(completedName: String = name): File {
    val movie = File(directory, completedName)
    if (workingFile.length() == 0L || !workingFile.renameTo(movie)) {
      throw IOException("Could not finish saving the MP4.")
    }
    return movie
  }

  companion object {
    private val initialized = mutableSetOf<File>()

    // All module instances in the app process share this guard. A bridge reload must
    // never sweep another active encode. A new process can discard interrupted work.
    @Synchronized fun recover(directory: File) {
      if (initialized.add(directory)) {
        File(directory, "in-progress").listFiles()?.filter { it.isFile && it.extension == "mp4" }?.forEach { it.delete() }
        if (directory.name == "StackReelPlayback") {
          // Pre-staging builds used this prefix while encoding a playback movie.
          directory.listFiles()?.filter { it.name.startsWith("preview-") && it.extension == "mp4" }?.forEach { it.delete() }
        }
      }
    }
  }
}

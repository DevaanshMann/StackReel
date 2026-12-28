package com.stackreel.engine

import androidx.media3.container.Mp4Box
import java.io.File
import java.io.RandomAccessFile

// A fast-start movie can report its full duration from moov even when the download
// ended inside mdat. Walk top-level headers only, without reading the media payload.
internal fun checkMp4MediaData(file: File) {
  RandomAccessFile(file, "r").use { input ->
    val end = input.length()
    var offset = 0L
    var movie = false
    while (end - offset >= Mp4Box.HEADER_SIZE) {
      if (Thread.currentThread().isInterrupted) throw InterruptedException("Checking the file was cancelled.")
      input.seek(offset)
      val remaining = end - offset
      val size = input.readInt().toLong() and 0xffffffffL
      val type = input.readInt()
      if (size == 0L) return // Extends to EOF, so there is no declared length to compare.
      val header = if (size == 1L) Mp4Box.LONG_HEADER_SIZE else Mp4Box.HEADER_SIZE
      val length = when {
        remaining < header -> -1L
        size == 1L -> input.readLong()
        else -> size
      }
      // Never infer a movie just from "mdat" in arbitrary audio or transport stream bytes.
      if (length < header || length > remaining) {
        require(!movie || type != Mp4Box.TYPE_mdat) { "This file is incomplete. Download a full copy and try again." }
        return
      }
      if (type == Mp4Box.TYPE_ftyp || type == Mp4Box.TYPE_moov || type == Mp4Box.TYPE_moof) movie = true
      offset += length
    }
  }
}

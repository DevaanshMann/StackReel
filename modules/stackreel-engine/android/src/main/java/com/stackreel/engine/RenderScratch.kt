package com.stackreel.engine

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Log
import java.io.Closeable
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.io.RandomAccessFile
import java.nio.channels.Channels

/** Lossless pictures belonging to one encoder. Unlink before writing the first byte:
 * closing the last descriptor, including on process death, reclaims the whole file. */
internal class RenderScratch(private val directory: File) : Closeable {
  private var file: RandomAccessFile? = null
  private var closed = false
  var bytes = 0L
    private set

  @Synchronized private fun handle(): RandomAccessFile {
    check(!closed) { "This render has ended." }
    file?.let { return it }
    val temporary = File.createTempFile("reel-dissolve-", ".scratch", directory)
    try {
      val opened = RandomAccessFile(temporary, "rw")
      if (!temporary.delete()) {
        opened.close()
        error("Could not make the dissolve scratch file private.")
      }
      file = opened
      return opened
    } finally {
      if (temporary.exists()) temporary.delete()
    }
  }

  fun append(bitmap: Bitmap): Long {
    val target = handle()
    val start = bytes
    target.seek(start)
    target.writeInt(0)
    bitmap.writeRenderPng(Channels.newOutputStream(target.channel))
    val end = target.filePointer
    target.seek(start)
    target.writeInt((end - start - 4).toInt())
    bytes = end
    return start
  }

  fun read(offset: Long): Bitmap {
    val input = handle()
    input.seek(offset)
    val data = ByteArray(input.readInt())
    input.readFully(data)
    return requireNotNull(BitmapFactory.decodeByteArray(data, 0, data.size))
  }

  @Synchronized override fun close() {
    closed = true
    try {
      file?.close()
    } catch (error: IOException) {
      Log.w("StackReel", "Could not close the render scratch file", error)
    } finally {
      file = null
    }
  }
}

// Bitmap.compress can swallow the stream's IOException and return false. Preserve
// the first failed write so the editor can explain how to recover.
internal fun Bitmap.writeRenderPng(output: OutputStream) {
  var failure: IOException? = null
  val stream = object : OutputStream() {
    override fun write(value: Int) = write(byteArrayOf(value.toByte()), 0, 1)
    override fun write(buffer: ByteArray, offset: Int, length: Int) {
      if (failure != null) return
      try { output.write(buffer, offset, length) }
      catch (error: IOException) { failure = error }
    }
  }
  val saved = compress(Bitmap.CompressFormat.PNG, 100, stream)
  failure?.let { throw it }
  if (!saved) throw IOException("Could not save a temporary video frame.")
}

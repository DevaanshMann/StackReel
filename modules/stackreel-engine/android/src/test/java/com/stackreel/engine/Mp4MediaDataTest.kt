package com.stackreel.engine

import java.io.DataOutputStream
import java.io.File
import java.io.RandomAccessFile
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class Mp4MediaDataTest {
  @get:Rule val directory = TemporaryFolder()

  private fun movie(boxes: DataOutputStream.() -> Unit): File = directory.newFile().also { file ->
    DataOutputStream(file.outputStream()).use {
      it.writeInt(16)
      it.writeBytes("ftypisom")
      it.writeInt(0)
      it.boxes()
    }
  }

  @Test fun readsBoxBoundariesAndSkipsPayloads() {
    val file = movie {
      writeInt(16)
      writeBytes("free")
      writeInt(300)
      writeBytes("mdat")
      writeInt(1)
      writeBytes("mdat")
      writeLong(18)
      writeShort(42)
      writeInt(0)
      writeBytes("mdat")
      writeInt(-1)
      writeBytes("mdat")
    }
    checkMp4MediaData(file)
  }

  @Test fun aLaterFragmentMustAlsoFit() {
    val file = movie {
      writeInt(12)
      writeBytes("mdat")
      writeInt(0)
      writeInt(9)
      writeBytes("mdat")
    }
    assertThrows(IllegalArgumentException::class.java) { checkMp4MediaData(file) }
  }

  @Test fun incompleteAndOversizedExtendedLengthsAreRejectedWithoutOverflow() {
    for (length in listOf(null, 15L, 17L, Long.MAX_VALUE, -1L)) {
      val file = movie {
        writeInt(1)
        writeBytes("mdat")
        if (length != null) writeLong(length)
      }
      assertThrows(IllegalArgumentException::class.java) { checkMp4MediaData(file) }
    }
  }

  @Test fun unsignedSizesCanSkipPastTwoGiB() {
    val file = movie {
      writeInt(Int.MIN_VALUE)
      writeBytes("mdat")
    }
    val end = 16L + (1L shl 31)
    RandomAccessFile(file, "rw").use { it.setLength(end) }
    checkMp4MediaData(file)
    RandomAccessFile(file, "rw").use { it.setLength(end - 1) }
    assertThrows(IllegalArgumentException::class.java) { checkMp4MediaData(file) }
  }

  @Test fun aDifferentContainerDoesNotUseMp4LengthRules() {
    val transport = directory.newFile()
    // A transport stream null packet can have arbitrary payload, including a box name.
    transport.writeBytes(byteArrayOf(0x47, 0x1f, -1, 0x10) + "mdat".toByteArray() + ByteArray(180))
    checkMp4MediaData(transport)
  }
}

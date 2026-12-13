package com.stackreel.engine

import android.util.Log
import androidx.media3.common.C
import androidx.media3.extractor.DefaultExtractorInput
import androidx.media3.extractor.DiscardingTrackOutput
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.PositionHolder
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.TrackOutput
import androidx.media3.extractor.mp4.Mp4Extractor
import androidx.media3.extractor.text.SubtitleParser
import java.io.File
import java.io.IOException
import java.io.InterruptedIOException
import java.io.RandomAccessFile
import java.util.concurrent.CancellationException

// Some Android extractors report the sum of compressed samples even when the final
// picture is presented for longer. Read the video track clock used by the compositor.
internal fun mp4VideoDurationUs(file: File): Long? {
  val extractor = Mp4Extractor(SubtitleParser.Factory.UNSUPPORTED, Mp4Extractor.FLAG_OMIT_TRACK_SAMPLE_TABLE)
  try {
    RandomAccessFile(file, "r").use { source ->
      fun input() = DefaultExtractorInput(source::read, source.filePointer, source.length())
      var stream = input()
      if (!extractor.sniff(stream)) return null
      stream.resetPeekPosition()
      var complete = false
      var videos = 0
      var duration: Long? = null
      extractor.init(object : ExtractorOutput {
        override fun track(id: Int, type: Int): TrackOutput {
          if (type != C.TRACK_TYPE_VIDEO) return DiscardingTrackOutput()
          videos++
          return object : TrackOutput by DiscardingTrackOutput() {
            override fun durationUs(durationUs: Long) { duration = durationUs }
          }
        }
        override fun endTracks() { complete = true }
        // The movie clock can include a longer soundtrack.
        override fun seekMap(seekMap: SeekMap) = Unit
      })
      val seek = PositionHolder()
      while (!complete) {
        when (extractor.read(stream, seek)) {
          Extractor.RESULT_END_OF_INPUT -> break
          Extractor.RESULT_SEEK -> {
            source.seek(seek.position)
            stream = input()
          }
        }
      }
      // Keep the platform's selection if multiple video tracks make the match ambiguous.
      return duration?.takeIf { videos == 1 && it > 0 }
    }
  } catch (error: Exception) {
    // The platform may accept edits that Media3 cannot parse, such as a zero-rate dwell.
    if (error is InterruptedIOException || error is CancellationException ||
      (error !is IOException && error !is RuntimeException)) throw error
    Log.w("StackReel", "Using platform video duration after ${error.javaClass.simpleName}")
    return null
  } finally {
    extractor.release()
  }
}

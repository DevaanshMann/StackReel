package com.stackreel.engine

import android.graphics.Bitmap
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.roundToInt

internal class IncompleteMediaException :
  IllegalArgumentException("This file is incomplete. Download a full copy and try again.")

internal object LocalMedia {
  fun file(value: String): File {
    val uri = Uri.parse(value)
    require(uri.scheme == "file" && uri.authority.isNullOrEmpty() && uri.query == null && uri.fragment == null) {
      "Choose a local media file."
    }
    val file = File(requireNotNull(uri.path))
    require(file.isAbsolute && file.isFile && file.canRead()) { "The media file is missing." }
    return file
  }

  inline fun <T> frames(file: File, block: (MediaMetadataRetriever) -> T): T {
    val retriever = MediaMetadataRetriever()
    return try {
      retriever.setDataSource(file.path)
      block(retriever)
    } finally {
      retriever.release()
    }
  }

  fun probe(file: File, video: Boolean): Map<String, Double> =
    probeIfPresent(file, video) ?: error("This file has no ${if (video) "video" else "audio"} track.")

  // Missing embedded audio is normal. A damaged or unreadable track must still stop export.
  fun probeIfPresent(file: File, video: Boolean, includeChannels: Boolean = false): Map<String, Double>? {
    val extractor = MediaExtractor()
    try {
      extractor.setDataSource(file.path)
      val prefix = if (video) "video/" else "audio/"
      val tracks = (0 until extractor.trackCount).filter {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith(prefix) == true
      }
      val track = tracks.firstOrNull() ?: return null
      checkMp4MediaData(file)
      val format = extractor.getTrackFormat(track)
      extractor.selectTrack(track)
      // A metadata-only file may end before even the first media data header.
      if (extractor.sampleTrackIndex != track) throw IncompleteMediaException()
      val start = extractor.sampleTime.coerceAtLeast(0)
      val reported = format.getLong(MediaFormat.KEY_DURATION)
      val duration = when {
        start > 0 -> playableDuration(extractor, start, reported, format)
        video && tracks.size == 1 -> mp4VideoDurationUs(file) ?: reported
        else -> reported
      }
      require(duration > 0) { "The media track has no playable duration." }
      val result = mutableMapOf("startUs" to start.toDouble(), "durationUs" to duration.toDouble())
      if (video) {
        val rotated = format.containsKey(MediaFormat.KEY_ROTATION) &&
          format.getInteger(MediaFormat.KEY_ROTATION) % 180 != 0
        val width = format.getInteger(MediaFormat.KEY_WIDTH)
        val height = format.getInteger(MediaFormat.KEY_HEIGHT)
        require(width > 0 && height > 0) { "The video has invalid dimensions." }
        result["width"] = (if (rotated) height else width).toDouble()
        result["height"] = (if (rotated) width else height).toDouble()
      } else if (includeChannels && format.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
        result["channelCount"] = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT).toDouble()
      }
      return result
    } finally {
      extractor.release()
    }
  }

  // Some containers include an initial empty edit in KEY_DURATION. Inspect just the final
  // GOP and use actual presentation order, which may differ from the decoder's read order.
  private fun playableDuration(extractor: MediaExtractor, start: Long, reported: Long, format: MediaFormat): Long {
    extractor.seekTo(start + reported, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
    var previous = -1L
    var last = -1L
    while (extractor.sampleTime >= 0) {
      val pts = extractor.sampleTime
      if (pts > last) { previous = last; last = pts }
      else if (pts < last && pts > previous) previous = pts
      if (!extractor.advance()) break
    }
    if (last < start) return reported
    val interval = when {
      previous >= 0 -> last - previous
      format.containsKey(MediaFormat.KEY_FRAME_RATE) -> 1_000_000L / format.getInteger(MediaFormat.KEY_FRAME_RATE).coerceAtLeast(1)
      format.containsKey(MediaFormat.KEY_SAMPLE_RATE) -> 1_024_000_000L / format.getInteger(MediaFormat.KEY_SAMPLE_RATE).coerceAtLeast(1)
      else -> 1L
    }
    return last - start + interval
  }

  fun hasReorderedAvc(file: File, startUs: Long, endUs: Long): Boolean {
    val extractor = MediaExtractor()
    try {
      extractor.setDataSource(file.path)
      val track = (0 until extractor.trackCount).firstOrNull {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME) == MediaFormat.MIMETYPE_VIDEO_AVC
      } ?: return false
      extractor.selectTrack(track)
      extractor.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
      var previous = Long.MIN_VALUE
      var followingSync = false
      while (extractor.sampleTrackIndex >= 0) {
        if (Thread.currentThread().isInterrupted) throw InterruptedException("Checking playback was cancelled.")
        val pts = extractor.sampleTime
        if (pts < previous) return true
        // An out-of-range reference picture can precede the last retained B-frames.
        if (pts >= endUs && extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) {
          if (followingSync) break
          followingSync = true
        }
        previous = pts
        if (!extractor.advance()) break
      }
      return false
    } finally {
      extractor.release()
    }
  }

  /** Match the compositor's nearest retained source sample; a tie selects the earlier one. */
  fun videoFrame(file: File, requestedUs: Long, startUs: Long, endUs: Long): Long {
    val target = requestedUs.coerceIn(startUs, endUs - 1)
    val extractor = MediaExtractor()
    try {
      extractor.setDataSource(file.path)
      val track = (0 until extractor.trackCount).first {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true
      }
      extractor.selectTrack(track)
      extractor.seekTo(target, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
      var best = -1L
      var preceding: Long? = null
      var distance = Long.MAX_VALUE
      var followingSync = false
      // MP4 edit lists can keep keyframes before the visible start. Their negative
      // timestamps are decoder preroll, so check the track index for end of stream.
      while (extractor.sampleTrackIndex >= 0) {
        if (Thread.currentThread().isInterrupted) throw InterruptedException("Reading the frame was cancelled.")
        val pts = extractor.sampleTime
        if (pts < startUs && (preceding == null || pts > preceding)) preceding = pts
        if (pts in startUs until endUs) {
          val difference = kotlin.math.abs(pts - target)
          if (difference < distance || difference == distance && pts < best) {
            best = pts
            distance = difference
            if (difference == 0L) break
          }
        }
        if (pts > target && extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) {
          // Read through the first following GOP for reordered B-frame timestamps.
          if (followingSync) break
          followingSync = true
        }
        if (!extractor.advance()) break
      }
      // A short cut can start and finish inside one source frame. That frame
      // continues to be displayed until the next sample, including across the cut.
      if (best >= 0) return best
      return requireNotNull(preceding) { "The trim contains no playable video frame." }
    } finally {
      extractor.release()
    }
  }

  /**
   * Media3 ends a clipped stream at the first compressed packet at or beyond trim-out.
   * A future H.264 reference picture can precede several still-visible B pictures in
   * decode order. Find the shortest suffix that cannot be streamed through that cut.
   */
  fun cutTail(file: File, startUs: Long, endUs: Long, sourceUsPerOutputFrame: Long, holdThroughCut: Boolean): List<Long> {
    val extractor = MediaExtractor()
    try {
      extractor.setDataSource(file.path)
      val track = (0 until extractor.trackCount).first {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true
      }
      extractor.selectTrack(track)
      extractor.seekTo(endUs - 1, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
      // A sync picture can also appear before the last pictures of the preceding GOP.
      if (extractor.sampleTime > startUs) {
        extractor.seekTo(extractor.sampleTime - 1, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
      }
      val packets = mutableListOf<Long>()
      var followingSync = false
      while (extractor.sampleTrackIndex >= 0) {
        if (Thread.currentThread().isInterrupted) throw InterruptedException("Reading the cut was cancelled.")
        val pts = extractor.sampleTime
        if (pts >= endUs && extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) {
          if (followingSync) break
          followingSync = true
        }
        if (pts >= startUs) packets.add(pts)
        if (!extractor.advance()) break
      }
      // With slow or sparse footage the last source picture may cover several output
      // ticks. Supply those ticks explicitly so the next shot cannot win a nearest-frame
      // comparison before its own cut. Allow for integer timestamp rounding.
      val last = packets.filter { it in startUs until endUs }.maxOrNull()
      var cut = if (holdThroughCut && last != null && endUs - last > sourceUsPerOutputFrame + 2) last else endUs
      while (true) {
        var crossedCut = false
        var firstMissing = cut
        for (pts in packets) {
          if (pts >= cut) crossedCut = true
          else if (crossedCut && pts >= startUs) firstMissing = minOf(firstMissing, pts)
        }
        if (firstMissing == cut) break
        cut = firstMissing
      }
      return if (cut == endUs) emptyList() else packets.filter { it in cut until endUs }.distinct().sorted()
    } finally {
      extractor.release()
    }
  }

  fun thumbnails(file: File, times: List<Double>): List<String?> {
    require(times.size <= 8) { "Request up to eight video thumbnails at a time." }
    return frames(file) { frames ->
      times.map { time ->
        if (Thread.currentThread().isInterrupted) throw InterruptedException("Reading thumbnails was cancelled.")
        if (!time.isFinite() || time < 0) return@map null
        val bitmap = if (Build.VERSION.SDK_INT >= 27) {
          frames.getScaledFrameAtTime(time.toLong(), MediaMetadataRetriever.OPTION_CLOSEST, 160, 160)
        } else {
          frames.getFrameAtTime(time.toLong(), MediaMetadataRetriever.OPTION_CLOSEST)?.let { original ->
            val scale = minOf(1.0, 160.0 / maxOf(original.width, original.height))
            Bitmap.createScaledBitmap(original, maxOf(1, (original.width * scale).roundToInt()),
              maxOf(1, (original.height * scale).roundToInt()), true).also { if (it !== original) original.recycle() }
          }
        } ?: return@map null
        try {
          val bytes = ByteArrayOutputStream()
          if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 75, bytes)) null
          else "data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
        } finally {
          bitmap.recycle()
        }
      }
    }
  }
}

package com.stackreel.engine

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.util.Pair as AndroidPair
import androidx.media3.common.C
import androidx.media3.common.Effect
import androidx.media3.common.MediaItem
import androidx.media3.common.OverlaySettings
import androidx.media3.common.VideoCompositorSettings
import androidx.media3.common.util.Size
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.ChannelMixingAudioProcessor
import androidx.media3.common.audio.ChannelMixingMatrix
import androidx.media3.common.audio.GainProcessor
import androidx.media3.common.audio.SonicAudioProcessor
import androidx.media3.common.audio.SpeedProvider
import androidx.media3.effect.Crop
import androidx.media3.effect.MultipleInputVideoGraph
import androidx.media3.effect.OverlayEffect
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.inspector.frame.FrameExtractor
import androidx.media3.effect.Presentation
import androidx.media3.effect.SpeedChangeEffect
import androidx.media3.transformer.Composition
import androidx.media3.transformer.CompositionPlayer
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import kotlin.math.abs
import kotlin.math.pow
import kotlin.math.roundToLong

private const val SOLID_SIZE = 16

internal fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }
internal val JSONObject.start get() = getLong("startUs")
internal val JSONObject.end get() = getLong("endUs")
internal fun JSONObject.f(key: String) = getDouble(key).toFloat()

/** Resolves a single timeline for paused frames, playback and MP4 export. */
internal class ReelComposition(context: Context, source: String, maxOutputWidth: Int? = null) {
  private val json = JSONObject(source)
  private val plan = json.getJSONObject("plan")
  private val assets = json.getJSONObject("assets")
  private val canvas = plan.getJSONObject("canvas")
  val width = canvas.getInt("width")
  val height = canvas.getInt("height")
  val outputWidth = minOf(width, maxOutputWidth ?: width)
  val outputHeight = if (outputWidth == width) height else (outputWidth * height / width / 2) * 2
  val durationUs = plan.getLong("durationUs")
  val fps = canvas.getInt("fps")
  val layers = plan.getJSONArray("layers").objects()
  val videos = layers.filter { it.getString("kind") == "video" }.sortedBy { it.start }
  private val audio = plan.getJSONArray("audio").objects().sortedBy { it.start }
  val transitions = plan.getJSONArray("transitions").objects()
  private val application = context.applicationContext

  init {
    require(plan.getInt("renderPlanVersion") == 1 && width > 0 && height > 0 && fps > 0 && durationUs > 0) {
      "Unsupported render plan."
    }
    require(layers.all { it.getString("kind") in setOf("video", "text") }) { "Unsupported visual layer." }
    require(videos.map { it.getString("trackId") }.distinct().size <= 1) {
      "Layered video tracks are not supported by this editor."
    }
    require(transitions.all { it.getString("type") in setOf("slide", "crossfade") }) { "Unsupported transition." }
  }

  val videoLanes: List<List<JSONObject>> = run {
    val videoLanes = mutableListOf<MutableList<JSONObject>>()
    for (layer in videos) {
      val lane = videoLanes.firstOrNull { it.last().end <= layer.start } ?: mutableListOf<JSONObject>().also(videoLanes::add)
      lane.add(layer)
    }
    if (videoLanes.isEmpty()) videoLanes.add(mutableListOf())
    videoLanes
  }
  val compositor = ShotCompositor(outputWidth, outputHeight, videoLanes, transitions)
  val background: Int get() = reelColor(canvas.getString("background"))

  private val coloredCanvas get() = Color.alpha(background) > 0 && (background and 0x00ffffff) != 0

  // Crop dimensions, rather than the camera's full dimensions, determine letterboxing.
  private val directNeedsCanvas get() = coloredCanvas && videos.any { layer ->
    val crop = layer.getJSONObject("cropPx")
    layer.getString("fit") == "contain" &&
      abs(crop.getDouble("width") * outputHeight - crop.getDouble("height") * outputWidth) > 0.001
  }

  fun directPlayer(): CompositionPlayer = CompositionPlayer.Builder(application).apply {
    if (directNeedsCanvas) setVideoGraphFactory(MultipleInputVideoGraph.Factory())
  }.build()

  fun file(layer: JSONObject): File = LocalMedia.file(assets.getString(layer.getJSONObject("source").getString("assetUri")))

  private fun holdStart(layer: JSONObject): Long {
    val source = layer.getJSONObject("source")
    if (source.getString("afterEnd") != "hold") return layer.end
    val playable = (source.getLong("sourceEndUs") - source.getLong("sourceStartUs")) / source.getDouble("rate")
    return (layer.start + playable.roundToLong()).coerceAtMost(layer.end)
  }

  fun assetVersions(): String = assets.keys().asSequence().sorted().joinToString("|") { id ->
    val path = Uri.parse(assets.getString(id)).path
    val asset = path?.let(::File)
    "$id:${asset?.length()}:${asset?.lastModified()}"
  }

  // Ordinary footage cuts can play straight from source, including long camera rolls.
  private val simpleCuts = videoLanes.size == 1 && videos.isNotEmpty() && transitions.isEmpty() &&
    videos.first().start == 0L && videos.last().end == durationUs &&
    videos.zipWithNext().all { (a, b) -> a.end == b.start } &&
    videos.none { it.getJSONObject("source").getString("afterEnd") == "loop" } &&
    videos.all { holdStart(it) == it.end && it.getLong("fadeInUs") == 0L && it.getLong("fadeOutUs") == 0L && it.f("opacity") == 1f }

  // CompositionPlayer seeks by source time and cannot account for the separate Sonic
  // processor. Render retimed sound on the export clock, but keep silent cuts direct.
  val directPlayback by lazy {
    simpleCuts && audio.none { entry ->
      entry.getDouble("gainDb") > -60 && abs(entry.getJSONObject("source").getDouble("rate") - 1) > 0.0001 &&
        LocalMedia.probeIfPresent(file(entry), false) != null
    } && (!hasGoldfishAvc || videos.none { layer ->
      val source = layer.getJSONObject("source")
      LocalMedia.hasReorderedAvc(file(layer), source.getLong("sourceStartUs"), source.getLong("sourceEndUs"))
    })
  }

  fun build(direct: Boolean = false, scratch: RenderScratch? = null): Composition {
    // Media3 uses the primary stream for frame timestamps. A small invisible image supplies
    // the authored cadence even when the other streams mix 24, 30, 60 or variable-rate footage.
    val sequences = mutableListOf<EditedMediaItemSequence>()
    if (!direct) {
      val clock = stillFile("frame-clock") { Bitmap.createBitmap(16, 16, Bitmap.Config.ARGB_8888) }
      sequences.add(EditedMediaItemSequence.withVideoFrom(listOf(imageItem(clock, durationUs, emptyList()))))
    }
    // Compute both sides of a transition at the same output tick. With separate decoder
    // clocks a slow incoming shot can keep its old slide position, leaving a black strip.
    val overlaps = transitions.filterNot { it.isNull("fromLayerId") }
    val overlapStarts = overlaps.associate { it.getString("fromLayerId") to it.start }
    fun streamEnd(layer: JSONObject) = overlapStarts[layer.getString("id")] ?: layer.end
    // The staged pictures cover the canvas while the next shot starts on the same lane.
    val sequential = overlaps.isNotEmpty() && overlaps.size == transitions.size &&
      Color.alpha(background) == 255 && videos.all {
        it.getString("fit") == "cover" && it.f("opacity") == 1f &&
          it.optLong("fadeInUs") == 0L && it.optLong("fadeOutUs") == 0L
      } && videos.zipWithNext().all { (outgoing, incoming) -> streamEnd(outgoing) <= incoming.start }
    val footageLanes = if (sequential) listOf(videos) else videoLanes
    val footageCompositor = if (sequential)
      ShotCompositor(outputWidth, outputHeight, footageLanes, emptyList(), opaqueFootageSequence = true) else compositor
    for (lane in footageLanes) {
      val sequence = EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_VIDEO))
      var time = 0L
      for (layer in lane) {
        if (time < layer.start) addBlack(sequence, layer.start - time)
        val until = streamEnd(layer)
        if (until > layer.start) addMedia(sequence, layer, until, true, directPlayback = direct)
        time = until
      }
      if (time < durationUs) addBlack(sequence, durationUs - time)
      sequences.add(sequence.build())
    }

    // Media3 clears to transparent black before blending its inputs. Draw the
    // authored color behind the footage for gaps, fades and translucent layers.
    val needsCanvas = if (direct) directNeedsCanvas else coloredCanvas && !sequential
    val base = if (direct) VideoCompositorSettings.DEFAULT else footageCompositor
    val outputCompositor = if (needsCanvas) {
      val canvasId = sequences.size
      val matte = imageItem(canvasFile(), durationUs, emptyList(), frameRate = 1)
      sequences.add(EditedMediaItemSequence.withVideoFrom(listOf(matte)))
      val canvasSettings = object : OverlaySettings {
        private val scale = AndroidPair(outputWidth.toFloat() / SOLID_SIZE, outputHeight.toFloat() / SOLID_SIZE)
        override fun getScale() = scale
      }
      object : VideoCompositorSettings by base {
        override fun getOverlaySettings(inputId: Int, presentationTimeUs: Long): OverlaySettings =
          if (inputId == canvasId) canvasSettings else base.getOverlaySettings(inputId, presentationTimeUs)
      }
    } else base

    // Allocate overlapping music and clip audio to separate sequences and reuse lanes across cuts.
    data class Lane(val sequence: EditedMediaItemSequence.Builder, var end: Long)
    val lanes = mutableListOf<Lane>()
    val audible = audio.filter { it.getDouble("gainDb") > -60 }
    val tracks = audible.map(::file).distinct().associateWith {
      LocalMedia.probeIfPresent(it, video = false, includeChannels = true)
    }
    // Media3 chooses the mixer's channel count from the first registered input.
    // Center mono before mixing so a mono clip or music bed cannot collapse later stereo.
    val hasStereo = tracks.values.any { it?.get("channelCount") == 2.0 }
    for (entry in audible) {
      val track = tracks[file(entry)]
      if (track == null) {
        require(entry.getString("kind") == "video") { "This audio file has no playable track." }
        continue
      }
      val first = track.getValue("startUs").toLong()
      val range = first until first + track.getValue("durationUs").toLong()
      val lane = lanes.firstOrNull { it.end <= entry.start } ?: Lane(
        EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO)), 0L
      ).also { lanes.add(it) }
      if (entry.start > lane.end) lane.sequence.addGap(entry.start - lane.end)
      lane.end = addMedia(lane.sequence, entry, entry.end, false, range,
        centerMono = hasStereo && track["channelCount"] == 1.0, stereo = track["channelCount"] == 2.0)
    }
    sequences.addAll(lanes.map { it.sequence.build() })

    val overlays = buildList {
      if (overlaps.isNotEmpty()) add(TransitionOverlay(application, this@ReelComposition, overlaps,
        requireNotNull(scratch) { "Transition pictures must belong to an active render." }))
      if (layers.any { it.getString("kind") == "text" }) add(ReelOverlay(application, this@ReelComposition))
    }
    return Composition.Builder(sequences)
      .setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL)
      .setVideoCompositorSettings(outputCompositor)
      .setEffects(Effects(emptyList(), if (overlays.isEmpty()) emptyList() else listOf(OverlayEffect(overlays))))
      .build()
  }

  private fun addMedia(sequence: EditedMediaItemSequence.Builder, layer: JSONObject, until: Long, video: Boolean,
                       audioRange: LongRange? = null, directPlayback: Boolean = false,
                       centerMono: Boolean = false, stereo: Boolean = false): Long {
    val source = layer.getJSONObject("source")
    val asset = file(layer)
    val start = source.getLong("sourceStartUs")
    val end = source.getLong("sourceEndUs")
    val rate = source.getDouble("rate")
    require(rate.isFinite() && rate > 0 && end > start && until > layer.start) { "Invalid media timing." }
    val cycle = ((end - start) / rate).roundToLong().coerceAtLeast(1)
    val visualEffects = if (video) framing(layer) else emptyList()
    val duration = until - layer.start
    if (video) {
      val first = LocalMedia.videoFrame(asset, start, start, end)
      if (first < start) {
        // Both trim boundaries fall between source timestamps. The compositor
        // receives the picture already on screen for the exact authored duration.
        val representative = retainedImage(asset, layer, first, visualEffects)
        sequence.addItem(imageItem(representative, duration, emptyList()))
        return until
      }
    }
    if (video && source.getString("afterEnd") == "loop") {
      addVideoLoop(sequence, layer, asset, start, end, rate, until, visualEffects)
      return until
    }
    if (video && source.getString("afterEnd") == "hold" && duration - cycle > 500) {
      addVideo(sequence, layer, asset, start, end, rate, visualEffects, directPlayback)
      val holdAt = layer.start + cycle
      val id = layer.getString("id")
      val animatedHold = layer.optLong("fadeOutUs") > 0 || holdAt - layer.start < layer.optLong("fadeInUs") ||
        transitions.any { it.end > holdAt && (it.optString("toLayerId") == id || it.optString("fromLayerId") == id) }
      if (until == durationUs && !animatedHold) {
        // Media3 retains the last decoded secondary texture until its primary clock ends.
        return until
      }
      // A following cut or a transform during the hold needs timestamped frames of its own.
      val last = LocalMedia.videoFrame(asset, end - 1, start, end)
      val still = retainedImage(asset, layer, last, visualEffects)
      sequence.addItem(imageItem(still, duration - cycle, emptyList()))
      return until
    }

    // An unbounded audio item runs until the end of the container. If the video
    // outlasts its audio, Media3 would count the silent tail again after a trim.
    val atAudioEnd = audioRange != null && includesAudioEnd(asset, audioRange, end)
    val atFileEnd = atAudioEnd && LocalMedia.probeIfPresent(asset, true).let { picture ->
      picture == null || picture.getValue("startUs").toLong() + picture.getValue("durationUs").toLong() <= end
    }
    var time = layer.start
    do {
      if (Thread.currentThread().isInterrupted) throw InterruptedException("Composition preparation was cancelled.")
      val length = minOf(cycle, until - time)
      val cutEnd = minOf(end, start + (length * rate).roundToLong()).coerceAtLeast(start + 1)
      val first = maxOf(start, audioRange?.first ?: start)
      val last = minOf(cutEnd, audioRange?.let { it.last + 1 } ?: cutEnd)
      if (last <= first) {
        sequence.addGap(length)
      } else {
        val head = ((first - start) / rate).roundToLong()
        val tail = ((cutEnd - last) / rate).roundToLong()
        if (head > 0) sequence.addGap(head)
        val audioEffects: List<AudioProcessor> = if (video) emptyList() else buildList {
          // Media3 item speed changes pitch as well. Stretch the audio alone before
          // applying gain so voices keep their pitch and fades use the reel clock.
          if (stereo && rate == 2.0) add(StereoDoubleSpeed())
          else if (abs(rate - 1) > 0.0001) add(SonicAudioProcessor().apply { setSpeed(rate.toFloat()) })
          val boostDb = layer.getDouble("gainDb")
          if (boostDb > 0) add(ReelBoost(10.0.pow(boostDb.coerceAtMost(12.0) / 20)))
          add(GainProcessor(ReelGain(layer, time + head)))
          if (centerMono) add(ChannelMixingAudioProcessor().apply {
            putChannelMixingMatrix(ChannelMixingMatrix.createForConstantGain(1, 2))
            putChannelMixingMatrix(ChannelMixingMatrix.createForConstantGain(2, 2))
          })
        }
        if (video) {
          // At the end of the reel the decoder can retain its last picture. Inserting
          // a separate still here can replace it with an earlier frame on slow footage.
          addVideo(sequence, layer, asset, first, last, rate, visualEffects, directPlayback,
            holdThroughCut = until < durationUs)
        } else {
          sequence.addItem(clippedItem(asset, first, last, 1.0, false, Effects(audioEffects, emptyList()),
            throughEnd = atFileEnd && last == end))
        }
        if (tail > 0) sequence.addGap(tail)
      }
      time += length
    } while (time < until && source.getString("afterEnd") == "loop")
    return time
  }

  private fun addVideoLoop(sequence: EditedMediaItemSequence.Builder, layer: JSONObject, asset: File,
                           start: Long, end: Long, rate: Double, timelineEnd: Long, effects: List<Effect>) {
    val span = end - start
    fun tickTime(tick: Long) = (tick * 1_000_000.0 / fps).roundToLong()
    fun tickAtOrAfter(time: Long): Long {
      val tick = time * fps / 1_000_000L
      return if (tickTime(tick) < time) tick + 1 else tick
    }
    fun elapsed(time: Long) = ((time - layer.start) * rate).roundToLong()
    fun picture(time: Long): Long = LocalMedia.videoFrame(asset, layer.videoSourceTime(time), start, end)
    fun appendPicture(pts: Long, duration: Long) {
      if (duration > 0) sequence.addItem(imageItem(retainedImage(asset, layer, pts, effects), duration, emptyList()))
    }
    // At a wrap, Media3's nearest-timestamp compositor can select the next pass
    // early. Give each boundary its exact visible pictures on the global canvas clock.
    // Consecutive ticks of the same picture use a single image item.
    fun boundary(from: Long, until: Long, initial: Long) {
      var pts = initial
      var since = from
      var tick = tickAtOrAfter(from)
      while (tickTime(tick) < until) {
        if (Thread.currentThread().isInterrupted) throw InterruptedException("Reading the video loop was cancelled.")
        val time = tickTime(tick++)
        val next = picture(time)
        if (next != pts) {
          appendPicture(pts, time - since)
          since = time
          pts = next
        }
      }
      appendPicture(pts, until - since)
    }

    var from = layer.start
    var firstTick = tickAtOrAfter(from)
    val afterLayer = tickAtOrAfter(timelineEnd)
    while (firstTick < afterLayer) {
      val pass = elapsed(tickTime(firstTick)) / span
      // Locate the next visible wrap using cumulative source time. Rounding a
      // single pass to microseconds and repeating it can lose the final tick.
      if (Thread.currentThread().isInterrupted) throw InterruptedException("Reading the video loop was cancelled.")
      var nextTick = firstTick + 1
      while (nextTick < afterLayer && elapsed(tickTime(nextTick)) / span == pass) nextTick++
      val until = if (nextTick == afterLayer) timelineEnd else tickTime(nextTick)
      val first = picture(tickTime(firstTick))
      val last = picture(tickTime(nextTick - 1))
      if (first == last) {
        appendPicture(first, until - from)
      } else {
        // Stream the interior between original source samples. The ends retain
        // their full selection even when the last repetition is shortened.
        fun sourceAt(tick: Long) = (start + elapsed(tickTime(tick)) - pass * span).coerceIn(first, last)
        val left = sourceAt(firstTick + 1)
        val right = sourceAt(nextTick - 2)
        val streamIn = LocalMedia.videoFrame(asset, left, left, last + 1)
        val streamOut = LocalMedia.videoFrame(asset, right, first, right + 1)
        val bodyStart = layer.start + ((pass * span + streamIn - start) / rate).roundToLong()
        val bodyEnd = bodyStart + ((streamOut - streamIn) / rate).roundToLong()
        if (streamIn < streamOut && bodyStart > from && bodyEnd < until) {
          boundary(from, bodyStart, first)
          addVideo(sequence, layer, asset, streamIn, streamOut, rate, effects, false, holdThroughCut = false)
          boundary(bodyEnd, until, streamOut)
        } else boundary(from, until, first)
      }
      from = until
      firstTick = nextTick
    }
    // A sub-frame layer still occupies time before the following shot.
    if (from < timelineEnd) appendPicture(picture(from), timelineEnd - from)
  }

  private fun addVideo(sequence: EditedMediaItemSequence.Builder, layer: JSONObject, asset: File,
                       start: Long, end: Long, rate: Double, effects: List<Effect>, directPlayback: Boolean,
                       holdThroughCut: Boolean = true) {
    val first = LocalMedia.videoFrame(asset, start, start, end)
    val retimed = abs(rate - 1) > 0.0001
    fun offset(pts: Long) = ((pts - start) / rate).roundToLong()
    // A clipped interval can fit between two source samples.
    if (first < start) {
      sequence.addItem(imageItem(retainedImage(asset, layer, first, effects), offset(end).coerceAtLeast(1), emptyList()))
      return
    }
    val tail = LocalMedia.cutTail(asset, start, end, (rate * 1_000_000 / fps).roundToLong(), holdThroughCut)
    val prefixEnd = tail.firstOrNull() ?: end
    // The speed effect anchors at its first decoded picture. When trim-in falls
    // between samples, keep that picture visible through the scaled leading interval
    // and stream from its actual timestamp, preserving the authored source clock.
    val streamStart = if (retimed) first else start
    val lead = offset(streamStart)
    if (lead > 0) {
      sequence.addItem(imageItem(retainedImage(asset, layer, first, effects), lead, emptyList()))
    }
    val hasPrefix = first < prefixEnd
    if (hasPrefix) {
      // A one-picture prefix has no motion to stream. Keep its authored interval.
      val singleAtSpeed = retimed &&
        LocalMedia.videoFrame(asset, prefixEnd - 1, streamStart, prefixEnd) == first
      if (singleAtSpeed) {
        val picture = retainedImage(asset, layer, first, effects)
        sequence.addItem(imageItem(picture, (offset(prefixEnd) - lead).coerceAtLeast(1),
          emptyList(), if (tail.isEmpty() && holdThroughCut) fps else 1))
      } else {
        // Transformer.setSpeed installs an A/V-synchronized effect that waits for
        // audio callbacks. This video-only sequence has no audio processor to drive it.
        // CompositionPlayer applies the speed on its media source during live playback.
        val independentSpeed = !directPlayback && retimed
        val videoEffects = if (independentSpeed) listOf(SpeedChangeEffect(rate.toFloat())) + effects else effects
        sequence.addItem(clippedItem(asset, streamStart, prefixEnd, if (independentSpeed) 1.0 else rate,
          true, Effects(emptyList(), videoEffects)))
      }
    }
    // Restore only reordered pictures at the boundary from the unclipped decoder.
    // Each keeps its original presentation timestamp relative to the trimmed source.
    for ((index, pts) in tail.withIndex()) {
      val at = if (index == 0 && !hasPrefix) lead else offset(pts)
      val next = offset(tail.getOrNull(index + 1) ?: end)
      if (next > at) {
        val picture = retainedImage(asset, layer, pts, effects)
        val frameRate = if (index == tail.lastIndex && holdThroughCut) fps else 1
        sequence.addItem(imageItem(picture, next - at, emptyList(), frameRate))
      }
    }
  }

  fun frameExtractor(layer: JSONObject) = FrameExtractor.Builder(application, MediaItem.fromUri(Uri.fromFile(file(layer))))
    .setSeekParameters(SeekParameters.EXACT).setEffects(framing(layer)).build()

  private fun retainedImage(asset: File, layer: JSONObject, pts: Long, effects: List<Effect>): File {
    val key = listOf("held-v4-sdr", asset.path, asset.length(), asset.lastModified(), pts,
      layer.getString("fit"), layer.getJSONObject("cropPx"), outputWidth, outputHeight).joinToString("|")
    return stillFile(key) {
      FrameExtractor.Builder(application, MediaItem.fromUri(Uri.fromFile(asset))).setSeekParameters(SeekParameters.EXACT)
        .setEffects(effects).build().use { extractor ->
          // Media3's default SDR pipeline preserves the same code values for video and PNG.
          readFrameAt(pts / 1000, request = extractor::getFrame).bitmap
        }
    }
  }

  private fun clippedItem(asset: File, start: Long, end: Long, rate: Double, video: Boolean, effects: Effects,
                          throughEnd: Boolean = false): EditedMediaItem {
    // AAC packet times include priming. A clip at the exact track duration can discard
    // the final packets before the decoder removes encoder delay and padding.
    val clip = MediaItem.ClippingConfiguration.Builder().setStartPositionUs(start).apply {
      if (!throughEnd) setEndPositionUs(end)
    }.build()
    val media = MediaItem.Builder().setUri(Uri.fromFile(asset)).setClippingConfiguration(clip).build()
    val item = EditedMediaItem.Builder(media).setDurationUs(end)
      .setRemoveAudio(video).setRemoveVideo(!video).setEffects(effects)
    if (abs(rate - 1) > 0.0001) {
      item.setSpeed(object : SpeedProvider {
        override fun getSpeed(timeUs: Long) = rate.toFloat()
        override fun getNextSpeedChangeTimeUs(timeUs: Long) = C.TIME_UNSET
      })
    }
    return item.build()
  }

  fun framing(layer: JSONObject): List<Effect> {
    val src = layer.getJSONObject("sourceSize")
    val crop = layer.getJSONObject("cropPx")
    val w = src.f("width")
    val h = src.f("height")
    val layout = when (layer.getString("fit")) {
      "cover" -> Presentation.LAYOUT_SCALE_TO_FIT_WITH_CROP
      "contain" -> Presentation.LAYOUT_SCALE_TO_FIT
      "fill" -> Presentation.LAYOUT_STRETCH_TO_FIT
      else -> error("Unsupported footage fit.")
    }
    return listOf(
      Crop(2 * crop.f("x") / w - 1, 2 * (crop.f("x") + crop.f("width")) / w - 1,
        1 - 2 * (crop.f("y") + crop.f("height")) / h, 1 - 2 * crop.f("y") / h),
      Presentation.createForWidthAndHeight(outputWidth, outputHeight, layout)
    )
  }

  private fun imageItem(file: File, duration: Long, effects: List<Effect>, frameRate: Int = fps): EditedMediaItem {
    val media = MediaItem.Builder().setUri(Uri.fromFile(file)).setImageDurationMs(((duration + 500) / 1000).coerceAtLeast(1)).build()
    return EditedMediaItem.Builder(media).setDurationUs(duration).setFrameRate(frameRate).setRemoveAudio(true)
      .setEffects(Effects(emptyList(), effects)).build()
  }

  private fun canvasFile() = stillFile(canvas.getString("background")) {
    Bitmap.createBitmap(SOLID_SIZE, SOLID_SIZE, Bitmap.Config.ARGB_8888).apply { eraseColor(background) }
  }

  private fun addBlack(sequence: EditedMediaItemSequence.Builder, duration: Long) {
    sequence.addItem(imageItem(canvasFile(), duration, listOf(Presentation.createForWidthAndHeight(outputWidth, outputHeight,
      Presentation.LAYOUT_STRETCH_TO_FIT))))
  }

  private fun stillFile(key: String, frame: () -> Bitmap): File {
    val directory = File(application.cacheDir, "StackReelStills").apply { mkdirs() }
    val name = MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).joinToString("") { "%02x".format(it) }
    val target = File(directory, "$name.png")
    if (target.isFile) return target
    val temporary = File.createTempFile("frame", ".png", directory)
    try {
      // The inspector may share this bitmap with another request for the same picture.
      val bitmap = frame()
      temporary.outputStream().use { bitmap.writeRenderPng(it) }
      check(temporary.renameTo(target) || target.isFile)
    } finally {
      temporary.delete()
    }
    return target
  }
}

internal class ShotCompositor(
  private val width: Int, private val height: Int,
  private val lanes: List<List<JSONObject>>, private val transitions: List<JSONObject>,
  private val opaqueFootageSequence: Boolean = false
) : VideoCompositorSettings {
  private val hidden = object : OverlaySettings { override fun getAlphaScale() = 0f }
  private val opaque = object : OverlaySettings {}
  private val laneIndices = lanes.flatMapIndexed { index, shots ->
    shots.map { it.getString("id") to index }
  }.toMap()

  override fun getOutputSize(inputSizes: List<Size>) = Size(width, height)

  override fun getOverlaySettings(inputId: Int, presentationTimeUs: Long): OverlaySettings {
    if (inputId == 0) return hidden
    // This sequence already fills its gaps with the authored canvas color.
    if (opaqueFootageSequence) return opaque
    val lane = inputId - 1
    val shot = lanes.getOrNull(lane)?.firstOrNull { presentationTimeUs in it.start until it.end } ?: return hidden
    val id = shot.getString("id")
    var opacity = shot.f("opacity") * minOf(ramp(presentationTimeUs - shot.start, shot.optLong("fadeInUs")),
      ramp(shot.end - presentationTimeUs, shot.optLong("fadeOutUs")))
    var x = 0f
    var y = 0f
    val transition = transitions.firstOrNull { presentationTimeUs in it.start until it.end &&
      (it.getString("toLayerId") == id || it.optString("fromLayerId") == id) }
    if (transition != null) {
      val fraction = ramp(presentationTimeUs - transition.start, transition.end - transition.start)
      val incoming = transition.getString("toLayerId") == id
      if (transition.getString("type") == "slide") {
        val (dx, dy) = slideTravel(transition)
        val position = if (incoming) fraction - 1 else fraction
        x = 2 * dx * position
        y = -2 * dy * position
      } else {
        // The earlier registered input draws on top. Fade that input only so the sum of
        // the two moving shots stays at full opacity through the dissolve.
        val other = if (incoming) transition.optString("fromLayerId") else transition.getString("toLayerId")
        if (lane <= (laneIndices[other] ?: Int.MAX_VALUE)) opacity *= if (incoming) fraction else 1 - fraction
      }
    }
    if (opacity == 1f && x == 0f && y == 0f) return opaque
    return object : OverlaySettings {
      override fun getAlphaScale() = opacity.coerceIn(0f, 1f)
      override fun getBackgroundFrameAnchor() = AndroidPair(x, y)
    }
  }

  private fun ramp(elapsed: Long, duration: Long) = if (duration <= 0) 1f else (elapsed.toFloat() / duration).coerceIn(0f, 1f)
}

internal fun slideTravel(transition: JSONObject) = when (transition.optString("direction")) {
  "right" -> 1f to 0f
  "up" -> 0f to -1f
  "down" -> 0f to 1f
  else -> -1f to 0f
}

private class ReelGain(entry: JSONObject, val timelineStart: Long) : GainProcessor.GainProvider {
  val start = entry.start
  val end = entry.end
  val gain = 10.0.pow(entry.getDouble("gainDb") / 20).coerceAtMost(1.0)
  val fadeIn = entry.optLong("fadeInUs")
  val fadeOut = entry.optLong("fadeOutUs")
  val duck = entry.optJSONObject("ducking")
  val regions = duck?.getJSONArray("regions")?.objects()?.map { it.start to it.end }.orEmpty()
  val ramp = duck?.getLong("rampUs")?.toDouble() ?: 0.0
  val reduction = 1 - 10.0.pow((duck?.getDouble("gainDb") ?: 0.0) / 20)
  val constantUnity = gain == 1.0 && fadeIn == 0L && fadeOut == 0L && regions.isEmpty()

  override fun getGainFactorAtSamplePosition(position: Long, sampleRate: Int): Float {
    // PCM positions after time stretching are on the output timeline.
    val time = timelineStart + position * 1_000_000.0 / sampleRate
    val amount = minOf(if (fadeIn > 0) (time - start) / fadeIn else 1.0,
      if (fadeOut > 0) (end - time) / fadeOut else 1.0).coerceIn(0.0, 1.0)
    var ducking = 0.0
    for ((left, right) in regions) {
      val level = if (ramp == 0.0) { if (time >= left && time < right) 1.0 else 0.0 }
      else minOf(0.5 + (time - left) / ramp, 0.5 + (right - time) / ramp).coerceIn(0.0, 1.0)
      ducking = maxOf(ducking, level)
    }
    return (gain * amount * (1 - ducking * reduction)).toFloat()
  }

  override fun isUnityUntil(position: Long, sampleRate: Int): Long = when {
    constantUnity -> C.TIME_END_OF_SOURCE
    getGainFactorAtSamplePosition(position, sampleRate) == 1f -> position + 1
    else -> C.TIME_UNSET
  }
}

// Older SDKs import loadTracks as nonisolated without annotating its AVAssetTrack results.
@preconcurrency import AVFoundation
import StackReelPlan

/// An AVFoundation composition and the timing needed to render the plan.
public struct VideoComposition {
  public struct Clip: Sendable {
    public let trackID: CMPersistentTrackID
    /// Rotation and translation from the source track, applied before the plan's media transform.
    public let preferredTransform: CGAffineTransform
    public let playableTimeRange: CMTimeRange
    /// The timeline interval that should reuse the last playable frame.
    public let holdTimeRange: CMTimeRange?
  }

  public let composition: AVMutableComposition
  /// Includes any time after the last video sample, such as a final overlay or held frame.
  public let timelineDuration: CMTime
  public let clipsByLayerID: [String: Clip]
  /// Apply this mix to the player or reader using the render asset's audio tracks.
  public let audioMix: AVAudioMix?
  let renderPlan: RenderPlan
  let imageTexturesByLayerID: [String: ImageTexture]

  /// Builds the instructions for a custom compositor using the same plan as the source tracks.
  public func makeVideoInstructions() throws -> [StackReelVideoInstruction] {
    try StackReelVideoInstruction.schedule(
      renderPlan, clipsByLayerID: clipsByLayerID, imageTexturesByLayerID: imageTexturesByLayerID)
  }
}

public enum VideoCompositionBuilder {
  public enum BuildError: Error, Equatable {
    case invalidPlanDuration
    case invalidLayerTiming(layerID: String)
    case duplicateLayer(layerID: String)
    case invalidSourceTiming(layerID: String)
    case nonFileURL(assetURI: String)
    case missingVideoTrack(assetURI: String)
    case missingAudioTrack(assetURI: String)
    case unableToDecodeImage(assetURI: String)
    case unsupportedMultiImageAsset(assetURI: String)
    case sourceRangeOutsideTrack(layerID: String)
    case tooManyOverlappingClips(trackID: String)
    case unableToAddVideoTrack
    case invalidAudioEntry(id: String)
    case unableToAddAudioTrack
    case unableToCreateGainTap(OSStatus)
  }

  static let timescale: CMTimeScale = 1_000_000

  private struct SourceVideo {
    let track: AVAssetTrack
    let timeRange: CMTimeRange
    let preferredTransform: CGAffineTransform
    let timescale: CMTimeScale
  }

  private struct Lane {
    let track: AVMutableCompositionTrack
    var endUs: Int64
  }

  /// Resolves media and sticker identifiers to local files. Each logical video track owns up to two
  /// composition tracks so an outgoing and incoming clip can be decoded at the same time.
  public static func build(
    _ plan: RenderPlan,
    assetURL: (String) throws -> URL,
    isolation: isolated (any Actor)? = #isolation
  ) async throws -> VideoComposition {
    guard plan.durationUs > 0 else { throw BuildError.invalidPlanDuration }
    let composition = AVMutableComposition()
    // Keep assets alive while inserting edits from their tracks.
    var assets: [String: AVURLAsset] = [:]
    var lanesByTrack: [String: [Lane]] = [:]
    var sources: [String: SourceVideo] = [:]
    var clips: [String: VideoComposition.Clip] = [:]

    for layer in plan.layers.sorted(by: { $0.timing.startUs < $1.timing.startUs }) {
      guard case .video(_, let video) = layer.content else { continue }
      try Task.checkCancellation()
      let timing = layer.timing
      let source = video.source
      guard timing.startUs >= 0, timing.startUs < timing.endUs, timing.endUs <= plan.durationUs
      else {
        throw BuildError.invalidLayerTiming(layerID: timing.id)
      }
      guard clips[timing.id] == nil else { throw BuildError.duplicateLayer(layerID: timing.id) }
      guard valid(source) else {
        throw BuildError.invalidSourceTiming(layerID: timing.id)
      }

      let media: SourceVideo
      if let cached = sources[source.assetUri] {
        media = cached
      } else {
        let asset = try localAsset(source.assetUri, assets: &assets, assetURL: assetURL)
        guard let track = try await asset.loadTracks(withMediaType: .video).first else {
          throw BuildError.missingVideoTrack(assetURI: source.assetUri)
        }
        let (timeRange, preferredTransform, timescale) = try await track.load(
          .timeRange, .preferredTransform, .naturalTimeScale)
        media = SourceVideo(
          track: track, timeRange: timeRange, preferredTransform: preferredTransform,
          timescale: timescale)
        sources[source.assetUri] = media
      }

      var lanes = lanesByTrack[timing.trackId, default: []]
      let laneIndex: Int
      if let freeLane = lanes.firstIndex(where: { $0.endUs <= timing.startUs }) {
        laneIndex = freeLane
      } else {
        guard lanes.count < 2 else {
          throw BuildError.tooManyOverlappingClips(trackID: timing.trackId)
        }
        guard
          let track = composition.addMutableTrack(
            withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)
        else {
          throw BuildError.unableToAddVideoTrack
        }
        track.naturalTimeScale = timescale
        laneIndex = lanes.count
        lanes.append(Lane(track: track, endUs: 0))
      }

      let lane = lanes[laneIndex].track
      clips[timing.id] = try insert(
        source, timing: timing, media: media, into: lane, fps: plan.canvas.fps)
      // A held frame still occupies a lane for the rest of this layer's timeline interval.
      lanes[laneIndex].endUs = timing.endUs
      lanesByTrack[timing.trackId] = lanes
    }

    let mix = try await AudioCompositionBuilder.build(
      plan, into: composition, assets: &assets, assetURL: assetURL)
    let imageTextures =
      clips.isEmpty ? [:] : try ImageTexture.loadLayers(plan.layers, assetURL: assetURL)
    return VideoComposition(
      composition: composition, timelineDuration: frameTime(plan.durationUs, fps: plan.canvas.fps),
      clipsByLayerID: clips,
      audioMix: mix, renderPlan: plan, imageTexturesByLayerID: imageTextures)
  }

  private static func insert(
    _ source: SourceTiming, timing: Layer.Timing, media: SourceVideo,
    into lane: AVMutableCompositionTrack, fps: Int
  ) throws -> VideoComposition.Clip {
    func boundary(_ us: Int64) -> CMTime { frameTime(us, fps: fps) }
    let mediaStart = media.timeRange.start
    let mediaEnd = media.timeRange.end
    // The plan records source times to the nearest microsecond. Intersect with the track at its
    // native timescale so rounding at the boundary never inserts past the real media.
    let insertStart = max(boundary(source.sourceStartUs), mediaStart)
    let insertEnd = min(boundary(source.sourceEndUs), mediaEnd)
    guard mediaStart.isNumeric, mediaEnd.isNumeric,
      time(source.sourceStartUs)
        >= mediaStart.convertScale(timescale, method: .roundHalfAwayFromZero),
      time(source.sourceEndUs) <= mediaEnd.convertScale(timescale, method: .roundHalfAwayFromZero),
      insertStart < insertEnd
    else {
      throw BuildError.sourceRangeOutsideTrack(layerID: timing.id)
    }

    let playableEnd = try forEachSourceEdit(
      source, startUs: timing.startUs, endUs: timing.endUs, timeAt: boundary
    ) { edit in
      let range = CMTimeRange(start: insertStart, end: min(insertEnd, edit.source.end))
      try insert(range, of: media.track, into: lane, at: edit.target)
    }

    let end = boundary(timing.endUs)
    let hold = playableEnd < end ? CMTimeRange(start: playableEnd, end: end) : nil
    if let hold {
      // A single source-track tick contains at most one sample presentation. Stretch that
      // sample across the hold so a fresh reader or a direct seek sees the same final image.
      // Subtract a microsecond before rounding to account for the plan's rounded trim boundary.
      let sampleTick = CMTime(value: 1, timescale: media.timescale)
      let lastTick = (insertEnd - time(1)).convertScale(
        media.timescale, method: .roundTowardNegativeInfinity)
      let sample = CMTimeRange(start: lastTick, duration: sampleTick).intersection(media.timeRange)
      try insert(sample, of: media.track, into: lane, at: hold)
    }

    return VideoComposition.Clip(
      trackID: lane.trackID, preferredTransform: media.preferredTransform,
      playableTimeRange: CMTimeRange(start: boundary(timing.startUs), end: playableEnd),
      holdTimeRange: hold)
  }

  static func localAsset(
    _ uri: String, assets: inout [String: AVURLAsset], assetURL: (String) throws -> URL
  ) throws -> AVURLAsset {
    if let asset = assets[uri] { return asset }
    let url = try assetURL(uri)
    guard url.isFileURL else { throw BuildError.nonFileURL(assetURI: uri) }
    let asset = AVURLAsset(
      url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    assets[uri] = asset
    return asset
  }

  static func valid(_ source: SourceTiming) -> Bool {
    source.sourceStartUs >= 0 && source.sourceStartUs < source.sourceEndUs
      && source.rate.isFinite && source.rate > 0
  }

  static func insert(
    _ source: CMTimeRange, of track: AVAssetTrack, into lane: AVMutableCompositionTrack,
    at target: CMTimeRange
  ) throws {
    // Frame boundaries are rounded independently to microseconds in the plan. Rescaling
    // an otherwise normal-speed edit by that rounding error can skip a frame in AVFoundation.
    if source.duration != target.duration,
      CMTimeAbsoluteValue(source.duration - target.duration) <= time(1)
    {
      let duration = min(source.duration, target.duration)
      try lane.insertTimeRange(
        CMTimeRange(start: source.start, duration: duration), of: track, at: target.start)
      return
    }
    try lane.insertTimeRange(source, of: track, at: target.start)
    if source.duration != target.duration {
      lane.scaleTimeRange(
        CMTimeRange(start: target.start, duration: source.duration), toDuration: target.duration)
    }
  }

  @discardableResult
  static func forEachSourceEdit(
    _ source: SourceTiming, startUs: Int64, endUs: Int64, timeAt: (Int64) -> CMTime,
    _ insert: (CMTimeMapping) throws -> Void
  ) throws -> CMTime {
    let sourceRange = CMTimeRange(
      start: timeAt(source.sourceStartUs), end: timeAt(source.sourceEndUs))
    let target = CMTimeRange(start: timeAt(startUs), end: timeAt(endUs))
    // The resolver can express a whole-window fit as a ratio of independently rounded plan
    // endpoints. Both original windows are available here, including their exact frame lengths.
    let wholeWindowRate =
      Double(source.sourceEndUs - source.sourceStartUs) / Double(endUs - startUs)
    let pass =
      source.rate == wholeWindowRate
      ? target.duration : scale(sourceRange.duration, by: source.rate, dividing: true)
    let passDuration = pass.isNumeric ? max(pass, time(1)) : pass

    var cursor = target.start
    repeat {
      try Task.checkCancellation()
      let remaining = target.end - cursor
      let completePass = passDuration.isNumeric && passDuration <= remaining
      let end = completePass ? cursor + passDuration : target.end
      let sourceEnd: CMTime
      if completePass {
        sourceEnd = sourceRange.end
      } else {
        let consumed = max(time(1), scale(remaining, by: source.rate))
        sourceEnd = min(sourceRange.end, sourceRange.start + consumed)
      }
      try insert(
        CMTimeMapping(
          source: CMTimeRange(start: sourceRange.start, end: sourceEnd),
          target: CMTimeRange(start: cursor, end: end)))
      cursor = end
    } while cursor < target.end && source.afterEnd == .loop
    return cursor
  }

  private static func scale(_ duration: CMTime, by rate: Double, dividing: Bool = false) -> CMTime {
    // Use a rational multiplier for ordinary playback rates. In particular, half of a
    // 1/30-second frame is exactly 1/60, and successive loop passes must keep that fraction.
    let fraction = CMTime(seconds: rate, preferredTimescale: timescale)
    if fraction.isNumeric, fraction.seconds == rate,
      let numerator = Int32(exactly: fraction.value), numerator > 0
    {
      return CMTimeMultiplyByRatio(
        duration,
        multiplier: dividing ? fraction.timescale : numerator,
        divisor: dividing ? numerator : fraction.timescale)
    }
    return CMTimeMultiplyByFloat64(duration, multiplier: dividing ? 1 / rate : rate)
  }

  /// Recover a plan frame's exact rational boundary. A rounded microsecond before a tick
  /// selects the preceding source sample; arbitrary microsecond edits keep their exact timing.
  static func frameTime(_ us: Int64, fps: Int) -> CMTime {
    let time = time(us)
    guard let scale = CMTimeScale(exactly: fps), scale > 0 else { return time }
    let frame = time.convertScale(scale, method: .roundHalfAwayFromZero)
    return frame.convertScale(timescale, method: .roundHalfAwayFromZero) == time ? frame : time
  }

  static func time(_ us: Int64) -> CMTime {
    CMTime(value: us, timescale: timescale)
  }

}

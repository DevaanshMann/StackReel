// Resolve fixtures through the same mobile template, clip binding, trim and caption APIs as the editor.
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../../../../..");
require(require.resolve("tsx/cjs", { paths: [path.join(root, "packages/ui")] }));
const {
  createTemplateClip,
  createTemplateMusic,
  createTemplateSource,
  getVideoSlots,
  mobileTemplates,
  setTemplateClipTrim,
  setTemplateClipVolume,
  setTemplateMusicStart,
  setTemplateMusicVolume,
} = require(path.join(root, "apps/mobile/src/template-editor.ts"));
const { createTrimmedClipSource } = require(path.join(root, "apps/mobile/src/clip-source.ts"));
const { footageTemplate } = require(path.join(root, "apps/mobile/src/footage-reel.ts"));
const { createProject, resolve } = require(
  require.resolve("@stackreel/core", { paths: [path.join(root, "apps/mobile")] }),
);

const destination = process.argv[2];
mkdirSync(destination, { recursive: true });
for (const template of mobileTemplates.filter(({ id }) => id === "before-after" || id === "top-5-countdown")) {
  const balcony = template.id === "before-after";
  const clips = {};
  for (const [index, slot] of getVideoSlots(template).entries()) {
    const name = index % 2 ? "balcony-after.mp4" : "balcony-before.mp4";
    // The winner uses just four seconds of real source, then holds through the 25-second ending.
    const durationUs = slot.id === "item1" ? 4_000_000 : index % 2 ? 7_000_000 : 6_000_000;
    const clip = createTemplateClip(slot, name, name, { width: 720, height: 1280, startUs: 0, durationUs });
    clips[slot.id] = balcony && index === 1 ? setTemplateClipTrim(slot, clip, 30) : clip;
    if (balcony && index === 0) clips[slot.id] = setTemplateClipVolume(clip, 0);
  }
  const text = balcony ? { "labels/2": "Three pots, one summer" } : { "names/0": "FIRST LINE\nSECOND 🌿" };
  const music = createTemplateMusic("offset-tone.wav", "Offset test tone", { startUs: 0, durationUs: 10_000_000 });
  const selectedMusic = balcony
    ? setTemplateMusicStart(setTemplateMusicVolume(music, 50), 60, template.durationUs)
    : undefined;
  const source = createTemplateSource(template, clips, text, selectedMusic);
  if (!source) throw new Error(`Incomplete fixture for ${template.id}`);
  writeFileSync(path.join(destination, `${template.id}.json`), source);
  if (balcony) {
    const first = getVideoSlots(template)[0];
    const short = createTemplateClip(first, "short-before.mp4", "Short before", {
      width: 720,
      height: 1280,
      startUs: 0,
      durationUs: 3_500_000,
    });
    writeFileSync(
      path.join(destination, "held-dissolve.json"),
      createTemplateSource(template, { ...clips, [first.id]: short }, text),
    );
  }
}

function makeTone(name, seconds, frequency, amplitude, start = 0, end = seconds, sampleRate = 44_100, overlay) {
  const samples = seconds * sampleRate;
  const frequencies = Array.isArray(frequency) ? frequency : [frequency];
  const frameSize = frequencies.length * 2;
  const tone = Buffer.alloc(44 + samples * frameSize);
  tone.write("RIFF", 0);
  tone.writeUInt32LE(tone.length - 8, 4);
  tone.write("WAVEfmt ", 8);
  tone.writeUInt32LE(16, 16);
  tone.writeUInt16LE(1, 20);
  tone.writeUInt16LE(frequencies.length, 22);
  tone.writeUInt32LE(sampleRate, 24);
  tone.writeUInt32LE(sampleRate * frameSize, 28);
  tone.writeUInt16LE(frameSize, 32);
  tone.writeUInt16LE(16, 34);
  tone.write("data", 36);
  tone.writeUInt32LE(samples * frameSize, 40);
  for (let i = start * sampleRate; i < end * sampleRate; i++) {
    for (const [channel, hz] of frequencies.entries()) {
      const level = typeof amplitude === "function" ? amplitude(i / sampleRate, channel) : amplitude;
      const base = level * Math.sin((2 * Math.PI * hz * i) / sampleRate);
      const value = Math.round(32768 * (base + (overlay?.(i, channel, sampleRate) ?? 0)));
      tone.writeInt16LE(value, 44 + frameSize * i + 2 * channel);
    }
  }
  writeFileSync(path.join(destination, name), tone);
}
makeTone("offset-tone.wav", 10, 440, 0.5, 3, 5);
makeTone("background.wav", 8, 110, 0.04);
makeTone("first.wav", 2, 440, 0.4);
makeTone("second.wav", 3, 880, 0.18);
makeTone("stereo.wav", 2, [600, 900], 0.18);
makeTone("stereo-pitch.wav", 4, [440, 680], 0.2, 0, 4, 48_000);
// Close pitches share a 100 ms period. Follow them with isolated 4 ms left and 8 ms right cues.
function adjacentToneLevel(seconds, channel) {
  if (seconds < 1.6) return 0.2;
  if (channel === 0) return seconds >= 2.402 && seconds < 2.406 ? 0.65 : 0;
  return seconds >= 3.196 && seconds < 3.204 ? 0.65 : 0;
}
makeTone("stereo-adjacent.wav", 4, [1000, 1010], adjacentToneLevel, 0, 4, 48_000);
// Alternate 4 ms left and 8 ms right cues over uninterrupted stereo tones.
function layeredCue(frame, channel, rate) {
  if (Math.floor(frame / rate) % 2 !== channel) return 0;
  const t = (frame % rate) + 0.5 - 0.643 * rate;
  const width = (channel === 0 ? 0.004 : 0.008) * rate;
  if (Math.abs(t) >= width / 2) return 0;
  return 0.75 * Math.cos((Math.PI * t) / width) * Math.sin((2 * Math.PI * 3000 * t) / rate);
}
makeTone("stereo-layered.wav", 4, [440, 680], 0.045, 0, 4, 48_000, layeredCue);
makeTone("speed-cue.wav", 1, 440, 0.4, 0.3, 0.6);

// Each selected trim plays for one second. Four 12-frame overlaps leave 102 output frames.
const slideShots = [2, 0.5, 1, 0.5, 1.5].map((speed, index) => ({
  id: `shot-${index + 1}`,
  frames: 30 * speed,
  speed,
  ...(index && { transition: { type: "slide", direction: ["left", "right", "up", "down"][index - 1], frames: 12 } }),
}));
const slides = footageTemplate(slideShots);
const slideClips = Object.fromEntries(
  getVideoSlots(slides).map((slot, index) => {
    const name = index % 2 ? "light.mp4" : "dark.mp4";
    const clip = createTemplateClip(slot, name, name, { width: 144, height: 256, startUs: 0, durationUs: 2_000_000 });
    const trimmed = { ...clip, trimOutUs: slideShots[index].speed * 1_000_000 };
    return [slot.id, setTemplateClipVolume(trimmed, [50, 100, 0, 100, 50][index])];
  }),
);
writeFileSync(
  path.join(destination, "audible-slides.json"),
  createTemplateSource(
    slides,
    slideClips,
    {},
    createTemplateMusic("background.wav", "Bed", { startUs: 0, durationUs: 8_000_000 }),
  ),
);

const audioTemplate = {
  schemaVersion: 1,
  id: "gapped-audio",
  name: "Gapped audio",
  canvas: { width: 720, height: 1280, fps: 30, background: "#000000" },
  durationUs: 8_000_000,
  audio: { music: { slot: "music", startUs: 0, gainDb: 0 } },
  slots: [
    { id: "gapped", kind: "video", label: "Late audio", minDurationUs: 5_000_000 },
    { id: "tone", kind: "video", label: "Distinct tone", minDurationUs: 3_000_000 },
    { id: "music", kind: "audio", label: "Soundtrack", optional: true },
  ],
  tracks: [
    {
      id: "main",
      type: "video",
      items: [
        { slot: "gapped", startUs: 0, durationUs: 5_000_000, fit: "cover" },
        { slot: "tone", startUs: 5_000_000, durationUs: 3_000_000, fit: "cover" },
      ],
    },
  ],
};
const audioClips = Object.fromEntries(
  getVideoSlots(audioTemplate).map((slot) => [
    slot.id,
    createTemplateClip(slot, `${slot.id}.mp4`, slot.id, {
      width: 720,
      height: 1280,
      startUs: 0,
      durationUs: slot.minDurationUs,
    }),
  ]),
);
writeFileSync(
  path.join(destination, "gapped-audio.json"),
  createTemplateSource(
    audioTemplate,
    audioClips,
    {},
    createTemplateMusic("background.wav", "Bed", { startUs: 0, durationUs: 8_000_000 }),
  ),
);

const highRate = createTrimmedClipSource(
  "shifted-60fps.mp4",
  { width: 720, height: 1280, startUs: 1_000_000, durationUs: 3_000_000 },
  { startFrame: 45, endFrame: 75 },
);
writeFileSync(path.join(destination, "shifted-60fps.json"), highRate);

// Model a non-destructive Photos trim. Keep the source GOP, but present only 1.0–2.2 s.
const edited = readFileSync(path.join(root, "apps/mobile/assets/samples/balcony-after.mp4"));
function box(type) {
  const offset = edited.indexOf(type);
  if (offset < 4 || edited[offset + 4] !== 0) throw new Error(`Expected version 0 ${type} in the balcony fixture`);
  return offset + 4;
}
const duration = (edited.readUInt32BE(box("mvhd") + 12) * 12) / 10;
const editList = box("elst");
const oneSecond = edited.readUInt32BE(box("mdhd") + 12);
// Play the samples slightly faster while the track edit still holds the last picture through 7 s.
const heldEnd = Buffer.from(edited);
heldEnd.writeUInt32BE(Math.round((oneSecond * 420) / 419), box("mdhd") + 12);
writeFileSync(path.join(destination, "held-end.mp4"), heldEnd);
const dwell = Buffer.from(edited);
dwell.writeUInt32BE(0, editList + 16);
writeFileSync(path.join(destination, "dwell.mp4"), dwell);

edited.writeUInt32BE(duration, box("mvhd") + 16);
edited.writeUInt32BE(duration, box("tkhd") + 20);
edited.writeUInt32BE(duration, editList + 8);
const firstPicture = edited.readUInt32BE(editList + 12);
edited.writeUInt32BE(firstPicture + oneSecond, editList + 12);
writeFileSync(path.join(destination, "photos-cut.mp4"), edited);
writeFileSync(
  path.join(destination, "photos-cut.json"),
  createTrimmedClipSource(
    "photos-cut.mp4",
    { width: 720, height: 1280, startUs: 0, durationUs: 1_200_000 },
    { startFrame: 0, endFrame: 36 },
  ),
);

// At 24 fps a one-tick trim can fall entirely inside the picture spanning the edit origin.
const slowClock = (oneSecond * 24) / 30;
edited.writeUInt32BE(slowClock, box("mdhd") + 12);
edited.writeUInt32BE(firstPicture + slowClock + Math.round(slowClock * 0.004), editList + 12);
writeFileSync(path.join(destination, "photos-between.mp4"), edited);
writeFileSync(
  path.join(destination, "photos-between.json"),
  createTrimmedClipSource(
    "photos-between.mp4",
    { width: 720, height: 1280, startUs: 0, durationUs: 1_200_000 },
    { startFrame: 0, endFrame: 1 },
  ),
);

for (const [id, startFrame, endFrame] of [
  ["numbered-24fps", 0, 30],
  ["numbered-trim-first", 1, 30],
  ["numbered-from-100ms", 3, 9],
  ["numbered-between-samples", 14, 15],
]) {
  writeFileSync(
    path.join(destination, `${id}.json`),
    createTrimmedClipSource(
      "numbered.mp4",
      { width: 160, height: 288, startUs: 0, durationUs: 1_000_000 },
      { startFrame, endFrame },
    ),
  );
}
// Obvious hard cuts occur at the following frame after each fractional seek under test.
const cutShots = [2, 103, 15].map((frames, index) => ({ id: `shot-${index + 1}`, frames }));
const cutTemplate = footageTemplate(cutShots);
const cutClips = Object.fromEntries(
  getVideoSlots(cutTemplate).map((slot, index) => {
    const name = index === 1 ? "balcony-after.mp4" : "balcony-before.mp4";
    const clip = createTemplateClip(slot, name, name, {
      width: 720,
      height: 1280,
      startUs: 0,
      durationUs: index === 1 ? 7_000_000 : 6_000_000,
    });
    return [slot.id, { ...clip, trimOutUs: Math.round((cutShots[index].frames * 1_000_000) / 30) }];
  }),
);
writeFileSync(path.join(destination, "fractional-cuts.json"), createTemplateSource(cutTemplate, cutClips));
// The middle shot is on top in the first dissolve and underneath in the second.
const threeShots = ["first", "middle", "last"].map((id) => ({ id, frames: 30 }));
const twoDissolves = footageTemplate(threeShots);
const movingShots = twoDissolves.tracks.find((track) => track.type === "video").items;
for (const shot of movingShots.slice(1)) shot.transitionIn = { type: "crossfade", durationUs: 300_000 };
const threeClips = Object.fromEntries(
  getVideoSlots(twoDissolves).map((slot, index) => {
    const name = index === 1 ? "balcony-after.mp4" : "balcony-before.mp4";
    const clip = createTemplateClip(slot, name, name, {
      width: 720,
      height: 1280,
      startUs: 0,
      durationUs: index === 1 ? 7_000_000 : 6_000_000,
    });
    return [slot.id, { ...clip, trimInUs: 0, trimOutUs: 1_300_000 }];
  }),
);
writeFileSync(path.join(destination, "two-dissolves.json"), createTemplateSource(twoDissolves, threeClips));
// Trimming past AAC priming avoids a leading silence item that can set the mixer to stereo on its own.
for (const [name, trimInUs] of [
  ["mixed-cuts", 0],
  ["trimmed-mixed-cuts", 100_000],
]) {
  const mixedClips = Object.fromEntries(
    Object.entries(threeClips).map(([id, clip]) => [id, { ...clip, trimInUs, trimOutUs: trimInUs + 1_000_000 }]),
  );
  writeFileSync(path.join(destination, `${name}.json`), createTemplateSource(footageTemplate(threeShots), mixedClips));
}

const withGaps = footageTemplate(threeShots);
withGaps.canvas.background = "#42607A";
withGaps.durationUs = 4_000_000;
const gappedShots = withGaps.tracks.find((track) => track.type === "video").items;
for (const [index, startUs] of [200_000, 1_200_000, 2_800_000].entries()) {
  gappedShots[index].startUs = startUs;
}
gappedShots[1].transitionIn = { type: "crossfade", durationUs: 300_000 };
writeFileSync(path.join(destination, "dissolve-with-gaps.json"), createTemplateSource(withGaps, threeClips));

const slowShots = [
  { id: "shot-1", frames: 12 },
  { id: "shot-2", frames: 6 },
];
const slowTemplate = footageTemplate(slowShots);
slowTemplate.tracks.find((track) => track.type === "video").items[0].speed = 0.25;
const slowClips = Object.fromEntries(
  getVideoSlots(slowTemplate).map((slot, index) => {
    const name = index === 0 ? "balcony-before.mp4" : "balcony-after.mp4";
    const clip = createTemplateClip(slot, name, name, {
      width: 720,
      height: 1280,
      startUs: 0,
      durationUs: index === 0 ? 6_000_000 : 7_000_000,
    });
    return [slot.id, { ...clip, trimOutUs: index === 0 ? 100_000 : 200_000 }];
  }),
);
writeFileSync(path.join(destination, "slow-tail.json"), createTemplateSource(slowTemplate, slowClips));
const timedTemplate = footageTemplate([{ id: "shot-1", frames: 60 }]);
const timedItem = timedTemplate.tracks.find((track) => track.type === "video").items[0];
timedItem.speed = 0.5;
const [timedSlot] = getVideoSlots(timedTemplate);
const timedClip = createTemplateClip(timedSlot, "numbered.mp4", "Numbered footage with audio cue", {
  width: 160,
  height: 288,
  startUs: 0,
  durationUs: 1_000_000,
});
writeFileSync(
  path.join(destination, "half-speed.json"),
  createTemplateSource(timedTemplate, { [timedSlot.id]: timedClip }),
);
const repeated = footageTemplate([
  { id: "shot-1", frames: 120, speed: 2 },
  { id: "shot-2", frames: 120, speed: 0.5, transition: { type: "slide", direction: "left", frames: 12 } },
]);
const fourSeconds = { ...timedClip, sourceEndUs: 4_000_000, trimOutUs: 4_000_000 };
writeFileSync(
  path.join(destination, "double-speed.json"),
  createTemplateSource(footageTemplate([{ id: "shot-1", frames: 120, speed: 2 }]), { "shot-1": fourSeconds }),
);
writeFileSync(
  path.join(destination, "repeated-slide.json"),
  createTemplateSource(repeated, { "shot-1": fourSeconds, "shot-2": fourSeconds }),
);
timedItem.fadeInUs = 1_600_000;
writeFileSync(
  path.join(destination, "half-speed-fade.json"),
  createTemplateSource(timedTemplate, { [timedSlot.id]: timedClip }),
);
for (const [frames, trimInUs, trimOutUs, rate, fps, startUs] of [
  [26, 100_000, 300_000, 0.25, 30, 0],
  [31, 100_000, 300_000, 0.25, 30, 0],
  [45, 0, 366_667, 0.75, 30, 0],
  [30, 120_000, 280_000, 0.75, 25, 40_000],
  [151, 133_333, 2_633_333, 1.25, 30, 0],
]) {
  const loopTemplate = footageTemplate([{ id: "shot-1", frames }]);
  const loopSlot = loopTemplate.slots.find((slot) => slot.kind === "video");
  loopSlot.shortClipPolicy = "loop";
  loopTemplate.canvas.fps = fps;
  loopTemplate.durationUs = Math.round((frames * 1_000_000) / fps);
  const item = loopTemplate.tracks.find((track) => track.type === "video").items[0];
  Object.assign(item, { speed: rate, startUs, durationUs: loopTemplate.durationUs - startUs });
  // Custom projects support video loops. The mobile editor uses freeze for video slots.
  const project = createProject(loopTemplate);
  const assetUri = "slot:shot-1";
  project.bindings[loopSlot.id] = { assetUri, trimInUs, trimOutUs };
  const plan = resolve(project, { assets: { [assetUri]: { width: timedClip.width, height: timedClip.height } } });
  if (plan.layers.find((layer) => layer.kind === "video").source.afterEnd !== "loop")
    throw new Error("Expected a video loop");
  writeFileSync(
    path.join(destination, `shortened-video-loop-${frames}.json`),
    JSON.stringify({ plan, assets: { [assetUri]: "numbered.mp4" } }),
  );
}
const dissolveTemplate = footageTemplate([
  { id: "outgoing", frames: 21 },
  { id: "incoming", frames: 18 },
]);
dissolveTemplate.slots.find((slot) => slot.id === "outgoing").shortClipPolicy = "loop";
const dissolveItems = dissolveTemplate.tracks.find((track) => track.type === "video").items;
dissolveItems[0].speed = 0.25;
dissolveItems[1].transitionIn = { type: "crossfade", durationUs: 400_000 };
const dissolveProject = createProject(dissolveTemplate);
dissolveProject.bindings = {
  outgoing: { assetUri: "slot:outgoing", trimInUs: 100_000, trimOutUs: 300_000 },
  incoming: { assetUri: "slot:incoming", trimInUs: 0, trimOutUs: 1_000_000 },
};
const dissolveAssets = { "slot:outgoing": "numbered.mp4", "slot:incoming": "white.mp4" };
const dissolvePlan = resolve(dissolveProject, {
  assets: Object.fromEntries(Object.keys(dissolveAssets).map((id) => [id, { width: 160, height: 288 }])),
});
writeFileSync(
  path.join(destination, "loop-dissolve.json"),
  JSON.stringify({ plan: dissolvePlan, assets: dissolveAssets }),
);
const offsetTemplate = footageTemplate([
  { id: "shot-1", frames: 48 },
  { id: "shot-2", frames: 6 },
]);
offsetTemplate.tracks.find((track) => track.type === "video").items[0].speed = 0.25;
const [offsetSlot, nextSlot] = getVideoSlots(offsetTemplate);
const nextClip = createTemplateClip(nextSlot, "balcony-after.mp4", "Garden", {
  width: 720,
  height: 1280,
  startUs: 0,
  durationUs: 7_000_000,
});
writeFileSync(
  path.join(destination, "off-grid-speed.json"),
  createTemplateSource(offsetTemplate, {
    [offsetSlot.id]: { ...timedClip, trimInUs: 100_000, trimOutUs: 500_000 },
    [nextSlot.id]: { ...nextClip, trimOutUs: 200_000 },
  }),
);
for (const [name, shot, frames] of [
  ["short-before-source", "before", 105],
  ["winner-source", "before", 120],
  ["gapped-source", "before", 150],
  ["tone-source", "after", 90],
]) {
  writeFileSync(
    path.join(destination, `${name}.json`),
    createTrimmedClipSource(
      `balcony-${shot}.mp4`,
      { width: 720, height: 1280, startUs: 0, durationUs: shot === "before" ? 6_000_000 : 7_000_000 },
      { startFrame: 0, endFrame: frames },
    ),
  );
}

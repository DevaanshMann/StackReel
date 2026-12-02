// Resolve fixtures through the same mobile template, clip binding, trim and caption APIs as the editor.
const { mkdirSync, writeFileSync } = require("node:fs");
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
}

// A tone only between seconds 3 and 5 distinguishes both ends of the editor's selected music offset.
const sampleRate = 44_100;
const samples = 10 * sampleRate;
const tone = Buffer.alloc(44 + samples * 2);
tone.write("RIFF", 0);
tone.writeUInt32LE(tone.length - 8, 4);
tone.write("WAVEfmt ", 8);
tone.writeUInt32LE(16, 16);
tone.writeUInt16LE(1, 20);
tone.writeUInt16LE(1, 22);
tone.writeUInt32LE(sampleRate, 24);
tone.writeUInt32LE(sampleRate * 2, 28);
tone.writeUInt16LE(2, 32);
tone.writeUInt16LE(16, 34);
tone.write("data", 36);
tone.writeUInt32LE(samples * 2, 40);
for (let i = 3 * sampleRate; i < 5 * sampleRate; i++) {
  tone.writeInt16LE(Math.round(16_384 * Math.sin((2 * Math.PI * 440 * i) / sampleRate)), 44 + 2 * i);
}
writeFileSync(path.join(destination, "offset-tone.wav"), tone);

const highRate = createTrimmedClipSource(
  "shifted-60fps.mp4",
  { width: 720, height: 1280, startUs: 1_000_000, durationUs: 3_000_000 },
  { startFrame: 45, endFrame: 75 },
);
writeFileSync(path.join(destination, "shifted-60fps.json"), highRate);

const repository = "https://github.com/DevaanshMann/StackReel";
const prompt = ["What were you trying to do?", "What happened? What did you expect?", "How can we reproduce it?"].join(
  "\n\n",
);

// Keep this public draft independent of the device, its logs and the open project.
export const supportLinks = {
  feedback: `${repository}/issues/new?body=${encodeURIComponent(prompt)}`,
  privacy: `${repository}/blob/main/docs/privacy.md`,
};

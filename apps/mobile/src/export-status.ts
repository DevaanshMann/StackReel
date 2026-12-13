export function exportStatus(progress: number, cancelling: boolean) {
  if (cancelling) return { label: "Cancelling export", value: undefined };
  if (!Number.isFinite(progress) || progress <= 0) return { label: "Exporting MP4", value: undefined };
  if (progress >= 1) return { label: "Finishing MP4", value: undefined };

  const now = progress < 0.01 ? 0 : Math.min(99, Math.round(progress * 100));
  return { label: "Exporting MP4", value: { min: 0, max: 100, now, text: now === 0 ? "Less than 1%" : `${now}%` } };
}

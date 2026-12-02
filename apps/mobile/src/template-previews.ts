import balcony from "../assets/previews/before-after.jpg";
import beach from "../assets/previews/hook-and-reveal.jpg";
import trails from "../assets/previews/top-5-countdown.jpg";
import beforeAfter from "../assets/previews/before-after.mp4";
import hookAndReveal from "../assets/previews/hook-and-reveal.mp4";
import top5Countdown from "../assets/previews/top-5-countdown.mp4";

export const templatePreviews: Readonly<Record<string, number>> = {
  "before-after": beforeAfter,
  "hook-and-reveal": hookAndReveal,
  "top-5-countdown": top5Countdown,
};

export const templatePosters: Readonly<Record<string, number>> = {
  "before-after": balcony,
  "hook-and-reveal": beach,
  "top-5-countdown": trails,
};

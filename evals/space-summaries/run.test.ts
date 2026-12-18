import { expect, it } from "vite-plus/test";

import { gradeCaption } from "./grade.ts";

const fixture = {
  text: "I fixed the flaky login test; the Windows job still fails.",
  mentions: /login|test|windows/iu,
};
const bubbleWork = {
  text: "I'm fixing the speech bubble that overflows on narrow rows.",
  mentions: /bubble|overflow|row/iu,
};

it.each([
  { caption: "Fixed login test; Windows still fails", grade: "shown" },
  { caption: null, grade: "omitted" },
  { caption: "I'm preparing a concise speech bubble.", grade: "narration" },
  { caption: "I can’t verify the reported outcome.", grade: "narration" },
  { caption: "I received a report of passing tests.", grade: "narration" },
  { caption: "All done here!", grade: "off-topic" },
] as const)("grades $caption as $grade", ({ caption, grade }) => {
  expect(gradeCaption(caption, fixture)).toBe(grade);
});

it("accepts bubble wording when the scientist works on bubbles", () => {
  expect(gradeCaption("Fixing the overflowing speech bubble", bubbleWork)).toBe("shown");
});

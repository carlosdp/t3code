// The captioner describing its own job, or the user's request, instead of the scientist's work.
const selfNarration = [
  /\b(?:preparing|writing|drafting|composing|crafting)\b[^.!?]{0,24}?\b(?:update|status|summary|bubble|caption|reply|response|label)\b/iu,
  /\b(?:can(?:not|'t|’t)|could(?:n't|n’t| not)|unable to) (?:verify|confirm|check|see|access|tell)\b/iu,
  /\b(?:haven't|haven’t|have not|don't|don’t) (?:verified|confirmed|have a confirmed)\b/iu,
  /\b(?:received|read|got) (?:a|the|your) (?:report|message|update)\b/iu,
  /\b(?:your request|untrusted|json|provided text)\b/iu,
];
const taskWords = ["bubble", "caption", "speech", "report"];

export type Grade = "shown" | "omitted" | "narration" | "off-topic";

export function gradeCaption(
  caption: string | null,
  fixture: { readonly text: string; readonly mentions: RegExp },
): Grade {
  if (caption === null) return "omitted";
  const source = fixture.text.toLowerCase();
  if (selfNarration.some((pattern) => pattern.test(caption) && !pattern.test(fixture.text)))
    return "narration";
  if (taskWords.some((word) => caption.toLowerCase().includes(word) && !source.includes(word)))
    return "narration";
  return fixture.mentions.test(caption) ? "shown" : "off-topic";
}

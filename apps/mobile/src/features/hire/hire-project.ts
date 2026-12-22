export interface ProjectChoice {
  readonly index: number;
  /** Certain enough for a thread to start there without anyone looking at it first. */
  readonly sure: boolean;
}

interface Mention {
  readonly index: number;
  readonly start: number;
  readonly end: number;
  readonly sure: boolean;
  /** Only the first word of the title was said. */
  readonly partial: boolean;
}

const LETTER = "[\\p{L}\\p{N}]";
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordsOf = (title: string) => title.split(/[\s/_-]+/).filter(Boolean);
const isCapitalized = (text: string) => text[0] !== text[0]!.toLowerCase();

/** "field-notes" is said "field notes", and "web3" may be heard as "web 3". */
function spokenForm(words: ReadonlyArray<string>) {
  return words
    .map((word) =>
      word
        .split(/(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/u)
        .map(escape)
        .join("[\\s-]?"),
    )
    .join("[\\s/_-]+");
}

function mentionsOf(said: string, titles: ReadonlyArray<string>): Mention[] {
  const names = titles.map(wordsOf);
  return names.flatMap((name, index): Mention[] => {
    const first = name[0];
    if (!first || name.join("").length < 2) return [];
    const search = (pattern: string) => [...said.matchAll(new RegExp(pattern, "giu"))];
    const mention = (match: RegExpExecArray, sure: boolean, partial = false) => ({
      index,
      start: match.index,
      end: match.index + match[0].length,
      sure,
      partial,
    });
    // Scripts without capitals or spaces between words cannot tell a name from an ordinary word.
    if (first.toLowerCase() === first.toUpperCase())
      return search(spokenForm(name)).map((match) => mention(match, false));
    const bounded = (words: ReadonlyArray<string>) =>
      search(`(?<!${LETTER})${spokenForm(words)}(?!${LETTER})`);
    if (name.length > 1) {
      const whole = bounded(name);
      if (whole.length > 0) return whole.map((match) => mention(match, true));
      if (first.length < 4) return [];
    }
    const partial = name.length > 1;
    const shared =
      partial &&
      names.some((other, at) => at !== index && other[0]?.toLowerCase() === first.toLowerCase());
    return bounded([first]).flatMap((match) => {
      // "in Atlas" puts work somewhere; "in the field" does not.
      const place = /(?:^|\s)(?:in|on|for|to|into|from)\s+$/iu.test(said.slice(0, match.index));
      const capitalized = isCapitalized(match[0]);
      if (place && capitalized) return [mention(match, !shared, partial)];
      return (place || capitalized) && first.length > 2 ? [mention(match, false, partial)] : [];
    });
  });
}

/**
 * The project a spoken request is for. It is only certain when the request names exactly one
 * project the way people name places ("in Atlas"), or names none and New chat has its own answer.
 * A word that merely matches a title is worth highlighting, but not worth starting work on.
 */
export function chooseProject(
  said: string,
  titles: ReadonlyArray<string>,
  /** The project New chat itself would open with, when it has one. */
  usual: number | null,
): ProjectChoice {
  const all = mentionsOf(said, titles);
  // Saying "Atlas Web" does not also name "Atlas", and saying "Atlas" names it over "Atlas Web".
  const mentions = all.filter(
    (mention) =>
      !all.some(
        (other) =>
          other.index !== mention.index &&
          other.start <= mention.start &&
          other.end >= mention.end &&
          (other.end - other.start > mention.end - mention.start ||
            (mention.partial && !other.partial)),
      ),
  );
  if (mentions.length === 0)
    return { index: usual ?? 0, sure: usual !== null || titles.length === 1 };
  const certain = mentions.filter((mention) => mention.sure);
  // People correct themselves, so the last one named is the best guess.
  const best = (certain.length > 0 ? certain : mentions).reduce((last, mention) =>
    mention.start > last.start ? mention : last,
  );
  const named = new Set(mentions.map((mention) => mention.index));
  return { index: best.index, sure: named.size === 1 && best.sure };
}

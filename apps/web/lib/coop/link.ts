import { COOP_CODE_ALPHABET, COOP_CODE_LENGTH, normalizeCoopCode } from "@jim/core";

// Co-op links (issue #976): `/coop/<code>`. An installed iPhone app can't be
// opened from a link, so the code can also be typed or pasted into Jim.

const CODE = `[${COOP_CODE_ALPHABET}${COOP_CODE_ALPHABET.toLowerCase()}]{${COOP_CODE_LENGTH}}`;
const PAGE = new RegExp(`^/coop/${CODE}/?$`);
const IN_TEXT = new RegExp(`/coop/(${CODE})(?:[/?#]|$)`);

/** A co-op link's own page. */
export function isCoopPagePath(pathname: string): boolean {
  return PAGE.test(pathname);
}

/** The code in a pasted link, or a typed code on its own. */
export function coopCodeFromText(text: string): string | null {
  const trimmed = text.trim();
  return normalizeCoopCode(trimmed) ?? normalizeCoopCode(IN_TEXT.exec(trimmed)?.[1]);
}

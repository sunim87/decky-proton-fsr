/** Display search only. Steam's ™ becomes the letters TM if folded first.
 * Match full-width text and Unicode numerals in both libraries. */
export function gameSearchText(text: string) {
  return text.replace(/[™®]/g, "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/** Markdown read as the sentence it says, for a few lines of preview. */
export function plainText(markdown: string, limit = 280) {
  // The start is all a preview shows; the whole of a long answer would be
  // read again on every streamed piece.
  const text = markdown
    .slice(0, limit * 6)
    .replace(/(```|~~~)[\s\S]*?(\1|$)/g, " ")
    // A tag, comment or <?xml?> declaration, not a comparison like `a < b and c > d`.
    .replace(/<(?:[!?][^<>\n]*|\/?[A-Za-z][\w:.-]*(?:\s[^<>\n]*)?\/?)>/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/(^|\W)[*_](\S[^*_]*)[*_](?=\W|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > limit ? text.slice(0, limit).trimEnd() + "…" : text;
}

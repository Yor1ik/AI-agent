const normalize = (line) =>
  line
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

function questionKey(line) {
  return normalize(line).replace(
    /(?:무엇이었나요|무엇인가요|어떤가요|무엇일까요|인가요|나요|까요)$/,
    "",
  );
}

export function repeatsQuestion(candidate, previous) {
  const a = questionKey(candidate);
  const b = questionKey(previous);
  if (a === b) return true;
  // Compare three-character sequences so spacing and minor wording changes
  // do not turn the same question into a new turn.
  if (Math.min(a.length, b.length) < 9) return false;
  const grams = (line) =>
    new Set(
      Array.from({ length: line.length - 2 }, (_, i) => line.slice(i, i + 3)),
    );
  const left = grams(a);
  const right = grams(b);
  return (
    [...left].filter((gram) => right.has(gram)).length /
      Math.min(left.size, right.size) >=
    0.55
  );
}

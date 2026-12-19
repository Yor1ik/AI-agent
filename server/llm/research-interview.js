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

function repeats(candidate, previous) {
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

export function reviewInterview({
  candidate,
  declaration,
  previousDraft,
  dialogue,
  turns,
  answer,
}) {
  const priorQuestions = [
    ...dialogue
      .filter(({ role }) => role === "assistant")
      .map(({ content }) => content),
    ...turns.map(({ question }) => question),
  ].filter((line) => line.endsWith("?"));
  const usable = (line) =>
    line &&
    /^[^?\r\n]+\?$/.test(line) &&
    !priorQuestions.some((previous) => repeats(line, previous));
  const firstQuestions = [
    "조사 결과에서 어떤 점을 확인할 수 있으면 도움이 될까요?",
    "조사할 범위를 정할 때 어떤 조건부터 구분하고 싶으신가요?",
  ];
  const question = usable(candidate.question)
    ? candidate.question
    : !turns.length
      ? firstQuestions.find(usable)
      : null;
  const draft = candidate.problem.trim();
  const original = normalize(declaration).replace(
    /(?:라고)?생각(?:해요|합니다)$/,
    "",
  );
  const proposed = normalize(draft).replace(
    /(?:라고)?생각(?:해요|합니다)$/,
    "",
  );
  const prior = previousDraft ? normalize(previousDraft) : null;
  const newTerms = (answer?.match(/[\p{L}\p{N}]+/gu) ?? [])
    .map((term) =>
      normalize(term).replace(
        /(?:으로|에서|에게|까지|보다|은|는|이|가|을|를|도|만|의)$/,
        "",
      ),
    )
    .filter(
      (term) =>
        term.length >= 2 && !original.includes(term) && !prior?.includes(term),
    );
  if (
    answer &&
    (!draft ||
      proposed === original ||
      proposed === prior ||
      proposed === normalize(answer) ||
      (newTerms.length > 0 &&
        !newTerms.some((term) => proposed.includes(term))))
  ) {
    const retained =
      previousDraft && prior !== normalize(declaration)
        ? previousDraft
        : declaration;
    const combined = `${retained}\n\n조사 범위에 반영할 답변\n${answer}`;
    return { question, problem: combined.length <= 30000 ? combined : answer };
  }
  return { question, problem: draft };
}

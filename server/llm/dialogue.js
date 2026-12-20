import { AppError } from "../errors.js";
import { dialogueCandidates } from "../schemas.js";
import { complete } from "./client.js";
import { dialoguePrompt } from "./prompts.js";
import { repeatsQuestion } from "./questions.js";

const explanationPrompt = `마지막 사용자 요청에 답하는 한국어 존댓말 설명자입니다.
입력의 '앞선 대화'는 설명에 필요한 맥락이며, 답할 대상은 '요청'뿐입니다.
앞선 문답이나 요청 자체를 반복하거나 후속 질문을 하지 마세요. 개념을 비교할 때는 그 역할을 구분하고, 예시를 요청받으면 대화의 소재를 살린 가상 사례를 하나 들어 주세요. 웹 검색 없이 확인할 수 없는 최신 정보는 그렇게 밝히세요.
text와 alternate에 같은 요청에 대한 서로 다른 간결한 설명을 담고 focus는 '설명'으로 표시하세요.`;
const focusInstructions = {
  경험: "사용자가 자기 취향을 아직 모릅니다. 기준이나 선택지를 먼저 제시하지 말고, 즐겁거나 다시 해 보고 싶었던 구체적인 순간 하나를 떠올리게 물으세요.",
  뜻: "사용자가 표현의 뜻이나 주장의 적용 범위를 구분하려고 합니다. 그 뜻이나 경계를 구분하는 기준 하나를 살피세요.",
  근거: "사용자가 관찰을 특정 원인과 연결하고 있습니다. 어떤 관찰이 그 연결을 뒷받침하는지 물으세요. 원인을 이미 확인했다고 다루지 마세요.",
  한계: "사용자가 원인을 모르거나, 비교·확인한 사실이 없다고 답했습니다. 지금 확인한 것으로 어디까지 말할 수 있는지 한 번만 물으세요. 앞서 답한 근거나 경험, 추가 확인은 다시 요구하지 마세요.",
  예외: "사용자가 모든 경우에 적용된다고 말하면서 이유도 제시했습니다. 그 이유를 다시 묻지 말고, 기준이 통하지 않는 경우 하나를 떠올리게 하세요.",
  긴장: "사용자가 앞선 질문에 기준이 통하기 어려운 상황을 답했습니다. 같은 예외를 다시 묻지 말고, 처음 기준이 성립하는 경우와 이번에 말한 경우를 구분하는 조건 하나를 살피세요.",
};
const fallbackQuestions = {
  경험: "최근 즐거웠던 경험을 떠올리면, 어떤 순간이 가장 기억에 남나요?",
  뜻: "그 표현에 해당한다고 판단하려면 어떤 기준이 가장 중요할까요?",
  근거: "그 판단을 내릴 때 어떤 관찰이 가장 근거가 되었나요?",
  예외: "말씀하신 기준이 들어맞지 않는 경우라면 어떤 경우가 있을까요?",
  긴장: "처음 기준이 들어맞는 경우와 방금 말씀하신 경우를 가르는 조건은 무엇일까요?",
  한계: "지금 기억하거나 확인한 것만으로 어디까지 말할 수 있을까요?",
};
const normalizeQuestion = (value) =>
  value
    .normalize("NFKC")
    .replace(/^.*?(?:라는 점에서|라고 하셨는데[,:]?|을 바탕으로)\s*/, "")
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]/gu, "");

const explanationRequest =
  /설명\s*(?:해|부탁)|예시로|예(?:시|를)\s*(?:하나\s*)?들어|(?:차이를\s*)?알려\s*(?:줘|주세요)|(?:요약|정리|비교|정의|확인)\s*해|무슨 뜻|어떤 뜻|뭐가 달라/;
const observationNotMade =
  /(?:비교|측정|기록|관찰|확인|검증|시험)\s*(?:하지\s*않|하진\s*않|하지는\s*않|못\s*했|한\s*적(?:은|이|도)?\s*없|해\s*보지\s*않|해\s*본\s*적(?:은|이|도)?\s*없)|(?:써|사용해|재|살펴|테스트해)\s*본\s*적(?:은|이|도)?\s*없/;

function preferredFocus(latest, previousQuestion) {
  if (
    /내가|나는|제가|저는|나한테|저한테|나에게|저에게|내\s*취향|제\s*취향/.test(
      latest,
    ) &&
    /좋아하|즐기|끌리|선호하|취향|잘 맞/.test(latest) &&
    /[?？]|걸까|을까|를까|어떤|무엇|뭘|모르|알고 싶|고민/.test(latest)
  )
    return "경험";
  if (explanationRequest.test(latest)) return "설명";
  if (
    observationNotMade.test(latest) ||
    /기억(?:이|은)?\s*(?:안\s*나|나지\s*않)|근거(?:가|는)?\s*(?:없|부족)|구분(?:이|은)?\s*(?:안\s*되|어렵)|(?:원인|영향|어느 쪽)[^.!?]{0,20}(?:인지|건지)[^.!?]*(?:모르|확신)|(?:인지|건지)[^.!?]*(?:인지|건지)[^.!?]*(?:모르|확신)/.test(
      latest,
    )
  )
    return "한계";
  if (
    /항상|언제나|무조건|반드시|예외 없이/.test(latest) &&
    /때문|이유|으니까|니까|근거/.test(latest)
  )
    return "예외";
  if (
    !/없어요|없습니다|없다고|떠오르지|생각나지|모르겠/.test(latest) &&
    /(?:들어맞지 않|적용(?:되기|하기) 어려|적용(?:되기|하기) 어렵|성립하지 않|예외가 될)/.test(
      previousQuestion,
    )
  )
    return "긴장";
  if (
    /(?:뭔지|무엇인지|뜻이)\s*애매|같은 말인지\s*모르|때만|경우에만|상황에서만/.test(
      latest,
    )
  )
    return "뜻";
  if (/때문이라고|덕분이라고|원인(?:이라고|인 것| 같)|영향이라고/.test(latest))
    return "근거";
}

function isUsableQuestion(question, previous, focus) {
  if (!question || !/^[^?\r\n]+\?$/.test(question)) return false;
  if (
    previous.some(
      (line) =>
        normalizeQuestion(line) === normalizeQuestion(question) ||
        repeatsQuestion(question, line),
    )
  )
    return false;
  if (/[.!。！](?:\s|[”’"']?라고)/.test(question)) return false;
  if (
    !/무엇|어떤|어떻|어디|언제|어느|왜|무슨|얼마|몇|어려운 경우/.test(question)
  )
    return false;
  if (
    /아니면|둘 중|무엇이며|어떤[^?]*이며|해 보(?:시는|면 좋|는 것이)|확인해 보(?:셨|는)|도움이 될까요|그렇지 않을까요/.test(
      question,
    )
  )
    return false;
  if (
    focus === "한계" &&
    (!/어디까지|어떤 점까지|말할 수 있|아직 알 수/.test(question) ||
      /(?:근거|증거)(?:가|는|로)?\s*(?:무엇|어떤)|(?:비교|검증|확인)해\s*보/.test(
        question,
      ))
  )
    return false;
  if (focus === "경험" && !/경험|순간|장면|때였|했던 때|해 봤/.test(question))
    return false;
  return true;
}

function fallbackFor(focus, latest, reportedAnchor) {
  if (focus === "경험" && /게임/.test(latest))
    return "최근 재미있게 한 게임에서 어떤 순간이 가장 기억에 남나요?";
  const parts = [reportedAnchor, ...latest.split(/[.!?\n]/)].filter(Boolean);
  const anchor = parts
    .map((part) => part.trim())
    .find(
      (part) =>
        part.length >= 5 &&
        part.length <= 65 &&
        latest.includes(part) &&
        !/[.!?\r\n]|기억|모르|확신|어렵|어느 쪽/.test(part) &&
        (focus !== "예외" || /항상|언제나|무조건|반드시|예외 없이/.test(part)),
    );
  if (anchor && focus === "한계")
    return `‘${anchor}’라는 점에서 지금 어디까지 말할 수 있을까요?`;
  if (anchor && focus === "예외")
    return `‘${anchor}’라는 기준을 적용하기 어려운 상황은 어떤 모습일까요?`;
  if (anchor && focus === "근거")
    return `‘${anchor}’라고 생각하게 된 경험은 무엇인가요?`;
  if (anchor && focus === "뜻")
    return `‘${anchor}’에서 중요하게 보고 싶은 기준은 무엇인가요?`;
  return fallbackQuestions[focus];
}

export async function generateDialogue(ctx, history, replacedAnswer) {
  const latest = history.at(-1)?.content ?? "";
  const previousTurn = history.at(-2);
  const preferred = preferredFocus(
    latest,
    previousTurn?.role === "assistant" ? previousTurn.content : "",
  );
  const system = [
    dialoguePrompt,
    focusInstructions[preferred],
    replacedAnswer &&
      "이전 응답의 문장을 반복하지 말고 같은 발언을 다른 표현이나 관점으로 검토하세요.",
  ]
    .filter(Boolean)
    .join("\n");
  const { content } = await complete(ctx, {
    purpose: "dialogue",
    messages:
      preferred === "설명"
        ? [
            { role: "system", content: explanationPrompt },
            {
              role: "user",
              content: JSON.stringify({
                "앞선 대화": history.slice(0, -1).map((turn) => ({
                  화자: turn.role === "user" ? "사용자" : "앱",
                  발언: turn.content,
                })),
                요청: latest,
              }),
            },
          ]
        : [{ role: "system", content: system }, ...history],
    schema: dialogueCandidates.partial(),
  });

  if (preferred === "설명") {
    const earlier = history.slice(-3).map((m) => normalizeQuestion(m.content));
    const explanation = [content.text, content.alternate].find((candidate) => {
      if (!candidate || candidate.endsWith("?")) return false;
      const normalized = normalizeQuestion(candidate);
      return !earlier.some(
        (line) => line.length >= 8 && normalized.includes(line),
      );
    });
    if (explanation) return explanation;
    throw new AppError(
      "LLM_FORMAT",
      "요청에 대한 설명을 준비하지 못했습니다. 다시 시도할 수 있습니다.",
      502,
    );
  }
  if (
    !preferred &&
    !content.focus &&
    ctx.env.LLM_MODEL !== "scaledown/toolcall:free"
  )
    return content.text;

  const focus =
    preferred ||
    (!content.focus || content.focus === "설명" ? "뜻" : content.focus);
  const previous = [
    ...history.filter((m) => m.role === "assistant").map((m) => m.content),
    replacedAnswer,
  ]
    .filter(Boolean)
    .filter((line) => line.endsWith("?"));
  const contextualFallback = fallbackFor(focus, latest, content.anchor);
  const candidates =
    preferred && content.focus !== preferred
      ? [contextualFallback, fallbackQuestions[focus]]
      : [
          content.text,
          content.alternate,
          contextualFallback,
          fallbackQuestions[focus],
        ];
  if (focus === "한계")
    candidates.push("지금까지의 관찰로는 아직 알 수 없는 점이 무엇인가요?");
  const question = candidates.find((item) =>
    isUsableQuestion(item, previous, focus),
  );
  if (question) return question;
  throw new AppError(
    "DIALOGUE_QUESTION",
    "앞선 대화와 겹치지 않는 질문을 준비하지 못했습니다. 질문을 다시 시도할 수 있습니다.",
    502,
  );
}

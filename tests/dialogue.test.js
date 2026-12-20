import { it, expect, beforeEach, afterEach } from "vitest";
import { fixture, response } from "./helpers.js";
import { createSession, getSession, editMessage } from "../server/sessions.js";
import { sendMessage, regenerate } from "../server/dialogue.js";
let f, s;
beforeEach(async () => {
  f = await fixture();
  f.ctx.env = { OPENROUTER_API_KEY: "test", LLM_MODEL: "vendor/fixed:free" };
  f.ctx.fetchImpl = async () => response({ text: "그 말은 어떤 의미인가요?" });
  s = await createSession(f.ctx);
});
afterEach(async () => {
  await f?.mf.dispose();
});
it("retains history and generates a single reviewed question without web search", async () => {
  let payload;
  f.ctx.fetchImpl = async (u, o) => {
    payload = JSON.parse(o.body);
    return response({ text: "어떤 경험이 있었나요?" });
  };
  const r = await sendMessage(f.ctx, s.id, {
    content: "진로가 고민돼",
    expectedRevision: 0,
  });
  expect(r.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
  expect(payload.plugins).toBeUndefined();
  const next = await sendMessage(f.ctx, s.id, {
    content: "완성했을 때 좋았어",
    expectedRevision: r.session.revision,
  });
  expect(next.messages).toHaveLength(4);
  expect(payload.messages.some((m) => m.content === "진로가 고민돼")).toBe(
    true,
  );
});
it("uses the other candidate when the model repeats a question, without a second call", async () => {
  const first = await sendMessage(f.ctx, s.id, {
    content: "공정한 규칙을 고르는 게 어려워요.",
    expectedRevision: 0,
  });
  let calls = 0;
  f.ctx.fetchImpl = async () => {
    calls += 1;
    return response({
      focus: "뜻",
      anchor: "같은 시간을 주는 것",
      text: first.messages.at(-1).content,
      alternate: "같은 시간을 주어도 공정하지 않다고 느낄 때는 어떤 때인가요?",
    });
  };
  const result = await sendMessage(f.ctx, s.id, {
    content: "같은 시간을 주는 것이 공정하다고 생각해요.",
    expectedRevision: first.session.revision,
  });
  expect(calls).toBe(1);
  expect(result.messages.at(-1).content).toBe(
    "같은 시간을 주어도 공정하지 않다고 느낄 때는 어떤 때인가요?",
  );
});
it("asks about the limits of an observation when the user has left causation open", async () => {
  f.ctx.fetchImpl = async () =>
    response({
      focus: "근거",
      anchor: "꽃이 피었어요",
      text: "비료 때문인가요, 아니면 볕 때문인가요?",
      alternate: "기르는 걸 다시 시험해 보는 것이 도움이 될까요?",
    });
  const result = await sendMessage(f.ctx, s.id, {
    content: "꽃이 피었어요. 비료 때문인지 볕이 늘어난 영향인지 모르겠어요.",
    expectedRevision: 0,
  });
  expect(result.messages.at(-1).content).toBe(
    "‘꽃이 피었어요’라는 점에서 지금 어디까지 말할 수 있을까요?",
  );
});
it.each([
  "쓰지 않는 충전기의 대기전력을 직접 재거나 다른 가전과 비교한 적은 없어요.",
  "제 화면에서는 구분됐지만 색각이 다른 사용자가 써 본 적은 없어요.",
])("asks about limits after the user says %s", async (limit) => {
  f.ctx.fetchImpl = async () =>
    response({
      focus: "근거",
      text: "그 판단의 근거로 어떤 비교를 하셨나요?",
      alternate: "어떤 관찰을 근거로 생각하셨나요?",
    });
  const first = await sendMessage(f.ctx, s.id, {
    content: "이 방법이 다른 방법보다 효과적일 것 같아요.",
    expectedRevision: 0,
  });
  const result = await sendMessage(f.ctx, s.id, {
    content: limit,
    expectedRevision: first.session.revision,
  });
  expect(result.messages.at(-1).content).toContain(
    "어디까지 말할 수 있을까요?",
  );
});
it("examines what changes the original rule after the user gives an exception", async () => {
  f.ctx.fetchImpl = async () =>
    response({
      focus: "예외",
      text: "그 기준이 적용되기 어려운 상황은 어떤 모습일까요?",
      alternate: null,
    });
  const first = await sendMessage(f.ctx, s.id, {
    content: "약속 시간은 항상 지켜야 해요. 그래야 서로 신뢰할 수 있으니까요.",
    expectedRevision: 0,
  });
  const followup = await sendMessage(f.ctx, s.id, {
    content:
      "다친 사람을 돕느라 늦는 경우에는 약속 시간을 지키는 것보다 그게 더 중요해요.",
    expectedRevision: first.session.revision,
  });
  expect(followup.messages.at(-1).content).toBe(
    "처음 기준이 들어맞는 경우와 방금 말씀하신 경우를 가르는 조건은 무엇일까요?",
  );
});
it("uses an explanation instead of echoing the user's request", async () => {
  const request = "장면과 원인의 차이를 독서 모임 예시로 설명해줘.";
  f.ctx.fetchImpl = async () =>
    response({
      focus: "설명",
      text: request,
      alternate:
        "모임이 늦게 끝난 것은 장면이고, 한 문장을 두고 토론이 길어진 것은 그 이유로 살펴볼 수 있는 후보예요.",
    });
  const result = await sendMessage(f.ctx, s.id, {
    content: request,
    expectedRevision: 0,
  });
  expect(result.messages.at(-1).content).toBe(
    "모임이 늦게 끝난 것은 장면이고, 한 문장을 두고 토론이 길어진 것은 그 이유로 살펴볼 수 있는 후보예요.",
  );
});
it.each([
  [
    "내가 어떤 게임을 좋아하는 걸까?",
    "최근 재미있게 한 게임에서 어떤 순간이 가장 기억에 남나요?",
  ],
  [
    "제가 어떤 일을 즐기는지 알고 싶어요.",
    "최근 즐거웠던 경험을 떠올리면, 어떤 순간이 가장 기억에 남나요?",
  ],
])(
  "asks for a concrete experience when the user says %s",
  async (input, expected) => {
    f.ctx.fetchImpl = async () =>
      response({
        focus: "설명",
        text: "먼저 취향을 파악하기 위한 기준이 필요합니다.",
        alternate: "여러 선택지 중 하나를 골라 주세요.",
      });
    const result = await sendMessage(f.ctx, s.id, {
      content: input,
      expectedRevision: 0,
    });
    expect(result.messages.at(-1).content).toBe(expected);
  },
);
it("preserves old assistant on regeneration failure and saved user on generation failure", async () => {
  const r = await sendMessage(f.ctx, s.id, {
    content: "고민이 있어",
    expectedRevision: 0,
  });
  f.ctx.fetchImpl = async () => {
    throw Error("offline");
  };
  await expect(
    regenerate(f.ctx, s.id, {
      messageId: r.messages[1].id,
      expectedRevision: r.session.revision,
    }),
  ).rejects.toMatchObject({ code: "LLM_NETWORK" });
  expect((await getSession(f.ctx, s.id)).messages[1].content).toBe(
    "그 말은 어떤 의미인가요?",
  );
  const current = await getSession(f.ctx, s.id);
  await expect(
    sendMessage(f.ctx, s.id, {
      content: "추가 발언",
      expectedRevision: current.session.revision,
    }),
  ).rejects.toMatchObject({ code: "LLM_NETWORK" });
  expect((await getSession(f.ctx, s.id)).messages.at(-1).content).toBe(
    "추가 발언",
  );
});
it("discards delayed AI result when an earlier message was edited", async () => {
  let resolve, started;
  const start = new Promise((r) => (started = r));
  f.ctx.fetchImpl = () => {
    started();
    return new Promise((r) => (resolve = r));
  };
  const pending = sendMessage(f.ctx, s.id, {
    content: "원래 발언",
    expectedRevision: 0,
  });
  await start;
  const current = await getSession(f.ctx, s.id);
  await editMessage(f.ctx, s.id, current.messages[0].id, {
    content: "수정 발언",
    expectedRevision: current.session.revision,
  });
  resolve(response({ text: "늦은 질문" }));
  await expect(pending).rejects.toMatchObject({ status: 409 });
  expect(
    (await getSession(f.ctx, s.id)).messages.map((m) => m.content),
  ).toEqual(["수정 발언"]);
});
it("retries an unanswered user message without duplicating it", async () => {
  const { continueDialogue } = await import("../server/dialogue.js");
  f.ctx.fetchImpl = async () => {
    throw Error("offline");
  };
  await expect(
    sendMessage(f.ctx, s.id, { content: "한 번만 저장", expectedRevision: 0 }),
  ).rejects.toMatchObject({ code: "LLM_NETWORK" });
  const current = await getSession(f.ctx, s.id);
  f.ctx.fetchImpl = async () => response({ text: "이어지는 질문" });
  const r = await continueDialogue(f.ctx, s.id, {
    expectedRevision: current.session.revision,
  });
  expect(r.messages.map((m) => m.content)).toEqual([
    "한 번만 저장",
    "이어지는 질문",
  ]);
});
it("separate sessions keep independent titles and generation locks", async () => {
  const other = await createSession(f.ctx);
  let resolveB, started;
  const ready = new Promise((r) => (started = r));
  f.ctx.fetchImpl = async (u, o) => {
    const p = JSON.parse(o.body);
    if (p.messages.at(-1).content === "B의 생각") {
      started();
      return new Promise((r) => (resolveB = r));
    }
    return response({ text: "A의 질문" });
  };
  const pendingB = sendMessage(f.ctx, other.id, {
    content: "B의 생각",
    expectedRevision: 0,
  });
  await ready;
  const resultA = await sendMessage(f.ctx, s.id, {
    content: "A의 생각",
    expectedRevision: 0,
  });
  expect(resultA.session.title).toBe("A의 생각");
  const currentB = await getSession(f.ctx, other.id);
  expect(currentB.session.title).toBe("B의 생각");
  expect(currentB.session.busy).toBe(true);
  resolveB(response({ text: "B의 질문" }));
  expect((await pendingB).messages.at(-1).content).toBe("B의 질문");
});

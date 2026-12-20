import { it, expect, beforeEach, afterEach } from "vitest";
import { fixture, response } from "./helpers.js";
import { reviewInterview } from "../server/llm/research-interview.js";
import { appendMessage, createSession } from "../server/sessions.js";
import {
  createResearch,
  advanceResearch,
  getResearch,
  retryStep,
  pauseResearch,
  interviewResearch,
  confirmResearch,
} from "../server/research.js";
let f, s;
beforeEach(async () => {
  f = await fixture();
  f.ctx.env = {
    OPENROUTER_API_KEY: "test",
    LLM_MODEL: "vendor/fixed:free",
    SEARCH_ENABLED: "true",
  };
  s = await createSession(f.ctx);
});
afterEach(async () => {
  await f?.mf.dispose();
});
const citations = [
  {
    type: "url_citation",
    url_citation: { url: "https://example.org/source", title: "공식 자료" },
  },
];
it("moves beyond a reworded dialogue question and retains the user's new scope", () => {
  const declaration =
    "수업 중 스마트폰을 전면 금지하면 모든 중학생의 학습 성과가 좋아진다고 생각해요.";
  const priorDraft = "중학생 스마트폰 사용 제한의 학업 성과 근거 조사";
  const dialogue = [
    {
      role: "assistant",
      content:
        "그 학생들의 집중력 변화가 스마트폰 부재 때문이라고 판단한 구체적인 관찰 근거는 무엇이었나요?",
    },
  ];
  const question =
    "스마트폰 부재가 집중력 향상에 기여했다고 판단한 구체적인 관찰 근거는 무엇이었나요?";
  const first = reviewInterview({
    candidate: { problem: priorDraft, question },
    declaration,
    dialogue,
    turns: [],
  });
  expect(first.question).toBe(
    "조사 결과에서 어떤 점을 확인할 수 있으면 도움이 될까요?",
  );
  const answer =
    "시험 성적을 기준으로 보고, 번역 지원 예외가 있는지 조사하고 싶어요.";
  const next = reviewInterview({
    candidate: { problem: declaration, question: first.question },
    declaration,
    previousDraft: first.problem,
    dialogue,
    turns: [{ question: first.question, answer }],
    answer,
  });
  expect(next.question).toBeNull();
  expect(next.problem).toContain(priorDraft);
  expect(next.problem).toContain(answer);
});
it("withholds a policy conclusion when a cited original policy is missing", async () => {
  let calls = 0;
  f.ctx.fetchImpl = async (_url, options) => {
    const payload = JSON.parse(options.body);
    if (++calls === 1)
      return response({
        questions: [
          "도서관 대출 건수는 어떻게 달라졌나요?",
          "도서관 대출 정책에서 연체료 예외는 무엇인가요?",
        ],
      });
    const scope = JSON.parse(payload.messages.at(-1).content);
    expect(scope.declaration).toBeUndefined();
    if (calls === 2) {
      expect(scope).toEqual({
        question: "도서관 대출 건수는 어떻게 달라졌나요?",
        policyTextRequired: false,
      });
      return response(
        { answer: "대출 건수 자료", uncertainties: [] },
        citations,
      );
    }
    expect(scope.policyTextRequired).toBe(true);
    return response(
      {
        answer: "청소년은 반드시 면제됩니다.",
        uncertainties: [],
        policyEvidence: [
          {
            url: "https://other.example/official-policy",
            excerpt: "Youth patrons do not pay late fees.",
          },
        ],
      },
      citations,
    );
  };
  let run = await createResearch(f.ctx, s.id, {
    declaration: "도서관 연체료 예외를 알아보고 싶어요.",
    expectedRevision: 0,
    interview: false,
  });
  run = await advanceResearch(f.ctx, run.id, {
    expectedRevision: run.revision,
  });
  run = await advanceResearch(f.ctx, run.id, {
    expectedRevision: run.revision,
  });
  run = await advanceResearch(f.ctx, run.id, {
    expectedRevision: run.revision,
  });
  expect(run.steps[1].result).toContain("공식 정책 원문을 확인하지 못했습니다");
  expect(run.steps[1].result).not.toContain("면제됩니다");
});
it("keeps cited policy wording separate from a model's added requirements", async () => {
  const url = "https://example.gov/student-device-policy";
  const excerpt = "학교가 허용하는 경우 보조기기를 사용할 수 있다.";
  let calls = 0;
  f.ctx.fetchImpl = async () => {
    if (++calls === 1)
      return response({
        questions: ["학교 스마트기기 정책의 예외는 무엇인가요?"],
      });
    return response(
      {
        answer: "보호자 동의서를 반드시 내야 합니다.",
        policyEvidence: [{ url, excerpt }],
      },
      [
        {
          type: "url_citation",
          url_citation: { url, title: "학교 공식 지침" },
        },
      ],
    );
  };
  let run = await createResearch(f.ctx, s.id, {
    declaration: "스마트기기 정책의 예외",
    interview: false,
    expectedRevision: 0,
  });
  for (let i = 0; i < 3; i++)
    run = await advanceResearch(f.ctx, run.id, {
      expectedRevision: run.revision,
    });
  expect(run.status).toBe("completed");
  expect(calls).toBe(2);
  expect(run.result.answer).toContain(excerpt);
  expect(run.result.answer).not.toContain("보호자 동의서");
  expect(run.result.sourceIds).toEqual([run.steps[0].sources[0].id]);
});
it("uses the dialogue to interview the user and researches only after problem confirmation", async () => {
  const inputs = [];
  f.ctx.fetchImpl = async (_url, options) => {
    const payload = JSON.parse(options.body);
    inputs.push(payload);
    if (inputs.length === 1)
      return response({
        problem: "팀 회의 지연 원인 알아보기",
        question: "회의에서 가장 줄이고 싶은 시간은 어떤 시간인가요?",
      });
    if (inputs.length === 2)
      return response({
        problem: "회의 중 반복 발언을 줄이는 방법",
        question: null,
      });
    return response({ questions: ["반복 발언을 줄이는 회의 진행 방법은?"] });
  };
  const session = await appendMessage(f.ctx, s.id, {
    content: "참석자가 늘어난 회의에서 같은 안건을 반복했어요.",
    role: "user",
    expectedRevision: 0,
  });
  let run = await createResearch(f.ctx, s.id, {
    declaration: "회의 운영 방식을 개선하고 싶어요.",
    expectedRevision: session.session.revision,
  });
  await expect(
    advanceResearch(f.ctx, run.id, { expectedRevision: run.revision }),
  ).rejects.toMatchObject({ code: "INTERVIEW_REQUIRED" });
  run = await interviewResearch(f.ctx, run.id, {
    expectedRevision: run.revision,
  });
  expect(
    JSON.parse(inputs[0].messages.at(-1).content).dialogue[0].content,
  ).toContain("같은 안건");
  await expect(
    confirmResearch(f.ctx, run.id, {
      expectedRevision: run.revision,
      problem: "미확인",
    }),
  ).rejects.toMatchObject({ code: "INTERVIEW_REQUIRED" });
  run = await interviewResearch(f.ctx, run.id, {
    expectedRevision: run.revision,
    answer: "같은 안건을 반복해 설명하는 시간을 줄이고 싶어요.",
  });
  const opened = await getResearch(f.ctx, run.id);
  expect(opened.interview.turns[0].answer).toContain("반복해 설명");
  const problem = "6인 팀 회의에서 안건을 반복 설명하는 시간을 줄이는 방법";
  run = await confirmResearch(f.ctx, run.id, {
    expectedRevision: run.revision,
    problem,
  });
  expect(inputs).toHaveLength(2);
  expect(inputs.every((payload) => !payload.plugins)).toBe(true);
  run = await advanceResearch(f.ctx, run.id, {
    expectedRevision: run.revision,
  });
  expect(run.declaration).toBe("회의 운영 방식을 개선하고 싶어요.");
  expect(JSON.parse(inputs[2].messages.at(-1).content).confirmedProblem).toBe(
    problem,
  );
});
it.each([1, 7])(
  "accepts %i relevant questions without an artificial count cap",
  async (n) => {
    f.ctx.fetchImpl = async () =>
      response({ questions: Array.from({ length: n }, (_, i) => `질문 ${i}`) });
    const r = await createResearch(f.ctx, s.id, {
      interview: false,
      declaration: "  원문 그대로  ",
      expectedRevision: 0,
    });
    const next = await advanceResearch(f.ctx, r.id, {
      expectedRevision: r.revision,
    });
    expect(next.declaration).toBe("  원문 그대로  ");
    expect(next.steps).toHaveLength(n);
    expect(next.status).toBe("ready");
  },
);
it("preserves successful work when another question fails and synthesizes partial results", async () => {
  let calls = 0;
  f.ctx.fetchImpl = async () => {
    calls++;
    if (calls === 1) return response({ questions: ["질문 A", "질문 B"] });
    if (calls === 2)
      return response({ answer: "확인한 사실", uncertainties: [] }, citations);
    if (calls === 3)
      return Response.json(
        { error: { message: "unavailable" } },
        { status: 503 },
      );
    const current = await getResearch(f.ctx, r.id);
    return response({
      answer: "부분 조사 결과",
      sourceIds: current.steps[0].sources.map((x) => x.id),
      uncertainties: ["B는 미확인"],
    });
  };
  let r = await createResearch(f.ctx, s.id, {
    interview: false,
    declaration: "대상",
    expectedRevision: 0,
  });
  r = await advanceResearch(f.ctx, r.id, { expectedRevision: r.revision });
  r = await advanceResearch(f.ctx, r.id, { expectedRevision: r.revision });
  r = await advanceResearch(f.ctx, r.id, { expectedRevision: r.revision });
  expect(r.steps.map((x) => x.status)).toEqual(["completed", "failed"]);
  expect(r.steps[0].sources[0].url).toBe("https://example.org/source");
  r = await advanceResearch(f.ctx, r.id, { expectedRevision: r.revision });
  expect(r.status).toBe("partial");
});
it("leads practical comparisons with limits and keeps only cases with matching sources", async () => {
  let calls = 0;
  let run = await createResearch(f.ctx, s.id, {
    declaration:
      "예산을 추가하지 않을 때 어떤 절약 방법부터 적용할지 우선순위를 알고 싶어요.",
    expectedRevision: 0,
    interview: false,
  });
  f.ctx.fetchImpl = async (_url, options) => {
    if (++calls === 1)
      return response({ questions: ["어떤 조건에서 절감량이 달라지나요?"] });
    if (calls === 2)
      return response(
        {
          answer: "비교 결과",
          uncertainties: ["기기별 사용 시간을 확인해야 합니다."],
        },
        citations,
      );
    const scope = JSON.parse(JSON.parse(options.body).messages.at(-1).content);
    expect(scope.conditionalComparison).toBe(true);
    const sourceId = scope.steps[0].sources[0].id;
    expect(sourceId).toBe("s1");
    return response({
      answer: "모든 집은 대기전력부터 차단해야 합니다.",
      sourceIds: ["unused-ungrounded-source"],
      comparison: {
        criterion: "같은 기간 동안 줄일 수 있는 전력량을 비교합니다.",
        cases: [
          {
            condition: "대기전력이 크고 차단 시간이 긴 경우",
            finding: "대기전력 절감량이 커질 수 있습니다.",
            sourceIds: [sourceId],
          },
          {
            condition: "자료가 없는 경우",
            finding: "출처 없는 순위",
            sourceIds: ["missing"],
          },
        ],
      },
    });
  };
  for (let i = 0; i < 3; i++)
    run = await advanceResearch(f.ctx, run.id, {
      expectedRevision: run.revision,
    });
  expect(run.status).toBe("completed");
  expect(run.result.answer).toMatch(
    /^확인한 자료만으로는 모든 상황에 적용할 우선순위를 정하기 어렵습니다/,
  );
  expect(run.result.answer).toContain("대기전력이 크고 차단 시간이 긴 경우");
  expect(run.result.answer).not.toMatch(/모든 집|출처 없는 순위/);
  expect(run.result.uncertainties).toContain(
    "기기별 사용 시간을 확인해야 합니다.",
  );
});
it("two tabs cannot run the same active step twice", async () => {
  let calls = 0,
    resolve,
    started;
  const start = new Promise((r) => (started = r));
  f.ctx.fetchImpl = () => {
    calls++;
    started();
    return new Promise((r) => (resolve = r));
  };
  const r = await createResearch(f.ctx, s.id, {
    interview: false,
    declaration: "대상",
    expectedRevision: 0,
  });
  const pending = advanceResearch(f.ctx, r.id, {
    expectedRevision: r.revision,
  });
  await start;
  await expect(
    advanceResearch(f.ctx, r.id, { expectedRevision: r.revision }),
  ).rejects.toMatchObject({ status: 409 });
  resolve(response({ questions: ["하나"] }));
  await pending;
  expect(calls).toBe(1);
});
it("pausing invalidates a delayed result and explicit retry can resume", async () => {
  let resolve, started;
  const start = new Promise((r) => (started = r));
  f.ctx.fetchImpl = () => {
    started();
    return new Promise((r) => (resolve = r));
  };
  const r = await createResearch(f.ctx, s.id, {
    interview: false,
    declaration: "대상",
    expectedRevision: 0,
  });
  const pending = advanceResearch(f.ctx, r.id, { expectedRevision: 0 });
  await start;
  const stopped = await pauseResearch(f.ctx, r.id);
  expect(stopped.status).toBe("paused");
  resolve(response({ questions: ["늦은 결과"] }));
  await expect(pending).rejects.toMatchObject({ status: 409 });
  expect((await getResearch(f.ctx, r.id)).steps).toHaveLength(0);
});
it("large decompositions use a bounded number of D1 statements", async () => {
  let count = 0;
  const real = f.ctx.db;
  f.ctx.db = {
    prepare(sql) {
      count++;
      return real.prepare(sql);
    },
    batch: (statements) => real.batch(statements),
  };
  f.ctx.fetchImpl = async () =>
    response({ questions: Array.from({ length: 80 }, (_, i) => `질문 ${i}`) });
  const r = await createResearch(f.ctx, s.id, {
    interview: false,
    declaration: "여러 항목 조사",
    expectedRevision: 0,
  });
  count = 0;
  const next = await advanceResearch(f.ctx, r.id, { expectedRevision: 0 });
  expect(next.steps).toHaveLength(80);
  expect(count).toBeLessThan(30);
});
it("stops the pipeline on provider rate limits instead of consuming remaining calls", async () => {
  let calls = 0;
  f.ctx.fetchImpl = async () => {
    calls++;
    return calls === 1
      ? response({ questions: ["A", "B"] })
      : Response.json(
          { error: { message: "rate limit" } },
          { status: 429, headers: { "Retry-After": "20" } },
        );
  };
  let r = await createResearch(f.ctx, s.id, {
    interview: false,
    declaration: "대상",
    expectedRevision: 0,
  });
  r = await advanceResearch(f.ctx, r.id, { expectedRevision: 0 });
  r = await advanceResearch(f.ctx, r.id, { expectedRevision: r.revision });
  expect(r.status).toBe("failed");
  expect(r.error.code).toBe("RATE_LIMIT");
  expect(r.steps[1].status).toBe("pending");
  expect(calls).toBe(2);
});
it("pause before step commit leaves no obsolete citations and resume replaces the source set", async () => {
  const { resumeResearch } = await import("../server/research.js");
  f.ctx.fetchImpl = async () => response({ questions: ["하위 질문"] });
  let r = await createResearch(f.ctx, s.id, {
    interview: false,
    declaration: "대상",
    expectedRevision: 0,
  });
  r = await advanceResearch(f.ctx, r.id, { expectedRevision: 0 });
  const real = f.ctx.db;
  f.ctx.fetchImpl = async () =>
    response({ answer: "폐기될 응답", uncertainties: [] }, [
      {
        type: "url_citation",
        url_citation: { url: "https://example.org/old", title: "이전 자료" },
      },
    ]);
  f.ctx.db = {
    prepare: (...args) => real.prepare(...args),
    batch: async (statements) => {
      await pauseResearch({ ...f.ctx, db: real }, r.id);
      return real.batch(statements);
    },
  };
  await expect(
    advanceResearch(f.ctx, r.id, { expectedRevision: r.revision }),
  ).rejects.toMatchObject({ status: 409 });
  f.ctx.db = real;
  r = await getResearch(f.ctx, r.id);
  expect(r.steps[0].sources).toHaveLength(0);
  r = await resumeResearch(f.ctx, r.id, { expectedRevision: r.revision });
  f.ctx.fetchImpl = async () =>
    response({ answer: "새 응답", uncertainties: [] }, [
      {
        type: "url_citation",
        url_citation: { url: "https://example.org/new", title: "새 자료" },
      },
    ]);
  r = await advanceResearch(f.ctx, r.id, { expectedRevision: r.revision });
  expect(r.steps[0].sources.map((x) => x.url)).toEqual([
    "https://example.org/new",
  ]);
});

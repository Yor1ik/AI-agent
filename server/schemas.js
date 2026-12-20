import { z } from "zod";
export const text = z.string().trim().min(1).max(30000);
export const revision = z.number().int().nonnegative();
export const dialogueOutput = z.object({ text: text });
export const dialogueCandidates = z.object({
  focus: z.enum(["뜻", "근거", "예외", "긴장", "한계", "경험", "설명"]),
  anchor: text,
  text,
  alternate: text.nullable(),
});
export const decomposition = z.object({ questions: z.array(text).min(1) });
export const interviewOutput = z.object({
  problem: text,
  question: text.nullable(),
});
export const researchOutput = z.object({
  answer: text,
  uncertainties: z.array(z.string()).default([]),
  policyEvidence: z
    .array(z.object({ url: z.string(), excerpt: text }))
    .optional(),
});
export const synthesisOutput = z.object({
  answer: text,
  sourceIds: z.array(z.string()),
  uncertainties: z.array(z.string()).default([]),
});
export const comparisonSynthesisOutput = z.object({
  uncertainties: z.array(z.string()).default([]),
  comparison: z
    .object({
      criterion: text,
      cases: z.array(
        z.object({
          condition: text,
          finding: text,
          sourceIds: z.array(z.string()).min(1),
        }),
      ),
    })
    .optional(),
});
export const edgeType = z.enum([
  "구체화",
  "근거",
  "예시",
  "보완",
  "대조",
  "질문",
]);
export const graphOutput = z.object({
  edges: z.array(
    z.object({ sourceId: z.string(), targetId: z.string(), type: edgeType }),
  ),
});

import { useState } from "react";
import { LoaderCircle, Pause } from "lucide-react";

export function InterviewTurns({ turns }) {
  return turns.map((turn, index) => (
    <div key={index}>
      <div className="follow-message assistant">
        <small>인터뷰 질문</small>
        <p>{turn.question}</p>
      </div>
      {turn.answer && (
        <div className="follow-message user">
          <small>내 답변</small>
          <p>{turn.answer}</p>
        </div>
      )}
    </div>
  ));
}

export default function ResearchInterview({
  run,
  busy,
  onAnswer,
  onConfirm,
  onCancel,
}) {
  const [answer, setAnswer] = useState("");
  const [edited, setEdited] = useState(null);
  const { turns, problem } = run.interview;
  const current = turns.at(-1);
  const canConfirm = turns.some((turn) => turn.answer);
  const draft = edited ?? problem ?? "";
  const working = busy || run.interviewPending;
  return (
    <section className="result-card">
      <h2>문제 구체화 인터뷰</h2>
      <p>
        탐색 선언과 앞선 문답을 바탕으로, 조사할 문제의 범위를 함께 정합니다.
      </p>
      <InterviewTurns turns={turns} />
      {working && (
        <div className="research-controls">
          <span role="status">
            <LoaderCircle className="spin" size={16} /> 인터뷰 정리 중
          </span>
          {run.interviewPending && (
            <button className="secondary" onClick={onCancel}>
              <Pause size={14} /> 생성 중단
            </button>
          )}
        </div>
      )}
      {!current && !working && (
        <button className="primary" onClick={() => onAnswer()}>
          인터뷰 질문 받기
        </button>
      )}
      {current && !current.answer && (
        <form
          className="followup"
          onSubmit={(event) => {
            event.preventDefault();
            if (answer.trim() && !working) onAnswer(answer);
          }}
        >
          <label>
            인터뷰 답변
            <textarea
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
              disabled={working}
            />
          </label>
          <button
            className="primary"
            type="submit"
            disabled={working || !answer.trim()}
          >
            답변 보내기
          </button>
        </form>
      )}
      {canConfirm && (
        <div className="followup">
          <h3>조사할 문제 확인</h3>
          <p>
            초안을 직접 고칠 수 있습니다. 확인한 범위로 조사 질문을 준비합니다.
          </p>
          <label>
            구체화된 문제
            <textarea
              value={draft}
              onChange={(event) => setEdited(event.target.value)}
              disabled={working}
            />
          </label>
          <button
            className="primary"
            onClick={() => onConfirm(draft)}
            disabled={working || !draft.trim()}
          >
            이 문제로 확정
          </button>
        </div>
      )}
    </section>
  );
}

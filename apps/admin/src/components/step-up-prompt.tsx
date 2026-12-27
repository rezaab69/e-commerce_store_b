import { type JSX, lazy, Suspense, useEffect, useState } from 'react';

import type { AdminApi } from '../api.ts';
import type { Proof, StepUp } from '../step-up.ts';

// Loaded when it is first needed: most visits never confirm anything (NFR-PERF-05).
const StepUpDialog = lazy(async () => {
  const module = await import('../account/step-up-dialog.tsx');
  return { default: module.StepUpDialog };
});

interface Question {
  readonly proof: Proof;
  readonly answer: (proven: boolean) => void;
}

/** Asks “is it you?” over whatever page is open, when an action needs it (P7.5.1). */
export function StepUpPrompt({
  api,
  stepUp,
}: {
  readonly api: AdminApi;
  readonly stepUp: StepUp;
}): JSX.Element | null {
  const [question, setQuestion] = useState<Question | null>(null);
  useEffect(
    () =>
      stepUp.setAsk(
        (proof) =>
          new Promise((resolve) => {
            setQuestion({
              proof,
              answer: (proven) => {
                setQuestion(null);
                resolve(proven);
              },
            });
          }),
      ),
    [stepUp],
  );
  if (question === null) return null;
  return (
    <Suspense>
      <StepUpDialog api={api} proof={question.proof} onDone={question.answer} />
    </Suspense>
  );
}

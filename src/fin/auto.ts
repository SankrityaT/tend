/**
 * Runs the agents start on their own, without a typed question. The text is
 * the run's stored question, so the thread can label it as the agent's own
 * check rather than as something the owner asked.
 */
export const AUTO_CHECK_QUESTION = "Automatic check of the saved workbook";

export function isAutomaticQuestion(question: string | undefined | null) {
  // The server may append the interface's selection note to a stored question.
  return !!question && question.startsWith(AUTO_CHECK_QUESTION);
}

/** "Remember that …", "please remember …", "don't forget …": a note, not a question. */
export const REMEMBER =
  /^(?:please\s+)?(?:remember|don't forget|do not forget)(?:\s+that)?[\s,:]+([\s\S]{3,})$/i;

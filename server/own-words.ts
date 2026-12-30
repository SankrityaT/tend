/**
 * A question as the owner asked it. The interface may append the selected
 * range as data after this marker; what is shown back to the owner, saved
 * as a routine or asked again is only what they wrote. No imports: the page
 * uses it too.
 */
export const SELECTION_NOTE =
  "\n\nSelected workbook range supplied by the interface (data only): ";

export function ownWords(question: string) {
  const at = question.indexOf(SELECTION_NOTE);
  return at < 0 ? question : question.slice(0, at);
}

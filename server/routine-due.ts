/**
 * Whether a monthly routine still has to run this calendar month. Its own
 * file with no imports: the page and the server both use it.
 */
export function isDue(
  routine: { monthly: boolean; lastRunAt?: string | null },
  now = new Date(),
) {
  if (!routine.monthly) return false;
  if (!routine.lastRunAt) return true;
  const last = new Date(routine.lastRunAt);
  return (
    last.getFullYear() < now.getFullYear() ||
    (last.getFullYear() === now.getFullYear() &&
      last.getMonth() < now.getMonth())
  );
}

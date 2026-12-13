/**
 * What the owner's linked services say now, for the smart things that show
 * them: the busy blocks of the owner's day, from Google Calendar or the
 * iPhone's own calendar, and the number of unread conversations in the Gmail
 * inbox. The site's tank page fills it (src/site/signals.ts); nothing of it is
 * saved with the tank, and it holds no titles, senders or subjects.
 */
export interface LinkedNow {
  /** Busy blocks of the owner's day, in milliseconds since 1970, or null when no calendar is linked. */
  busy: { start: number; end: number }[] | null;
  /** The owner's day, from local midnight to the next. */
  dayFrom: number;
  dayTo: number;
  /** Unread conversations in the inbox, or null when Gmail is not linked. */
  unread: number | null;
}

export const linkedNow: LinkedNow = { busy: null, dayFrom: 0, dayTo: 0, unread: null };

export const setLinked = (next: Partial<LinkedNow>): void => {
  Object.assign(linkedNow, next);
};

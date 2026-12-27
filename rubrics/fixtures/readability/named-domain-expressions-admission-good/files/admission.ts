interface Ticket {
  section: 'floor' | 'gallery' | 'balcony';
  membership: 'guest' | 'member' | 'patron';
  companionPass: boolean;
  stepFreeRoute: boolean;
}

export function entryTime(ticket: Ticket, curtain: Date): Date {
  // Seat patrons before the rush and allow extra time for assisted access.
  const patronPreview = ticket.membership === 'patron' && ticket.section !== 'floor';
  const assistedEntry = ticket.companionPass && ticket.stepFreeRoute;
  if (patronPreview || assistedEntry) {
    return new Date(curtain.getTime() - EARLY_ENTRY_MS);
  }
  return new Date(curtain.getTime() - REGULAR_ENTRY_MS);
}

const EARLY_ENTRY_MS = 45 * 60 * 1000;
const REGULAR_ENTRY_MS = 15 * 60 * 1000;

const IMPRESSIONS_PER_SHIFT = 18000;
const DUPLEX_SHEETS_PER_SHIFT = IMPRESSIONS_PER_SHIFT / 2;

interface PrintOrder {
  sheets: number;
  duplex: boolean;
}

export function shiftsRequired(order: PrintOrder): number {
  // The press makes a separate impression for each side of a sheet.
  const sheetsPerShift = order.duplex ? DUPLEX_SHEETS_PER_SHIFT : IMPRESSIONS_PER_SHIFT;
  return Math.ceil(order.sheets / sheetsPerShift);
}

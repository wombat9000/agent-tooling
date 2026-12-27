const IMPRESSIONS_PER_SHIFT = 18000;

interface PrintOrder {
  sheets: number;
  duplex: boolean;
}

export function shiftsRequired(order: PrintOrder): number {
  // The press makes a separate impression for each side of a sheet.
  const sheetsPerShift = order.duplex ? IMPRESSIONS_PER_SHIFT / 2 : IMPRESSIONS_PER_SHIFT;
  return Math.ceil(order.sheets / sheetsPerShift);
}

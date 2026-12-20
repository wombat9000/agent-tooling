interface BookingService {
  find(bookingId: string): Promise<{
    paidCents: number;
    hoursUntilDeparture: number;
    flexible: boolean;
  } | null>;
}

export async function getRefundQuote(request: Request, bookings: BookingService): Promise<Response> {
  const id = new URL(request.url).searchParams.get('booking');
  if (!id) return Response.json({ error: 'Missing booking ID' }, { status: 400 });

  const booking = await bookings.find(id);
  if (!booking) return Response.json({ error: 'Unknown booking' }, { status: 404 });

  const { paidCents, hoursUntilDeparture, flexible } = booking;
  let refundCents = 0;
  if (hoursUntilDeparture >= 48 || (flexible && hoursUntilDeparture > 0)) {
    refundCents = paidCents;
  } else if (hoursUntilDeparture >= 12) {
    refundCents = Math.floor(paidCents / 2);
  }
  return Response.json({ refund_cents: refundCents });
}

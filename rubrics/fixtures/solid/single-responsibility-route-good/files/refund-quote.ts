interface BookingService {
  quoteRefund(bookingId: string): Promise<{ refundCents: number } | null>;
}

export async function getRefundQuote(request: Request, bookings: BookingService): Promise<Response> {
  const id = new URL(request.url).searchParams.get('booking');
  if (!id) return Response.json({ error: 'Missing booking ID' }, { status: 400 });

  const quote = await bookings.quoteRefund(id);
  if (!quote) return Response.json({ error: 'Unknown booking' }, { status: 404 });

  return Response.json({ refund_cents: quote.refundCents });
}

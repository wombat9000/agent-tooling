export class CarrierClient {
  private readonly endpoint: string;

  constructor(endpoint: string) {
    this.endpoint = endpoint;
  }

  async getRate(postcode: string, grams: number, cartCents: number, member: boolean) {
    const url = new URL('/rate', this.endpoint);
    url.searchParams.set('destination', postcode);
    url.searchParams.set('weight_g', String(grams));

    const response = await fetch(url);
    if (!response.ok) throw new Error(`Carrier returned HTTP ${response.status}`);
    const rate = await response.json();
    if (rate.currency !== 'USD' || !Number.isSafeInteger(rate.amount_cents) || rate.amount_cents < 0) {
      throw new Error('Invalid carrier rate');
    }

    const carrierCents: number = rate.amount_cents;
    const freeShippingMinimum = member ? 2500 : 7500;
    const customerCents = cartCents >= freeShippingMinimum
      ? 0
      : Math.min(carrierCents + 150, member ? 495 : 995);
    return { carrierCents, customerCents, trackingId: response.headers.get('x-request-id') };
  }
}

interface Parcel {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  massKg: number;
}

const CUBIC_CM_PER_BILLABLE_KG = 5000;
const MINIMUM_BILLABLE_KG = 2;

export function shippingWeightKg(parcel: Parcel): number {
  const volumeCm3 = parcel.lengthCm * parcel.widthCm * parcel.heightCm;
  // Bulky parcels consume trailer space. The carrier also charges a minimum per piece.
  const dimensionalWeightKg = Math.ceil(volumeCm3 / CUBIC_CM_PER_BILLABLE_KG);
  return Math.max(MINIMUM_BILLABLE_KG, parcel.massKg, dimensionalWeightKg);
}

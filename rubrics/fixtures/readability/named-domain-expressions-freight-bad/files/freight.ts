interface Parcel {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  massKg: number;
}

export function shippingWeightKg(parcel: Parcel): number {
  const volumeCm3 = parcel.lengthCm * parcel.widthCm * parcel.heightCm;
  // Bulky parcels consume trailer space. The carrier also charges a minimum per piece.
  return Math.max(2, parcel.massKg, Math.ceil(volumeCm3 / 5000));
}

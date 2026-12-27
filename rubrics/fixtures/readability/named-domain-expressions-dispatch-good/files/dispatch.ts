type ShipmentStage = 'queued' | 'packed' | 'collected' | 'delivered';

interface Shipment {
  stage: ShipmentStage;
  units: number;
}

export function unitsToRestock(shipment: Shipment): number {
  // Once the carrier takes custody, only a physical return can replenish inventory.
  const inCarrierOrCustomerCustody =
    shipment.stage === 'collected' || shipment.stage === 'delivered';
  if (inCarrierOrCustomerCustody) return 0;
  return shipment.units;
}

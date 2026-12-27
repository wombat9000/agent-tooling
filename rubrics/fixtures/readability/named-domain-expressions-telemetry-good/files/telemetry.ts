interface Reading {
  recordedAtSeconds: number;
  quality: 'draft' | 'verified';
  withdrawn: boolean;
}

function isPublishable(reading: Reading): boolean {
  return reading.quality === 'verified' && !reading.withdrawn;
}

export function publicTimestamps(readings: Reading[] | undefined): Date[] {
  if (!readings || readings.length === 0) return [];
  return readings.filter(isPublishable).map(reading => new Date(reading.recordedAtSeconds * 1000));
}

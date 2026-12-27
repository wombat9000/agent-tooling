type Reading = { kind: 'temperature' | 'humidity' | 'wind'; value: number };

function windLabel(knots: number) {
  return knots < 1 ? 'calm' : Math.round(knots * 1.852) + ' km/h';
}

export function display(reading: Reading) {
  if (reading.kind === 'temperature') return reading.value + ' °C';
  if (reading.kind === 'humidity') return reading.value + '%';
  return windLabel(reading.value);
}

export function decodeSamples(frame: Uint8Array): number[] {
  if (frame.length < 3) throw new Error('Missing header');
  const count = (frame[0] << 8) | frame[1];
  if (count > 512 || frame.length !== count * 2 + 3) throw new Error('Invalid length');
  const values: number[] = [];
  let parity = 0;
  for (let offset = 2; offset < frame.length - 1; offset += 2) {
    const high = frame[offset];
    const low = frame[offset + 1];
    parity ^= high ^ low;
    values.push(((high << 8) | low) / 100);
  }
  if (parity !== frame[frame.length - 1]) throw new Error('Invalid checksum');
  return values;
}

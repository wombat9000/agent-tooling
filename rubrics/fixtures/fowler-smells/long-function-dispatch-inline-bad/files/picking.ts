type OrderLine =
  | { kind: 'kit'; parts: readonly string[] }
  | { kind: 'bulk'; grams: number };

type Pick = { bin: string; units: number };

export function planPicks(lines: readonly OrderLine[], bins: ReadonlyMap<string, string>): Pick[] {
  const picks: Pick[] = [];
  for (const line of lines) {
    if (line.kind === 'kit') {
      if (line.parts.length < 2 || new Set(line.parts).size !== line.parts.length) {
        throw new Error('A kit needs at least two distinct parts and no repeats');
      }
      for (const part of line.parts) {
        const bin = bins.get(part);
        if (!bin) throw new Error('Part unavailable');
        picks.push({ bin, units: 1 });
      }
    } else {
      if (!Number.isInteger(line.grams) || line.grams < 100 || line.grams > 5000) {
        throw new Error('Invalid bulk weight');
      }
      const bags = Math.ceil(line.grams / 100);
      picks.push({ bin: bags > 10 ? 'warehouse' : 'counter', units: bags });
    }
  }
  return picks;
}

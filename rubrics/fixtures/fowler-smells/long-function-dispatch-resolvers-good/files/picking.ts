type OrderLine =
  | { kind: 'kit'; parts: readonly string[] }
  | { kind: 'bulk'; grams: number };

type Pick = { bin: string; units: number };

export function planPicks(lines: readonly OrderLine[], bins: ReadonlyMap<string, string>): Pick[] {
  const picks: Pick[] = [];
  for (const line of lines) {
    if (line.kind === 'kit') {
      picks.push(...pickKit(line.parts, bins));
    } else {
      picks.push(pickBulk(line.grams));
    }
  }
  return picks;
}

function pickKit(parts: readonly string[], bins: ReadonlyMap<string, string>): Pick[] {
  if (parts.length < 2 || new Set(parts).size !== parts.length) {
    throw new Error('A kit needs at least two distinct parts and no repeats');
  }
  const picks: Pick[] = [];
  for (const part of parts) {
    const bin = bins.get(part);
    if (!bin) throw new Error('Part unavailable');
    picks.push({ bin, units: 1 });
  }
  return picks;
}

function pickBulk(grams: number): Pick {
  if (!Number.isInteger(grams) || grams < 100 || grams > 5000) {
    throw new Error('Invalid bulk weight');
  }
  const bags = Math.ceil(grams / 100);
  return { bin: bags > 10 ? 'warehouse' : 'counter', units: bags };
}

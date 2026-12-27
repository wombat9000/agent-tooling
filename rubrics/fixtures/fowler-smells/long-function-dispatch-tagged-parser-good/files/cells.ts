type Cell = { type: 'text'; value: string } | { type: 'number'; value: number };

export function parseCells(tokens: readonly string[]): Cell[] {
  const cells: Cell[] = [];
  for (const token of tokens) {
    const payload = token.slice(2);
    if (token.startsWith('s:')) {
      cells.push({ type: 'text', value: payload });
    } else if (token.startsWith('n:')) {
      const value = Number(payload);
      if (!payload.trim() || !Number.isFinite(value)) throw new Error('Invalid number');
      cells.push({ type: 'number', value });
    } else {
      throw new Error('Unknown cell type');
    }
  }
  return cells;
}

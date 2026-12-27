type Entry = { team: string; member: string; points: number; hours: number; late: boolean };

export function closeTournament(entries: Entry[], banned: Set<string>, capacity: number) {
  const accepted: Entry[] = [];
  const rejected: Entry[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (banned.has(entry.member) || entry.hours < 1 || entry.points < 0) {
      rejected.push(entry);
      continue;
    }
    if (seen.has(entry.member)) {
      rejected.push(entry);
      continue;
    }
    seen.add(entry.member);
    accepted.push(entry);
  }

  const teamPoints = new Map<string, number>();
  const teamSizes = new Map<string, number>();
  for (const entry of accepted) {
    let score = entry.points;
    if (entry.late) score = Math.floor(score / 2);
    if (entry.hours > 10) score += 5;
    if (entry.hours > 20 && !entry.late) score += 3;
    teamPoints.set(entry.team, (teamPoints.get(entry.team) ?? 0) + score);
    teamSizes.set(entry.team, (teamSizes.get(entry.team) ?? 0) + 1);
  }

  const finalists: string[] = [];
  const reserves: string[] = [];
  const ranked = [...teamPoints.keys()].sort((a, b) => teamPoints.get(b)! - teamPoints.get(a)!);
  let places = capacity;
  for (const team of ranked) {
    const size = teamSizes.get(team)!;
    if (places < size || size < 2) {
      reserves.push(team);
      continue;
    }
    places -= size;
    finalists.push(team);
  }

  const awards: Record<string, number> = {};
  let remaining = 1000;
  for (const team of finalists) {
    const rank = finalists.indexOf(team);
    let award = rank === 0 ? 500 : rank === 1 ? 250 : 100;
    if (teamSizes.get(team)! > 4) award += 50;
    award = Math.min(award, remaining);
    remaining -= award;
    awards[team] = award;
  }

  const invites: string[] = [];
  const waitlist: string[] = [];
  for (const entry of accepted) {
    if (finalists.includes(entry.team)) {
      invites.push(entry.member);
    } else if (reserves.includes(entry.team) && !entry.late) {
      waitlist.push(entry.member);
    }
  }
  return { rejected, awards, invites, waitlist, remaining };
}

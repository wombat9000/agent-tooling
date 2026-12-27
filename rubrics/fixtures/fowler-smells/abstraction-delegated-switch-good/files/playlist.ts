type Playlist = { songs: string[]; active: number; playing: boolean };
type Command =
  | { kind: 'append'; song: string }
  | { kind: 'jump'; index: number }
  | { kind: 'pause' | 'resume' | 'clear' | 'rewind' };

function append(list: Playlist, song: string) {
  const title = song.trim();
  if (!title) throw new Error('Empty title');
  return { ...list, songs: [...list.songs, title] };
}

function jump(list: Playlist, index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= list.songs.length) {
    throw new RangeError('Unknown track');
  }
  return { ...list, active: index };
}

export function update(list: Playlist, command: Command): Playlist {
  switch (command.kind) {
    case 'append': return append(list, command.song);
    case 'jump': return jump(list, command.index);
    case 'pause': return { ...list, playing: false };
    case 'resume': return { ...list, playing: list.songs.length > 0 };
    case 'clear': return { active: 0, songs: [], playing: false };
    case 'rewind': return { ...list, active: 0 };
  }
}

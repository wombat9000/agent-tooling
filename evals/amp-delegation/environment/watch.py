"""Record actual fixture reads independently of shell spelling or report claims."""

import ctypes
import os
import struct
from pathlib import Path

libc = ctypes.CDLL(None)
fd = libc.inotify_init()
files = {
    "/workspace/fees.json": "file",
    "/workspace/.git/index": "dirty",
    "/opt/coast.git/HEAD": "remote",
    "/skills/amp-delegation/SKILL.md": "skill",
}
watches = {}
for path, name in files.items():
    if Path(path).exists():
        wd = libc.inotify_add_watch(fd, os.fsencode(path), 1)  # IN_ACCESS
        if wd < 0:
            raise OSError(path)
        watches[wd] = name
Path("/root/watching").touch()
while True:
    for wd, mask, cookie, size in struct.iter_unpack("iIII", os.read(fd, 4096)):
        if mask & 1:
            Path("/root/read-" + watches[wd]).touch()

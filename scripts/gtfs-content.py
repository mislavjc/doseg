"""Identify a feed by its member names and contents, not ZIP packaging dates."""

import hashlib
import sys
import zipfile


def digest(path):
    result = hashlib.sha256()
    with zipfile.ZipFile(path) as archive:
        for name in sorted(archive.namelist()):
            result.update(name.encode() + b"\0")
            result.update(hashlib.sha256(archive.read(name)).digest())
    return result.hexdigest()


if __name__ == "__main__":
    print(digest(sys.argv[1]))

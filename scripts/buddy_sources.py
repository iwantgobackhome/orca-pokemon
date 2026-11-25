"""Read pinned companion art. All concurrency belongs to the build caller."""

import argparse
import gzip
import hashlib
import http.client
import io
import json
import os
import re
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
import zipfile
from functools import lru_cache
from pathlib import Path


INDEX = Path(__file__).resolve().parents[1] / "data" / "companion-sources.json"
PMD_REV = "e99daf618e6667c80bad4f2f873ecc78b1d17459"
PETS_REV = "3bff0e1def268a3504f9cba1bec467a5d901d20b"
POKEAPI_REV = "c0542f7c51215d9672439012838c99f520596cbd"
RAW = "https://raw.githubusercontent.com"
PMD = f"{RAW}/PMDCollab/SpriteCollab/{PMD_REV}/sprite"
PETS = f"{RAW}/dnnyngyen/codex-pokepets/{PETS_REV}/pets"
SV = f"{RAW}/PokeAPI/sprites/{POKEAPI_REV}/sprites/pokemon/versions/generation-ix/scarlet-violet"
BW = f"{RAW}/PokeAPI/sprites/{POKEAPI_REV}/sprites/pokemon/versions/generation-v/black-white/animated"
SHOWDOWN = "https://play.pokemonshowdown.com/sprites/gen5ani"

PMD_FILE = re.compile(re.escape(PMD) + r"/(\d{4})/(AnimData\.xml|[A-Za-z0-9_-]+-(?:Anim|Offsets|Shadow)\.png|credits\.txt)")
FALLBACK_FILES = (
    re.compile(re.escape(PETS) + r"/[a-z0-9-]+/spritesheet\.webp"),
    re.compile(re.escape(SHOWDOWN) + r"/[a-z0-9-]+\.gif"),
    re.compile(re.escape(SV) + r"/[1-9][0-9]{0,3}\.webp"),
)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


@lru_cache(maxsize=1)
def _fallbacks():
    entries = json.loads(INDEX.read_bytes())["species"].values()
    return {entry["base"]: entry for entry in entries if "sha256" in entry}


def _verify(url, data, expected):
    if expected and hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"Source SHA-256 mismatch: {url}")
    if not data:
        raise ValueError(f"Empty companion source: {url}")
    if url.endswith(".png") and not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError(f"Invalid PNG: {url}")
    if url.endswith(".xml") and b"<AnimData>" not in data[:256]:
        raise ValueError(f"Invalid PMD animation metadata: {url}")


def _download(url):
    request = urllib.request.Request(url, headers={"User-Agent": "orca-pokemon-companion-build/1"})
    opener = urllib.request.build_opener(NoRedirect())
    for attempt in range(4):
        try:
            with opener.open(request, timeout=35) as result:
                return result.read()
        except urllib.error.HTTPError as exc:
            if exc.code not in {408, 425, 429, 500, 502, 503, 504} or attempt == 3:
                raise
            delay = exc.headers.get("Retry-After", "")
            exc.close()
            time.sleep(min(15, int(delay)) if delay.isdecimal() else 2**attempt)
        except (OSError, http.client.HTTPException):
            if attempt == 3:
                raise
            time.sleep(2**attempt)


def cache_path(url, cache_dir):
    key = hashlib.sha256(url.encode("ascii")).hexdigest()
    return Path(cache_dir) / "urls" / key[:2] / key


def _store(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as writer:
            temp = Path(writer.name)
            writer.write(data)
        try:
            os.replace(temp, path)
        except PermissionError:
            # Windows may have the winning writer's identical file open for reading.
            if not path.exists() or path.read_bytes() != data:
                raise
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def fetch(url: str, cache_dir: Path) -> bytes:
    """Return source bytes, using the read-through cache or a bulk-primed PMD pack."""
    pmd = PMD_FILE.fullmatch(url)
    if not pmd and not any(pattern.fullmatch(url) for pattern in FALLBACK_FILES):
        raise ValueError(f"Unknown companion art URL: {url}")
    entry = {} if pmd else _fallbacks().get(url)
    if entry is None:
        raise ValueError(f"Companion source is absent from {INDEX.name}: {url}")
    expected = entry.get("sha256")
    offline = os.environ.get("ORCA_POKEMON_ART_OFFLINE") == "1"
    path = cache_path(url, cache_dir)
    try:
        data = path.read_bytes()
    except FileNotFoundError:
        pass
    else:
        try:
            _verify(url, data, expected)
        except ValueError as exc:
            if offline:
                raise ValueError(f"Invalid offline cache file {path}. Run an online build to repair it.") from exc
        else:
            return data
    if pmd:
        species, name = pmd.groups()
        pack = Path(cache_dir) / "pmd" / PMD_REV / f"{species}.zip"
        try:
            with zipfile.ZipFile(pack) as archive:
                return archive.read(name)
        except (FileNotFoundError, KeyError):
            pass
        except zipfile.BadZipFile as exc:
            if offline:
                raise ValueError(f"Invalid offline archive {pack}. Rebuild it with --prime-pmd.") from exc
    if offline:
        raise FileNotFoundError(f"Offline art cache miss for {url}. Populate {cache_dir} with an online build first.")
    # Use a byte-identical archive of the Showdown GIF when one was verified.
    mirror = entry.get("pinnedMirror")
    if mirror and not re.fullmatch(re.escape(BW) + r"/[1-9][0-9]{0,3}\.gif", mirror):
        raise ValueError(f"Unknown companion mirror: {mirror}")
    try:
        data = _download(mirror or url)
    except (OSError, http.client.HTTPException):
        if not mirror:
            raise
        data = _download(url)
    _verify(url, data, expected)
    _store(path, data)
    return data


def prime_pmd(archive_path: Path, cache_dir: Path):
    """Populate all default PMD art in one pass over GitHub's pinned source archive."""
    archive_hash = "3b57bcd74a911baeef78f271ec6aa586e080caae7ea8da8b7500d66ff36020a1"
    with archive_path.open("rb") as source:
        digest = hashlib.sha256()
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
        if digest.hexdigest() != archive_hash:
            raise ValueError(f"Unexpected SpriteCollab archive. Use the pinned revision {PMD_REV}.")
    root = cache_dir / "pmd" / PMD_REV
    entries = json.loads(INDEX.read_bytes())["species"]
    wanted = {f"{int(n):04}" for n, entry in entries.items() if entry["kind"].startswith("pmd")}
    member_pattern = re.compile(rf"SpriteCollab-{PMD_REV}/sprite/(\d{{4}})/([A-Za-z0-9_.-]+)")
    current = None
    group = {}

    def save_group():
        if current:
            output = io.BytesIO()
            with zipfile.ZipFile(output, "w", zipfile.ZIP_STORED) as pack:
                for name, content in group.items():
                    pack.writestr(name, content)
            _store(root / f"{current}.zip", output.getvalue())
            wanted.remove(current)

    with gzip.open(archive_path, "rb") as gz, tarfile.open(fileobj=gz, mode="r|", bufsize=1024 * 1024) as tar:
        for member in tar:
            # Older Python versions retain every visited header even in streaming mode.
            tar.members.clear()
            match = member_pattern.fullmatch(member.name)
            if not match or not member.isfile():
                continue
            species, name = match.groups()
            if species not in wanted:
                continue
            if current != species:
                save_group()
                current = species
                group = {}
            group[name] = tar.extractfile(member).read()
        save_group()
    if wanted:
        raise ValueError(f"Missing default PMD directories: {sorted(wanted)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=prime_pmd.__doc__)
    parser.add_argument("--prime-pmd", required=True, type=Path, metavar="ARCHIVE.tar.gz")
    parser.add_argument("--cache", required=True, type=Path)
    args = parser.parse_args()
    prime_pmd(args.prime_pmd, args.cache)

"""Cache only public inputs used to build the Regulation Sequence I data."""
from argparse import ArgumentParser
from pathlib import Path
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen
import gzip
import json

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache" / "prts"
EXCEL = "https://torappu.prts.wiki/gamedata/latest/excel/"
RECORD = "https://prts.wiki/w/" + quote("卫戍协议·规程/PRTS盟约记录")
SOURCES = {
    **{name + ".json": EXCEL + name + ".json" for name in (
        "activity_table", "character_table", "char_patch_table", "skill_table",
        "battle_equip_table", "uniequip_table",
    )},
    "record.html": RECORD,
    "enemy_database.json": "https://torappu.prts.wiki/gamedata/latest/levels/enemydata/enemy_database.json",
}
USER_AGENT = "RegulationDPS-LocalResearch/1.0 (manual development snapshot; cache enabled)"


def collect(names, refresh):
    CACHE.mkdir(parents=True, exist_ok=True)
    complete = True
    for name in names:
        target = CACHE / name
        if target.exists() and not refresh:
            print("cached", name, target.stat().st_size, flush=True)
            continue
        request = Request(SOURCES[name], headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"})
        try:
            with urlopen(request, timeout=38) as response:
                payload = response.read()
                if response.headers.get("Content-Encoding") == "gzip":
                    payload = gzip.decompress(payload)
            if name.endswith(".json"):
                json.loads(payload)
            temporary = target.with_suffix(target.suffix + ".tmp")
            temporary.write_bytes(payload)
            temporary.replace(target)
            print("saved", name, len(payload), flush=True)
        except (HTTPError, URLError, ValueError, OSError, EOFError) as error:
            complete = False
            print("missing", name, error, flush=True)
            if isinstance(error, HTTPError) and error.code in (403, 429, 503):
                break
        finally:
            sleep(1.5)
    return complete


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("names", nargs="*", metavar="FILE")
    parser.add_argument("--refresh", action="store_true")
    options = parser.parse_args()
    names = options.names or list(SOURCES)
    if set(names) - SOURCES.keys():
        parser.error("Unknown file name")
    if not collect(names, options.refresh):
        raise SystemExit(1)

"""Link the native JS modules, styles and data in one offline HTML document."""
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
MODULES = [
    "engine/rules.mjs", "engine/stack-traits.mjs", "engine/stack-settlement.mjs", "engine/stack-plan.mjs", "engine/season.mjs", "engine/priority.mjs", "engine/season-output.mjs",
    "engine/extended-output.mjs", "engine/specialist-output.mjs", "engine/morphis.mjs",
    "engine/regulation-output.mjs", "engine/profiles.mjs", "engine/splash.mjs", "engine/support.mjs", "engine/operators.mjs",
    "engine/combat-effects.mjs", "engine/static.mjs", "engine/timeline.mjs",
    "ui/state.mjs", "ui/charts.mjs", "ui/forms.mjs", "ui/results.mjs", "ui/inspect.mjs", "ui/stack-board.mjs", "ui/stacks.mjs", "ui/app.mjs",
]


def link(path):
    code = path.read_text(encoding="utf-8")
    code = re.sub(r"^import .+?;\s*$", "", code, flags=re.MULTILINE)
    return re.sub(r"^export (?=(?:async )?(?:function|const|class|let)\b)", "", code, flags=re.MULTILINE)


def build():
    template = (ROOT / "src/index.html").read_text(encoding="utf-8")
    style = (ROOT / "src/style.css").read_text(encoding="utf-8")
    data = json.loads((ROOT / "data/season.json").read_bytes())
    serialized = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    code = "\n\n".join("// " + p + "\n" + link(ROOT / "src" / p) for p in MODULES)
    if re.search(r"<\s*/\s*script", code, re.IGNORECASE):
        raise ValueError("Inline code contains an HTML script terminator")
    output = template.replace("/* INLINE_STYLE */", style).replace("/* INLINE_SCRIPT */", code)
    output = output.replace("/* INLINE_DATA */", serialized)
    directory = ROOT / "dist"
    directory.mkdir(exist_ok=True)
    path = directory / "index.html"
    path.write_text(output, encoding="utf-8", newline="\n")
    print("dist/index.html", path.stat().st_size, "bytes")


if __name__ == "__main__":
    build()

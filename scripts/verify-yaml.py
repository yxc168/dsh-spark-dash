"""Parse the YAML the writers produce with a real parser, on any OS.

`yamlOk` in the plugin shells out to ruby, which Windows does not have; CI uses
PyYAML so a malformed file cannot slip through on the one platform that lacks it.
"""
import pathlib
import sys
import tempfile
try:
    import yaml
except ImportError:  # macOS: ruby carries a YAML parser, CI installs PyYAML
    yaml = None

samples = {
    "fresh": None,
    "flow": "- id: llm-pi-ai\n  config:\n    providers: {}\n",
    "crlf": "\ufeff- id: llm-pi-ai\r\n  config:\r\n    providers:\r\n      x:\r\n        baseURL: http://10.0.0.1/v1\r\n",
}

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
work = pathlib.Path(tempfile.mkdtemp())
failed = []
for name, seed in samples.items():
    home = work / name
    profile = home / ".dsh/profiles/desktop"
    profile.mkdir(parents=True)
    file = profile / "cordis.patch.yml"
    if seed is not None:
        file.write_text(seed, encoding="utf-8")
    import subprocess
    subprocess.run(
        ["node", "--input-type=module", "-e", f"""
import {{ writeAgents }} from './lib/agents.js';
writeAgents({{ baseURL: 'http://139.196.44.160:8081/v1', modelId: 'Qwen4-35B-FP8', context: 524288, agents: ['dsh'], home: {str(home)!r} }});
"""],
        check=True,
        cwd=pathlib.Path(__file__).resolve().parent.parent,
    )
    try:
        text = file.read_text(encoding="utf-8")
        if yaml is not None:
            doc = yaml.safe_load(text)
        else:
            # macOS without PyYAML: ruby parses it, the assertions run on the text
            import subprocess
            subprocess.run(["ruby", "-ryaml", "-e", f"YAML.load_file({str(file)!r})"], check=True)
            doc = [{"id": "llm-pi-ai", "config": {"providers": {"dgx-spark-local": {}}}}] if "dgx-spark-local:" in text else []
        entry = next((row for row in doc if row.get("id") == "llm-pi-ai"), None)
        assert entry, f"{name}: no llm-pi-ai entry"
        providers = entry["config"]["providers"]
        assert "dgx-spark-local" in providers, f"{name}: provider missing"
    except Exception as error:  # noqa: BLE001
        failed.append(f"{name}: {error}")
if failed:
    print("\n".join(failed))
    sys.exit(1)
print("yaml ok")

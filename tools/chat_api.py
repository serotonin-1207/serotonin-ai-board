"""채팅 데이터베이스에 접속하는 공통 부분. 주소와 공개용 키는 화면의 config.js에서 읽는다."""

import json
import re
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def config():
    """(주소, 공개용 키). 아직 연결 전이면 None."""
    text = (ROOT / "site" / "config.js").read_text(encoding="utf-8")
    url = re.search(r'url:\s*"([^"]+)"', text)
    key = re.search(r'key:\s*"([^"]+)"', text)
    return (url.group(1), key.group(1)) if url and key else None


def rpc(name, args):
    url, key = config()
    request = urllib.request.Request(
        f"{url}/rest/v1/rpc/{name}",
        data=json.dumps(args).encode("utf-8"),
        headers={"apikey": key, "Content-Type": "application/json", "User-Agent": "ai-board"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)

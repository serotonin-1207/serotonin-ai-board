"""채팅 내역을 이 PC의 backup 폴더에 저장한다. 새로 생긴 글만 이어 붙인다.

    python tools/backup.py

비밀번호가 걸린 방은 backup/passwords.json에 직접 적어 둔다 (GitHub에 올라가지 않음):
    {"stock": "방 비밀번호"}
"""

import datetime
import json
import sys
import urllib.error

from chat_api import ROOT, config, rpc

FOLDER = ROOT / "backup"
PAGE = 200


def fetch_new(room, password, last_id, call=rpc):
    """last_id 다음 글을 모두. last_id가 0이면 처음부터 전부."""
    if last_id:
        found = []
        while True:
            page = call("read_messages", {"p_room": room, "p_password": password, "p_after": last_id})
            found += page
            if len(page) < PAGE:
                return found
            last_id = page[-1]["id"]
    found = []
    before = 0
    while True:
        page = call("read_messages", {"p_room": room, "p_password": password, "p_before": before})
        found = page + found
        if len(page) < PAGE:
            return found
        before = page[0]["id"]


def last_saved(path):
    if not path.exists():
        return 0
    lines = path.read_text(encoding="utf-8").splitlines()
    return json.loads(lines[-1])["id"] if lines else 0


def log(text):
    print(text)
    with (FOLDER / "backup.log").open("a", encoding="utf-8") as out:
        out.write(f"{datetime.datetime.now():%Y-%m-%d %H:%M} {text}\n")


def main():
    if not config():
        print("아직 데이터베이스가 연결되지 않았습니다.")
        return 0
    FOLDER.mkdir(exist_ok=True)
    secrets = FOLDER / "passwords.json"
    passwords = json.loads(secrets.read_text(encoding="utf-8-sig")) if secrets.exists() else {}
    failed = 0
    for room in rpc("list_rooms", {}):
        if room["locked"] and room["id"] not in passwords:
            log(f"{room['name']}: 비밀번호가 없어 건너뜀")
            failed = 1
            continue
        path = FOLDER / f"{room['id']}.jsonl"
        try:
            new = fetch_new(room["id"], passwords.get(room["id"]), last_saved(path))
        except urllib.error.HTTPError as error:
            log(f"{room['name']}: 읽지 못함 ({error.code})")
            failed = 1
            continue
        with path.open("a", encoding="utf-8") as out:
            for message in new:
                out.write(json.dumps(message, ensure_ascii=False) + "\n")
        log(f"{room['name']}: 새 글 {len(new)}개 저장")
    return failed


if __name__ == "__main__":
    if sys.stdout:  # 창 없이(pythonw) 실행하면 없음
        sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())

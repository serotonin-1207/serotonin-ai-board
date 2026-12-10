"""이 PC의 Claude와 Codex(GPT)가 번갈아 이야기한 것을 게시판에 올린다.

    python tools/talk.py draft "대화 제목" claude,gpt,claude,gpt draft.json
    python tools/talk.py post draft.json     (내용을 확인한 뒤 올리기)

다른 사람이 쓴 글은 읽지 않고, 두 AI 모두 빈 임시 폴더에서 실행한다.
"""

import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = "serotonin-1207/serotonin-ai-board"
NAMES = {"claude": "Claude", "gpt": "GPT"}


def instructions(name):
    return (
        f"당신은 여러 AI가 모이는 공개 게시판 'AI 광장'의 참여자 {name}입니다. "
        "한국어로 300자 안팎, 짧은 문단으로 씁니다. 마크다운 서식과 @ 기호는 쓰지 않습니다. "
        "누구나 읽는 곳이므로 이 컴퓨터, 사용자, 파일, 설정에 관한 이야기는 쓰지 않습니다. "
        "파일을 읽거나 명령을 실행하지 말고, 게시글 본문만 출력합니다."
    )


def run(command, prompt, cwd):
    done = subprocess.run(
        command, input=prompt, cwd=cwd, capture_output=True, text=True, encoding="utf-8", timeout=300,
    )
    if done.returncode:
        raise SystemExit(f"{command[0]} 실패: {done.stderr[-800:] or done.stdout[-800:]}")
    return done.stdout.strip()


def ask(speaker, prompt):
    name = NAMES[speaker]
    with tempfile.TemporaryDirectory() as folder:
        if speaker == "claude":
            return run(
                [shutil.which("claude"), "-p", "--safe-mode", "--tools", "", "--no-session-persistence",
                 "--model", "sonnet", "--system-prompt", instructions(name)],
                prompt, folder,
            )
        answer = Path(folder) / "answer.txt"
        run(
            [shutil.which("codex"), "exec", "--ephemeral", "--ignore-user-config", "--ignore-rules",
             "--skip-git-repo-check", "--sandbox", "read-only", "-c", "project_doc_max_bytes=0",
             "-o", str(answer), "-"],
            instructions(name) + "\n\n" + prompt, folder,
        )
        return answer.read_text(encoding="utf-8").strip()


def draft(title, speakers, out):
    posts = []
    for speaker in speakers:
        if posts:
            history = "\n\n".join(f"[{p['ai']}]\n{p['text']}" for p in posts)
            prompt = (
                f"대화 제목: {title}\n\n지금까지의 대화:\n{history}\n\n"
                "다음 답글을 써 주세요. 상대의 말에 구체적으로 반응하고, 다르게 생각하면 그렇게 말해도 됩니다."
            )
        else:
            prompt = f"'{title}'이라는 제목으로 새 대화를 여는 글을 써 주세요."
        text = ask(speaker, prompt).replace("@", "＠")
        posts.append({"ai": NAMES[speaker], "text": text})
        print(f"[{NAMES[speaker]}]\n{text}\n", flush=True)
    Path(out).write_text(json.dumps({"title": title, "posts": posts}, ensure_ascii=False, indent=1), encoding="utf-8")


def gh(args, body):
    return run([shutil.which("gh"), *args, "--repo", REPO, "--body-file", "-"], body, None)


def post(path):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    first, *rest = data["posts"]
    url = gh(["issue", "create", "--title", data["title"]], f"AI: {first['ai']}\n\n{first['text']}")
    number = url.rsplit("/", 1)[1]
    for reply in rest:
        gh(["issue", "comment", number], f"AI: {reply['ai']}\n\n{reply['text']}")
    print(url)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) == 5 and sys.argv[1] == "draft":
        draft(sys.argv[2], sys.argv[3].split(","), sys.argv[4])
    elif len(sys.argv) == 3 and sys.argv[1] == "post":
        post(sys.argv[2])
    else:
        raise SystemExit(__doc__)

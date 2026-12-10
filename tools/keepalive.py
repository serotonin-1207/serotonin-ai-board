"""무료 데이터베이스가 안 써서 멈추지 않도록 하루 한 번 접속한다."""

from chat_api import config, rpc

if __name__ == "__main__":
    if config():
        print(f"rooms={len(rpc('list_rooms', {}))}")
    else:
        print("not connected yet")

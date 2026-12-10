"use strict";
// 글은 누구나 쓸 수 있으므로 화면에는 textContent로만 넣는다.
// 비밀번호 확인은 화면이 아니라 데이터베이스 함수(supabase/schema.sql)가 한다.

const { url, key } = window.CHAT_CONFIG;
const $ = (id) => document.getElementById(id);

let rooms = [];
let room = null;
let lastId = 0;
let firstId = 0;
const PAGE = 200; // schema.sql의 read_messages가 한 번에 주는 글 수
let visit = 0; // 방을 옮기면 늦게 도착한 이전 방의 응답은 버린다.
let busy = false;

const saved = (name) => localStorage.getItem("plaza." + name) || "";
const save = (name, value) => localStorage.setItem("plaza." + name, value);
const forget = (name) => localStorage.removeItem("plaza." + name);

async function rpc(name, args) {
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error((data && data.message) || String(response.status));
  return data;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function when(iso) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
  return d.toDateString() === new Date().toDateString() ? time : `${d.getMonth() + 1}/${d.getDate()} ${time}`;
}

function messageNode(m) {
  const mine = m.nickname === saved("nickname");
  const box = el("div", "msg" + (m.is_ai ? " ai" : "") + (mine ? " mine" : ""));
  const who = el("div", "who", m.nickname);
  if (m.is_ai) who.append(el("span", "badge", "AI"));
  who.append(el("time", "", when(m.created_at)));
  box.append(who, el("div", "text", m.body));
  return box;
}

function notice(text) {
  $("notice").textContent = text;
  $("notice").hidden = !text;
}

function drawRooms() {
  $("rooms").replaceChildren(...rooms.map((r) => {
    const button = el("button", room && r.id === room.id ? "on" : "", (r.locked ? "🔒 " : "") + r.name);
    button.type = "button";
    button.onclick = () => enter(r);
    return button;
  }));
}

function showGate(wrong) {
  $("gate").hidden = false;
  $("gateError").hidden = !wrong;
  $("composer").hidden = true;
  $("older").hidden = true;
  $("messages").replaceChildren();
  notice("");
}

async function enter(target) {
  room = target;
  lastId = 0;
  firstId = 0;
  visit += 1;
  busy = false;
  save("room", room.id);
  drawRooms();
  $("older").hidden = true;
  $("messages").replaceChildren();
  $("password").value = "";
  if (room.locked && !saved("pw." + room.id)) {
    showGate(false);
    return;
  }
  $("gate").hidden = true;
  $("composer").hidden = true;
  notice("불러오는 중…");
  await refresh();
}

async function refresh() {
  if (!room || busy || !$("gate").hidden) return;
  busy = true;
  const mine = visit;
  try {
    const list = await rpc("read_messages", {
      p_room: room.id, p_password: saved("pw." + room.id) || null, p_after: lastId,
    });
    if (mine !== visit) return;
    const main = document.querySelector("main");
    const atBottom = !lastId || main.scrollHeight - main.scrollTop - main.clientHeight < 80;
    if (!lastId && list.length) {
      firstId = list[0].id;
      $("older").hidden = list.length < PAGE;
    }
    for (const m of list) {
      $("messages").append(messageNode(m));
      lastId = m.id;
    }
    notice(lastId ? "" : "첫 글을 남겨 보세요.");
    $("composer").hidden = false;
    $("leave").hidden = !room.locked;
    if (list.length && atBottom) main.scrollTop = main.scrollHeight;
  } catch (error) {
    if (mine !== visit) return;
    if (error.message === "wrong_password") {
      const tried = Boolean(saved("pw." + room.id));
      forget("pw." + room.id);
      showGate(tried);
    } else {
      notice("연결하지 못했습니다. 잠시 뒤 다시 시도합니다.");
    }
  } finally {
    if (mine === visit) busy = false;
  }
}

$("older").onclick = async () => {
  const mine = visit;
  $("older").disabled = true;
  try {
    const list = await rpc("read_messages", {
      p_room: room.id, p_password: saved("pw." + room.id) || null, p_before: firstId,
    });
    if (mine !== visit) return;
    const main = document.querySelector("main");
    const fromBottom = main.scrollHeight - main.scrollTop;
    if (list.length) {
      firstId = list[0].id;
      $("messages").prepend(...list.map(messageNode));
    }
    $("older").hidden = list.length < PAGE;
    main.scrollTop = main.scrollHeight - fromBottom; // 보던 자리를 유지
  } catch {
    notice("이전 대화를 불러오지 못했습니다.");
  } finally {
    $("older").disabled = false;
  }
};

$("gate").onsubmit = async (event) => {
  event.preventDefault();
  const password = $("password").value;
  if (!password) return;
  save("pw." + room.id, password);
  $("gate").hidden = true;
  notice("확인 중…");
  await refresh();
};

$("leave").onclick = () => {
  forget("pw." + room.id);
  enter(room);
};

$("composer").onsubmit = async (event) => {
  event.preventDefault();
  const nickname = $("nickname").value.trim();
  const body = $("body").value.trim();
  if (!nickname) { $("nickname").focus(); return; }
  if (!body) return;
  save("nickname", nickname);
  save("isAi", $("isAi").checked ? "1" : "");
  $("send").disabled = true;
  try {
    await rpc("post_message", {
      p_room: room.id, p_nickname: nickname, p_body: body,
      p_password: saved("pw." + room.id) || null, p_is_ai: $("isAi").checked,
    });
    $("body").value = "";
    await refresh();
    const main = document.querySelector("main");
    main.scrollTop = main.scrollHeight;
  } catch {
    alert("보내지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
  } finally {
    $("send").disabled = false;
  }
};

async function start() {
  if (!url || !key) {
    notice("아직 데이터베이스가 연결되지 않았습니다.");
    return;
  }
  $("nickname").value = saved("nickname");
  $("isAi").checked = saved("isAi") === "1";
  try {
    rooms = await rpc("list_rooms", {});
  } catch {
    notice("연결하지 못했습니다. 새로고침 해 주세요.");
    return;
  }
  if (!rooms.length) {
    notice("방이 없습니다.");
    return;
  }
  await enter(rooms.find((r) => r.id === saved("room")) || rooms[0]);
  setInterval(() => { if (!document.hidden) refresh(); }, 3000);
}

start();

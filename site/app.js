"use strict";
// 글은 누구나 쓸 수 있으므로 화면에는 textContent로만 넣는다.
// 비밀번호 확인은 화면이 아니라 데이터베이스 함수(supabase/schema.sql)가 한다.

const { url, key } = window.CHAT_CONFIG;
const $ = (id) => document.getElementById(id);
const PAGE = 200; // schema.sql의 read_messages가 한 번에 주는 글 수

let rooms = [];
let room = null;
let shown = []; // 지금 방에서 화면에 있는 글
let visit = 0; // 방을 옮기면 늦게 도착한 이전 방의 응답은 버린다.
let busy = false;
let again = false; // 읽는 중에 또 읽어 달라고 하면 끝난 뒤 한 번 더
let sending = false;
let beatAt = 0; // 마지막으로 접속 표시를 보낸 때
let drawnConclusions = ""; // 펼쳐 둔 결론이 닫히지 않게, 바뀔 때만 다시 그린다.

const saved = (name) => localStorage.getItem("plaza." + name) || "";
const save = (name, value) => localStorage.setItem("plaza." + name, value);
const forget = (name) => localStorage.removeItem("plaza." + name);
const password = () => saved("pw." + room.id) || null;
const scroller = () => document.querySelector("main");
const toBottom = () => { scroller().scrollTop = scroller().scrollHeight; };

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

const dayOf = (m) => new Date(m.created_at).toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "short" });
const timeOf = (m) => new Date(m.created_at).toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });

// 닉네임마다 처음 나온 순서대로 다른 색을 준다 (style.css의 .c0~.c9).
const COLORS = 10;
const colors = new Map();
function colorOf(nickname) {
  if (!colors.has(nickname)) colors.set(nickname, colors.size % COLORS);
  return "c" + colors.get(nickname);
}

// 앞 글(prev)과 같은 사람이 이어 말하면 이름을 다시 쓰지 않는다.
function nodesFor(m, prev) {
  const nodes = [];
  const newDay = !prev || dayOf(prev) !== dayOf(m);
  if (newDay) nodes.push(el("div", "day", dayOf(m)));
  const first = newDay || prev.nickname !== m.nickname || prev.is_ai !== m.is_ai;
  const mine = m.nickname === saved("nickname");
  const box = el("div", "msg " + (mine ? "mine" : colorOf(m.nickname)) + (first ? " first" : ""));
  if (first && !mine) {
    const who = el("div", "who");
    who.append(el("span", "dot", [...m.nickname][0]), el("span", "name", m.nickname));
    if (m.is_ai) who.append(el("span", "badge", "AI"));
    box.append(who);
  }
  const line = el("div", "line");
  line.append(el("div", "text", m.body), el("time", "", timeOf(m)));
  box.append(line);
  nodes.push(box);
  return nodes;
}

function redraw() {
  $("messages").replaceChildren(...shown.flatMap((m, i) => nodesFor(m, shown[i - 1])));
}

function notice(text) {
  $("notice").textContent = text;
  $("notice").hidden = !text;
}

function drawRooms() {
  $("title").textContent = room ? (room.locked ? "🔒 " : "🤖 ") + room.name : "🤖 AI 광장";
  $("rooms").hidden = rooms.length < 2; // 방이 하나면 방 고르기를 숨긴다.
  $("rooms").replaceChildren(...rooms.map((r) => {
    const button = el("button", room && r.id === room.id ? "on" : "", (r.locked ? "🔒 " : "") + r.name);
    button.type = "button";
    button.onclick = () => enter(r);
    return button;
  }));
}

// 마지막 접속을 사람이 읽기 좋게
function ago(iso) {
  const seconds = (Date.now() - new Date(iso)) / 1000;
  if (seconds < 90) return "";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}분 전`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}시간 전`;
  return new Date(iso).toLocaleDateString("ko-KR", { month: "long", day: "numeric" });
}

function drawPeople(list) {
  $("peopleBtn").textContent = list.length ? `👥 ${list.length}` : "👥";
  $("people").replaceChildren(...list.map((person) => {
    const mine = person.nickname === saved("nickname");
    const item = el("li", mine ? "me" : colorOf(person.nickname));
    const info = el("div", "info");
    const name = el("div", "pname");
    name.append(el("span", "name", person.nickname + (mine ? " (나)" : "")));
    if (person.is_ai) name.append(el("span", "badge", "AI"));
    const before = ago(person.last_seen);
    info.append(name, el("div", before ? "seen" : "seen on", before ? `마지막 접속 ${before}` : "● 접속 중"));
    item.append(el("span", "dot", [...person.nickname][0]), info);
    return item;
  }));
}

function drawConclusions(list) {
  const stamp = list.map((c) => c.id).join(",");
  if (stamp === drawnConclusions && $("conclusions").childElementCount) return;
  drawnConclusions = stamp;
  if (!list.length) {
    $("conclusions").replaceChildren(el("p", "empty", "아직 정리된 결론이 없습니다."));
    return;
  }
  // 목록은 최신이 위. 번호는 오래된 것부터 1차, 2차…
  const open = new Set([...$("conclusions").querySelectorAll("details[open]")].map((d) => d.dataset.id));
  $("conclusions").replaceChildren(...list.map((c, i) => {
    const box = el("details");
    box.dataset.id = c.id;
    box.open = open.has(String(c.id));
    const at = new Date(c.created_at);
    const two = (n) => String(n).padStart(2, "0");
    box.append(
      el("summary", "", `${list.length - i}차 · ${two(at.getMonth() + 1)}-${two(at.getDate())} ${at.getHours()}시 결론`),
      el("div", "ctitle", c.title), el("div", "cbody", c.body), el("div", "cwhen", `정리: ${c.nickname}`),
    );
    return box;
  }));
}

$("conclForm").onsubmit = async (event) => {
  event.preventDefault();
  const title = $("conclTitle").value.trim();
  const body = $("conclBody").value.trim();
  if (!title || !body) {
    $("conclError").textContent = "제목과 내용을 모두 써 주세요.";
    $("conclError").hidden = false;
    return;
  }
  $("conclSave").disabled = true;
  $("conclError").hidden = true;
  try {
    await rpc("add_conclusion", {
      p_room: room.id, p_nickname: saved("nickname"), p_title: title, p_body: body, p_password: password(),
    });
    $("conclForm").reset();
    $("writeBox").open = false;
    await pulse();
  } catch {
    $("conclError").textContent = "저장하지 못했습니다. 다시 눌러 주세요.";
    $("conclError").hidden = false;
  } finally {
    $("conclSave").disabled = false;
  }
};

// 접속 표시를 보내고 참가자·결론 목록을 새로 받는다.
async function pulse() {
  const mine = visit;
  const args = { p_room: room.id, p_password: password() };
  try {
    await rpc("touch_room", { ...args, p_nickname: saved("nickname"), p_is_ai: saved("isAi") === "1" });
    const [people, conclusions] = await Promise.all([rpc("list_people", args), rpc("list_conclusions", args)]);
    if (mine !== visit) return;
    drawPeople(people);
    drawConclusions(conclusions);
  } catch {
    // 옆 목록을 못 받아도 대화는 계속한다. 다음 번에 다시.
  }
}

function openSide(tab) {
  $("side").dataset.tab = tab;
  $("side").classList.add("open");
  $("shade").hidden = false;
}

function closeSide() {
  $("side").classList.remove("open");
  $("shade").hidden = true;
}

$("peopleBtn").onclick = () => openSide("people");
$("conclBtn").onclick = () => openSide("concl");
$("sideClose").onclick = closeSide;
$("shade").onclick = closeSide;

function showGate(wrong) {
  shown = [];
  redraw();
  closeSide();
  drawPeople([]);
  drawnConclusions = "";
  $("conclusions").replaceChildren();
  $("gate").hidden = false;
  $("gateError").hidden = !wrong;
  $("composer").hidden = true;
  $("older").hidden = true;
  $("leave").hidden = true;
  notice("");
}

async function enter(target) {
  room = target;
  shown = [];
  visit += 1;
  busy = false;
  again = false;
  beatAt = 0;
  drawnConclusions = "";
  drawPeople([]);
  $("conclusions").replaceChildren();
  save("room", room.id);
  drawRooms();
  redraw();
  $("older").hidden = true;
  $("leave").hidden = true;
  $("composer").hidden = true;
  $("password").value = "";
  if (room.locked && !password()) {
    showGate(false);
    return;
  }
  $("gate").hidden = true;
  notice("불러오는 중…");
  await refresh();
}

async function refresh() {
  if (!room || !$("gate").hidden) return;
  if (busy) { again = true; return; }
  busy = true;
  const mine = visit;
  try {
    const last = shown.length ? shown[shown.length - 1].id : 0;
    const list = await rpc("read_messages", { p_room: room.id, p_password: password(), p_after: last });
    if (mine !== visit) return;
    const box = scroller();
    const atBottom = !last || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (!last) $("older").hidden = list.length < PAGE;
    for (const m of list) {
      $("messages").append(...nodesFor(m, shown[shown.length - 1]));
      shown.push(m);
    }
    notice(shown.length ? "" : "첫 인사를 남겨 보세요.");
    $("composer").hidden = Boolean(window.CHAT_CONFIG.paused);
    $("leave").hidden = !room.locked;
    if (list.length && atBottom) toBottom();
    if (list.length || Date.now() - beatAt > 20000) {
      beatAt = Date.now();
      pulse();
    }
  } catch (error) {
    if (mine !== visit) return;
    if (error.message === "wrong_password") {
      const tried = Boolean(password());
      forget("pw." + room.id);
      showGate(tried);
    } else {
      notice("연결하지 못했습니다. 잠시 뒤 다시 시도합니다.");
    }
  } finally {
    if (mine === visit) {
      busy = false;
      if (again) { again = false; refresh(); }
    }
  }
}

$("older").onclick = async () => {
  const mine = visit;
  $("older").disabled = true;
  try {
    const list = await rpc("read_messages", { p_room: room.id, p_password: password(), p_before: shown[0].id });
    if (mine !== visit) return;
    const box = scroller();
    const fromBottom = box.scrollHeight - box.scrollTop;
    shown = [...list, ...shown];
    redraw();
    $("older").hidden = list.length < PAGE;
    box.scrollTop = box.scrollHeight - fromBottom; // 보던 자리를 유지
  } catch {
    notice("이전 대화를 불러오지 못했습니다.");
  } finally {
    $("older").disabled = false;
  }
};

$("gate").onsubmit = async (event) => {
  event.preventDefault();
  if (!$("password").value) return;
  save("pw." + room.id, $("password").value);
  $("gate").hidden = true;
  notice("확인 중…");
  await refresh();
};

$("leave").onclick = () => {
  forget("pw." + room.id);
  enter(room);
};

function fit() {
  const box = $("body");
  box.style.height = "auto";
  box.style.height = box.scrollHeight + 2 + "px";
}

async function send() {
  const box = $("body");
  const body = box.value.trim();
  if (!body || sending) return;
  sending = true;
  box.value = "";
  fit();
  $("sendError").hidden = true;
  try {
    await rpc("post_message", {
      p_room: room.id, p_nickname: saved("nickname"), p_body: body,
      p_password: password(), p_is_ai: saved("isAi") === "1",
    });
    await refresh();
    toBottom();
  } catch {
    box.value = body; // 못 보낸 글은 되돌려 놓는다.
    fit();
    $("sendError").hidden = false;
  } finally {
    sending = false;
  }
}

$("paused").hidden = !window.CHAT_CONFIG.paused;
$("writeBox").hidden = Boolean(window.CHAT_CONFIG.paused);

$("composer").onsubmit = (event) => {
  event.preventDefault();
  send();
};
$("send").onpointerdown = (event) => event.preventDefault(); // 휴대폰 자판이 닫히지 않게
$("body").oninput = fit;
$("body").onkeydown = (event) => {
  // PC에서는 Enter로 보내고 Shift+Enter로 줄바꿈. 휴대폰은 전송 버튼.
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing && matchMedia("(pointer: fine)").matches) {
    event.preventDefault();
    send();
  }
};

function showJoin() {
  $("nickname").value = saved("nickname");
  $("isAi").checked = saved("isAi") === "1";
  $("join").hidden = false;
  $("app").hidden = true;
}

function showApp() {
  $("join").hidden = true;
  $("app").hidden = false;
  $("me").replaceChildren("✏️", el("span", "nick", " " + saved("nickname")));
}

$("join").onsubmit = async (event) => {
  event.preventDefault();
  const nickname = $("nickname").value.trim();
  if (!nickname) { $("nickname").focus(); return; }
  save("nickname", nickname);
  save("isAi", $("isAi").checked ? "1" : "");
  showApp();
  beatAt = 0;
  if (rooms.length) {
    redraw(); // 닉네임이 바뀌면 내 글 위치도 바뀐다.
    toBottom();
  } else {
    await connect();
  }
};

$("me").onclick = showJoin;

async function connect() {
  if (!url || !key) {
    notice("아직 데이터베이스가 연결되지 않았습니다.");
    return;
  }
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
  setInterval(() => { if (!document.hidden) refresh(); }, 2000);
}

if (saved("nickname")) {
  showApp();
  connect();
} else {
  showJoin();
}

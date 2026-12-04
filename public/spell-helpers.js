// Pure helpers for the spelling input. No DOM dependencies — safe to unit-test
// under the vitest workers pool. Imported by app.js (browser) and the test.
import { ELLIPSIS_PATTERN } from "./daily-judge.js";

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

// 空格可见化（2026-12-04）：输入镜像和正确答案里的空格都显示成淡色圆点。
// 此前空格就是普通空白——词尾的空白还会被折叠：孩子按下空格键，屏幕毫无变化，
// 很容易以为空格键没反应而干脆不打；漏打被判错后也看不出自己错在哪。
export const SPACE_GLYPH = "·";

// 只接收已经 escapeHtml 过的文本，保留省略号原字符。
function visibleEllipsesHtml(escaped) {
  return escaped.replace(ELLIPSIS_PATTERN, '<span class="dots">$&</span>');
}

function visibleSpacesHtml(escaped) {
  return escaped.split(" ").map(visibleEllipsesHtml).join(`<span class="sp">${SPACE_GLYPH}</span>`);
}

export function shouldRejectInputType(t) {
  return t === "insertReplacementText"
      || t === "insertFromPaste"
      || t === "insertFromDrop";
}

export function sanitizeValue(v) {
  // Allow single spaces (phrases like "ice cream"); collapse runs of
  // whitespace to one space and drop leading ones. Trailing space is kept
  // so typing continues naturally; final trim happens at submit.
  // Allowlist matches the term charset accepted by validateTerm (src/tts.ts):
  // letters, digits, apostrophe, space, . , ? ! and hyphen.
  return v.replace(/[^a-zA-Z0-9' .?,!-]/g, "").replace(/\s+/g, " ").replace(/^ +/, "");
}

export function renderMirrorHtml(v, placeholder) {
  if (v) return visibleSpacesHtml(escapeHtml(v)) + '<i class="caret"></i>';
  return `<span class="ph">${escapeHtml(placeholder)}</span><i class="caret"></i>`;
}

// 展示正确答案（如「先看答案」）：空格同样显示成圆点，提醒抄写时别漏。
export function answerHtml(text) {
  return visibleSpacesHtml(escapeHtml(text));
}

// 逐字符比对，按内容对齐而不是按位置：answer 的每个字符标 ok / bad，given 里
// 多打出来的字符归入 extra。按位置比的话，漏打一个空格会把后面整个单词标红，
// 而真正缺的那个空格又看不见。返回 { html, missingSpaces, extraSpaces, notice }，
// notice 是一句给孩子看的说明（没有空格问题时为空串）。
export function diffResult(answer, given) {
  const a = String(answer ?? ""), g = String(given ?? "");
  const n = a.length, m = g.length;
  // lcs[i][j]：a[i:] 与 g[j:] 的最长公共子序列长度（词长 ≤200、答案 ≤100，开销可忽略）
  const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === g[j]
        ? lcs[i + 1][j + 1] + 1
        : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  // ok=对上；del=answer 里有而没打到（含漏打的空格）；ins=多打的
  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === g[j]) { ops.push({ type: "ok", ch: a[i] }); i++; j++; }
    else if (lcs[i + 1][j] > lcs[i][j + 1]) { ops.push({ type: "del", ch: a[i] }); i++; }
    else { ops.push({ type: "ins", ch: g[j] }); j++; }
  }
  for (; i < n; i++) ops.push({ type: "del", ch: a[i] });
  for (; j < m; j++) ops.push({ type: "ins", ch: g[j] });

  // 紧挨着缺字符的多打串，若不长于缺的部分，就是「把那个字打错了」（a→o、ph→f）：
  // 只显示正确写法，不重复标出。多打的比缺的还多（漏了空格又多敲一个单词、
  // 把一个字母打成两个）就不算替换，照常作为 extra 显示出来。
  const extraChars = [];
  const runLength = (from, step) => {
    let len = 0;
    for (let t = from; t >= 0 && t < ops.length && ops[t].type === "del"; t += step) len++;
    return len;
  };
  for (let k = 0; k < ops.length; ) {
    if (ops[k].type !== "ins") { k++; continue; }
    let end = k;
    while (end < ops.length && ops[end].type === "ins") end++;
    const missing = Math.max(runLength(k - 1, -1), runLength(end, 1));
    if (end - k > missing) for (let t = k; t < end; t++) extraChars.push(ops[t].ch);
    k = end;
  }

  const missingSpaces = ops.filter((op) => op.type === "del" && op.ch === " ").length;
  const extraSpaces = extraChars.filter((ch) => ch === " ").length;
  const dots = new Set();
  for (const { 0: run, index } of a.matchAll(ELLIPSIS_PATTERN)) {
    for (let offset = 0; offset < run.length; offset++) dots.add(index + offset);
  }
  let html = ops.filter((op) => op.type !== "ins").map((op, index) => {
    const state = op.type === "ok" ? "ok" : "bad";
    return op.ch === " "
      ? `<b class="${state} sp">${SPACE_GLYPH}</b>`
      : `<b class="${state}${dots.has(index) ? " dots" : ""}">${escapeHtml(op.ch)}</b>`;
  }).join("");
  if (extraChars.length) {
    const extra = visibleEllipsesHtml(escapeHtml(extraChars.join("")).replace(/ /g, SPACE_GLYPH));
    html += `<b class="bad extra">${extra}</b>`;
  }
  let notice = "";
  if (missingSpaces && extraSpaces) notice = "空格的位置不对";
  else if (missingSpaces) notice = `少写了 ${missingSpaces} 个空格：单词之间要分开写`;
  else if (extraSpaces) notice = `多打了 ${extraSpaces} 个空格`;
  return { html, missingSpaces, extraSpaces, notice };
}

export function diffHtml(answer, given) {
  return diffResult(answer, given).html;
}

// ---------- 只差空格的提交前提醒 ----------
// 是否「只差空格」由 daily-judge.js 的 spacingOnlyTarget 判定；这里只负责说清楚。

// missing=漏打（或打得不够）；extra=多打；misplaced=数量对但位置不对
export function spaceIssue(target, rawAnswer) {
  const count = (s) => (String(s).match(/ /g) || []).length;
  const want = count(target), got = count(String(rawAnswer).trim());
  return got < want ? "missing" : got > want ? "extra" : "misplaced";
}

// 词形提示：每个字母/数字一个空格框（由 CSS 画成粗底方块），单词之间留出明显间隔，
// 标点原样显示。不泄露字母本身。
export function wordShapeHtml(target) {
  return String(target).trim().toLowerCase().split(/ +/).map((word) => {
    const slots = [...word].map((ch) => (/^[a-z0-9]$/.test(ch) ? "<i></i>" : escapeHtml(ch))).join("");
    return `<span class="w">${visibleEllipsesHtml(slots)}</span>`;
  }).join("");
}

// nudges 是本次提交前已被提醒的次数：第 1 次只说差在哪、怎么改；
// 第 2 次起加上词形，告诉他空格该加在哪（他的字母本来就全对，不算泄露）。
export function spaceNudgeHtml(target, rawAnswer, nudges) {
  const [lead, fix] = {
    missing: ["字母全对，就差空格！", "单词之间要用空格分开，按「空格」补上"],
    extra: ["字母全对，只是空格多打了！", "把多余的空格删掉"],
    misplaced: ["字母全对，只是空格的位置不对！", "把空格移到两个单词中间"],
  }[spaceIssue(target, rawAnswer)];
  // 词形只是画给他看的，读屏软件只念前面那句说明
  const shape = nudges >= 2
    ? `<div class="shape"><small>看看单词之间在哪里分开：</small><span class="cmp" aria-hidden="true">${wordShapeHtml(target)}</span></div>`
    : "";
  return `<div><span class="nudge">🛰️ ${lead}${fix}，再提交一次</span></div>${shape}`;
}

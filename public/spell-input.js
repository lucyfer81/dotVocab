import { renderMirrorHtml, sanitizeValue, shouldRejectInputType } from "./spell-helpers.js";
import { createSpellKeyboard } from "./spell-keyboard.js";

function preferredMode(key) {
  try {
    const saved = localStorage.getItem(key);
    if (saved === "abc" || saved === "system") return saved;
  } catch {}
  // iPadOS often reports itself as a Mac, even when a trackpad is connected.
  const iPad = navigator.platform === "iPad"
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return iPad || matchMedia("(pointer: coarse) and (hover: none)").matches ? "abc" : "system";
}

export function bindSpellInput(card, { userId, onAction }) {
  const input = card.querySelector("#ans");
  const mirror = card.querySelector("#mirror");
  const toggle = card.querySelector("#spell-keyboard-mode");
  const preference = `dotvocab:spell-keyboard:${userId}`;
  let value = "";
  let locked = false;
  let needsSpace = false; // 当前题目含空格：开启事前提醒

  const { element: keyboard, showLetters, setSpaceHint, flashSpace: flashSpaceKey } = createSpellKeyboard({ onKey: edit });
  keyboard.id = "spell-keyboard";
  toggle.before(keyboard);
  const keys = keyboard.querySelectorAll("button");

  // 事前提醒（2026-12-04）在两种键盘模式下的落点：ABC 键盘让空格键发光；
  // 系统键盘点不亮它的空格键，改为在输入框右上角挂一个小标签。
  const spaceCue = document.createElement("span");
  spaceCue.className = "space-cue";
  spaceCue.id = "space-cue";
  spaceCue.hidden = true;
  spaceCue.innerHTML = '<i class="keycap" aria-hidden="true"></i>别忘空格';
  input.after(spaceCue);
  spaceCue.addEventListener("animationend", () => spaceCue.classList.remove("flash"));

  function updateSpaceCue() {
    spaceCue.hidden = !(needsSpace && !input.readOnly);
    // 标签藏起来时不能让读屏软件还念这条提示
    if (spaceCue.hidden) input.removeAttribute("aria-describedby");
    else input.setAttribute("aria-describedby", "space-cue");
  }

  function update(next) {
    value = sanitizeValue(next);
    if (input.value !== value) input.value = value;
    mirror.innerHTML = renderMirrorHtml(value, "拼写英文单词");
  }

  function edit(key) {
    if (!locked) update(key === "Backspace" ? value.slice(0, -1) : value + key);
  }

  function setLocked(next) {
    locked = next;
    for (const key of keys) key.disabled = next;
  }

  function showMode(mode) {
    const abc = mode === "abc";
    input.readOnly = abc;
    input.inputMode = abc ? "none" : "text";
    // Password mode suppresses iOS suggestions in the system keyboard.
    // ABC uses readonly text so it does not present as a password field.
    input.type = abc ? "text" : "password";
    keyboard.hidden = !abc;
    toggle.textContent = abc ? "用系统键盘" : "用 ABC 键盘";
    updateSpaceCue();
  }

  function focus() {
    if (!document.activeElement?.closest("[aria-modal='true']")) input.focus();
  }

  toggle.addEventListener("click", () => {
    const mode = input.readOnly ? "system" : "abc";
    // Refocus in this click's call stack so iPadOS can open the system keyboard.
    input.blur();
    showMode(mode);
    update(value);
    focus();
    input.setSelectionRange(value.length, value.length);
    try { localStorage.setItem(preference, mode); } catch {}
  });

  input.addEventListener("beforeinput", (e) => {
    if (locked) e.preventDefault();
  });
  input.addEventListener("input", (e) => {
    if (locked || shouldRejectInputType(e.inputType)) { input.value = value; return; }
    update(input.value);
  });
  input.addEventListener("paste", (e) => e.preventDefault());
  mirror.addEventListener("click", focus);
  keyboard.addEventListener("pointerdown", (e) => {
    if (document.activeElement === input) e.preventDefault();
  });

  card.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.target === input && e.key === "Enter") {
      e.preventDefault();
      if (!e.repeat) onAction();
      return;
    }
    if (!input.readOnly || e.altKey || e.ctrlKey || e.metaKey) return;
    // Keep native Enter/Space activation on focused buttons.
    if (e.target !== input && (!keyboard.contains(e.target) || e.key === " ")) return;
    const character = e.key.length === 1 && (e.key === " " || sanitizeValue(e.key) === e.key);
    if (e.key === "Backspace" || character) {
      e.preventDefault();
      edit(e.key);
    }
  });

  showMode(preferredMode(preference));
  update("");
  return {
    get value() { return value; },
    focus,
    reset() {
      setLocked(false);
      showLetters();
      update("");
      focus();
    },
    lock: () => setLocked(true),
    // 换题时调用：词组（含空格）开启事前提醒，其余词关闭
    showSpaceCue(on) {
      needsSpace = on;
      spaceCue.classList.remove("flash"); // 上一题的闪烁不带到新题
      setSpaceHint(on);
      updateSpaceCue();
    },
    // 提交时发现只差空格：让空格键（系统键盘下是小标签）闪几下
    flashSpace() {
      if (input.readOnly) return flashSpaceKey();
      spaceCue.classList.remove("flash");
      void spaceCue.offsetWidth; // 强制重排，让同一个动画可以重复触发
      spaceCue.classList.add("flash");
    },
  };
}

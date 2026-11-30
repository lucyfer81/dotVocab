const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const SYMBOLS = "0123456789'.,?!-";

export function createSpellKeyboard({ onKey }) {
  const root = document.createElement("div");
  root.className = "spell-kb";
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", "拼写键盘");

  const keyButton = (key, label, ariaLabel = label) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "spell-kb-key";
    button.textContent = label;
    if (ariaLabel !== label) button.setAttribute("aria-label", ariaLabel);
    button.addEventListener("click", () => onKey(key));
    return button;
  };

  // 两个 grid 用 hidden 切换；空格/退格条在 grid 之外，切页不动它们的 DOM
  const lettersPage = document.createElement("div");
  lettersPage.className = "spell-kb-page";
  lettersPage.setAttribute("role", "group");
  lettersPage.setAttribute("aria-label", "字母");
  for (const letter of LETTERS) lettersPage.append(keyButton(letter, letter.toUpperCase()));

  const symbolsPage = document.createElement("div");
  symbolsPage.className = "spell-kb-page";
  symbolsPage.setAttribute("role", "group");
  symbolsPage.setAttribute("aria-label", "数字和符号");
  for (const symbol of SYMBOLS) symbolsPage.append(keyButton(symbol, symbol));

  const bar = document.createElement("div");
  bar.className = "spell-kb-bar";
  const spaceKey = keyButton(" ", "空格");
  spaceKey.classList.add("spell-kb-space");
  const backKey = keyButton("Backspace", "⌫", "退格");
  backKey.classList.add("spell-kb-back");

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "spell-kb-key spell-kb-toggle";
  const showPage = (symbols) => {
    lettersPage.hidden = symbols;
    symbolsPage.hidden = !symbols;
    toggle.textContent = symbols ? "ABC" : "123 / 符号";
    toggle.setAttribute("aria-label", symbols ? "切换到字母" : "切换到数字和符号");
  };
  toggle.addEventListener("click", () => showPage(symbolsPage.hidden));
  showPage(false);

  bar.append(toggle, spaceKey, backKey);
  root.append(lettersPage, symbolsPage, bar);

  return { element: root, showLetters: () => showPage(false) };
}

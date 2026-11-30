import { afterEach, expect, it, vi } from "vitest";
import { createSpellKeyboard } from "../public/spell-keyboard.js";

// The Workers test runtime has no DOM. Exercise the component's click and
// hidden-state transitions; layout and browser focus need a real browser.
class KeyboardElement extends EventTarget {
  children: KeyboardElement[] = [];
  hidden = false;
  textContent = "";
  classList = { add() {} };
  setAttribute() {}

  append(...children: KeyboardElement[]) {
    this.children.push(...children);
  }

  click() {
    this.dispatchEvent(new Event("click"));
  }
}

afterEach(() => vi.unstubAllGlobals());

it("switches between letters and symbols without emitting a key or replacing the space and backspace buttons", () => {
  vi.stubGlobal("document", { createElement: () => new KeyboardElement() });
  const onKey = vi.fn();
  const { element, showLetters } = createSpellKeyboard({ onKey });
  const [letters, symbols, bar] = element.children;
  const [toggle, space, backspace] = bar.children;

  expect(letters.children.map((key: KeyboardElement) => key.textContent).join("")).toBe("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  expect(symbols.children.map((key: KeyboardElement) => key.textContent).join("")).toBe("0123456789'.,?!-");
  expect([letters.hidden, symbols.hidden]).toEqual([false, true]);

  toggle.click();
  expect([letters.hidden, symbols.hidden]).toEqual([true, false]);
  expect(onKey).not.toHaveBeenCalled();
  expect(bar.children[1]).toBe(space);
  expect(bar.children[2]).toBe(backspace);

  symbols.children[3].click();
  space.click();
  backspace.click();
  toggle.click();
  expect([letters.hidden, symbols.hidden]).toEqual([false, true]);
  letters.children[0].click();
  expect(onKey.mock.calls).toEqual([["3"], [" "], ["Backspace"], ["a"]]);

  toggle.click();
  showLetters();
  expect([letters.hidden, symbols.hidden]).toEqual([false, true]);
});

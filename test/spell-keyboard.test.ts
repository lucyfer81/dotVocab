import { afterEach, expect, it, vi } from "vitest";
import { createSpellKeyboard } from "../public/spell-keyboard.js";

// The Workers test runtime has no DOM. Exercise the component's click and
// hidden-state transitions; layout and browser focus need a real browser.
class KeyboardElement extends EventTarget {
  children: KeyboardElement[] = [];
  hidden = false;
  textContent = "";
  classes = new Set<string>();
  classList = {
    add: (...names: string[]) => { for (const n of names) this.classes.add(n); },
    remove: (...names: string[]) => { for (const n of names) this.classes.delete(n); },
    toggle: (name: string, force?: boolean) => {
      const on = force ?? !this.classes.has(name);
      if (on) this.classes.add(name); else this.classes.delete(name);
      return on;
    },
    contains: (name: string) => this.classes.has(name),
  };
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

// 事前提醒：带空格的词让空格键发光；被提醒时再急闪一下。只动空格键。
it("highlights only the space key when the term needs a space", () => {
  vi.stubGlobal("document", { createElement: () => new KeyboardElement() });
  const onKey = vi.fn();
  const { element, setSpaceHint, flashSpace } = createSpellKeyboard({ onKey });
  const [letters, symbols, bar] = element.children;
  const [toggle, space, backspace] = bar.children;
  const others = [toggle, backspace, ...letters.children, ...symbols.children];
  const glowing = (keys: KeyboardElement[]) => keys.filter((key) => key.classList.contains("spell-kb-glow"));

  expect(glowing([space])).toEqual([]);
  setSpaceHint(true);
  expect(glowing([space, ...others])).toEqual([space]);
  expect(onKey).not.toHaveBeenCalled();

  space.click();
  expect(onKey.mock.calls).toEqual([[" "]]);

  setSpaceHint(false);
  expect(glowing([space, ...others])).toEqual([]);
});

it("flashes the space key for a reminder and can flash again", () => {
  vi.stubGlobal("document", { createElement: () => new KeyboardElement() });
  const { element, flashSpace } = createSpellKeyboard({ onKey: () => {} });
  const space = element.children[2].children[1];

  expect(space.classList.contains("spell-kb-flash")).toBe(false);
  flashSpace();
  expect(space.classList.contains("spell-kb-flash")).toBe(true);
  space.dispatchEvent(new Event("animationend"));
  expect(space.classList.contains("spell-kb-flash")).toBe(false);
  flashSpace();
  expect(space.classList.contains("spell-kb-flash")).toBe(true);
});

import { describe, it, expect } from "vitest";
import {
  shouldRejectInputType, sanitizeValue, renderMirrorHtml, diffHtml, diffResult,
  answerHtml, spaceIssue, spaceNudgeHtml, wordShapeHtml,
} from "../public/spell-helpers.js";
import { spacingOnlyTarget } from "../public/daily-judge.js";

describe("shouldRejectInputType", () => {
  it("rejects replacement-style inserts (iOS autocorrect, paste, drop)", () => {
    expect(shouldRejectInputType("insertReplacementText")).toBe(true);
    expect(shouldRejectInputType("insertFromPaste")).toBe(true);
    expect(shouldRejectInputType("insertFromDrop")).toBe(true);
  });
  it("allows normal typing, deletion, and IME composition", () => {
    expect(shouldRejectInputType("insertText")).toBe(false);
    expect(shouldRejectInputType("deleteContentBackward")).toBe(false);
    expect(shouldRejectInputType("insertCompositionText")).toBe(false);
  });
  it("handles undefined inputType (some browsers omit it)", () => {
    expect(shouldRejectInputType(undefined)).toBe(false);
  });
});

describe("sanitizeValue", () => {
  it("keeps ascii letters as-is", () => {
    expect(sanitizeValue("book")).toBe("book");
  });
  it("strips non-ascii chars (chinese IME commit)", () => {
    expect(sanitizeValue("bo你好ok")).toBe("book");
  });
  it("keeps apostrophe and hyphen", () => {
    expect(sanitizeValue("don't")).toBe("don't");
    expect(sanitizeValue("mother-in-law")).toBe("mother-in-law");
  });
  it("preserves case (lowercasing happens at submit, not here)", () => {
    expect(sanitizeValue("MOTHER-IN-LAW")).toBe("MOTHER-IN-LAW");
  });
  it("keeps single spaces so phrases can be typed", () => {
    expect(sanitizeValue("ice cream")).toBe("ice cream");
  });
  it("collapses consecutive spaces into one", () => {
    expect(sanitizeValue("ice  cream")).toBe("ice cream");
  });
  it("strips leading spaces (term never starts with a space)", () => {
    expect(sanitizeValue(" ice")).toBe("ice");
  });
  it("keeps a trailing space while typing mid-word", () => {
    expect(sanitizeValue("ice ")).toBe("ice ");
  });
  it("strips tabs and newlines", () => {
    expect(sanitizeValue("a\tb\nc")).toBe("abc");
  });
  it("keeps dots so terms like ask...for help can be typed", () => {
    expect(sanitizeValue("ask...for help")).toBe("ask...for help");
  });
  it("keeps punctuation a stored term may contain (aligned with validateTerm charset)", () => {
    expect(sanitizeValue("what?")).toBe("what?");
    expect(sanitizeValue("wow!")).toBe("wow!");
    expect(sanitizeValue("hello, world")).toBe("hello, world");
    expect(sanitizeValue("3D")).toBe("3D");
  });
  it("strips html-special chars not in the term charset", () => {
    expect(sanitizeValue("<script>")).toBe("script");
    expect(sanitizeValue("a;b")).toBe("ab");
  });
  it("strips emoji", () => {
    expect(sanitizeValue("🎉book")).toBe("book");
  });
});

describe("renderMirrorHtml", () => {
  it("renders value + blinking caret when non-empty", () => {
    expect(renderMirrorHtml("bo", "拼写英文单词")).toBe(`bo<i class="caret"></i>`);
  });
  it("renders placeholder + caret when empty", () => {
    expect(renderMirrorHtml("", "拼写英文单词")).toBe(`<span class="ph">拼写英文单词</span><i class="caret"></i>`);
  });
  it("escapes html-special chars in value (defense in depth)", () => {
    expect(renderMirrorHtml("<b>&", "p")).toBe(`&lt;b&gt;&amp;<i class="caret"></i>`);
  });
  it("escapes html-special chars in placeholder", () => {
    expect(renderMirrorHtml("", `<x>`)).toBe(`<span class="ph">&lt;x&gt;</span><i class="caret"></i>`);
  });
  it("shows a typed space as a visible dot so pressing space changes the screen", () => {
    expect(renderMirrorHtml("ice cream", "拼写英文单词")).toBe(`ice<span class="sp">·</span>cream<i class="caret"></i>`);
  });
  it("keeps a trailing space visible (a bare one is collapsed at line end, so the key looked dead)", () => {
    expect(renderMirrorHtml("ice ", "拼写英文单词")).toBe(`ice<span class="sp">·</span><i class="caret"></i>`);
  });
  it("still escapes the letters around the dot", () => {
    expect(renderMirrorHtml("<b> &", "p")).toBe(`&lt;b&gt;<span class="sp">·</span>&amp;<i class="caret"></i>`);
  });
});

describe("answerHtml", () => {
  it("shows spaces in a revealed answer as the same visible dot", () => {
    expect(answerHtml("ice cream")).toBe(`ice<span class="sp">·</span>cream`);
  });
  it("renders literal ellipses separately from space glyphs, with text escaped", () => {
    expect(answerHtml("<put> ... back…")).toBe(
      `&lt;put&gt;<span class="sp">·</span><span class="dots">...</span><span class="sp">·</span>back<span class="dots">…</span>`,
    );
    expect(answerHtml("mr.")).toBe("mr.");
  });
});

describe("diffHtml", () => {
  it("marks matching letters ok and mismatching letters bad, aligned by position", () => {
    expect(diffHtml("cat", "cat")).toBe(`<b class="ok">c</b><b class="ok">a</b><b class="ok">t</b>`);
    expect(diffHtml("cat", "cap")).toBe(`<b class="ok">c</b><b class="ok">a</b><b class="bad">t</b>`);
  });
  it("shows shorter answers as fully bad", () => {
    expect(diffHtml("cat", "ca")).toBe(`<b class="ok">c</b><b class="ok">a</b><b class="bad">t</b>`);
    expect(diffHtml("cat", "")).toBe(`<b class="bad">c</b><b class="bad">a</b><b class="bad">t</b>`);
  });
  it("shows extra typed letters as strikethrough extras instead of dropping them", () => {
    expect(diffHtml("cat", "catts")).toBe(
      `<b class="ok">c</b><b class="ok">a</b><b class="ok">t</b><b class="bad extra">ts</b>`
    );
  });
  it("escapes html-special letters (defense in depth)", () => {
    expect(diffHtml("don't", "dont")).toContain(`&#39;`);
    expect(diffHtml("don't", "don'tt")).toContain(`<b class="bad extra">t</b>`);
  });
});

// 按位置逐字比时，漏打一个空格会把后面整个单词标红，而缺的空格本身看不见。
describe("diffHtml alignment", () => {
  const ok = (s: string) => [...s].map((c) => `<b class="ok">${c}</b>`).join("");
  it("marks only the missing space when the letters are all right", () => {
    expect(diffHtml("ice cream", "icecream")).toBe(
      `${ok("ice")}<b class="bad sp">·</b>${ok("cream")}`
    );
    expect(diffHtml("the spring festival", "thespringfestival")).toBe(
      `${ok("the")}<b class="bad sp">·</b>${ok("spring")}<b class="bad sp">·</b>${ok("festival")}`
    );
  });
  it("marks only the wrong letter when one letter is mistyped", () => {
    expect(diffHtml("ice cream", "ice crean")).toBe(
      `${ok("ice")}<b class="ok sp">·</b>${ok("crea")}<b class="bad">m</b>`
    );
  });
  it("keeps the right letters green when a letter and a space are both wrong", () => {
    expect(diffHtml("police officer", "policeoficer")).toBe(
      `${ok("police")}<b class="bad sp">·</b><b class="ok">o</b><b class="ok">f</b><b class="bad">f</b>${ok("icer")}`
    );
  });
  it("keeps a correctly typed space green when only a letter is wrong", () => {
    expect(diffHtml("police officer", "police oficer")).toBe(
      `${ok("police")}<b class="ok sp">·</b><b class="ok">o</b><b class="ok">f</b><b class="bad">f</b>${ok("icer")}`
    );
  });
  it("shows every space of the expected answer as a visible dot", () => {
    expect(diffHtml("ice cream", "ice cream")).toContain(`<b class="ok sp">·</b>`);
  });
  it("shows an extra typed space as a struck-through dot", () => {
    expect(diffHtml("cat", "ca t")).toContain(`<b class="bad extra">·</b>`);
  });
  it("treats a stuttered letter as extra, not as a wrong letter", () => {
    expect(diffHtml("letter", "lettter")).toBe(`${ok("letter")}<b class="bad extra">t</b>`);
    expect(diffHtml("banana", "bananna")).toBe(`${ok("banana")}<b class="bad extra">n</b>`);
  });
  it("marks a swapped pair as wrong in place", () => {
    expect(diffHtml("beautiful", "beatiful")).toBe(`${ok("bea")}<b class="bad">u</b>${ok("tiful")}`);
  });
  it("does not hide letters typed twice behind a missing space", () => {
    expect(diffHtml("ice cream", "icecreamcream")).toBe(
      `${ok("ice")}<b class="bad sp">·</b>${ok("cream")}<b class="bad extra">cream</b>`
    );
  });
  it("shows what was typed in place of a letter when it is longer than the missing part", () => {
    expect(diffHtml("cat", "cbut")).toBe(`${ok("c")}<b class="bad">a</b>${ok("t")}<b class="bad extra">bu</b>`);
  });
});

describe("diffResult notice", () => {
  it("distinguishes each ellipsis character from spaces while keeping its match state", () => {
    expect(diffResult("put ... back", "put.. back").html).toContain(
      `<b class="bad sp">·</b><b class="ok dots">.</b><b class="ok dots">.</b><b class="bad dots">.</b><b class="ok sp">·</b>`,
    );
    expect(diffResult("put … back", "put … bak").html).toContain(`<b class="ok dots">…</b>`);
    expect(diffResult("mr.", "mr").html).toContain(`<b class="bad">.</b>`);
  });
  it("explains a missing space in words next to the diff", () => {
    expect(diffResult("ice cream", "icecrem").notice).toBe("少写了 1 个空格：单词之间要分开写");
    expect(diffResult("ice cream", "ice cream").notice).toBe("");
  });
  it("counts several missing spaces", () => {
    expect(diffResult("the spring festival", "thespringfestval").notice).toBe("少写了 2 个空格：单词之间要分开写");
  });
  it("explains extra spaces", () => {
    expect(diffResult("cat", "ca t").notice).toBe("多打了 1 个空格");
  });
  it("carries the diff html so one call feeds the whole feedback line", () => {
    expect(diffResult("cat", "cat").html).toBe(diffHtml("cat", "cat"));
  });
});

// 只差空格的提交前提醒：第 1 次说清差在哪、怎么改；第 2 次起给出词形。
describe("space nudge", () => {
  it("tells missing, extra and misplaced spaces apart", () => {
    expect(spaceIssue("ice cream", "icecream")).toBe("missing");
    expect(spaceIssue("the spring festival", "thespring festival")).toBe("missing");
    expect(spaceIssue("ice cream", "ice  cream")).toBe("extra");
    expect(spaceIssue("hello", "hel lo")).toBe("extra");
    expect(spaceIssue("ice cream", "icecre am")).toBe("misplaced");
  });
  it("first nudge says how to fix it without revealing the word shape", () => {
    const html = spaceNudgeHtml("ice cream", "icecream", 1);
    expect(html).toContain("字母全对");
    expect(html).toContain("按「空格」补上");
    expect(html).toContain("再提交一次");
    expect(html).not.toContain("<i></i>");
  });
  it("adapts the wording to extra and misplaced spaces", () => {
    expect(spaceNudgeHtml("hello", "hel lo", 1)).toContain("把多余的空格删掉");
    expect(spaceNudgeHtml("ice cream", "icecre am", 1)).toContain("把空格移到两个单词中间");
  });
  const slots = (n: number) => "<i></i>".repeat(n);
  it("second nudge adds the word shape: one slot per letter, a gap between words", () => {
    const html = spaceNudgeHtml("ice cream", "icecream", 2);
    expect(html).toContain(`<span class="cmp" aria-hidden="true"><span class="w">${slots(3)}</span><span class="w">${slots(5)}</span></span>`);
    expect(spaceNudgeHtml("ice cream", "icecream", 3)).toContain(`class="shape"`);
    expect(spaceNudgeHtml("ice cream", "icecream", 1)).not.toContain(`class="shape"`);
  });
  it("shows punctuation of the term as-is in the word shape, escaped", () => {
    expect(wordShapeHtml("ask ... for help")).toBe(
      `<span class="w">${slots(3)}</span><span class="w"><span class="dots">...</span></span><span class="w">${slots(3)}</span><span class="w">${slots(4)}</span>`
    );
    expect(wordShapeHtml(`<x>`)).toBe(`<span class="w">&lt;${slots(1)}&gt;</span>`);
    expect(wordShapeHtml("don't")).toBe(`<span class="w">${slots(3)}&#39;${slots(1)}</span>`);
  });
  it("shows the second spacing nudge without the template placeholder", () => {
    const target = spacingOnlyTarget("putback", ["put ... back"]);
    expect(target).toBe("put back");
    const html = spaceNudgeHtml(target!, "putback", 2);
    expect(html).toContain("按「空格」补上");
    expect(html).toContain(`<span class="w">${slots(3)}</span><span class="w">${slots(4)}</span>`);
    expect(html).not.toContain("...");
  });
});

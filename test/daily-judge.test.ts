import { describe, it, expect } from "vitest";
import { matchesDailySpelling, normalizeDailyAnswer, spacingOnlyTarget } from "../public/daily-judge.js";

// 只差空格的提交前提醒：字母全对、只是空格漏了/多了/位置不对时，客户端先提醒，
// 不上报；孩子补上空格再提交即算全对。服务端判定不放宽（见最后一个用例）。
describe("spacingOnlyTarget", () => {
  it("returns the expected spelling when only the spaces differ", () => {
    expect(spacingOnlyTarget("icecream", ["ice cream"])).toBe("ice cream");
    expect(spacingOnlyTarget("IceCream", ["ice cream"])).toBe("ice cream");
    expect(spacingOnlyTarget("  icecream ", ["ice cream"])).toBe("ice cream");
    expect(spacingOnlyTarget("icecre am", ["ice cream"])).toBe("ice cream");
    expect(spacingOnlyTarget("hel lo", ["hello"])).toBe("hello");
  });
  it("returns null for a fully correct answer", () => {
    expect(spacingOnlyTarget("ice cream", ["ice cream"])).toBeNull();
    expect(spacingOnlyTarget("ice  cream", ["ice cream"])).toBeNull();
    expect(spacingOnlyTarget("icecream", ["icecream", "ice cream"])).toBeNull();
  });
  it("returns null when letters are wrong too — that is a real miss", () => {
    expect(spacingOnlyTarget("ice crem", ["ice cream"])).toBeNull();
    expect(spacingOnlyTarget("ice creamm", ["ice cream"])).toBeNull();
    expect(spacingOnlyTarget("ni hao", ["hello"])).toBeNull();
  });
  it("returns null for an empty answer or an empty spelling list", () => {
    expect(spacingOnlyTarget("", ["ice cream"])).toBeNull();
    expect(spacingOnlyTarget("   ", ["ice cream"])).toBeNull();
    expect(spacingOnlyTarget("icecream", [])).toBeNull();
    // 运行时防御：接口异常时不抛错（类型上不合法，故断言）
    expect(spacingOnlyTarget("icecream", undefined as unknown as string[])).toBeNull();
    expect(spacingOnlyTarget(null as unknown as string, ["ice cream"])).toBeNull();
  });
  it("picks the accepted spelling whose letters match", () => {
    expect(spacingOnlyTarget("policeofficer", ["policeman", "police officer"])).toBe("police officer");
  });
  it("returns a natural word shape for templates with missing spaces", () => {
    expect(spacingOnlyTarget("putback", ["put ... back"])).toBe("put back");
    expect(spacingOnlyTarget("ask…forhelp", ["ask ... for help"])).toBe("ask for help");
    expect(spacingOnlyTarget("putback…", ["put ... back"])).toBe("put back");
    expect(spacingOnlyTarget("put…back", ["put ... back"])).toBeNull();
    expect(spacingOnlyTarget("put bak", ["put ... back"])).toBeNull();
    expect(spacingOnlyTarget("put.back", ["put ... back"])).toBeNull();
  });
});

describe("server-side spelling match stays strict", () => {
  const matches = (answer: string, accepted: string) =>
    matchesDailySpelling(normalizeDailyAnswer("spell", answer), [accepted]);

  it("still requires the spaces: the child has to type them", () => {
    expect(matchesDailySpelling("icecream", ["ice cream"])).toBe(false);
    expect(matchesDailySpelling("ice cream", ["ice cream"])).toBe(true);
  });
  it.each(["put back", "PUT BACK", "put  back", "put ... back", "PUT ... BACK", "put....back", "put…back"])(
    "accepts %s for put ... back", (answer) => expect(matches(answer, "put ... back")).toBe(true),
  );
  it.each(["take ... to ...", "take ... to", "take to"])(
    "accepts %s with either old or corrected accepted data", (answer) => {
      expect(matches(answer, "take ... to ...")).toBe(true);
      expect(matches(answer, "take ... to")).toBe(true);
    },
  );
  it("still rejects misspellings, missing separators and extra words; keeps one or two dots", () => {
    expect(matches("put bak", "put ... back")).toBe(false);
    expect(matches("putback", "put ... back")).toBe(false);
    expect(matches("take to school", "take ... to ...")).toBe(false);
    expect(matches("put.back", "put ... back")).toBe(false);
    expect(matches("put..back", "put ... back")).toBe(false);
    expect(matches("mr. green", "MR. GREEN")).toBe(true);
    expect(matches("mr green", "mr. green")).toBe(false);
  });
});

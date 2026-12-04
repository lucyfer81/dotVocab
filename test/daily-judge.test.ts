import { describe, it, expect } from "vitest";
import { matchesDailySpelling, spacingOnlyTarget } from "../public/daily-judge.js";

// 只差空格的提交前提醒：字母全对、只是空格漏了/多了/位置不对时，客户端先提醒，
// 不上报；孩子补上空格再提交即算全对。服务端判定不放宽（见最后一个用例）。
describe("spacingOnlyTarget", () => {
  it("returns the expected spelling when only the spaces differ", () => {
    expect(spacingOnlyTarget("icecream", ["ice cream"])).toBe("ice cream");
    expect(spacingOnlyTarget("IceCream", ["ice cream"])).toBe("ice cream");
    expect(spacingOnlyTarget("  icecream ", ["ice cream"])).toBe("ice cream");
    expect(spacingOnlyTarget("ice  cream", ["ice cream"])).toBe("ice cream");
    expect(spacingOnlyTarget("icecre am", ["ice cream"])).toBe("ice cream");
    expect(spacingOnlyTarget("hel lo", ["hello"])).toBe("hello");
  });
  it("returns null for a fully correct answer", () => {
    expect(spacingOnlyTarget("ice cream", ["ice cream"])).toBeNull();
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
  it("keeps the stored punctuation (ask ... for help)", () => {
    expect(spacingOnlyTarget("ask...forhelp", ["ask ... for help"])).toBe("ask ... for help");
  });
});

describe("server-side spelling match stays strict", () => {
  it("still requires the spaces: the child has to type them", () => {
    expect(matchesDailySpelling("icecream", ["ice cream"])).toBe(false);
    expect(matchesDailySpelling("ice cream", ["ice cream"])).toBe(true);
  });
});

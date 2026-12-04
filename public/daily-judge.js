export function normalizeDailyAnswer(action, answer) {
  return action === "spell" && answer != null
    ? answer.trim().toLowerCase().slice(0, 100)
    : null;
}

export function parseDailySpellings(json) {
  try {
    const values = JSON.parse(json);
    return Array.isArray(values) ? values.filter((value) => typeof value === "string") : [];
  } catch {
    return [];
  }
}

export function matchesDailySpelling(normalizedAnswer, spellings) {
  return normalizedAnswer != null && spellings.some(
    (spelling) => spelling.trim().toLowerCase() === normalizedAnswer,
  );
}

// 只差空格：字母全对，只是空格漏了 / 多了 / 位置不对。返回对应的标准拼写
// （用来生成提示）；完全正确或字母也有错时返回 null。
// 只供客户端在提交前温和提醒：这类提交不算作答、不上报，孩子补上空格再提交
// 即按全对判定。服务端判定（matchesDailySpelling）不因此放宽。
export function spacingOnlyTarget(rawAnswer, spellings) {
  if (typeof rawAnswer !== "string") return null;
  const answer = rawAnswer.trim().toLowerCase();
  const squash = (s) => s.replace(/ /g, "");
  const typed = squash(answer);
  if (!typed) return null;
  const expected = (Array.isArray(spellings) ? spellings : [])
    .filter((spelling) => typeof spelling === "string")
    .map((spelling) => spelling.trim().toLowerCase());
  if (expected.includes(answer)) return null;
  return expected.find((spelling) => squash(spelling) === typed) ?? null;
}

export function normalizeDailyAnswer(action: "spell" | "reveal", answer: string | null): string | null;
export function parseDailySpellings(json: string): string[];
export function matchesDailySpelling(normalizedAnswer: string | null, spellings: string[]): boolean;
export function spacingOnlyTarget(rawAnswer: string, spellings: string[]): string | null;
export const ELLIPSIS_PATTERN: RegExp;
export function withoutEllipses(text: string): string;

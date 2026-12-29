import type { Locale } from "@/lib/locales";

/*
  "in 5 minutes", "tomorrow" — Intl does the wording, so Romanian plurals come
  out right without rules of our own. Waits are rounded up: telling someone to
  come back too early only gets them refused again.
*/
export function formatWait(seconds: number, lang: Locale): string {
  const format = new Intl.RelativeTimeFormat(lang);
  const minutes = Math.max(1, Math.ceil(seconds / 60));

  return minutes < 60
    ? format.format(minutes, "minute")
    : format.format(Math.ceil(minutes / 60), "hour");
}

export function formatDays(days: number, lang: Locale): string {
  return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(
    days,
    "day",
  );
}

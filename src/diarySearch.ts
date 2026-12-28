export type DiaryMatch = { date: string; excerpt: string };

export function searchTerms(query: string) {
  const words = query.match(/"[^"]+"|[^"\s]+/gu) ?? [];
  return [
    ...new Set(
      words
        .map((word) =>
          word.replaceAll('"', "").trim().replace(/\s+/gu, " ").toLowerCase(),
        )
        .filter(Boolean),
    ),
  ];
}

export function searchDiary(rows: string[][], terms: string[], today: string) {
  const results: DiaryMatch[] = [];
  for (const [date, text] of rows) {
    if (!date || date > today || !text) continue;
    let candidate = text.replace(/\s+/gu, " ").trim();
    let lower = candidate.toLowerCase();
    if (!terms.every((term) => lower.includes(term))) {
      // Also match phrases that span emphasized words without breaking literal searches.
      if (!/[*_~`]/u.test(candidate)) continue;
      candidate = candidate.replace(/(\*\*|__|~~|\*|_|`)([^\s].*?)\1/gu, "$2");
      lower = candidate.toLowerCase();
      if (!terms.every((term) => lower.includes(term))) continue;
    }
    const at = lower.indexOf(terms[0]);
    const start = Math.max(0, at - 48);
    const end = at + terms[0].length + 84;
    results.push({
      date,
      excerpt:
        (start ? "…" : "") +
        candidate.slice(start, end) +
        (end < candidate.length ? "…" : ""),
    });
  }
  return results.sort((a, b) => b.date.localeCompare(a.date));
}

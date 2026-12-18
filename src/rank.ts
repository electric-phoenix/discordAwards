// Bradley-Terry ranking from head-to-head results. Each pair of entries gets a small
// pseudo-count of 0.5 wins each way, so sparse data and unbeaten entries stay sensible.
export function rank(ids: number[], matches: { w: number; l: number }[]) {
  const n = ids.length, ix = new Map(ids.map((id, i) => [id, i]));
  const W = Array.from({ length: n }, () => new Array(n).fill(0.5));
  const wins = new Array(n).fill(0), losses = new Array(n).fill(0);
  for (let i = 0; i < n; i++) W[i][i] = 0;
  for (const m of matches) {
    const a = ix.get(m.w), b = ix.get(m.l);
    if (a == null || b == null || a === b) continue;
    W[a][b]++; wins[a]++; losses[b]++;
  }
  let p = new Array(n).fill(1);
  for (let it = 0; it < 200; it++) {
    const q = p.map((pi, i) => {
      let w = 0, d = 0;
      for (let j = 0; j < n; j++) if (j !== i) { w += W[i][j]; d += (W[i][j] + W[j][i]) / (pi + p[j]); }
      return d ? w / d : pi;
    });
    const s = q.reduce((a, b) => a + b, 0) / n; p = q.map(x => x / s);
  }
  return ids.map((id, i) => ({ id, score: p[i], wins: wins[i], losses: losses[i] }))
    .sort((a, b) => b.score - a.score || b.wins - a.wins);
}

// Cache rank membership only. Proposal frames may update coordinates in place,
// provided their edge order/ranks stay fixed. Every comparison reads current X.
const indexesByEdges = new WeakMap();

/** @param {any[]} edges @param {Set<unknown> | null} [focusGroups] @returns {number} */
export function countAbstractCrossings(edges, focusGroups = null) {
  let byRank = indexesByEdges.get(edges);
  if (!byRank) {
    byRank = new Map();
    for (let index = 0; index < edges.length; index++) {
      const rank = edges[index].rank;
      if (!byRank.has(rank)) byRank.set(rank, []);
      byRank.get(rank).push(index);
    }
    indexesByEdges.set(edges, byRank);
  }
  let crossings = 0;
  const compare = (a, b) => {
    if (a.family === b.family || a.parentGroup === b.parentGroup || a.childGroup === b.childGroup) return;
    if ((a.parentX - b.parentX) * (a.childX - b.childX) < 0) crossings++;
  };
  if (focusGroups) {
    const focused = [], focusedIndexes = new Set();
    for (let index = 0; index < edges.length; index++) {
      const edge = edges[index];
      if (focusGroups.has(edge.parentGroup) || focusGroups.has(edge.childGroup)) {
        focused.push(index); focusedIndexes.add(index);
      }
    }
    for (const first of focused) for (const second of byRank.get(edges[first].rank)) {
      if (first === second || (focusedIndexes.has(second) && second < first)) continue;
      compare(edges[first], edges[second]);
    }
  } else {
    for (const indexes of byRank.values()) for (let first = 0; first < indexes.length; first++) {
      for (let second = first + 1; second < indexes.length; second++) compare(edges[indexes[first]], edges[indexes[second]]);
    }
  }
  return crossings;
}

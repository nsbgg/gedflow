const NEAR_PATH_CONTACT_TOLERANCE = 4;

function closestSegmentPoints(a, b) {
  if (a.horizontal && b.horizontal) {
    const left = Math.max(a.minX, b.minX), right = Math.min(a.maxX, b.maxX);
    const x1 = left <= right ? (left + right) / 2 : (a.maxX < b.minX ? a.maxX : a.minX);
    const x2 = left <= right ? x1 : (a.maxX < b.minX ? b.minX : b.maxX);
    return [[x1, a.p[1]], [x2, b.p[1]]];
  }
  if (!a.horizontal && !b.horizontal) {
    const top = Math.max(a.minY, b.minY), bottom = Math.min(a.maxY, b.maxY);
    const y1 = top <= bottom ? (top + bottom) / 2 : (a.maxY < b.minY ? a.maxY : a.minY);
    const y2 = top <= bottom ? y1 : (a.maxY < b.minY ? b.minY : b.maxY);
    return [[a.p[0], y1], [b.p[0], y2]];
  }
  const h = a.horizontal ? a : b, v = a.horizontal ? b : a;
  const horizontalPoint = [Math.max(h.minX, Math.min(v.p[0], h.maxX)), h.p[1]];
  const verticalPoint = [v.p[0], Math.max(v.minY, Math.min(h.p[1], v.maxY))];
  return a.horizontal ? [horizontalPoint, verticalPoint] : [verticalPoint, horizontalPoint];
}

function findPathContacts(paths, { includeOverlaps = true, sameFamily = false, details = false, nearTolerance = 0,
  focusPaths = null, countOnly = false } = {}) {
  const segmentPaths=countOnly?[...new Set(paths)]:paths;
  const segments = segmentPaths.flatMap(path => path.points.slice(1).map((q, i) => {
    const p = path.points[i];
    return { path, index: i, p, q, horizontal: Math.abs(p[1] - q[1]) < 0.0001,
      minX: Math.min(p[0], q[0]), maxX: Math.max(p[0], q[0]),
      minY: Math.min(p[1], q[1]), maxY: Math.max(p[1], q[1]) };
  }));
  const points = [];
  const contacts = [];
  const pathIndexes = countOnly ? null : new Map(paths.map((path, index) => [path, index]));
  const seen = new Set();
  let count = 0;
  const add = (a, b, x, y) => {
    // Each segment pair is visited once, and consider() adds at most one
    // contact per pair. The detailed key includes both segment indexes, so
    // counting needs no coordinate arrays, contact objects or string keys.
    if(countOnly){count++;return;}
    const first = pathIndexes.get(a.path), second = pathIndexes.get(b.path);
    const pair = first < second ? `${first}:${a.index}:${second}:${b.index}` : `${second}:${b.index}:${first}:${a.index}`;
    const contact = `${pair}:${Math.round(x * 1000)}:${Math.round(y * 1000)}`;
    if (seen.has(contact)) return;
    seen.add(contact);
    points.push([x, y]);
    contacts.push({ point: [x, y], first: a.path, second: b.path });
  };
  const consider = (a, b) => {
    if (a.path === b.path || a.maxX < b.minX - nearTolerance - 0.0001 ||
      b.maxX < a.minX - nearTolerance - 0.0001 ||
      a.maxY < b.minY - nearTolerance - 0.0001 || b.maxY < a.minY - nearTolerance - 0.0001) return;
    const shareFamily = a.path.family !== undefined && a.path.family === b.path.family;
    if (shareFamily !== sameFamily) return;
    let exactContact = false;
    if (a.horizontal !== b.horizontal) {
      const h = a.horizontal ? a : b, v = a.horizontal ? b : a;
      if (v.p[0] >= h.minX - 0.0001 && v.p[0] <= h.maxX + 0.0001 &&
        h.p[1] >= v.minY - 0.0001 && h.p[1] <= v.maxY + 0.0001) {
        add(a, b, v.p[0], h.p[1]);
        exactContact = true;
      }
    } else {
      if (a.horizontal && Math.abs(a.p[1] - b.p[1]) < 0.0001) {
        const lo = Math.max(a.minX, b.minX), hi = Math.min(a.maxX, b.maxX);
        if (hi - lo >= -0.001 && hi - lo <= 0.001) {
          add(a, b, (lo + hi) / 2, a.p[1]);
          exactContact = true;
        } else if (includeOverlaps && hi - lo > 0.001) {
          add(a, b, (lo + hi) / 2, a.p[1]);
          exactContact = true;
        }
      } else if (!a.horizontal && Math.abs(a.p[0] - b.p[0]) < 0.0001) {
        const lo = Math.max(a.minY, b.minY), hi = Math.min(a.maxY, b.maxY);
        if (hi - lo >= -0.001 && hi - lo <= 0.001) {
          add(a, b, a.p[0], (lo + hi) / 2);
          exactContact = true;
        } else if (includeOverlaps && hi - lo > 0.001) {
          add(a, b, a.p[0], (lo + hi) / 2);
          exactContact = true;
        }
      }
    }
    if (!exactContact && nearTolerance > 0) {
      const [pointA, pointB] = closestSegmentPoints(a, b);
      const distance = Math.hypot(pointA[0] - pointB[0], pointA[1] - pointB[1]);
      if (distance > 0.0001 && distance <= nearTolerance) {
        add(a, b, (pointA[0] + pointB[0]) / 2, (pointA[1] + pointB[1]) / 2);
      }
    }
  };
  const considerNearbyPairs = (firstSegments, secondSegments = firstSegments, sameList = true) => {
    if (!firstSegments.length || !secondSegments.length) return;
    const entries = firstSegments.map((segment, index) => ({ segment, index, side: 0, order: index }));
    if (!sameList) {
      secondSegments.forEach((segment, index) => entries.push({
        segment, index, side: 1, order: firstSegments.length + index,
      }));
    }
    entries.sort((a, b) => a.segment.minX - b.segment.minX || a.order - b.order);

    // Most orthogonal route segments occupy only a small X interval. Sweep
    // those intervals first, then restore the original nested-loop order so
    // crossing/contact results (and downstream tie-breaking) remain stable.
    const margin = nearTolerance + 0.0001;
    const pairKeys = [];
    for (let i = 0; i < entries.length; i++) {
      const first = entries[i];
      for (let j = i + 1; j < entries.length; j++) {
        const second = entries[j];
        if (second.segment.minX > first.segment.maxX + margin) break;
        if (first.segment.maxY < second.segment.minY - margin ||
          second.segment.maxY < first.segment.minY - margin) continue;

        if (sameList) {
          const firstIndex = Math.min(first.index, second.index);
          const secondIndex = Math.max(first.index, second.index);
          if(countOnly)consider(firstSegments[firstIndex],firstSegments[secondIndex]);
          else pairKeys.push(firstIndex * firstSegments.length + secondIndex);
        } else if (first.side !== second.side) {
          const firstIndex = first.side === 0 ? first.index : second.index;
          const secondIndex = first.side === 1 ? first.index : second.index;
          if(countOnly)consider(firstSegments[firstIndex],secondSegments[secondIndex]);
          else pairKeys.push(firstIndex * secondSegments.length + secondIndex);
        }
      }
    }
    pairKeys.sort((a, b) => a - b);
    for (const key of pairKeys) {
      const firstIndex = Math.floor(key / secondSegments.length);
      const secondIndex = key % secondSegments.length;
      consider(firstSegments[firstIndex], secondSegments[secondIndex]);
    }
  };

  if (focusPaths) {
    const focusedPathSet = new Set(focusPaths);
    const focused = segments.filter(segment => focusedPathSet.has(segment.path));
    const unaffected = segments.filter(segment => !focusedPathSet.has(segment.path));
    considerNearbyPairs(focused);
    considerNearbyPairs(focused, unaffected, false);
  } else {
    considerNearbyPairs(segments);
  }
  return countOnly ? count : details ? contacts : points;
}

// Count every contact coordinate for each pair of distinct relationships.
export const findPathCrossings = (paths, includeOverlaps = true) =>
  findPathContacts(paths, { includeOverlaps, sameFamily: false, nearTolerance: NEAR_PATH_CONTACT_TOLERANCE });

// Count exact contacts involving at least one moved route. This is equivalent
// to the full crossing count delta, but lets row-order search avoid rescoring
// pairs whose geometry did not change.
export const findPathCrossingsTouching = (paths, focusPaths) =>
  findPathContacts(paths, { includeOverlaps: true, sameFamily: false,
    nearTolerance: NEAR_PATH_CONTACT_TOLERANCE, focusPaths });

/** @returns {number} */
export const countPathCrossings = paths => findPathContacts(paths, {
  includeOverlaps:true,sameFamily:false,nearTolerance:NEAR_PATH_CONTACT_TOLERANCE,countOnly:true,
});
/** @returns {number} */
export const countPathCrossingsTouching = (paths, focusPaths) => findPathContacts(paths, {
  includeOverlaps:true,sameFamily:false,nearTolerance:NEAR_PATH_CONTACT_TOLERANCE,focusPaths,countOnly:true,
});

// Return each unrelated relationship pair that contributes at least one
// counted contact. Keep this in lockstep with findPathCrossings so the layout
// optimizer targets near-coincident routes as well as exact intersections.
export const findConflictingPathPairs = paths => {
  const contacts = findPathContacts(paths, {
    includeOverlaps: true,
    sameFamily: false,
    details: true,
    nearTolerance: NEAR_PATH_CONTACT_TOLERANCE,
  });
  const seen = new Set();
  const pairs = [];
  for (const { first, second } of contacts) {
    const firstIndex = paths.indexOf(first), secondIndex = paths.indexOf(second);
    const key = firstIndex < secondIndex ? `${firstIndex}:${secondIndex}` : `${secondIndex}:${firstIndex}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push([first, second]);
  }
  return pairs;
};

// Expose same-relationship joins separately for the blue diagnostic markers.
export const findFamilyPathJunctions = paths =>
  findPathContacts(paths, { includeOverlaps: false, sameFamily: true });

// Ignore the deliberate bus-to-parent and bus-to-child joins. Other contacts
// between routes belonging to one family are avoidable geometry and useful as
// a secondary layout objective, while all contacts remain visible as blue dots.
export function findUnexpectedFamilyPathJunctions(paths) {
  const onHorizontalPath = (path, [x, y]) => path.points.slice(1).some((point, index) => {
    const previous = path.points[index];
    return Math.abs(previous[1] - y) < 0.0001 && Math.abs(point[1] - y) < 0.0001 &&
      x >= Math.min(previous[0], point[0]) - 0.0001 && x <= Math.max(previous[0], point[0]) + 0.0001;
  });
  return findPathContacts(paths, { includeOverlaps: false, sameFamily: true, details: true }).filter(contact => {
    const { first, second, point } = contact;
    const bus = first.kind === 'bus' ? first : second.kind === 'bus' ? second : null;
    const other = bus === first ? second : first;
    const descent = first.kind === 'descent' ? first : second.kind === 'descent' ? second : null;
    const child = first.kind === 'child' ? first : second.kind === 'child' ? second : null;
    if (descent && child) {
      const descentEnd = descent.points.at(-1), childStart = child.points[0];
      if ([descentEnd, childStart].every(([x, y]) => Math.abs(x - point[0]) < 0.0001 && Math.abs(y - point[1]) < 0.0001))
        return false;
    }
    if (!bus) return true;
    if (other.kind === 'descent') {
      const endpoint = other.points.at(-1);
      return Math.abs(endpoint[0] - point[0]) >= 0.0001 || Math.abs(endpoint[1] - point[1]) >= 0.0001;
    }
    if (other.kind === 'child') {
      const endpoint = other.points[0];
      return Math.abs(endpoint[0] - point[0]) >= 0.0001 || Math.abs(endpoint[1] - point[1]) >= 0.0001 ||
        !onHorizontalPath(bus, point);
    }
    return true;
  });
}

// Same-family contacts never cross family boundaries. Score small independent
// family lists instead of constructing/sorting segments for the whole graph.
// Keep the detailed helper unchanged because callers may use its point order.
export function countUnexpectedFamilyPathJunctions(paths) {
  const families=new Map();
  for(const path of paths){
    if(path.family===undefined || (typeof path.family==='number'&&Number.isNaN(path.family)))continue;
    if(!families.has(path.family))families.set(path.family,[]);
    families.get(path.family).push(path);
  }
  let count=0;
  for(const family of families.values())if(family.length>1)count+=findUnexpectedFamilyPathJunctions(family).length;
  return count;
}

export function routeScore(paths, crossingCounter = countPathCrossings, crossingLimit = Infinity) {
  const crossings=crossingCounter(paths);
  // Callers supplying a limit reject every worse crossing count. Sentinels
  // keep their additional <= guards false without scanning tie-breakers.
  if(crossings>crossingLimit)return {crossings,familyJunctions:Infinity,overlaps:Infinity,overlapLength:Infinity,length:Infinity};
  const overlaps = findHorizontalOverlaps(paths);
  return { crossings,
    familyJunctions: countUnexpectedFamilyPathJunctions(paths), overlaps: overlaps.length,
    overlapLength: overlaps.reduce((sum, overlap) => sum + overlap.length, 0), length: paths.reduce((sum, path) =>
    sum + path.points.slice(1).reduce((length, p, i) => length +
    Math.abs(p[0] - path.points[i][0]) + Math.abs(p[1] - path.points[i][1]), 0), 0) };
}

export function findHorizontalOverlaps(paths) {
  const rows = new Map();
  for (const path of paths) for (let i = 1; i < path.points.length; i++) {
    const p = path.points[i - 1], q = path.points[i];
    if (Math.abs(p[1] - q[1]) >= 0.0001) continue;
    const y = Math.round(p[1] * 1000) / 1000;
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push({ path, start: Math.min(p[0], q[0]), end: Math.max(p[0], q[0]) });
  }
  const overlaps = [];
  for (const [y, segments] of rows) {
    segments.sort((a, b) => a.start - b.start || a.end - b.end);
    for (let i = 0; i < segments.length; i++) for (let j = i + 1; j < segments.length && segments[j].start < segments[i].end - 0.001; j++) {
      if (segments[i].path === segments[j].path) continue;
      const start = Math.max(segments[i].start, segments[j].start);
      const end = Math.min(segments[i].end, segments[j].end);
      if (end - start > 0.001) overlaps.push({ y, start, end, length: end - start,
        paths: [segments[i].path, segments[j].path] });
    }
  }
  return overlaps;
}

const compareFamilyCentering = (candidate = {}, current = {}) => {
  const familyIds = new Set([...Object.keys(candidate), ...Object.keys(current)]);
  let improved = false, worsened = false;
  for (const familyId of familyIds) {
    const next = candidate[familyId] ?? 0;
    const previous = current[familyId] ?? 0;
    if (next > previous + 0.0001) worsened = true;
    if (next < previous - 0.0001) improved = true;
  }
  if (improved && worsened) return null;
  return improved ? -1 : worsened ? 1 : 0;
};

export const betterRouteScore = (a, b) => {
  if (a.crossings !== b.crossings) return a.crossings < b.crossings;
  const aOverlaps = a.overlaps ?? 0, bOverlaps = b.overlaps ?? 0;
  if (aOverlaps !== bOverlaps) return aOverlaps < bOverlaps;
  const aFamilyJunctions = a.familyJunctions ?? 0, bFamilyJunctions = b.familyJunctions ?? 0;
  if (aFamilyJunctions !== bFamilyJunctions) return aFamilyJunctions < bFamilyJunctions;
  if (a.verticalOffsets || b.verticalOffsets) {
    const comparison = compareFamilyCentering(a.verticalOffsets, b.verticalOffsets);
    if (comparison !== 0) return comparison === -1;
  } else {
    const aVerticalOffset = a.verticalOffset ?? 0, bVerticalOffset = b.verticalOffset ?? 0;
    if (Math.abs(aVerticalOffset - bVerticalOffset) > 0.0001) return aVerticalOffset < bVerticalOffset;
  }
  const aOverlapLength = a.overlapLength ?? 0, bOverlapLength = b.overlapLength ?? 0;
  if (Math.abs(aOverlapLength - bOverlapLength) > 0.0001) return aOverlapLength < bOverlapLength;
  return a.length < b.length - 0.0001;
};

const orth = points => points.map((p, i) => `${i ? 'L' : 'M'}${p.join(',')}`).join('');

// A relationship may cross a card even when it does not cross another route.
// Endpoints on a card border are intentional; only the card interior blocks it.
export function findCardPathCollisions(paths, nodes, boxW, boxH) {
  const hits = [];
  for (const path of paths) for (let index = 1; index < path.points.length; index++) {
    const a = path.points[index - 1], b = path.points[index];
    const minX = Math.min(a[0], b[0]), maxX = Math.max(a[0], b[0]);
    const minY = Math.min(a[1], b[1]), maxY = Math.max(a[1], b[1]);
    for (const node of nodes) {
      const left = node.x - boxW / 2, right = node.x + boxW / 2;
      const top = node.y - boxH / 2, bottom = node.y + boxH / 2;
      if (Math.abs(a[0] - b[0]) < 0.0001 && a[0] > left + 0.0001 && a[0] < right - 0.0001 &&
        minY < bottom - 0.0001 && maxY > top + 0.0001 ||
        Math.abs(a[1] - b[1]) < 0.0001 && a[1] > top + 0.0001 && a[1] < bottom - 0.0001 &&
        minX < right - 0.0001 && maxX > left + 0.0001) {
        hits.push({ path, index: index - 1, node });
      }
    }
  }
  return hits;
}

// Route around cards after all ordering and lane changes, including the layout
// calculated after an edited relationship. Prefer a collision-free route with
// the fewest path crossings; keep the attachment points and all cards fixed.
export function avoidCardsOnPaths(paths, nodes, boxW, boxH, crossingCounter = countPathCrossings) {
  const clearance = 8;
  const compare = (a, b) => a.cardHits - b.cardHits || a.crossings - b.crossings ||
    a.overlaps - b.overlaps || a.familyJunctions - b.familyJunctions || a.length - b.length;
  let collisions = findCardPathCollisions(paths, nodes, boxW, boxH);
  let moved = 0;
  for (let pass = 0; pass < 32 && collisions.length; pass++) {
    let winner = null;
    for (const { path, index, node } of collisions) {
      const a = path.points[index], b = path.points[index + 1];
      const vertical = Math.abs(a[0] - b[0]) < 0.0001;
      const start = vertical ? a[1] : a[0], end = vertical ? b[1] : b[0];
      const center = vertical ? node.y : node.x, half = vertical ? boxH / 2 : boxW / 2;
      const entry = center + (start < end ? -1 : 1) * (half + clearance);
      const exit = center + (start < end ? 1 : -1) * (half + clearance);
      if (Math.min(start, end) > Math.min(entry, exit) - 0.0001 ||
        Math.max(start, end) < Math.max(entry, exit) + 0.0001) continue;
      const original = path.points;
      for (const side of [-1, 1]) {
        const detour = (vertical ? node.x : node.y) + side * ((vertical ? boxW : boxH) / 2 + clearance);
        const points = vertical
          ? [[a[0], entry], [detour, entry], [detour, exit], [a[0], exit]]
          : [[entry, a[1]], [entry, detour], [exit, detour], [exit, a[1]]];
        path.points = [...original.slice(0, index + 1), ...points, ...original.slice(index + 1)];
        const cardHits = findCardPathCollisions(paths, nodes, boxW, boxH).length;
        if (cardHits < collisions.length) {
          const score = routeScore(paths, crossingCounter);
          const candidate = { cardHits, ...score };
          if (!winner || compare(candidate, winner.score) < 0)
            winner = { path, points: path.points, score: candidate };
        }
        path.points = original;
      }
    }
    if (!winner) break;
    winner.path.points = winner.points;
    winner.path.d = orth(winner.points);
    moved++;
    collisions = findCardPathCollisions(paths, nodes, boxW, boxH);
  }
  return { moved, remaining: collisions.length };
}

// Try a few other horizontal channels for long partner links after card
// avoidance. Endpoints and their short side-facing leads never change.
export function optimizePartnerPaths(paths, nodes, boxW, boxH, crossingCounter = countPathCrossings) {
  if (!crossingCounter(paths) || findCardPathCollisions(paths, nodes, boxW, boxH).length)
    return { improved: 0 };
  let improved = 0, considered = 0;
  for (const path of paths) {
    if (considered >= 8 || path.kind !== 'partner' || path.points.length < 4 ||
      !countPathCrossingsTouching(paths, [path])) continue;
    considered++;
    const first = path.points[0], last = path.points.at(-1);
    const firstLead = path.points[1], lastLead = path.points.at(-2);
    if (Math.abs(first[1] - firstLead[1]) > 0.0001 ||
      Math.abs(last[1] - lastLead[1]) > 0.0001) continue;
    const originalPoints = path.points, originalD = path.d;
    let bestPoints = originalPoints, bestScore = routeScore(paths, crossingCounter);
    const upper = Math.min(first[1], last[1]) - boxH / 2 - 24;
    const lower = Math.max(first[1], last[1]) + boxH / 2 + 24;
    const middle = (first[1] + last[1]) / 2;
    const lanes = [upper, upper - 18, upper - 36, lower, lower + 18,
      ...(Math.abs(first[1] - last[1]) > boxH * 2 ? [middle] : [])];
    for (const lane of lanes) {
      path.points = [first, firstLead, [firstLead[0], lane],
        [lastLead[0], lane], lastLead, last];
      path.d = orth(path.points);
      const result = avoidCardsOnPaths(paths, nodes, boxW, boxH, crossingCounter);
      if (!result.remaining) {
        const score = routeScore(paths, crossingCounter, bestScore.crossings);
        if (betterRouteScore(score, bestScore)) {
          bestScore = score;
          bestPoints = path.points;
        }
      }
      path.points = originalPoints;
      path.d = originalD;
    }
    if (bestScore.crossings) {
      // A long relationship can close a cycle around several generations.
      // Give it one route around the graph's outside before accepting a
      // crossing through an existing family. The side anchors stay fixed.
      let right = -Infinity, top = Infinity;
      for (const node of nodes) {
        right = Math.max(right, node.x + boxW / 2);
        top = Math.min(top, node.y - boxH / 2);
      }
      for (const other of paths) for (const point of other.points) {
        right = Math.max(right, point[0]);
        top = Math.min(top, point[1]);
      }
      const outerX = right + 12, outerY = top - 24;
      path.points = [first, firstLead, [outerX, first[1]], [outerX, outerY],
        [lastLead[0], outerY], lastLead, last];
      path.d = orth(path.points);
      if (!findCardPathCollisions(paths, nodes, boxW, boxH).length) {
        const score = routeScore(paths, crossingCounter, bestScore.crossings);
        if (betterRouteScore(score, bestScore)) {
          bestScore = score;
          bestPoints = path.points;
        }
      }
      path.points = originalPoints;
      path.d = originalD;
    }
    if (bestPoints !== originalPoints) {
      path.points = bestPoints;
      path.d = orth(bestPoints);
      improved++;
    }
  }
  return { improved };
}

// Optimize the channel assignment independently of the card order. Move a
// complete bus plus its stems, never individual SVG segments. Every trial is
// transactional and checked against all routes.
export function optimizeBusLanes(paths, nodes, boxH, maxPasses = 6, tripleBudget = 0, crossingCeiling = Infinity,
  evaluationBudget = 12000, crossingCounter = countPathCrossings) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const families = new Map();
  for (const path of paths) {
    if (!families.has(path.family)) families.set(path.family, []);
    families.get(path.family).push(path);
  }
  const rows = new Map();
  for (const members of families.values()) {
    const bus = members.find(p => p.kind === 'bus'), descent = members.find(p => p.kind === 'descent');
    const children = members.filter(p => p.kind === 'child');
    if (!bus || !descent || !children.length) continue;
    const childNodes = children.map(p => byId.get(p.child));
    if (childNodes.some(node => !node)) continue;
    const parentY = descent.points[0][1];
    const rank = Math.min(...childNodes.map(node => node.rank));
    // Do not reroute intergenerational/backward edges through card rows.
    const childIds = new Set(children.map(p => p.child));
    const parentNodes = (descent.person_ids || []).filter(id => !childIds.has(id)).map(id => byId.get(id));
    if (childNodes.some(node => node.rank !== rank) || childNodes[0].y <= parentY ||
      !parentNodes.length || parentNodes.some(node => !node || node.rank !== rank - 1)) continue;
    const route = { bus, descent, children, min: Math.max(...parentNodes.map(node => node.y)) + boxH / 2 + 20,
      max: Math.min(...childNodes.map(node => node.y - boxH / 2)) - 20 };
    const key = childNodes[0].y;
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key).push(route);
  }
  const setY = (route, y) => {
    for (const point of route.bus.points) point[1] = y;
    route.descent.points.at(-1)[1] = y;
    for (const child of route.children) child.points[0][1] = y;
  };
  // Center each parent/children block independently. A good result for one
  // family must not compensate for pushing a different family off-center.
  const withVerticalCentering = score => ({ ...score, verticalOffsets: Object.fromEntries([...rows.values()].flat()
    .map(route => [route.bus.family, Math.abs(route.bus.points[0][1] - (route.min + route.max) / 2)])) });
  const valid = (route, y) => y >= route.min && y <= route.max;
  let best = withVerticalCentering(routeScore(paths, crossingCounter)), accepted = 0;
  const trialScore=()=>{
    const crossings=crossingCounter(paths);
    // With the normal crossing-first comparison, a worse count cannot be
    // rescued by centering/length. Avoid computing discarded tie-breakers.
    if(!Number.isFinite(crossingCeiling)&&crossings>best.crossings)return {crossings};
    return withVerticalCentering(routeScore(paths,()=>crossings));
  };
  const scoreCandidate = score => Number.isFinite(crossingCeiling)
    ? score.crossings <= crossingCeiling && betterRouteScore(score, best)
    : betterRouteScore(score, best);
  // A deterministic work cap keeps large imports bounded. Always finish with
  // the best accepted geometry, never a partially evaluated candidate.
  let evaluations = paths.length > 2000 ? Math.min(500, evaluationBudget) : evaluationBudget;
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    lanes: for (const routes of rows.values()) {
      const lanes = new Set(routes.map(route => route.bus.points[0][1]));
      // Include unused channels inside the available generation gap, not only
      // the lanes already occupied by another family. A pure lane permutation
      // cannot resolve a crossing when every currently-used lane is worse.
      const start = Math.max(...routes.map(route => route.min));
      const end = Math.min(...routes.map(route => route.max));
      for (let lane = start; lane <= end; lane += 18) lanes.add(lane);
      for (const route of routes) lanes.add((route.min + route.max) / 2);
      const candidateLanes = [...lanes].sort((a, b) => a - b);
      for (const route of routes) {
        for (const lane of candidateLanes) {
          const beforeY = route.bus.points[0][1];
          if (lane === beforeY || !valid(route, lane)) continue;
          if (evaluations-- <= 0) break lanes;
          setY(route, lane);
          const score = trialScore();
          if (scoreCandidate(score)) { best = score; changed = true; accepted++; }
          else setY(route, beforeY);
        }
      }
      // A move can be blocked by an occupied channel even though exchanging
      // both buses simultaneously removes crossings. Test non-neighbours too.
      for (let i = 0; i < routes.length; i++) for (let j = i + 1; j < routes.length; j++) {
        const a = routes[i], b = routes[j], ay = a.bus.points[0][1], by = b.bus.points[0][1];
        if (ay === by || !valid(a, by) || !valid(b, ay)) continue;
        if (evaluations-- <= 0) break lanes;
        setY(a, by); setY(b, ay);
        const score = trialScore();
        if (scoreCandidate(score)) { best = score; changed = true; accepted++; }
        else { setY(a, ay); setY(b, by); }
      }
    }
    // Three buses can form a cyclic ordering trap: neither pair swap helps,
    // but moving all three together does. Only search after pairwise descent
    // stalls, and only around routes currently touching a visible conflict.
    if (!changed && tripleBudget > 0 && evaluations > 0) {
      const conflicts = [...findPathCrossings(paths), ...(Number.isFinite(crossingCeiling) ? findHorizontalOverlaps(paths)
        .map(overlap => [(overlap.start + overlap.end) / 2, overlap.y]) : [])];
      const touches = route => [route.bus, route.descent, ...route.children].some(path =>
        path.points.slice(1).some((p, i) => conflicts.some(([x, y]) => {
          const q = path.points[i];
          return x >= Math.min(p[0], q[0]) - 0.001 && x <= Math.max(p[0], q[0]) + 0.001 &&
            y >= Math.min(p[1], q[1]) - 0.001 && y <= Math.max(p[1], q[1]) + 0.001;
        })));
      search: for (const routes of rows.values()) {
        const affected = new Set(routes.filter(touches));
        for (let i = 0; i < routes.length; i++) for (let j = i + 1; j < routes.length; j++)
          for (let k = j + 1; k < routes.length; k++) {
            const triple = [routes[i], routes[j], routes[k]];
            if (!triple.some(route => affected.has(route))) continue;
            const ys = triple.map(route => route.bus.points[0][1]);
            if (new Set(ys).size < 3) continue;
            for (const rotation of [[ys[1], ys[2], ys[0]], [ys[2], ys[0], ys[1]]]) {
              if (tripleBudget-- <= 0) break search;
              if (!triple.every((route, index) => valid(route, rotation[index]))) continue;
              if (evaluations-- <= 0) break search;
              triple.forEach((route, index) => setY(route, rotation[index]));
              const score = trialScore();
              if (scoreCandidate(score)) {
                best = score; changed = true; accepted++;
                break search; // Refresh conflict targets before another rotation.
              }
              triple.forEach((route, index) => setY(route, ys[index]));
            }
          }
      }
    }
    if (!changed || evaluations <= 0) break;
  }
  for (const members of families.values()) {
    for (const path of members) path.d = orth(path.points);
    const bus = members.find(p => p.kind === 'bus'), descent = members.find(p => p.kind === 'descent');
    if (bus && descent) bus.highlight_paths = Object.fromEntries(members.filter(p => p.kind === 'child')
      .map(child => [child.child, orth([descent.points.at(-1), child.points[0]])]));
  }
  return { ...best, accepted };
}

// Final channel repair after card-order sweeps. A bus can inherit a lane that
// was safe for the previous card order and then coincide with another family's
// bus. Search only the colliding buses, with a small visible channel gap. The
// overlap count is mandatory; crossings, then total length break ties.
export function separateOverlappingBuses(paths, nodes, boxH, crossingCounter = countPathCrossings) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const families = new Map();
  for (const path of paths) {
    if (!families.has(path.family)) families.set(path.family, []);
    families.get(path.family).push(path);
  }
  const routes = new Map();
  for (const [family, members] of families) {
    const bus = members.find(path => path.kind === 'bus');
    const descent = members.find(path => path.kind === 'descent');
    const children = members.filter(path => path.kind === 'child');
    if (!bus || !descent || !children.length) continue;
    const childNodes = children.map(path => byId.get(path.child));
    const childIds = new Set(children.map(path => path.child));
    const parentNodes = (descent.person_ids || []).filter(id => !childIds.has(id)).map(id => byId.get(id));
    if (childNodes.some(node => !node) || !parentNodes.length || parentNodes.some(node => !node) ||
      childNodes.some(node => node.rank !== childNodes[0].rank) ||
      parentNodes.some(node => node.rank !== childNodes[0].rank - 1)) continue;
    routes.set(family, { bus, descent, children,
      min: Math.max(...parentNodes.map(node => node.y)) + boxH / 2 + 20,
      max: Math.min(...childNodes.map(node => node.y - boxH / 2)) - 20 });
  }
  const setY = (route, y) => {
    for (const point of route.bus.points) point[1] = y;
    route.descent.points.at(-1)[1] = y;
    for (const child of route.children) child.points[0][1] = y;
  };
  const better = (a, b) => {
    if (a.crossings !== b.crossings) return a.crossings < b.crossings;
    if (a.overlaps !== b.overlaps) return a.overlaps < b.overlaps;
    if ((a.familyJunctions ?? 0) !== (b.familyJunctions ?? 0))
      return (a.familyJunctions ?? 0) < (b.familyJunctions ?? 0);
    if (a.verticalOffsets || b.verticalOffsets) {
      const comparison = compareFamilyCentering(a.verticalOffsets, b.verticalOffsets);
      if (comparison !== 0) return comparison === -1;
    } else if (Math.abs((a.verticalOffset ?? 0) - (b.verticalOffset ?? 0)) > 0.001) {
      return (a.verticalOffset ?? 0) < (b.verticalOffset ?? 0);
    }
    if (Math.abs(a.overlapLength - b.overlapLength) > 0.001) return a.overlapLength < b.overlapLength;
    return a.length < b.length - 0.001;
  };
  const withVerticalCentering = value => ({ ...value, verticalOffsets: Object.fromEntries([...routes]
    .map(([familyId, route]) => [familyId, Math.abs(route.bus.points[0][1] - (route.min + route.max) / 2)])) });
  let score = withVerticalCentering(routeScore(paths, crossingCounter)), moved = 0;
  for (let pass = 0; pass < 100 && score.overlaps; pass++) {
    const conflicts = findHorizontalOverlaps(paths);
    const affected = new Set(conflicts.flatMap(overlap => overlap.paths
      .filter(path => path.kind === 'bus').map(path => path.family)));
    let choice = null;
    for (const family of affected) {
      const route = routes.get(family);
      if (!route) continue;
      const oldY = route.bus.points[0][1];
      const candidates = new Set();
      for (let step = 1; step <= 6; step++) {
        candidates.add(oldY - step * 4);
        candidates.add(oldY + step * 4);
      }
      for (const overlap of conflicts) if (overlap.paths.some(path => path.family === family)) {
        candidates.add(overlap.y - 4);
        candidates.add(overlap.y + 4);
      }
      for (const y of candidates) {
        if (y < route.min || y > route.max || Math.abs(y - oldY) < 0.001) continue;
        setY(route, y);
        const candidate = withVerticalCentering(routeScore(paths, crossingCounter));
        setY(route, oldY);
        if (candidate.overlaps >= score.overlaps) continue;
        if (!choice || better(candidate, choice.score)) choice = { route, y, score: candidate };
      }
    }
    if (!choice) break;
    setY(choice.route, choice.y);
    score = choice.score;
    moved++;
  }
  for (const members of families.values()) {
    for (const path of members) path.d = orth(path.points);
    const bus = members.find(path => path.kind === 'bus');
    const descent = members.find(path => path.kind === 'descent');
    if (bus && descent) bus.highlight_paths = Object.fromEntries(members.filter(path => path.kind === 'child')
      .map(child => [child.child, orth([descent.points.at(-1), child.points[0]])]));
  }
  return { ...score, moved };
}

// Route long partner connectors through a clear horizontal channel. These
// connectors otherwise pass through family buses and parent stems after the
// generation order has been settled. Keep their card attachment points fixed.
export function optimizePartnerChannels(paths) {
  const partners = paths.filter(path => path.kind === 'partner' && path.points.length >= 4);
  let score = routeScore(paths), moved = 0;
  for (let pass = 0; pass < 4; pass++) {
    let choice = null;
    for (const path of partners) {
      const oldY = path.points[1][1];
      for (let step = 1; step <= 24; step++) {
        const y = oldY - step * 6;
        if (y < 8) break;
        path.points[1][1] = y;
        path.points[2][1] = y;
        const candidate = routeScore(paths);
        path.points[1][1] = oldY;
        path.points[2][1] = oldY;
        if (candidate.overlaps > score.overlaps || candidate.crossings >= score.crossings) continue;
        if (!choice || candidate.crossings < choice.score.crossings ||
          (candidate.crossings === choice.score.crossings && candidate.length < choice.score.length)) {
          choice = { path, y, score: candidate };
        }
      }
    }
    if (!choice) break;
    choice.path.points[1][1] = choice.y;
    choice.path.points[2][1] = choice.y;
    score = choice.score;
    moved++;
  }
  for (const path of partners) path.d = orth(path.points);
  return { ...score, moved };
}

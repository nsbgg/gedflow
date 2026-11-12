export type LayoutPoint = [number, number]

export type LayoutGeometryNode = {
  id: string
  x: number
  y: number
  width: number
  height: number
}

export type LayoutGeometryPath = {
  id: string
  points: LayoutPoint[]
  sourceId?: string
  targetId?: string
  familyId?: string
}

export type LayoutGeometry = {
  nodes: LayoutGeometryNode[]
  paths: LayoutGeometryPath[]
}

const EPSILON = 0.0001

function between(value: number, start: number, end: number) {
  return value >= Math.min(start, end) - EPSILON && value <= Math.max(start, end) + EPSILON
}

function strictlyBetween(value: number, start: number, end: number) {
  return value >= Math.min(start, end) - EPSILON && value <= Math.max(start, end) + EPSILON
}

function rectanglesOverlap(left: LayoutGeometryNode, right: LayoutGeometryNode) {
  return Math.abs(left.x - right.x) < (left.width + right.width) / 2 - EPSILON &&
    Math.abs(left.y - right.y) < (left.height + right.height) / 2 - EPSILON
}

function segmentEntersNode(a: LayoutPoint, b: LayoutPoint, node: LayoutGeometryNode) {
  const left = node.x - node.width / 2
  const right = node.x + node.width / 2
  const top = node.y - node.height / 2
  const bottom = node.y + node.height / 2
  if (Math.abs(a[0] - b[0]) <= EPSILON) {
    return a[0] > left + EPSILON && a[0] < right - EPSILON &&
      Math.min(a[1], b[1]) < bottom - EPSILON && Math.max(a[1], b[1]) > top + EPSILON
  }
  if (Math.abs(a[1] - b[1]) <= EPSILON) {
    return a[1] > top + EPSILON && a[1] < bottom - EPSILON &&
      Math.min(a[0], b[0]) < right - EPSILON && Math.max(a[0], b[0]) > left + EPSILON
  }
  return false
}

function properOrthogonalCrossing(a: LayoutPoint, b: LayoutPoint, c: LayoutPoint, d: LayoutPoint) {
  const aHorizontal = Math.abs(a[1] - b[1]) <= EPSILON
  const bHorizontal = Math.abs(c[1] - d[1]) <= EPSILON
  if (aHorizontal === bHorizontal) {
    if (aHorizontal && Math.abs(a[1] - c[1]) <= EPSILON) {
      const overlap = Math.min(Math.max(a[0], b[0]), Math.max(c[0], d[0])) -
        Math.max(Math.min(a[0], b[0]), Math.min(c[0], d[0]))
      return Math.abs(overlap) <= EPSILON
    }
    if (!aHorizontal && Math.abs(a[0] - c[0]) <= EPSILON) {
      const overlap = Math.min(Math.max(a[1], b[1]), Math.max(c[1], d[1])) -
        Math.max(Math.min(a[1], b[1]), Math.min(c[1], d[1]))
      return Math.abs(overlap) <= EPSILON
    }
    return false
  }

  const horizontal = aHorizontal ? [a, b] : [c, d]
  const vertical = aHorizontal ? [c, d] : [a, b]
  const x = vertical[0][0]
  const y = horizontal[0][1]
  // Corner contacts count because the rendered orthogonal paths visibly meet.
  return strictlyBetween(x, horizontal[0][0], horizontal[1][0]) && strictlyBetween(y, vertical[0][1], vertical[1][1])
}

/** Returns deterministic layout defects without rejecting shared family channels. */
export function validateLayoutGeometry(geometry: LayoutGeometry): string[] {
  const errors: string[] = []
  const nodesById = new Map<string, LayoutGeometryNode>()

  for (const node of geometry.nodes) {
    if (nodesById.has(node.id)) errors.push(`duplicate node: ${node.id}`)
    nodesById.set(node.id, node)
    if (![node.x, node.y, node.width, node.height].every(Number.isFinite)) errors.push(`invalid node geometry: ${node.id}`)
  }

  for (let i = 0; i < geometry.nodes.length; i += 1) {
    for (let j = i + 1; j < geometry.nodes.length; j += 1) {
      if (rectanglesOverlap(geometry.nodes[i], geometry.nodes[j])) {
        errors.push(`overlapping nodes: ${geometry.nodes[i].id}/${geometry.nodes[j].id}`)
      }
    }
  }

  const seenPathIds = new Set<string>()
  for (const path of geometry.paths) {
    if (seenPathIds.has(path.id)) errors.push(`duplicate path: ${path.id}`)
    seenPathIds.add(path.id)
    if (path.sourceId && !nodesById.has(path.sourceId)) errors.push(`dangling source: ${path.id}`)
    if (path.targetId && !nodesById.has(path.targetId)) errors.push(`dangling target: ${path.id}`)
    if (path.points.length < 2 || path.points.some(point => !point.every(Number.isFinite))) {
      errors.push(`invalid path: ${path.id}`)
      continue
    }
    for (let i = 1; i < path.points.length; i += 1) {
      const [x1, y1] = path.points[i - 1]
      const [x2, y2] = path.points[i]
      if (Math.abs(x1 - x2) > EPSILON && Math.abs(y1 - y2) > EPSILON) errors.push(`diagonal segment: ${path.id}`)
      for (const node of geometry.nodes) {
        if (segmentEntersNode(path.points[i - 1], path.points[i], node)) {
          errors.push(`path through node: ${path.id}/${node.id}`)
        }
      }
    }
  }

  for (let i = 0; i < geometry.paths.length; i += 1) {
    for (let j = i + 1; j < geometry.paths.length; j += 1) {
      const first = geometry.paths[i]
      const second = geometry.paths[j]
      if (first.id === second.id) continue
      if (first.familyId && first.familyId === second.familyId) continue
      for (let a = 1; a < first.points.length; a += 1) {
        for (let b = 1; b < second.points.length; b += 1) {
          if (properOrthogonalCrossing(first.points[a - 1], first.points[a], second.points[b - 1], second.points[b])) {
            errors.push(`crossing paths: ${first.id}/${second.id}`)
          }
        }
      }
    }
  }

  return [...new Set(errors)]
}

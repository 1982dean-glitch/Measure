// 幾何、座標轉換、吸附與拓撲調整引擎（單位：cm，右手座標系 Y 向上）

export const MIN_SEGMENT_CM = 0.1;
export const MAX_SEGMENT_CM = 4000.0;
export const MAX_CHECKLINE_CM = 6000.0;

export function round1(value) {
  return Math.round(value * 10) / 10;
}

export function formatCm(value) {
  if (!Number.isFinite(value)) return '0.0';
  return round1(value).toFixed(1);
}

export function formatSignedCm(value) {
  if (!Number.isFinite(value)) return '0.0';
  const r = round1(value);
  if (Math.abs(r) < 0.05) return '0.0';
  return `${r > 0 ? '+' : ''}${r.toFixed(1)}`;
}

/**
 * 安全計算四則運算式（支援 + - * / 與小數、前導負號，不用 eval）
 * 回傳 { value, raw, hasOperator } 或 null
 */
export function evaluateMathExpression(input) {
  if (typeof input !== 'string') return null;
  const cleaned = input
    .replace(/\s+/g, '')
    .replace(/[＋]/g, '+')
    .replace(/[－−]/g, '-')
    .replace(/[×xX]/g, '*')
    .replace(/[÷]/g, '/');
  if (!cleaned) return null;

  // 拆解 token（允許開頭或運算子後接單一正負號）
  const tokens = [];
  let i = 0;
  let expectOperand = true;
  let opCount = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (expectOperand) {
      let sign = '';
      if (ch === '-' || ch === '+') {
        sign = ch;
        i += 1;
      }
      let numStr = '';
      let dotSeen = false;
      while (i < cleaned.length) {
        const c = cleaned[i];
        if (c >= '0' && c <= '9') {
          numStr += c;
          i += 1;
        } else if (c === '.' && !dotSeen) {
          dotSeen = true;
          numStr += c;
          i += 1;
        } else {
          break;
        }
      }
      if (!numStr || numStr === '.') return null;
      const val = parseFloat(sign + numStr);
      if (!Number.isFinite(val)) return null;
      tokens.push(val);
      expectOperand = false;
    } else {
      if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
        tokens.push(ch);
        opCount += 1;
        i += 1;
        expectOperand = true;
      } else {
        return null;
      }
    }
  }

  if (expectOperand || tokens.length === 0) return null;

  // 第一輪：乘除優先
  const pass1 = [tokens[0]];
  for (let k = 1; k < tokens.length; k += 2) {
    const op = tokens[k];
    const rhs = tokens[k + 1];
    if (op === '*' || op === '/') {
      const lhs = pass1.pop();
      if (op === '/' && Math.abs(rhs) < 1e-12) return null;
      pass1.push(op === '*' ? lhs * rhs : lhs / rhs);
    } else {
      pass1.push(op, rhs);
    }
  }

  // 第二輪：加減
  let acc = pass1[0];
  for (let k = 1; k < pass1.length; k += 2) {
    const op = pass1[k];
    const rhs = pass1[k + 1];
    acc = op === '+' ? acc + rhs : acc - rhs;
  }

  if (!Number.isFinite(acc)) return null;
  return {
    value: round1(acc),
    raw: acc,
    hasOperator: opCount > 0
  };
}

export function normalizeDeg(deg) {
  let a = deg % 360;
  if (a < 0) a += 360;
  if (Math.abs(a - 360) < 1e-9 || Math.abs(a) < 1e-9) return 0;
  return a;
}

export function snapAngleDeg(rawDeg, snapDeg) {
  const norm = normalizeDeg(rawDeg);
  if (!snapDeg || snapDeg <= 0) return norm;
  return normalizeDeg(Math.round(norm / snapDeg) * snapDeg);
}

export function degToRad(deg) {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad) {
  return normalizeDeg((rad * 180) / Math.PI);
}

export function distance(p1, p2) {
  return Math.hypot(p2.x - p1.x, p2.y - p1.y);
}

export function worldToScreen(pt, view) {
  return {
    x: view.offsetX + pt.x * view.scale,
    y: view.offsetY - pt.y * view.scale
  };
}

export function screenToWorld(pt, view) {
  return {
    x: (pt.x - view.offsetX) / view.scale,
    y: (view.offsetY - pt.y) / view.scale
  };
}

export function getNodeMap(project) {
  const map = new Map();
  for (const n of project.nodes) {
    map.set(n.id, n);
  }
  return map;
}

export function getSegmentEndpoints(seg, nodeMap) {
  const p1 = nodeMap.get(seg.startNodeId);
  const p2 = nodeMap.get(seg.endNodeId);
  if (!p1 || !p2) return null;
  return { p1, p2 };
}

// 點到線段最近投影點（回傳世界座標、參數 t ∈ [0,1]、世界距離）
export function projectPointToSegment(pt, p1, p2) {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) {
    return { x: p1.x, y: p1.y, t: 0, dist: distance(pt, p1) };
  }
  let t = ((pt.x - p1.x) * dx + (pt.y - p1.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const x = p1.x + dx * t;
  const y = p1.y + dy * t;
  return { x, y, t, dist: Math.hypot(pt.x - x, pt.y - y) };
}

// 射線（由 origin 沿 angleDeg 方向）與線段 p1-p2 的交點
export function intersectRayWithSegment(origin, angleDeg, p1, p2) {
  const rad = degToRad(angleDeg);
  const rx = Math.cos(rad);
  const ry = Math.sin(rad);
  const sx = p2.x - p1.x;
  const sy = p2.y - p1.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-9) return null;
  const qpx = p1.x - origin.x;
  const qpy = p1.y - origin.y;
  const u = (qpx * sy - qpy * sx) / denom; // 射線參數
  const t = (qpx * ry - qpy * rx) / denom; // 線段參數
  if (u <= 0 || t < 0 || t > 1) return null;
  return {
    x: p1.x + sx * t,
    y: p1.y + sy * t,
    t,
    rayDist: u
  };
}

// 尋找螢幕半徑內最近的既有節點
export function findNearestNode(worldPt, project, view, thresholdPx = 28, excludeNodeId = null) {
  const maxWorldDist = thresholdPx / view.scale;
  let best = null;
  let bestDist = maxWorldDist;
  for (const n of project.nodes) {
    if (excludeNodeId && n.id === excludeNodeId) continue;
    const d = distance(worldPt, n);
    if (d <= bestDist) {
      bestDist = d;
      best = n;
    }
  }
  return best ? { node: best, dist: bestDist } : null;
}

// 尋找螢幕半徑內最近的線段及投影點（略過跨牆輔助橋接段）
export function findNearestSegment(worldPt, project, view, thresholdPx = 22) {
  const maxWorldDist = thresholdPx / view.scale;
  const nodeMap = getNodeMap(project);
  let best = null;
  let bestDist = maxWorldDist;
  for (const seg of project.segments) {
    if (seg.isBridge) continue;
    const ep = getSegmentEndpoints(seg, nodeMap);
    if (!ep) continue;
    const proj = projectPointToSegment(worldPt, ep.p1, ep.p2);
    if (proj.dist <= bestDist) {
      bestDist = proj.dist;
      best = { segment: seg, ...proj };
    }
  }
  return best;
}

// 尋找螢幕半徑內最近的檢核線
export function findNearestCheckLine(worldPt, project, view, thresholdPx = 22) {
  const maxWorldDist = thresholdPx / view.scale;
  let best = null;
  let bestDist = maxWorldDist;
  for (const cl of project.checkLines || []) {
    const ev = evaluateCheckLine(cl, project);
    const proj = projectPointToSegment(worldPt, ev.p1, ev.p2);
    if (proj.dist <= bestDist) {
      bestDist = proj.dist;
      best = { checkLine: cl, evaluation: ev, ...proj };
    }
  }
  return best;
}

// 解析檢核線錨點之即時世界座標
export function resolveAnchor(anchor, project, nodeMap = null) {
  const nMap = nodeMap || getNodeMap(project);
  if (anchor.type === 'node' && anchor.nodeId) {
    const node = nMap.get(anchor.nodeId);
    if (node) return { x: node.x, y: node.y };
  }
  if (anchor.type === 'segment' && anchor.segmentId) {
    const seg = project.segments.find((s) => s.id === anchor.segmentId);
    if (seg) {
      const ep = getSegmentEndpoints(seg, nMap);
      if (ep) {
        const t = typeof anchor.t === 'number' ? Math.max(0, Math.min(1, anchor.t)) : 0.5;
        return {
          x: ep.p1.x + (ep.p2.x - ep.p1.x) * t,
          y: ep.p1.y + (ep.p2.y - ep.p1.y) * t
        };
      }
    }
  }
  return { x: anchor.x, y: anchor.y };
}

// 計算單條檢核線的圖面長度、誤差與狀態燈號
export function evaluateCheckLine(checkLine, project, nodeMap = null) {
  const p1 = resolveAnchor(checkLine.start, project, nodeMap);
  const p2 = resolveAnchor(checkLine.end, project, nodeMap);
  const computedLength = distance(p1, p2);
  const diff = round1(checkLine.measuredLength - computedLength);
  const absDiff = Math.abs(diff);
  let status = 'ok';
  if (absDiff > 3.0) status = 'bad';
  else if (absDiff > 1.0) status = 'warn';
  return { p1, p2, computedLength, diff, absDiff, status };
}

// 同步更新所有檢核線快取座標（供匯出 JSON / DXF 使用）
export function syncCheckLines(project) {
  const nodeMap = getNodeMap(project);
  for (const cl of project.checkLines || []) {
    const p1 = resolveAnchor(cl.start, project, nodeMap);
    const p2 = resolveAnchor(cl.end, project, nodeMap);
    cl.start.x = p1.x;
    cl.start.y = p1.y;
    cl.end.x = p2.x;
    cl.end.y = p2.y;
  }
}

// 計算檢核線端點吸附結果（優先牆角節點，其次牆線段（支援正交十字射線吸附），最後自由點）
export function snapCheckEndpoint(worldPt, project, view, startAnchorWorld = null, angleSnapDegVal = 45) {
  // 1. 優先吸附既有節點（斜牆對角線檢核）
  const nearNode = findNearestNode(worldPt, project, view, 26);
  if (nearNode) {
    return {
      anchor: {
        type: 'node',
        nodeId: nearNode.node.id,
        segmentId: null,
        t: null,
        x: nearNode.node.x,
        y: nearNode.node.y
      },
      snapKind: 'node',
      label: '吸附牆角'
    };
  }

  // 2. 吸附既有牆線段（對牆十字線檢核）
  const nearSeg = findNearestSegment(worldPt, project, view, 24);
  if (nearSeg) {
    // 若已有起點且開啟角度吸附，檢查吸附角射線是否剛好與該牆線相交於手指附近
    if (startAnchorWorld && angleSnapDegVal > 0) {
      const nodeMap = getNodeMap(project);
      const ep = getSegmentEndpoints(nearSeg.segment, nodeMap);
      if (ep) {
        const rawAngle = radToDeg(Math.atan2(worldPt.y - startAnchorWorld.y, worldPt.x - startAnchorWorld.x));
        const snappedDeg = snapAngleDeg(rawAngle, angleSnapDegVal);
        const hit = intersectRayWithSegment(startAnchorWorld, snappedDeg, ep.p1, ep.p2);
        if (hit && distance(hit, worldPt) <= 28 / view.scale) {
          return {
            anchor: {
              type: 'segment',
              nodeId: null,
              segmentId: nearSeg.segment.id,
              t: hit.t,
              x: hit.x,
              y: hit.y
            },
            snapKind: 'segment-ortho',
            snappedDeg,
            label: `${snappedDeg}° 吸附牆線`
          };
        }
      }
    }
    return {
      anchor: {
        type: 'segment',
        nodeId: null,
        segmentId: nearSeg.segment.id,
        t: nearSeg.t,
        x: nearSeg.x,
        y: nearSeg.y
      },
      snapKind: 'segment',
      label: '吸附牆線'
    };
  }

  // 3. 自由位置
  return {
    anchor: {
      type: 'free',
      nodeId: null,
      segmentId: null,
      t: null,
      x: worldPt.x,
      y: worldPt.y
    },
    snapKind: 'free',
    label: '自由點'
  };
}

/**
 * 偵測從既有節點沿 angleDeg 畫新牆時，是否穿過相接主牆的牆厚（用於從牆的另一面起算淨長）
 * 回傳 null 或 { hostSegmentId, hostThicknessCm, wallThicknessOnSide, shiftAlongRay }
 */
export function detectWallCrossing(project, startNodeId, angleDeg) {
  if (!startNodeId || !project || !Array.isArray(project.segments)) return null;
  const nodeMap = getNodeMap(project);
  const startNode = nodeMap.get(startNodeId);
  if (!startNode) return null;

  const rad = degToRad(angleDeg);
  const uxNew = Math.cos(rad);
  const uyNew = Math.sin(rad);

  let touchingHostCount = 0;
  for (const seg of project.segments) {
    if (seg.isBridge) continue;
    if (seg.startNodeId === startNodeId || seg.endNodeId === startNodeId) {
      touchingHostCount += 1;
    }
  }

  let best = null;
  for (const seg of project.segments) {
    if (seg.isBridge) continue;
    if (seg.startNodeId !== startNodeId && seg.endNodeId !== startNodeId) continue;
    const range = getWallOffsetRange(seg.wall);
    if (!range) continue;

    const ep = getSegmentEndpoints(seg, nodeMap);
    if (!ep) continue;
    const len = distance(ep.p1, ep.p2);
    if (len < 1e-6) continue;

    const uxHost = (ep.p2.x - ep.p1.x) / len;
    const uyHost = (ep.p2.y - ep.p1.y) / len;
    const nxHost = -uyHost;
    const nyHost = uxHost;

    const dotN = uxNew * nxHost + uyNew * nyHost;
    if (Math.abs(dotN) <= 0.15) continue;

    const wallThicknessOnSide = dotN > 0 ? range.dPos : -range.dNeg;
    if (wallThicknessOnSide <= 0.1) continue;

    const shiftAlongRay = Math.min(wallThicknessOnSide * 3.0, wallThicknessOnSide / Math.abs(dotN));
    if (!best || wallThicknessOnSide > best.wallThicknessOnSide || (wallThicknessOnSide === best.wallThicknessOnSide && Math.abs(dotN) > best.absDotN)) {
      best = {
        hostSegmentId: seg.id,
        hostThicknessCm: seg.wall.thicknessCm,
        wallThicknessOnSide: round1(wallThicknessOnSide),
        shiftAlongRay,
        isCornerOnly: touchingHostCount <= 1,
        absDotN: Math.abs(dotN)
      };
    }
  }

  return best;
}

/**
 * 同步所有跨牆輔助橋接段（isBridge）：
 * 當主牆修改牆厚或偏心側（左/中/右）時，自動聯動縮放橋接段與下游牆體起點；
 * 若牆厚已翻轉到另一側或改為單線（新跨越量為 0），則自動收回橋接並黏回原牆角端點。
 */
export function syncWallBridgesInProject(project) {
  if (!project || !Array.isArray(project.segments) || project.segments.length === 0) return false;
  const bridges = project.segments.filter((s) => s.isBridge);
  if (bridges.length === 0) return false;

  let changed = false;

  for (const bridge of bridges) {
    if (!project.segments.includes(bridge)) continue;
    const nodeMap = getNodeMap(project);
    const startNode = nodeMap.get(bridge.startNodeId);
    const endNode = nodeMap.get(bridge.endNodeId);
    if (!startNode || !endNode) continue;

    const info = detectWallCrossing(project, bridge.startNodeId, bridge.angleDeg);
    const newShift = info ? info.shiftAlongRay : 0;
    const rad = degToRad(bridge.angleDeg || 0);
    const targetEnd = {
      x: startNode.x + Math.cos(rad) * newShift,
      y: startNode.y + Math.sin(rad) * newShift
    };
    const dx = targetEnd.x - endNode.x;
    const dy = targetEnd.y - endNode.y;

    if (Math.hypot(dx, dy) > 0.05) {
      // 找出從橋接終點出發且不經過橋接段本身的下游連通節點
      const adj = new Map();
      for (const n of project.nodes) adj.set(n.id, []);
      for (const s of project.segments) {
        if (s.id === bridge.id) continue;
        if (adj.has(s.startNodeId) && adj.has(s.endNodeId)) {
          adj.get(s.startNodeId).push(s.endNodeId);
          adj.get(s.endNodeId).push(s.startNodeId);
        }
      }

      const visited = new Set([endNode.id]);
      const queue = [endNode.id];
      let touchesStart = false;
      while (queue.length > 0) {
        const curr = queue.shift();
        for (const nxt of adj.get(curr) || []) {
          if (nxt === startNode.id) {
            touchesStart = true;
            continue;
          }
          if (!visited.has(nxt)) {
            visited.add(nxt);
            queue.push(nxt);
          }
        }
      }

      const movedSet = new Set();
      if (!touchesStart) {
        for (const nid of visited) {
          const n = nodeMap.get(nid);
          if (n) {
            n.x += dx;
            n.y += dy;
            movedSet.add(nid);
          }
        }
      } else {
        endNode.x = targetEnd.x;
        endNode.y = targetEnd.y;
        movedSet.add(endNode.id);
      }

      for (const s of project.segments) {
        if (s.id === bridge.id) continue;
        const mStart = movedSet.has(s.startNodeId);
        const mEnd = movedSet.has(s.endNodeId);
        if (mStart !== mEnd) {
          const p1 = nodeMap.get(s.startNodeId);
          const p2 = nodeMap.get(s.endNodeId);
          if (p1 && p2) {
            s.length = round1(distance(p1, p2));
            s.angleDeg = radToDeg(Math.atan2(p2.y - p1.y, p2.x - p1.x));
          }
        }
      }
      changed = true;
    }

    if (newShift <= 0.1) {
      // 主牆厚度已不在該側：收回橋接段，將橋接終點合併回主牆端點
      const oldEndId = endNode.id;
      const hostStartId = startNode.id;

      for (const s of project.segments) {
        if (s.id === bridge.id) continue;
        if (s.startNodeId === oldEndId) s.startNodeId = hostStartId;
        if (s.endNodeId === oldEndId) s.endNodeId = hostStartId;
      }
      for (const cl of project.checkLines || []) {
        if (cl.start && cl.start.type === 'node' && cl.start.nodeId === oldEndId) cl.start.nodeId = hostStartId;
        if (cl.end && cl.end.type === 'node' && cl.end.nodeId === oldEndId) cl.end.nodeId = hostStartId;
      }
      for (const bm of (project.extensions && project.extensions.beams) || []) {
        if (bm.start && bm.start.type === 'node' && bm.start.nodeId === oldEndId) bm.start.nodeId = hostStartId;
        if (bm.end && bm.end.type === 'node' && bm.end.nodeId === oldEndId) bm.end.nodeId = hostStartId;
      }

      project.segments = project.segments.filter((s) => s.id !== bridge.id);
      project.nodes = project.nodes.filter((n) => n.id !== oldEndId);
      changed = true;
    } else {
      bridge.length = round1(newShift);
      if (info && info.hostSegmentId) bridge.hostSegmentId = info.hostSegmentId;
    }
  }

  if (changed) {
    syncCheckLines(project);
    syncBeams(project);
  }
  return changed;
}

/**
 * 修改線段長度（支援雙模式）
 * @param {object} project 專案資料
 * @param {string} segmentId 目標線段 ID
 * @param {number} newLengthCm 新長度（cm）
 * @param {'shift_downstream' | 'move_end_only'} mode 調整方式
 */
export function resizeSegmentInProject(project, segmentId, newLengthCm, mode = 'shift_downstream') {
  const segIndex = project.segments.findIndex((s) => s.id === segmentId);
  if (segIndex < 0) return { ok: false, message: '找不到線段' };

  const seg = project.segments[segIndex];
  const nodeMap = getNodeMap(project);
  const startNode = nodeMap.get(seg.startNodeId);
  const endNode = nodeMap.get(seg.endNodeId);
  if (!startNode || !endNode) return { ok: false, message: '節點遺失' };

  const curDist = distance(startNode, endNode);
  let ux;
  let uy;
  if (curDist > 1e-6) {
    ux = (endNode.x - startNode.x) / curDist;
    uy = (endNode.y - startNode.y) / curDist;
  } else {
    const rad = degToRad(seg.angleDeg || 0);
    ux = Math.cos(rad);
    uy = Math.sin(rad);
  }

  const targetX = startNode.x + ux * newLengthCm;
  const targetY = startNode.y + uy * newLengthCm;
  const dx = targetX - endNode.x;
  const dy = targetY - endNode.y;

  const movedNodeIds = new Set();

  if (mode === 'move_end_only') {
    endNode.x = targetX;
    endNode.y = targetY;
    movedNodeIds.add(endNode.id);
  } else {
    // 自動整體平移下游節點：建立不含目前線段的鄰接圖
    const adj = new Map();
    for (const n of project.nodes) adj.set(n.id, []);
    for (const s of project.segments) {
      if (s.id === segmentId) continue;
      if (adj.has(s.startNodeId) && adj.has(s.endNodeId)) {
        adj.get(s.startNodeId).push(s.endNodeId);
        adj.get(s.endNodeId).push(s.startNodeId);
      }
    }

    // 先檢查移除目標線段後，endNode 與 startNode 是否仍然連通（閉合迴圈）
    const visitedFromEnd = new Set([endNode.id]);
    const queue = [endNode.id];
    let isClosedLoop = false;
    while (queue.length > 0) {
      const curr = queue.shift();
      for (const next of adj.get(curr) || []) {
        if (next === startNode.id) {
          isClosedLoop = true;
          continue;
        }
        if (!visitedFromEnd.has(next)) {
          visitedFromEnd.add(next);
          queue.push(next);
        }
      }
    }

    if (!isClosedLoop) {
      // 開放折線或分支：endNode 所屬整塊下游連通元件全部整體平移
      for (const nid of visitedFromEnd) {
        const n = nodeMap.get(nid);
        if (n) {
          n.x += dx;
          n.y += dy;
          movedNodeIds.add(nid);
        }
      }
    } else {
      // 閉合迴圈：保留上游節點（含 startNode 及在其之前繪製的節點），僅平移下游節點
      const anchoredUpstream = new Set([startNode.id]);
      for (let i = 0; i < segIndex; i++) {
        anchoredUpstream.add(project.segments[i].startNodeId);
        anchoredUpstream.add(project.segments[i].endNodeId);
      }
      anchoredUpstream.delete(endNode.id);

      const shiftSet = new Set([endNode.id]);
      const q2 = [endNode.id];
      while (q2.length > 0) {
        const curr = q2.shift();
        for (const next of adj.get(curr) || []) {
          if (anchoredUpstream.has(next) || shiftSet.has(next)) continue;
          shiftSet.add(next);
          q2.push(next);
        }
      }

      for (const nid of shiftSet) {
        const n = nodeMap.get(nid);
        if (n) {
          n.x += dx;
          n.y += dy;
          movedNodeIds.add(nid);
        }
      }
    }
  }

  // 更新目標線段與受影響線段的長度與角度
  seg.length = round1(newLengthCm);
  seg.angleDeg = radToDeg(Math.atan2(endNode.y - startNode.y, endNode.x - startNode.x));

  let affectedOthers = 0;
  for (const s of project.segments) {
    if (s.id === segmentId) continue;
    const mStart = movedNodeIds.has(s.startNodeId);
    const mEnd = movedNodeIds.has(s.endNodeId);
    // 只有一端移動、另一端固定時，該線段的長度與角度會改變
    if (mStart !== mEnd) {
      const p1 = nodeMap.get(s.startNodeId);
      const p2 = nodeMap.get(s.endNodeId);
      if (p1 && p2) {
        s.length = round1(distance(p1, p2));
        s.angleDeg = radToDeg(Math.atan2(p2.y - p1.y, p2.x - p1.x));
        affectedOthers += 1;
      }
    }
  }

  syncCheckLines(project);
  syncBeams(project);

  return {
    ok: true,
    movedCount: movedNodeIds.size,
    affectedOthers
  };
}

/**
 * 在既有牆線中段指定距離處精確分割出分支節點（供 T 字隔間牆使用）
 * 會保留原有牆厚、分割門窗開口，並自動重算檢核線與外露梁的錨點參數
 */
export function splitSegmentInProject(project, segmentId, offsetFromStartCm, makeId) {
  const segIndex = project.segments.findIndex((s) => s.id === segmentId);
  if (segIndex < 0) return { ok: false, message: '找不到目標牆線' };

  const seg = project.segments[segIndex];
  const nodeMap = getNodeMap(project);
  const p1 = nodeMap.get(seg.startNodeId);
  const p2 = nodeMap.get(seg.endNodeId);
  if (!p1 || !p2) return { ok: false, message: '節點遺失' };

  const actualLen = distance(p1, p2);
  const d = round1(offsetFromStartCm);
  if (!Number.isFinite(d) || d < 0.5 || d > actualLen - 0.5) {
    return { ok: false, message: `分支距離需介於 0.5 ～ ${formatCm(actualLen - 0.5)} cm` };
  }

  // 避免在門窗開口正中間直接分割
  const openings = Array.isArray(seg.openings) ? seg.openings : [];
  for (const op of openings) {
    const oa = Number(op.offsetFromStartCm) || 0;
    const ob = oa + (Number(op.widthCm) || 0);
    if (d > oa + 0.1 && d < ob - 0.1) {
      return { ok: false, message: '分支點不可落在門窗開口內部，請避開門窗位置' };
    }
  }

  const ratio = d / actualLen;
  const branchNode = {
    id: makeId('n'),
    x: p1.x + (p2.x - p1.x) * ratio,
    y: p1.y + (p2.y - p1.y) * ratio
  };
  project.nodes.push(branchNode);

  const wallCopyA = seg.wall ? { ...seg.wall } : null;
  const wallCopyB = seg.wall ? { ...seg.wall } : null;

  const openingsA = [];
  const openingsB = [];
  for (const op of openings) {
    const oa = Number(op.offsetFromStartCm) || 0;
    const ob = oa + (Number(op.widthCm) || 0);
    if (ob <= d + 0.1) {
      openingsA.push({ ...op });
    } else {
      openingsB.push({
        ...op,
        offsetFromStartCm: Math.max(0, round1(oa - d))
      });
    }
  }

  const lenB = Math.max(0.1, round1((Number(seg.length) || actualLen) - d));
  const lowWallFlag = Boolean(seg.isLowWall);
  const lowWallH = lowWallFlag && Number.isFinite(seg.wallHeightCm) && seg.wallHeightCm > 0 ? round1(seg.wallHeightCm) : null;
  const segA = {
    id: makeId('s'),
    startNodeId: seg.startNodeId,
    endNodeId: branchNode.id,
    length: d,
    angleDeg: seg.angleDeg,
    layer: seg.layer || 'A-WALL-MEAS',
    note: seg.note || '',
    isLowWall: lowWallFlag,
    wallHeightCm: lowWallH,
    wall: wallCopyA,
    openings: openingsA
  };
  const segB = {
    id: makeId('s'),
    startNodeId: branchNode.id,
    endNodeId: seg.endNodeId,
    length: lenB,
    angleDeg: seg.angleDeg,
    layer: seg.layer || 'A-WALL-MEAS',
    note: seg.note || '',
    isLowWall: lowWallFlag,
    wallHeightCm: lowWallH,
    wall: wallCopyB,
    openings: openingsB
  };

  project.segments.splice(segIndex, 1, segA, segB);

  // 重新映射綁定在原線段上的檢核線與外露梁錨點
  const remapAnchor = (anchor) => {
    if (!anchor || anchor.type !== 'segment' || anchor.segmentId !== segmentId) return;
    const t = typeof anchor.t === 'number' ? anchor.t : 0.5;
    if (t <= ratio) {
      anchor.segmentId = segA.id;
      anchor.t = ratio > 1e-6 ? Math.max(0, Math.min(1, t / ratio)) : 0;
    } else {
      anchor.segmentId = segB.id;
      anchor.t = 1 - ratio > 1e-6 ? Math.max(0, Math.min(1, (t - ratio) / (1 - ratio))) : 0;
    }
  };
  for (const cl of project.checkLines || []) {
    remapAnchor(cl.start);
    remapAnchor(cl.end);
  }
  for (const bm of (project.extensions && project.extensions.beams) || []) {
    remapAnchor(bm.start);
    remapAnchor(bm.end);
  }

  syncCheckLines(project);
  syncBeams(project);

  return { ok: true, branchNode, segA, segB };
}

function wallsMatchForMerge(w1, w2) {
  const has1 = Boolean(w1 && Number.isFinite(w1.thicknessCm) && w1.thicknessCm > 0);
  const has2 = Boolean(w2 && Number.isFinite(w2.thicknessCm) && w2.thicknessCm > 0);
  if (!has1 && !has2) return true;
  if (has1 !== has2) return false;
  return (
    Math.abs(w1.thicknessCm - w2.thicknessCm) < 0.05 &&
    (w1.offsetSide || 'right') === (w2.offsetSide || 'right')
  );
}

function segmentHeightsMatchForMerge(s1, s2) {
  const low1 = Boolean(s1.isLowWall);
  const low2 = Boolean(s2.isLowWall);
  if (low1 !== low2) return false;
  if (!low1) return true;
  const h1 = Number.isFinite(s1.wallHeightCm) ? s1.wallHeightCm : 0;
  const h2 = Number.isFinite(s2.wallHeightCm) ? s2.wallHeightCm : 0;
  return Math.abs(h1 - h2) < 0.05;
}

/**
 * 當某個中段節點的支線被刪除後，若剩餘兩條共線且同向同牆厚的主牆段，自動合併回單一長牆
 */
export function mergeCollinearWallsInProject(project, candidateNodeIds, makeId) {
  const mergedResults = [];
  if (!candidateNodeIds) return mergedResults;

  for (const nodeId of candidateNodeIds) {
    const touching = project.segments.filter(
      (s) => s.startNodeId === nodeId || s.endNodeId === nodeId
    );
    if (touching.length !== 2) continue;
    if (touching[0].isBridge || touching[1].isBridge) continue;

    let first = null;
    let second = null;
    if (touching[0].endNodeId === nodeId && touching[1].startNodeId === nodeId) {
      first = touching[0];
      second = touching[1];
    } else if (touching[1].endNodeId === nodeId && touching[0].startNodeId === nodeId) {
      first = touching[1];
      second = touching[0];
    } else {
      continue;
    }

    if (first.startNodeId === second.endNodeId) continue;
    if (!wallsMatchForMerge(first.wall, second.wall)) continue;
    if (!segmentHeightsMatchForMerge(first, second)) continue;

    const nodeMap = getNodeMap(project);
    const pStart = nodeMap.get(first.startNodeId);
    const pMid = nodeMap.get(nodeId);
    const pEnd = nodeMap.get(second.endNodeId);
    if (!pStart || !pMid || !pEnd) continue;

    const len1 = distance(pStart, pMid);
    const len2 = distance(pMid, pEnd);
    const totalActualLen = distance(pStart, pEnd);
    if (len1 < 1e-6 || len2 < 1e-6 || totalActualLen < 1e-6) continue;

    const dot =
      ((pMid.x - pStart.x) * (pEnd.x - pMid.x) + (pMid.y - pStart.y) * (pEnd.y - pMid.y)) /
      (len1 * len2);
    if (dot < 0.999) continue;

    const lenA = Number(first.length) || len1;
    const lenB = Number(second.length) || len2;
    const mergedLen = round1(lenA + lenB);

    const openings = [
      ...(Array.isArray(first.openings) ? first.openings.map((op) => ({ ...op })) : []),
      ...(Array.isArray(second.openings)
        ? second.openings.map((op) => ({
            ...op,
            offsetFromStartCm: round1((Number(op.offsetFromStartCm) || 0) + lenA)
          }))
        : [])
    ];

    const n1 = (first.note || '').trim();
    const n2 = (second.note || '').trim();
    const mergedNote = n1 && n2 && n1 !== n2 ? `${n1} / ${n2}` : n1 || n2;

    const mergedSeg = {
      id: makeId('s'),
      startNodeId: first.startNodeId,
      endNodeId: second.endNodeId,
      length: mergedLen,
      angleDeg: radToDeg(Math.atan2(pEnd.y - pStart.y, pEnd.x - pStart.x)),
      layer: first.layer || 'A-WALL-MEAS',
      note: mergedNote,
      isLowWall: Boolean(first.isLowWall),
      wallHeightCm: first.isLowWall && Number.isFinite(first.wallHeightCm) ? round1(first.wallHeightCm) : null,
      wall: first.wall ? { ...first.wall } : null,
      openings
    };

    const idx1 = project.segments.indexOf(first);
    const idx2 = project.segments.indexOf(second);
    const insertIdx = Math.min(idx1, idx2);
    project.segments = project.segments.filter((s) => s.id !== first.id && s.id !== second.id);
    project.segments.splice(insertIdx, 0, mergedSeg);

    const remapMergedAnchor = (anchor) => {
      if (!anchor) return;
      if (anchor.type === 'node' && anchor.nodeId === nodeId) {
        anchor.type = 'segment';
        anchor.nodeId = null;
        anchor.segmentId = mergedSeg.id;
        anchor.t = Math.max(0, Math.min(1, len1 / totalActualLen));
      } else if (anchor.type === 'segment' && anchor.segmentId === first.id) {
        anchor.segmentId = mergedSeg.id;
        anchor.t = Math.max(0, Math.min(1, (typeof anchor.t === 'number' ? anchor.t : 0.5) * (len1 / totalActualLen)));
      } else if (anchor.type === 'segment' && anchor.segmentId === second.id) {
        anchor.segmentId = mergedSeg.id;
        anchor.t = Math.max(
          0,
          Math.min(1, (len1 + (typeof anchor.t === 'number' ? anchor.t : 0.5) * len2) / totalActualLen)
        );
      }
    };

    for (const cl of project.checkLines || []) {
      remapMergedAnchor(cl.start);
      remapMergedAnchor(cl.end);
    }
    for (const bm of (project.extensions && project.extensions.beams) || []) {
      remapMergedAnchor(bm.start);
      remapMergedAnchor(bm.end);
    }

    project.nodes = project.nodes.filter((n) => n.id !== nodeId);
    mergedResults.push({ mergedSegment: mergedSeg, lengthCm: mergedLen });
  }

  if (mergedResults.length > 0) {
    syncCheckLines(project);
    syncBeams(project);
  }
  return mergedResults;
}

// 無限直線交點（p + t*d1 與 q + u*d2），平行時回傳 null
function intersectLines(p, d1, q, d2) {
  const denom = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(denom) < 1e-6) return null;
  const qpX = q.x - p.x;
  const qpY = q.y - p.y;
  const t = (qpX * d2.y - qpY * d2.x) / denom;
  return { x: p.x + d1.x * t, y: p.y + d1.y * t };
}

// 依牆厚與偏移側回傳相對基準線左法向量的偏移距離（pos >= neg）
export function getWallOffsetRange(wall) {
  if (!wall || !Number.isFinite(wall.thicknessCm) || wall.thicknessCm <= 0) return null;
  const t = wall.thicknessCm;
  if (wall.offsetSide === 'left') return { dPos: t, dNeg: 0 };
  if (wall.offsetSide === 'center') return { dPos: t / 2, dNeg: -t / 2 };
  return { dPos: 0, dNeg: -t }; // 預設 right
}

/**
 * 計算所有具備牆厚之線段的雙線牆幾何（含 90° / 45° 相鄰轉角自動斜接 Miter Join）
 * 回傳陣列元素：{ segment, posStart, posEnd, negStart, negEnd, capStart, capEnd, polygon }
 */
export function computeWallGeometries(project, nodeMap = null) {
  const nMap = nodeMap || getNodeMap(project);
  const items = [];
  const itemBySegId = new Map();
  const nodeIncidents = new Map();

  for (const seg of project.segments) {
    const range = getWallOffsetRange(seg.wall);
    if (!range) continue;
    const ep = getSegmentEndpoints(seg, nMap);
    if (!ep) continue;
    const len = distance(ep.p1, ep.p2);
    if (len < 1e-6) continue;

    const ux = (ep.p2.x - ep.p1.x) / len;
    const uy = (ep.p2.y - ep.p1.y) / len;
    const nx = -uy; // 左法向量
    const ny = ux;

    const geom = {
      segment: seg,
      p1: ep.p1,
      p2: ep.p2,
      len,
      range,
      u: { x: ux, y: uy },
      n: { x: nx, y: ny },
      thickness: seg.wall.thicknessCm,
      posStart: { x: ep.p1.x + nx * range.dPos, y: ep.p1.y + ny * range.dPos },
      posEnd: { x: ep.p2.x + nx * range.dPos, y: ep.p2.y + ny * range.dPos },
      negStart: { x: ep.p1.x + nx * range.dNeg, y: ep.p1.y + ny * range.dNeg },
      negEnd: { x: ep.p2.x + nx * range.dNeg, y: ep.p2.y + ny * range.dNeg },
      capStart: true,
      capEnd: true
    };
    items.push(geom);
    itemBySegId.set(seg.id, geom);

    if (!nodeIncidents.has(seg.startNodeId)) nodeIncidents.set(seg.startNodeId, []);
    if (!nodeIncidents.has(seg.endNodeId)) nodeIncidents.set(seg.endNodeId, []);
    nodeIncidents.get(seg.startNodeId).push({ geom, atStart: true });
    nodeIncidents.get(seg.endNodeId).push({ geom, atStart: false });
  }

  // 在有牆厚牆段相接的節點執行斜接（2條：轉角斜接；3條以上：T 字牆無縫對齊）
  for (const [nodeId, list] of nodeIncidents.entries()) {
    const node = nMap.get(nodeId);
    if (!node || list.length < 2) continue;

    if (list.length === 2) {
      const [a, b] = list;
      const outDirA = a.atStart ? a.geom.u : { x: -a.geom.u.x, y: -a.geom.u.y };
      const outDirB = b.atStart ? b.geom.u : { x: -b.geom.u.x, y: -b.geom.u.y };

      // 面向節點往外看時的左右邊界起點
      const leftPtA = a.atStart ? a.geom.posStart : a.geom.negEnd;
      const rightPtA = a.atStart ? a.geom.negStart : a.geom.posEnd;
      const leftPtB = b.atStart ? b.geom.posStart : b.geom.negEnd;
      const rightPtB = b.atStart ? b.geom.negStart : b.geom.posEnd;

      const miterLimit = Math.max(a.geom.thickness, b.geom.thickness) * 3.5;

      // A 的左緣對接 B 的右緣
      const hitLR = intersectLines(leftPtA, outDirA, rightPtB, outDirB);
      // A 的右緣對接 B 的左緣
      const hitRL = intersectLines(rightPtA, outDirA, leftPtB, outDirB);

      if (hitLR && hitRL && distance(node, hitLR) <= miterLimit && distance(node, hitRL) <= miterLimit) {
        if (a.atStart) {
          a.geom.posStart = hitLR;
          a.geom.negStart = hitRL;
          a.geom.capStart = false;
        } else {
          a.geom.negEnd = hitLR;
          a.geom.posEnd = hitRL;
          a.geom.capEnd = false;
        }

        if (b.atStart) {
          b.geom.negStart = hitLR;
          b.geom.posStart = hitRL;
          b.geom.capStart = false;
        } else {
          b.geom.posEnd = hitLR;
          b.geom.negEnd = hitRL;
          b.geom.capEnd = false;
        }
      }
      continue;
    }

    // 3 條以上交會（如 T 字隔間牆）：尋找共線直通的主牆對，消除接縫並將支牆切齊主牆面
    const paired = new Set();
    let mainHost = null;

    for (let i = 0; i < list.length; i++) {
      if (paired.has(i)) continue;
      const a = list[i];
      const outDirA = a.atStart ? a.geom.u : { x: -a.geom.u.x, y: -a.geom.u.y };
      const leftPtA = a.atStart ? a.geom.posStart : a.geom.negEnd;
      const rightPtA = a.atStart ? a.geom.negStart : a.geom.posEnd;

      for (let j = i + 1; j < list.length; j++) {
        if (paired.has(j)) continue;
        const b = list[j];
        const outDirB = b.atStart ? b.geom.u : { x: -b.geom.u.x, y: -b.geom.u.y };
        const dot = outDirA.x * outDirB.x + outDirA.y * outDirB.y;
        if (dot > -0.999) continue;

        const leftPtB = b.atStart ? b.geom.posStart : b.geom.negEnd;
        const rightPtB = b.atStart ? b.geom.negStart : b.geom.posEnd;
        if (distance(leftPtA, rightPtB) <= 0.05 && distance(rightPtA, leftPtB) <= 0.05) {
          paired.add(i);
          paired.add(j);
          if (a.atStart) a.geom.capStart = false;
          else a.geom.capEnd = false;
          if (b.atStart) b.geom.capStart = false;
          else b.geom.capEnd = false;
          if (!mainHost) {
            mainHost = { a, outDirA, leftPtA, rightPtA };
          }
          break;
        }
      }
    }

    if (mainHost) {
      const { a, outDirA, leftPtA, rightPtA } = mainHost;
      const nLeftA = { x: -outDirA.y, y: outDirA.x };

      for (let k = 0; k < list.length; k++) {
        if (paired.has(k)) continue;
        const br = list[k];
        const outDirBr = br.atStart ? br.geom.u : { x: -br.geom.u.x, y: -br.geom.u.y };
        const sideDot = outDirBr.x * nLeftA.x + outDirBr.y * nLeftA.y;
        if (Math.abs(sideDot) < 0.05) continue;

        const facePt = sideDot > 0 ? leftPtA : rightPtA;
        const brLeftPt = br.atStart ? br.geom.posStart : br.geom.negEnd;
        const brRightPt = br.atStart ? br.geom.negStart : br.geom.posEnd;
        const miterLimit = Math.max(a.geom.thickness, br.geom.thickness) * 3.5;

        const hitL = intersectLines(brLeftPt, outDirBr, facePt, outDirA);
        const hitR = intersectLines(brRightPt, outDirBr, facePt, outDirA);
        if (hitL && hitR && distance(node, hitL) <= miterLimit && distance(node, hitR) <= miterLimit) {
          if (br.atStart) {
            br.geom.posStart = hitL;
            br.geom.negStart = hitR;
            br.geom.capStart = false;
          } else {
            br.geom.negEnd = hitL;
            br.geom.posEnd = hitR;
            br.geom.capEnd = false;
          }
        }
      }
    }
  }

  // 依每面牆上的門窗開口自動打斷牆體，保留兩端轉角斜接並於開口兩側乾淨封口
  const result = [];
  for (const g of items) {
    const rawOpenings = Array.isArray(g.segment.openings) ? g.segment.openings : [];
    const spans = rawOpenings
      .map((op) => {
        const a = Math.max(0, Math.min(g.len, Number(op.offsetFromStartCm) || 0));
        const b = Math.max(a, Math.min(g.len, a + (Number(op.widthCm) || 0)));
        return [a, b];
      })
      .filter(([a, b]) => b - a > 0.1)
      .sort((x, y) => x[0] - y[0]);

    if (spans.length === 0) {
      result.push({ ...g, polygon: [g.posStart, g.posEnd, g.negEnd, g.negStart] });
      continue;
    }

    // 合併重疊區間
    const merged = [];
    for (const sp of spans) {
      if (!merged.length || sp[0] > merged[merged.length - 1][1] + 1e-4) {
        merged.push([sp[0], sp[1]]);
      } else {
        merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], sp[1]);
      }
    }

    // 計算剩餘實體牆段區間
    const solidRanges = [];
    let cursor = 0;
    for (const [oa, ob] of merged) {
      if (oa > cursor + 0.1) solidRanges.push([cursor, oa]);
      cursor = ob;
    }
    if (g.len > cursor + 0.1) solidRanges.push([cursor, g.len]);

    for (const [s0, s1] of solidRanges) {
      const atOrigStart = s0 <= 1e-4;
      const atOrigEnd = Math.abs(s1 - g.len) <= 1e-4;

      const base0 = { x: g.p1.x + g.u.x * s0, y: g.p1.y + g.u.y * s0 };
      const base1 = { x: g.p1.x + g.u.x * s1, y: g.p1.y + g.u.y * s1 };

      const posStart = atOrigStart
        ? g.posStart
        : { x: base0.x + g.n.x * g.range.dPos, y: base0.y + g.n.y * g.range.dPos };
      const negStart = atOrigStart
        ? g.negStart
        : { x: base0.x + g.n.x * g.range.dNeg, y: base0.y + g.n.y * g.range.dNeg };
      const posEnd = atOrigEnd
        ? g.posEnd
        : { x: base1.x + g.n.x * g.range.dPos, y: base1.y + g.n.y * g.range.dPos };
      const negEnd = atOrigEnd
        ? g.negEnd
        : { x: base1.x + g.n.x * g.range.dNeg, y: base1.y + g.n.y * g.range.dNeg };

      result.push({
        ...g,
        posStart,
        posEnd,
        negStart,
        negEnd,
        capStart: atOrigStart ? g.capStart : true,
        capEnd: atOrigEnd ? g.capEnd : true,
        polygon: [posStart, posEnd, negEnd, negStart]
      });
    }
  }

  return result;
}

/**
 * 計算所有門窗開口的 2D 建築示意幾何（支援：單開門 door、拉門 sliding_door、窗戶 window）
 * 統一於右手世界座標（Y 向上，cm）輸出，供畫布與 AutoCAD DXF 共用
 */
export function computeOpeningGeometries(project, nodeMap = null) {
  const nMap = nodeMap || getNodeMap(project);
  const results = [];

  for (const seg of project.segments) {
    const openings = Array.isArray(seg.openings) ? seg.openings : [];
    if (openings.length === 0) continue;
    const ep = getSegmentEndpoints(seg, nMap);
    if (!ep) continue;
    const segLen = distance(ep.p1, ep.p2);
    if (segLen < 1e-6) continue;

    const ux = (ep.p2.x - ep.p1.x) / segLen;
    const uy = (ep.p2.y - ep.p1.y) / segLen;
    const nx = -uy; // 左法向量
    const ny = ux;

    const wallRange = getWallOffsetRange(seg.wall);
    const dPos = wallRange ? wallRange.dPos : 4;
    const dNeg = wallRange ? wallRange.dNeg : -4;
    const dMid = (dPos + dNeg) / 2;
    const depth = Math.max(6, dPos - dNeg);

    for (const op of openings) {
      const a = Math.max(0, Math.min(segLen, Number(op.offsetFromStartCm) || 0));
      const b = Math.max(a, Math.min(segLen, a + (Number(op.widthCm) || 0)));
      const width = b - a;
      if (width < 1.0) continue;

      const base1 = { x: ep.p1.x + ux * a, y: ep.p1.y + uy * a };
      const base2 = { x: ep.p1.x + ux * b, y: ep.p1.y + uy * b };
      const pt = (along, normalOff) => ({
        x: ep.p1.x + ux * along + nx * normalOff,
        y: ep.p1.y + uy * along + ny * normalOff
      });

      const pos1 = pt(a, dPos);
      const pos2 = pt(b, dPos);
      const neg1 = pt(a, dNeg);
      const neg2 = pt(b, dNeg);
      const mid1 = pt(a, dMid);
      const mid2 = pt(b, dMid);

      const item = {
        segment: seg,
        opening: op,
        kind: op.kind || 'door',
        width,
        base1,
        base2,
        pos1,
        pos2,
        neg1,
        neg2,
        mid1,
        mid2,
        lines: [],
        arc: null
      };

      // 開口兩側門框/窗框收邊短線
      item.lines.push([pos1, neg1], [pos2, neg2]);

      if (item.kind === 'door') {
        // 單開門：絞鏈點 + 開啟門片直線 + 90° 逆時針標準圓弧
        const swingLeft = (op.swingSide || 'left') === 'left';
        const hingeAtEnd = op.hingeSide === 'end';
        const faceOff = swingLeft ? dPos : dNeg;
        const swingDirX = swingLeft ? nx : -nx;
        const swingDirY = swingLeft ? ny : -ny;

        const hinge = hingeAtEnd ? pt(b, faceOff) : pt(a, faceOff);
        const closedTip = hingeAtEnd ? pt(a, faceOff) : pt(b, faceOff);
        const openTip = {
          x: hinge.x + swingDirX * width,
          y: hinge.y + swingDirY * width
        };

        item.lines.push([hinge, openTip]);

        // 計算世界座標 CCW（逆時針）90° 弧起訖角度，供 AutoCAD DXF ARC 與 Canvas 共用
        const angClosed = radToDeg(Math.atan2(closedTip.y - hinge.y, closedTip.x - hinge.x));
        const angOpen = radToDeg(Math.atan2(openTip.y - hinge.y, openTip.x - hinge.x));
        const ccwDiff = normalizeDeg(angOpen - angClosed);
        const startDeg = ccwDiff <= 180 ? angClosed : angOpen;
        const endDeg = ccwDiff <= 180 ? angOpen : angClosed;

        item.arc = {
          cx: hinge.x,
          cy: hinge.y,
          radius: width,
          startDeg,
          endDeg
        };
      } else if (item.kind === 'sliding_door') {
        // 拉門：兩片平行錯開重疊的滑軌門扇線
        const off1 = dMid + depth * 0.2;
        const off2 = dMid - depth * 0.2;
        item.lines.push(
          [pt(a, off1), pt(a + width * 0.54, off1)],
          [pt(a + width * 0.46, off2), pt(b, off2)]
        );
      } else {
        // 窗戶：外框雙線 + 中間兩條玻璃平行線
        const g1 = dMid + depth * 0.18;
        const g2 = dMid - depth * 0.18;
        item.lines.push(
          [pos1, pos2],
          [neg1, neg2],
          [pt(a, g1), pt(b, g1)],
          [pt(a, g2), pt(b, g2)]
        );
      }

      results.push(item);
    }
  }

  return results;
}

// 取得空間已知的樓板淨高 SH（cm）：無天花直接取 heightCm，有天花則取選填的 slabHeightCm
export function getSlabHeightCm(project) {
  const base = project && project.extensions && project.extensions.ceilingBase;
  if (!base) return null;
  if (base.mode === 'sh' && Number.isFinite(base.heightCm) && base.heightCm > 0) {
    return base.heightCm;
  }
  if (base.mode === 'ch' && Number.isFinite(base.slabHeightCm) && base.slabHeightCm > 0) {
    return base.slabHeightCm;
  }
  return null;
}

// 取得空間基準地板高程 FL（cm，預設 0.0）
export function getFloorLevelCm(project) {
  const base = project && project.extensions && project.extensions.ceilingBase;
  if (!base || !Number.isFinite(base.floorLevelCm)) return 0;
  return round1(base.floorLevelCm);
}

// 同步更新所有外露梁的錨點世界座標
export function syncBeams(project) {
  const nodeMap = getNodeMap(project);
  const beams = (project.extensions && project.extensions.beams) || [];
  for (const bm of beams) {
    const p1 = resolveAnchor(bm.start, project, nodeMap);
    const p2 = resolveAnchor(bm.end, project, nodeMap);
    bm.start.x = p1.x;
    bm.start.y = p1.y;
    bm.end.x = p2.x;
    bm.end.y = p2.y;
  }
}

// 計算所有外露梁的 2D 幾何（支援單線示意或帶寬度雙虛線，並自動依 SH 換算梁深）
export function computeBeamGeometries(project, nodeMap = null) {
  const nMap = nodeMap || getNodeMap(project);
  const beams = (project.extensions && project.extensions.beams) || [];
  const sh = getSlabHeightCm(project);
  const results = [];

  for (const bm of beams) {
    const p1 = resolveAnchor(bm.start, project, nMap);
    const p2 = resolveAnchor(bm.end, project, nMap);
    const len = distance(p1, p2);
    const widthCm = Number.isFinite(bm.widthCm) && bm.widthCm > 0 ? bm.widthCm : 0;
    const bottomHeightCm = Number.isFinite(bm.bottomHeightCm) ? bm.bottomHeightCm : 0;
    const depthCm = sh && sh > bottomHeightCm ? round1(sh - bottomHeightCm) : null;

    let lines = [[p1, p2]];
    let polygon = null;

    if (widthCm > 0 && len > 1e-6) {
      const ux = (p2.x - p1.x) / len;
      const uy = (p2.y - p1.y) / len;
      const nx = -uy;
      const ny = ux;
      let dPos = widthCm / 2;
      let dNeg = -widthCm / 2;
      if (bm.offsetSide === 'left') {
        dPos = widthCm;
        dNeg = 0;
      } else if (bm.offsetSide === 'right') {
        dPos = 0;
        dNeg = -widthCm;
      }

      const pos1 = { x: p1.x + nx * dPos, y: p1.y + ny * dPos };
      const pos2 = { x: p2.x + nx * dPos, y: p2.y + ny * dPos };
      const neg1 = { x: p1.x + nx * dNeg, y: p1.y + ny * dNeg };
      const neg2 = { x: p2.x + nx * dNeg, y: p2.y + ny * dNeg };
      lines = [
        [pos1, pos2],
        [neg1, neg2],
        [pos1, neg1],
        [pos2, neg2]
      ];
      polygon = [pos1, pos2, neg2, neg1];
    }

    results.push({
      beam: bm,
      p1,
      p2,
      len,
      widthCm,
      bottomHeightCm,
      depthCm,
      lines,
      polygon
    });
  }

  return results;
}

// 尋找螢幕半徑內最近的外露梁
export function findNearestBeam(worldPt, project, view, thresholdPx = 22) {
  const maxWorldDist = thresholdPx / view.scale;
  const geoms = computeBeamGeometries(project);
  let best = null;
  let bestDist = maxWorldDist;
  for (const bg of geoms) {
    const proj = projectPointToSegment(worldPt, bg.p1, bg.p2);
    // 若梁有寬度且點落在梁寬範圍內也算命中
    const effectiveDist = bg.widthCm > 0 ? Math.max(0, proj.dist - bg.widthCm / 2) : proj.dist;
    if (effectiveDist <= bestDist) {
      bestDist = effectiveDist;
      best = { beam: bg.beam, geom: bg, ...proj };
    }
  }
  return best;
}

// 尋找點擊的局部天花落差矩形框（優先命中框線，其次框內）
export function findNearestCeilingZone(worldPt, project, view, thresholdPx = 18) {
  const zones = (project.extensions && project.extensions.ceilings) || [];
  const tol = thresholdPx / view.scale;
  let insideCandidate = null;

  for (let i = zones.length - 1; i >= 0; i--) {
    const z = zones[i];
    const x1 = z.x;
    const y1 = z.y;
    const x2 = z.x + z.widthCm;
    const y2 = z.y + z.depthCm;

    const inExtended =
      worldPt.x >= x1 - tol && worldPt.x <= x2 + tol && worldPt.y >= y1 - tol && worldPt.y <= y2 + tol;
    if (!inExtended) continue;

    // 貼近四邊邊框優先直接命中
    const nearEdge =
      Math.abs(worldPt.x - x1) <= tol ||
      Math.abs(worldPt.x - x2) <= tol ||
      Math.abs(worldPt.y - y1) <= tol ||
      Math.abs(worldPt.y - y2) <= tol;
    if (nearEdge) return z;
    if (!insideCandidate && worldPt.x >= x1 && worldPt.x <= x2 && worldPt.y >= y1 && worldPt.y <= y2) {
      insideCandidate = z;
    }
  }

  return insideCandidate;
}

// 計算整個圖面所有幾何物件（節點 + 牆厚外框 + 檢核線 + 外露梁 + 局部天花）的世界座標邊界盒
export function computeProjectBounds(project) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of project.nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x);
    maxY = Math.max(maxY, n.y);
  }
  const nodeMap = getNodeMap(project);
  for (const wg of computeWallGeometries(project, nodeMap)) {
    for (const pt of wg.polygon) {
      minX = Math.min(minX, pt.x);
      minY = Math.min(minY, pt.y);
      maxX = Math.max(maxX, pt.x);
      maxY = Math.max(maxY, pt.y);
    }
  }
  for (const cl of project.checkLines || []) {
    const p1 = resolveAnchor(cl.start, project, nodeMap);
    const p2 = resolveAnchor(cl.end, project, nodeMap);
    minX = Math.min(minX, p1.x, p2.x);
    minY = Math.min(minY, p1.y, p2.y);
    maxX = Math.max(maxX, p1.x, p2.x);
    maxY = Math.max(maxY, p1.y, p2.y);
  }
  for (const bg of computeBeamGeometries(project, nodeMap)) {
    minX = Math.min(minX, bg.p1.x, bg.p2.x);
    minY = Math.min(minY, bg.p1.y, bg.p2.y);
    maxX = Math.max(maxX, bg.p1.x, bg.p2.x);
    maxY = Math.max(maxY, bg.p1.y, bg.p2.y);
  }
  for (const z of (project.extensions && project.extensions.ceilings) || []) {
    minX = Math.min(minX, z.x, z.x + z.widthCm);
    minY = Math.min(minY, z.y, z.y + z.depthCm);
    maxX = Math.max(maxX, z.x, z.x + z.widthCm);
    maxY = Math.max(maxY, z.y, z.y + z.depthCm);
  }
  for (const f of (project.extensions && project.extensions.furniture) || []) {
    for (const pt of getFurnitureCorners(f)) {
      minX = Math.min(minX, pt.x);
      minY = Math.min(minY, pt.y);
      maxX = Math.max(maxX, pt.x);
      maxY = Math.max(maxY, pt.y);
    }
  }
  for (const col of (project.extensions && project.extensions.columns) || []) {
    if (col.shape === 'circle') {
      const r = Math.max(2, (Number(col.diameterCm) || 50) / 2);
      minX = Math.min(minX, col.x - r);
      minY = Math.min(minY, col.y - r);
      maxX = Math.max(maxX, col.x + r);
      maxY = Math.max(maxY, col.y + r);
    } else {
      for (const pt of getFurnitureCorners(col)) {
        minX = Math.min(minX, pt.x);
        minY = Math.min(minY, pt.y);
        maxX = Math.max(maxX, pt.x);
        maxY = Math.max(maxY, pt.y);
      }
    }
  }
  for (const v of (project.extensions && project.extensions.voiceNotes) || []) {
    if (v && v.pin && Number.isFinite(v.pin.x) && Number.isFinite(v.pin.y)) {
      minX = Math.min(minX, v.pin.x);
      minY = Math.min(minY, v.pin.y);
      maxX = Math.max(maxX, v.pin.x);
      maxY = Math.max(maxY, v.pin.y);
    }
  }

  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

// 計算動態自適應參考格線間距（cm），涵蓋 1 cm ~ 4000 cm
export function chooseGridStepCm(scalePxPerCm) {
  const candidates = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  const minSpacingPx = 34;
  for (const step of candidates) {
    if (step * scalePxPerCm >= minSpacingPx) {
      return step;
    }
  }
  return 1000;
}

function normalizeAngleRad(rad) {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * 尋找對角檢核線兩端點之間由「兩面實牆交會」構成的三邊定位候選組合
 */
export function findTriangulationCandidates(startAnchor, endAnchor, targetDiagCm, project, nodeMap = null) {
  if (!startAnchor || !endAnchor || startAnchor.type !== 'node' || endAnchor.type !== 'node') {
    return {
      hasTwoWallPath: false,
      validCandidates: [],
      reason: '需為連接兩處「牆角端點」的對角檢核線才可使用三邊定位'
    };
  }

  const nodeAId = startAnchor.nodeId;
  const nodeCId = endAnchor.nodeId;
  if (!nodeAId || !nodeCId || nodeAId === nodeCId) {
    return { hasTwoWallPath: false, validCandidates: [], reason: '起終點必須是不同的牆角端點' };
  }

  const nMap = nodeMap || getNodeMap(project);
  const nodeA = nMap.get(nodeAId);
  const nodeC = nMap.get(nodeCId);
  if (!nodeA || !nodeC) {
    return { hasTwoWallPath: false, validCandidates: [], reason: '找不到牆角端點座標' };
  }

  // 建立無向鄰接表（排除跨牆視覺橋接線段）
  const adj = new Map();
  for (const n of project.nodes) adj.set(n.id, []);
  project.segments.forEach((seg, segIdx) => {
    if (seg.isBridge) return;
    if (!adj.has(seg.startNodeId) || !adj.has(seg.endNodeId)) return;
    adj.get(seg.startNodeId).push({ seg, segIdx, neighborId: seg.endNodeId });
    adj.get(seg.endNodeId).push({ seg, segIdx, neighborId: seg.startNodeId });
  });

  const fromA = new Map();
  for (const edge of adj.get(nodeAId) || []) {
    if (edge.neighborId === nodeCId) continue;
    if (!fromA.has(edge.neighborId)) fromA.set(edge.neighborId, []);
    fromA.get(edge.neighborId).push(edge);
  }

  const rawPairs = [];
  const seenKey = new Set();
  for (const edgeC of adj.get(nodeCId) || []) {
    const hingeId = edgeC.neighborId;
    if (!fromA.has(hingeId)) continue;
    for (const edgeA of fromA.get(hingeId)) {
      if (edgeA.seg.id === edgeC.seg.id) continue;
      const key = edgeA.segIdx < edgeC.segIdx
        ? `${edgeA.seg.id}|${edgeC.seg.id}`
        : `${edgeC.seg.id}|${edgeA.seg.id}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      rawPairs.push({ edgeA, edgeC, hingeId });
    }
  }

  if (rawPairs.length === 0) {
    return {
      hasTwoWallPath: false,
      validCandidates: [],
      reason: '兩端之間沒有相鄰兩面牆構成的夾角'
    };
  }

  rawPairs.sort((p1, p2) => {
    const p1Consec = Math.abs(p1.edgeA.segIdx - p1.edgeC.segIdx) === 1 ? 0 : 1;
    const p2Consec = Math.abs(p2.edgeA.segIdx - p2.edgeC.segIdx) === 1 ? 0 : 1;
    if (p1Consec !== p2Consec) return p1Consec - p2Consec;
    const max1 = Math.max(p1.edgeA.segIdx, p1.edgeC.segIdx);
    const max2 = Math.max(p2.edgeA.segIdx, p2.edgeC.segIdx);
    if (max1 !== max2) return max1 - max2;
    return Math.min(p1.edgeA.segIdx, p1.edgeC.segIdx) - Math.min(p2.edgeA.segIdx, p2.edgeC.segIdx);
  });

  const validCandidates = [];
  let lastInvalidReason = '';

  for (const pair of rawPairs) {
    const hingeNode = nMap.get(pair.hingeId);
    if (!hingeNode) continue;

    // 繪製順序較前者維持固定，較後者繞共同轉角旋轉
    const aFirst = pair.edgeA.segIdx <= pair.edgeC.segIdx;
    const fixedSeg = aFirst ? pair.edgeA.seg : pair.edgeC.seg;
    const movingSeg = aFirst ? pair.edgeC.seg : pair.edgeA.seg;
    const movingSegIdx = aFirst ? pair.edgeC.segIdx : pair.edgeA.segIdx;
    const fixedAnchorNode = aFirst ? nodeA : nodeC;
    const movingTipNode = aFirst ? nodeC : nodeA;

    const lenFixed = distance(hingeNode, fixedAnchorNode);
    const lenMoving = distance(hingeNode, movingTipNode);
    if (lenFixed < MIN_SEGMENT_CM || lenMoving < MIN_SEGMENT_CM) continue;

    const minDiag = Math.abs(lenFixed - lenMoving);
    const maxDiag = lenFixed + lenMoving;
    if (!Number.isFinite(targetDiagCm) || targetDiagCm <= minDiag + 0.05 || targetDiagCm >= maxDiag - 0.05) {
      lastInvalidReason = `對角實測需介於 ${formatCm(minDiag)} ～ ${formatCm(maxDiag)} cm 才能構成三角形`;
      continue;
    }

    const cosRaw = (lenFixed * lenFixed + lenMoving * lenMoving - targetDiagCm * targetDiagCm) / (2 * lenFixed * lenMoving);
    const cosClamped = Math.max(-0.999999, Math.min(0.999999, cosRaw));
    const targetAngleRad = Math.acos(cosClamped);

    const angFixed = Math.atan2(fixedAnchorNode.y - hingeNode.y, fixedAnchorNode.x - hingeNode.x);
    const angMoving = Math.atan2(movingTipNode.y - hingeNode.y, movingTipNode.x - hingeNode.x);
    const curSigned = normalizeAngleRad(angMoving - angFixed);
    const curAngleRad = Math.abs(curSigned);
    const sign = curSigned >= 0 ? 1 : -1;

    const targetMovingAngle = angFixed + sign * targetAngleRad;
    const rotateDeltaRad = normalizeAngleRad(targetMovingAngle - angMoving);

    validCandidates.push({
      hingeNodeId: hingeNode.id,
      fixedAnchorNodeId: fixedAnchorNode.id,
      movingTipNodeId: movingTipNode.id,
      fixedSegmentId: fixedSeg.id,
      movingSegmentId: movingSeg.id,
      movingSegmentIdx: movingSegIdx,
      lenFixed: round1(lenFixed),
      lenMoving: round1(lenMoving),
      targetDiagCm: round1(targetDiagCm),
      curAngleDeg: round1(radToDeg(curAngleRad)),
      targetAngleDeg: round1(radToDeg(targetAngleRad)),
      deltaAngleDeg: round1(radToDeg(targetAngleRad - curAngleRad)),
      rotateDeltaRad
    });
  }

  return {
    hasTwoWallPath: true,
    validCandidates,
    reason: validCandidates.length > 0 ? '' : (lastInvalidReason || '無法構成有效三角形')
  };
}

/**
 * 依三邊定位候選結果，將移動牆及其下游連通結構繞共同轉角旋轉至目標斜角
 */
export function calibrateCornerByTriangle(project, candidate) {
  if (!candidate) return { ok: false, message: '無效的三邊定位目標' };
  const nodeMap = getNodeMap(project);
  const hingeNode = nodeMap.get(candidate.hingeNodeId);
  const fixedNode = nodeMap.get(candidate.fixedAnchorNodeId);
  const movingTipNode = nodeMap.get(candidate.movingTipNodeId);
  const movingSegIndex = project.segments.findIndex((s) => s.id === candidate.movingSegmentId);
  if (!hingeNode || !fixedNode || !movingTipNode || movingSegIndex < 0) {
    return { ok: false, message: '找不到對應牆線或轉角端點' };
  }

  // 建立排除移動牆段後的連通圖（保留跨牆橋接段，讓跨牆分支一併剛性旋轉）
  const adj = new Map();
  for (const n of project.nodes) adj.set(n.id, []);
  for (const s of project.segments) {
    if (s.id === candidate.movingSegmentId) continue;
    if (adj.has(s.startNodeId) && adj.has(s.endNodeId)) {
      adj.get(s.startNodeId).push(s.endNodeId);
      adj.get(s.endNodeId).push(s.startNodeId);
    }
  }

  const visitedFromTip = new Set([movingTipNode.id]);
  const q1 = [movingTipNode.id];
  let isClosedLoop = false;
  while (q1.length > 0) {
    const curr = q1.shift();
    for (const next of adj.get(curr) || []) {
      if (next === hingeNode.id || next === fixedNode.id) {
        isClosedLoop = true;
        continue;
      }
      if (!visitedFromTip.has(next)) {
        visitedFromTip.add(next);
        q1.push(next);
      }
    }
  }

  let shiftSet;
  if (!isClosedLoop) {
    shiftSet = visitedFromTip;
  } else {
    const anchoredUpstream = new Set([hingeNode.id, fixedNode.id]);
    for (let i = 0; i < movingSegIndex; i++) {
      anchoredUpstream.add(project.segments[i].startNodeId);
      anchoredUpstream.add(project.segments[i].endNodeId);
    }
    anchoredUpstream.delete(movingTipNode.id);

    shiftSet = new Set([movingTipNode.id]);
    const q2 = [movingTipNode.id];
    while (q2.length > 0) {
      const curr = q2.shift();
      for (const next of adj.get(curr) || []) {
        if (anchoredUpstream.has(next) || shiftSet.has(next)) continue;
        shiftSet.add(next);
        q2.push(next);
      }
    }
  }

  const cosD = Math.cos(candidate.rotateDeltaRad);
  const sinD = Math.sin(candidate.rotateDeltaRad);
  const cx = hingeNode.x;
  const cy = hingeNode.y;

  for (const nid of shiftSet) {
    const n = nodeMap.get(nid);
    if (!n) continue;
    const vx = n.x - cx;
    const vy = n.y - cy;
    n.x = cx + vx * cosD - vy * sinD;
    n.y = cy + vx * sinD + vy * cosD;
  }

  let affectedOthers = 0;
  for (const s of project.segments) {
    const mStart = shiftSet.has(s.startNodeId);
    const mEnd = shiftSet.has(s.endNodeId);
    if (!mStart && !mEnd) continue;
    const p1 = nodeMap.get(s.startNodeId);
    const p2 = nodeMap.get(s.endNodeId);
    if (!p1 || !p2) continue;
    s.angleDeg = radToDeg(Math.atan2(p2.y - p1.y, p2.x - p1.x));
    if (mStart !== mEnd && s.id !== candidate.movingSegmentId) {
      s.length = round1(distance(p1, p2));
      affectedOthers += 1;
    }
  }

  syncCheckLines(project);
  syncBeams(project);

  return {
    ok: true,
    curAngleDeg: candidate.curAngleDeg,
    targetAngleDeg: candidate.targetAngleDeg,
    movedCount: shiftSet.size,
    affectedOthers
  };
}

// ==================== 簡易家具／固定櫃幾何計算與命中檢測 ====================

export function getFurnitureCorners(item) {
  const cx = Number(item && item.x) || 0;
  const cy = Number(item && item.y) || 0;
  const hw = Math.max(1, Number(item && item.widthCm) || 60) / 2;
  const hd = Math.max(1, Number(item && item.depthCm) || 40) / 2;
  const rad = degToRad(Number(item && item.angleDeg) || 0);
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const nx = -uy;
  const ny = ux;

  const toWorld = (lx, ly) => ({
    x: cx + ux * lx + nx * ly,
    y: cy + uy * lx + ny * ly
  });

  return [
    toWorld(-hw, -hd),
    toWorld(hw, -hd),
    toWorld(hw, hd),
    toWorld(-hw, hd)
  ];
}

// 計算靠牆貼齊後的家具中心點與對齊角度（緊貼牆面不含牆厚本身）
export function computeWallAttachedFurniturePose({
  segment,
  nodeMap,
  align = 'center',
  wallSide = 'left',
  offsetCm = 0,
  widthCm,
  depthCm
}) {
  const ep = getSegmentEndpoints(segment, nodeMap);
  if (!ep) return null;
  const segLen = distance(ep.p1, ep.p2);
  if (segLen < 1e-6) return null;

  const ux = (ep.p2.x - ep.p1.x) / segLen;
  const uy = (ep.p2.y - ep.p1.y) / segLen;
  const nx = -uy;
  const ny = ux;

  const wallRange = getWallOffsetRange(segment.wall);
  const dPos = wallRange ? wallRange.dPos : 0;
  const dNeg = wallRange ? wallRange.dNeg : 0;

  const safeOff = Math.max(0, Number(offsetCm) || 0);
  const w = Math.max(5, Number(widthCm) || 60);
  const d = Math.max(5, Number(depthCm) || 40);

  let sCenter = segLen / 2;
  if (align === 'start') {
    sCenter = safeOff + w / 2;
  } else if (align === 'end') {
    sCenter = segLen - safeOff - w / 2;
  }

  const nCenter = wallSide === 'right' ? dNeg - d / 2 : dPos + d / 2;
  return {
    x: round1(ep.p1.x + ux * sCenter + nx * nCenter),
    y: round1(ep.p1.y + uy * sCenter + ny * nCenter),
    angleDeg: normalizeDeg(radToDeg(Math.atan2(uy, ux)))
  };
}

// 尋找螢幕半徑內最近的家具（點在矩形內部優先，多個重疊時優先較小或較晚建立者）
export function findNearestFurniture(worldPt, project, view, thresholdPx = 18, filterFn = null) {
  const list = (project.extensions && project.extensions.furniture) || [];
  if (list.length === 0) return null;
  const maxWorldDist = thresholdPx / view.scale;

  let best = null;
  let bestDist = maxWorldDist;
  let bestArea = Infinity;

  for (let i = list.length - 1; i >= 0; i--) {
    const f = list[i];
    if (filterFn && !filterFn(f)) continue;
    const rad = degToRad(Number(f.angleDeg) || 0);
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    const nx = -uy;
    const ny = ux;
    const dx = worldPt.x - f.x;
    const dy = worldPt.y - f.y;
    const lx = dx * ux + dy * uy;
    const ly = dx * nx + dy * ny;
    const hw = Math.max(1, Number(f.widthCm) || 60) / 2;
    const hd = Math.max(1, Number(f.depthCm) || 40) / 2;
    const ex = Math.max(0, Math.abs(lx) - hw);
    const ey = Math.max(0, Math.abs(ly) - hd);
    const dist = Math.hypot(ex, ey);
    const area = hw * hd * 4;

    if (dist <= bestDist) {
      if (dist === 0 && bestDist === 0) {
        if (area < bestArea) {
          best = f;
          bestArea = area;
        }
      } else if (dist < bestDist || best === null) {
        best = f;
        bestDist = dist;
        bestArea = area;
      }
    }
  }

  return best ? { furniture: best, dist: bestDist } : null;
}

// 尋找點擊的現場錄音圖釘
export function findNearestVoicePin(worldPt, project, view, thresholdPx = 22) {
  const list = (project.extensions && project.extensions.voiceNotes) || [];
  const maxWorldDist = thresholdPx / view.scale;
  let best = null;
  let bestDist = maxWorldDist;
  for (let i = list.length - 1; i >= 0; i--) {
    const vn = list[i];
    if (!vn || !vn.pin || !Number.isFinite(vn.pin.x) || !Number.isFinite(vn.pin.y)) continue;
    const d = distance(worldPt, vn.pin);
    if (d <= bestDist) {
      bestDist = d;
      best = vn;
    }
  }
  return best ? { voiceNote: best, dist: bestDist } : null;
}

// 尋找點擊的門窗開口（含單開門門扇線與門窗框線段）
export function findNearestOpening(worldPt, project, view, thresholdPx = 20) {
  const maxWorldDist = thresholdPx / view.scale;
  const openings = computeOpeningGeometries(project);
  let best = null;
  let bestDist = maxWorldDist;

  for (const og of openings) {
    let minD = projectPointToSegment(worldPt, og.mid1, og.mid2).dist;
    for (const [la, lb] of og.lines || []) {
      const ld = projectPointToSegment(worldPt, la, lb).dist;
      if (ld < minD) minD = ld;
    }
    if (og.arc) {
      // 門扇開合扇區內若落在 90° 弧形半徑範圍也可輕鬆點中
      const dx = worldPt.x - og.arc.cx;
      const dy = worldPt.y - og.arc.cy;
      const r = Math.hypot(dx, dy);
      if (r <= og.arc.radius + maxWorldDist * 0.4) {
        const ang = radToDeg(Math.atan2(dy, dx));
        const span = normalizeDeg(og.arc.endDeg - og.arc.startDeg);
        const rel = normalizeDeg(ang - og.arc.startDeg);
        if (rel <= span + 6) {
          minD = Math.min(minD, Math.abs(r - og.arc.radius * 0.65) * 0.5);
        }
      }
    }
    if (minD <= bestDist) {
      bestDist = minD;
      best = { segment: og.segment, opening: og.opening, geom: og, dist: minD };
    }
  }
  return best;
}

// 計算選取牆線中段兩側的可點擊「左 / 右偏心方向手柄」世界座標
export function getWallSideHandlePositions(segment, nodeMap, view) {
  if (!segment || segment.isBridge) return null;
  const ep = getSegmentEndpoints(segment, nodeMap);
  if (!ep) return null;
  const len = distance(ep.p1, ep.p2);
  if (len < 1e-6) return null;

  const ux = (ep.p2.x - ep.p1.x) / len;
  const uy = (ep.p2.y - ep.p1.y) / len;
  const nx = -uy;
  const ny = ux;
  const mid = { x: (ep.p1.x + ep.p2.x) / 2, y: (ep.p1.y + ep.p2.y) / 2 };

  const range = getWallOffsetRange(segment.wall);
  const dPos = range ? range.dPos : 0;
  const dNeg = range ? range.dNeg : 0;
  const padWorld = 24 / Math.max(0.05, view.scale);

  return {
    mid,
    u: { x: ux, y: uy },
    n: { x: nx, y: ny },
    leftPos: { x: mid.x + nx * (dPos + padWorld), y: mid.y + ny * (dPos + padWorld) },
    rightPos: { x: mid.x + nx * (dNeg - padWorld), y: mid.y + ny * (dNeg - padWorld) }
  };
}

// 檢查點擊是否命中選取牆線兩側的「偏心方向手柄」（回傳 'left' | 'right' | null）
export function findHitWallSideHandle(worldPt, project, segmentId, view, radiusPx = 22) {
  if (!segmentId || !project) return null;
  const seg = project.segments.find((s) => s.id === segmentId);
  if (!seg) return null;
  const handles = getWallSideHandlePositions(seg, getNodeMap(project), view);
  if (!handles) return null;
  const maxD = radiusPx / view.scale;
  const dL = distance(worldPt, handles.leftPos);
  const dR = distance(worldPt, handles.rightPos);
  if (dL <= maxD && dL <= dR) return 'left';
  if (dR <= maxD) return 'right';
  return null;
}

// ==================== 獨立柱 (S-COL)、自動磁吸貼附與距牆淨距定位 ====================

export function getColumnCorners(col) {
  return getFurnitureCorners({
    x: col.x,
    y: col.y,
    widthCm: col.widthCm || 50,
    depthCm: col.depthCm || 50,
    angleDeg: col.angleDeg || 0
  });
}

export function findNearestColumn(worldPt, project, view, thresholdPx = 18) {
  const list = (project.extensions && project.extensions.columns) || [];
  if (list.length === 0) return null;
  const maxWorldDist = thresholdPx / view.scale;
  let best = null;
  let bestDist = maxWorldDist;

  for (let i = list.length - 1; i >= 0; i--) {
    const col = list[i];
    let dist;
    if (col.shape === 'circle') {
      const r = Math.max(2, (Number(col.diameterCm) || 50) / 2);
      dist = Math.max(0, distance(worldPt, col) - r);
    } else {
      const rad = degToRad(Number(col.angleDeg) || 0);
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const nx = -uy;
      const ny = ux;
      const dx = worldPt.x - col.x;
      const dy = worldPt.y - col.y;
      const lx = dx * ux + dy * uy;
      const ly = dx * nx + dy * ny;
      const hw = Math.max(2, Number(col.widthCm) || 50) / 2;
      const hd = Math.max(2, Number(col.depthCm) || 50) / 2;
      dist = Math.hypot(Math.max(0, Math.abs(lx) - hw), Math.max(0, Math.abs(ly) - hd));
    }
    if (dist <= bestDist) {
      bestDist = dist;
      best = col;
    }
  }
  return best ? { column: best, dist: bestDist } : null;
}

// 計算家具或獨立柱在指定單位方向向量上的外緣投影半徑
export function getObjectRadiusAlongDir(item, isColumn, dirX, dirY) {
  if (isColumn && item.shape === 'circle') {
    return Math.max(2, (Number(item.diameterCm) || 50) / 2);
  }
  const rad = degToRad(Number(item.angleDeg) || 0);
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const nx = -uy;
  const ny = ux;
  const hw = Math.max(2, Number(item.widthCm) || 50) / 2;
  const hd = Math.max(2, Number(item.depthCm) || 50) / 2;
  return Math.abs(dirX * ux + dirY * uy) * hw + Math.abs(dirX * nx + dirY * ny) * hd;
}

// 量測物件外緣到指定牆段（扣除牆厚後之表面）的垂直淨距與幾何資訊
export function measureObjectToWall({ item, isColumn, segment, nodeMap }) {
  if (!item || !segment || segment.isBridge) return null;
  const ep = getSegmentEndpoints(segment, nodeMap);
  if (!ep) return null;
  const len = distance(ep.p1, ep.p2);
  if (len < 1e-6) return null;

  const ux = (ep.p2.x - ep.p1.x) / len;
  const uy = (ep.p2.y - ep.p1.y) / len;
  const nx = -uy;
  const ny = ux;

  const range = getWallOffsetRange(segment.wall);
  const dPos = range ? range.dPos : 0;
  const dNeg = range ? range.dNeg : 0;
  const midOff = (dPos + dNeg) / 2;

  const dx = item.x - ep.p1.x;
  const dy = item.y - ep.p1.y;
  const sAlong = dx * ux + dy * uy;
  const signedN = dx * nx + dy * ny;

  const onLeftSide = signedN >= midOff;
  const wallFaceOff = onLeftSide ? dPos : dNeg;
  const inwardNormal = onLeftSide ? { x: nx, y: ny } : { x: -nx, y: -ny };
  const faceSignedDist = onLeftSide ? signedN - dPos : dNeg - signedN;

  const objRadius = getObjectRadiusAlongDir(item, isColumn, inwardNormal.x, inwardNormal.y);
  const netDistCm = round1(faceSignedDist - objRadius);

  const sClamped = Math.max(0, Math.min(len, sAlong));
  const wallFaceAnchor = {
    x: ep.p1.x + ux * sAlong + nx * wallFaceOff,
    y: ep.p1.y + uy * sAlong + ny * wallFaceOff
  };
  const wallFacePt = {
    x: ep.p1.x + ux * sClamped + nx * wallFaceOff,
    y: ep.p1.y + uy * sClamped + ny * wallFaceOff
  };
  const objEdgePt = {
    x: wallFacePt.x + inwardNormal.x * (faceSignedDist - objRadius),
    y: wallFacePt.y + inwardNormal.y * (faceSignedDist - objRadius)
  };

  return {
    segmentId: segment.id,
    segment,
    u: { x: ux, y: uy },
    inwardNormal,
    wallFaceAnchor,
    wallFacePt,
    objEdgePt,
    objRadius,
    netDistCm,
    sAlong,
    segLen: len,
    withinSpan: sAlong >= -objRadius - 30 && sAlong <= len + objRadius + 30
  };
}

// 尋找物件附近最合適的 1~2 面不平行參考牆（優先涵蓋投影範圍內之最近水平/垂直牆面）
export function findNearestReferenceWallsForObject({ item, isColumn, project }) {
  const nodeMap = getNodeMap(project);
  const all = [];
  for (const seg of project.segments || []) {
    const m = measureObjectToWall({ item, isColumn, segment: seg, nodeMap });
    if (!m) continue;
    all.push(m);
  }
  if (all.length === 0) return [];

  // 優先挑選投影落在牆段範圍內且距牆較近者
  all.sort((a, b) => {
    if (a.withinSpan !== b.withinSpan) return a.withinSpan ? -1 : 1;
    return Math.abs(a.netDistCm) - Math.abs(b.netDistCm);
  });

  const primary = all[0];
  let secondary = null;
  for (let i = 1; i < all.length; i++) {
    const cand = all[i];
    const parallelDot = Math.abs(cand.u.x * primary.u.x + cand.u.y * primary.u.y);
    if (parallelDot < 0.85) {
      secondary = cand;
      break;
    }
  }
  if (!secondary && all.length > 1) {
    secondary = all[1];
  }

  return secondary ? [primary, secondary] : [primary];
}

// 依指定的牆面淨距數值（單牆或兩面交叉牆）計算物件中心精準世界座標
export function computeObjectPosFromWallDistances({ item, isColumn, project, refA, distA, refB = null, distB = null }) {
  const nodeMap = getNodeMap(project);
  const segA = refA ? (refA.segment || refA) : null;
  const segB = refB ? (refB.segment || refB) : null;
  const mA = segA ? measureObjectToWall({ item, isColumn, segment: segA, nodeMap }) : null;
  const mB = segB ? measureObjectToWall({ item, isColumn, segment: segB, nodeMap }) : null;
  if (!mA) return null;

  const targetCenterDistA = Number(distA) + mA.objRadius;
  const ptOnLineA = {
    x: mA.wallFaceAnchor.x + mA.inwardNormal.x * targetCenterDistA,
    y: mA.wallFaceAnchor.y + mA.inwardNormal.y * targetCenterDistA
  };

  if (mB && Number.isFinite(distB)) {
    const parallelDot = Math.abs(mA.u.x * mB.u.x + mA.u.y * mB.u.y);
    if (parallelDot < 0.96) {
      const targetCenterDistB = Number(distB) + mB.objRadius;
      const ptOnLineB = {
        x: mB.wallFaceAnchor.x + mB.inwardNormal.x * targetCenterDistB,
        y: mB.wallFaceAnchor.y + mB.inwardNormal.y * targetCenterDistB
      };
      const hit = intersectLines(ptOnLineA, mA.u, ptOnLineB, mB.u);
      if (hit) {
        return { x: round1(hit.x), y: round1(hit.y) };
      }
    }
  }

  // 單牆或平行牆情況：沿參考牆法線方向精準推至目標淨距
  const curCenterDistA = mA.netDistCm + mA.objRadius;
  const delta = targetCenterDistA - curCenterDistA;
  return {
    x: round1(item.x + mA.inwardNormal.x * delta),
    y: round1(item.y + mA.inwardNormal.y * delta)
  };
}

// 拖曳家具或獨立柱時的自動磁吸貼附（支援貼齊牆面內側，並可同時吸附交會兩牆或鄰近家具對齊）
export function snapObjectToWallsAndNeighbors({
  item,
  isColumn,
  project,
  view,
  thresholdPx = 12,
  maxWorldCm = 8
}) {
  const tol = Math.min(maxWorldCm, thresholdPx / Math.max(0.05, view.scale));
  const nodeMap = getNodeMap(project);
  let x = item.x;
  let y = item.y;
  const guides = [];

  const wallCands = [];
  for (const seg of project.segments || []) {
    const m = measureObjectToWall({ item: { ...item, x, y }, isColumn, segment: seg, nodeMap });
    if (!m || !m.withinSpan) continue;
    if (Math.abs(m.netDistCm) <= tol) {
      wallCands.push(m);
    }
  }

  wallCands.sort((a, b) => Math.abs(a.netDistCm) - Math.abs(b.netDistCm));
  const snappedDirs = [];

  for (const cand of wallCands) {
    if (snappedDirs.length >= 2) break;
    const dupDir = snappedDirs.some(
      (d) => Math.abs(d.x * cand.inwardNormal.x + d.y * cand.inwardNormal.y) > 0.7
    );
    if (dupDir) continue;

    // 重新量測即時位移後的淨距並貼齊至 0.0
    const mNow = measureObjectToWall({ item: { ...item, x, y }, isColumn, segment: cand.segment, nodeMap });
    if (!mNow || Math.abs(mNow.netDistCm) > tol) continue;

    const shift = -mNow.netDistCm;
    x += mNow.inwardNormal.x * shift;
    y += mNow.inwardNormal.y * shift;
    snappedDirs.push(mNow.inwardNormal);

    const ep = getSegmentEndpoints(cand.segment, nodeMap);
    if (ep) {
      guides.push({ p1: ep.p1, p2: ep.p2, label: '貼齊牆面' });
    }
  }

  // 若仍有未吸附軸向，嘗試與其他可見家具中心或邊緣對齊（限 0°/90° 正交投影）
  if (snappedDirs.length < 2 && !isColumn) {
    const rad = degToRad(Number(item.angleDeg) || 0);
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    const nx = -uy;
    const ny = ux;
    const hw = Math.max(2, Number(item.widthCm) || 50) / 2;
    const hd = Math.max(2, Number(item.depthCm) || 40) / 2;
    const itemHalfX = Math.abs(ux) * hw + Math.abs(nx) * hd;
    const itemHalfY = Math.abs(uy) * hw + Math.abs(ny) * hd;

    let snappedX = snappedDirs.some((d) => Math.abs(d.x) > 0.7);
    let snappedY = snappedDirs.some((d) => Math.abs(d.y) > 0.7);

    for (const other of (project.extensions && project.extensions.furniture) || []) {
      if (other.id === item.id) continue;
      const oRad = degToRad(Number(other.angleDeg) || 0);
      const oHw = Math.max(2, Number(other.widthCm) || 50) / 2;
      const oHd = Math.max(2, Number(other.depthCm) || 40) / 2;
      const oHalfX = Math.abs(Math.cos(oRad)) * oHw + Math.abs(Math.sin(oRad)) * oHd;
      const oHalfY = Math.abs(Math.sin(oRad)) * oHw + Math.abs(Math.cos(oRad)) * oHd;

      if (!snappedX) {
        const edgePairsX = [
          [x + itemHalfX, other.x - oHalfX],
          [x - itemHalfX, other.x + oHalfX],
          [x - itemHalfX, other.x - oHalfX],
          [x + itemHalfX, other.x + oHalfX]
        ];
        for (const [myE, othE] of edgePairsX) {
          if (Math.abs(othE - myE) <= tol) {
            x += othE - myE;
            snappedX = true;
            guides.push({ p1: { x: othE, y: Math.min(y, other.y) - 40 }, p2: { x: othE, y: Math.max(y, other.y) + 40 }, label: '對齊家具' });
            break;
          }
        }
      }
      if (!snappedY) {
        const edgePairsY = [
          [y + itemHalfY, other.y - oHalfY],
          [y - itemHalfY, other.y + oHalfY],
          [y - itemHalfY, other.y - oHalfY],
          [y + itemHalfY, other.y + oHalfY]
        ];
        for (const [myE, othE] of edgePairsY) {
          if (Math.abs(othE - myE) <= tol) {
            y += othE - myE;
            snappedY = true;
            guides.push({ p1: { x: Math.min(x, other.x) - 40, y: othE }, p2: { x: Math.max(x, other.x) + 40, y: othE }, label: '對齊家具' });
            break;
          }
        }
      }
      if (snappedX && snappedY) break;
    }
  }

  return { x: round1(x), y: round1(y), guides };
}

// 判斷十字檢核線是否允許平行平移（任一端點綁定牆角節點之對角線維持鎖定，避免誤拖跑掉對角檢核）
export function canShiftCheckLine(checkLine) {
  if (!checkLine || !checkLine.start || !checkLine.end) return false;
  return checkLine.start.type !== 'node' && checkLine.end.type !== 'node';
}

// 沿垂直於十字檢核線的方向平行滑動（水平線上下平移、垂直線左右平移），兩端點維持緊貼各自牆段且絕不歪斜
export function computeShiftedCheckLineAnchors({ checkLine, project, deltaWorld }) {
  if (!canShiftCheckLine(checkLine)) return null;
  const nodeMap = getNodeMap(project);
  const ev = evaluateCheckLine(checkLine, project, nodeMap);
  const p1 = ev && ev.p1;
  const p2 = ev && ev.p2;
  if (!p1 || !p2) return null;

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return null;

  // 垂直於線段的單位法向量（水平線 -> 純 Y 方向，垂直線 -> 純 X 方向）
  const nx = -dy / len;
  const ny = dx / len;
  const rawShift = (Number(deltaWorld.x) || 0) * nx + (Number(deltaWorld.y) || 0) * ny;

  // 計算每個綁牆端點在 t ∈ [0.01, 0.99] 範圍內允許的合法 shift 區間，取交集保證兩端不超牆且保持嚴格平行
  let allowedMin = -Infinity;
  let allowedMax = Infinity;
  const segCache = new Map();

  for (const key of ['start', 'end']) {
    const anchor = checkLine[key];
    if (anchor.type !== 'segment' || !anchor.segmentId) continue;
    const seg = (project.segments || []).find((s) => s.id === anchor.segmentId);
    const ep = seg ? getSegmentEndpoints(seg, nodeMap) : null;
    if (!ep) continue;

    const wx = ep.p2.x - ep.p1.x;
    const wy = ep.p2.y - ep.p1.y;
    const wn = wx * nx + wy * ny;
    if (Math.abs(wn) < 1e-4) {
      // 該牆段幾乎與檢核線平行，無法沿法向滑動
      return null;
    }
    const t0 = Number.isFinite(anchor.t) ? anchor.t : 0.5;
    const s1 = (0.01 - t0) * wn;
    const s2 = (0.99 - t0) * wn;
    allowedMin = Math.max(allowedMin, Math.min(s1, s2));
    allowedMax = Math.min(allowedMax, Math.max(s1, s2));
    segCache.set(key, { ep, wx, wy, wn, t0 });
  }

  if (allowedMin > allowedMax) return null;
  const clampedShift = Math.max(allowedMin, Math.min(allowedMax, rawShift));

  const buildNextAnchor = (key, origPt) => {
    const anchor = checkLine[key];
    if (anchor.type === 'segment' && segCache.has(key)) {
      const { ep, wx, wy, wn, t0 } = segCache.get(key);
      const nextT = Math.max(0.01, Math.min(0.99, t0 + clampedShift / wn));
      return {
        ...anchor,
        t: nextT,
        x: round1(ep.p1.x + wx * nextT),
        y: round1(ep.p1.y + wy * nextT)
      };
    }
    return {
      ...anchor,
      x: round1(origPt.x + nx * clampedShift),
      y: round1(origPt.y + ny * clampedShift)
    };
  };

  return {
    start: buildNextAnchor('start', p1),
    end: buildNextAnchor('end', p2),
    shiftCm: round1(clampedShift)
  };
}

/**
 * 計算單面牆上指定門窗不與其他門窗重疊的所有合法起始偏移區間 [minOffset, maxOffset]
 */
export function getOpeningValidIntervals(segment, openingId, widthCm) {
  const segLen = Number(segment && segment.length) || 0;
  const w = Math.max(0, Number(widthCm) || 0);
  const maxAllowed = segLen - w;
  if (maxAllowed < -0.05) return [];

  const others = (Array.isArray(segment && segment.openings) ? segment.openings : [])
    .filter((o) => o && o.id !== openingId)
    .map((o) => {
      const a = Math.max(0, Number(o.offsetFromStartCm) || 0);
      const b = Math.min(segLen, a + (Number(o.widthCm) || 0));
      return [a, b];
    })
    .filter(([a, b]) => b - a > 0.1)
    .sort((x, y) => x[0] - y[0]);

  const intervals = [];
  let cursor = 0;
  for (const [oa, ob] of others) {
    const endBound = Math.min(maxAllowed, oa - w);
    if (endBound >= cursor - 0.05) {
      intervals.push([round1(cursor), round1(Math.max(cursor, endBound))]);
    }
    cursor = Math.max(cursor, ob);
  }
  if (maxAllowed >= cursor - 0.05) {
    intervals.push([round1(cursor), round1(Math.max(cursor, maxAllowed))]);
  }
  return intervals;
}

/**
 * 沿牆拖曳門窗時，自動擋住不與其他門窗重疊（拖過隔壁門窗中心時可跳越至另一側空檔），並於邊緣微幅磁吸
 */
export function resolveNonOverlappingOpeningOffset(segment, openingId, widthCm, desiredOffset, { snapCm = 1.5 } = {}) {
  const intervals = getOpeningValidIntervals(segment, openingId, widthCm);
  if (intervals.length === 0) return null;

  let bestInterval = intervals[0];
  let bestDist = Infinity;
  for (const iv of intervals) {
    const dist = desiredOffset < iv[0] ? iv[0] - desiredOffset : desiredOffset > iv[1] ? desiredOffset - iv[1] : 0;
    if (dist < bestDist) {
      bestDist = dist;
      bestInterval = iv;
    }
  }

  let next = Math.max(bestInterval[0], Math.min(bestInterval[1], desiredOffset));
  if (snapCm > 0) {
    if (Math.abs(next - bestInterval[0]) <= snapCm) next = bestInterval[0];
    else if (Math.abs(next - bestInterval[1]) <= snapCm) next = bestInterval[1];
  }
  return {
    offset: round1(next),
    interval: bestInterval,
    intervals
  };
}

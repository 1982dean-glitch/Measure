// 專案狀態管理、本機自動存檔與 Undo / Redo 歷史紀錄
import {
  round1,
  degToRad,
  radToDeg,
  distance,
  getNodeMap,
  resizeSegmentInProject,
  splitSegmentInProject,
  mergeCollinearWallsInProject,
  findTriangulationCandidates,
  calibrateCornerByTriangle,
  detectWallCrossing,
  syncWallBridgesInProject,
  syncCheckLines,
  syncBeams
} from './geometry.js';
import { deleteAudioBlob, deleteAudioBlobs } from './audioStore.js';

const STORAGE_KEY = 'measure_pwa_store_v1';
const MAX_HISTORY = 60;

let uidCounter = 0;
function makeId(prefix) {
  uidCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${uidCounter.toString(36)}`;
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function createEmptyProject(name = '新丈量空間') {
  const now = new Date().toISOString();
  return {
    schemaVersion: '1.0.0',
    id: makeId('proj'),
    name,
    createdAt: now,
    updatedAt: now,
    settings: {
      unit: 'cm',
      displayPrecision: 1,
      angleSnapDeg: 45,
      cumulativeDimension: false,
      minSegmentLengthCm: 1.0,
      maxCanvasRangeCm: 4000.0,
      defaultWall: {
        thicknessCm: 12.0,
        offsetSide: 'right'
      }
    },
    nodes: [],
    segments: [],
    checkLines: [],
    extensions: {
      ceilingBase: {
        mode: 'sh',
        heightCm: null,
        slabHeightCm: null,
        floorLevelCm: 0
      },
      furniture: [],
      ceilings: [],
      beams: [],
      columns: [],
      refLines: [],
      voiceNotes: []
    }
  };
}

export function createSampleProject() {
  const now = new Date().toISOString();
  return {
    schemaVersion: '1.0.0',
    id: makeId('proj'),
    name: '範例 - 帶 45° 斜角客廳',
    createdAt: now,
    updatedAt: now,
    settings: {
      unit: 'cm',
      displayPrecision: 1,
      angleSnapDeg: 45,
      cumulativeDimension: false,
      minSegmentLengthCm: 1.0,
      maxCanvasRangeCm: 4000.0,
      defaultWall: {
        thicknessCm: 12.0,
        offsetSide: 'right'
      }
    },
    nodes: [
      { id: 'n1', x: 0.0, y: 0.0 },
      { id: 'n2', x: 420.5, y: 0.0 },
      { id: 'n3', x: 420.5, y: 280.0 },
      { id: 'n4', x: 349.78932188134524, y: 350.71067811865476 },
      { id: 'n5', x: 0.0, y: 350.71067811865476 }
    ],
    segments: [
      {
        id: 's1',
        startNodeId: 'n1',
        endNodeId: 'n2',
        length: 420.5,
        angleDeg: 0,
        layer: 'A-WALL-MEAS',
        note: '電視主牆',
        wall: { thicknessCm: 15.0, offsetSide: 'right' },
        openings: []
      },
      {
        id: 's2',
        startNodeId: 'n2',
        endNodeId: 'n3',
        length: 280.0,
        angleDeg: 90,
        layer: 'A-WALL-MEAS',
        note: '落地窗側牆',
        wall: { thicknessCm: 15.0, offsetSide: 'right' },
        openings: [
          {
            id: 'op-sample-win',
            kind: 'window',
            offsetFromStartCm: 50.0,
            widthCm: 180.0,
            heightCm: 140.0,
            sillHeightCm: 80.0
          }
        ]
      },
      {
        id: 's3',
        startNodeId: 'n3',
        endNodeId: 'n4',
        length: 100.0,
        angleDeg: 135,
        layer: 'A-WALL-MEAS',
        note: '45度斜切角',
        wall: { thicknessCm: 15.0, offsetSide: 'right' },
        openings: []
      },
      {
        id: 's4',
        startNodeId: 'n4',
        endNodeId: 'n5',
        length: 349.8,
        angleDeg: 180,
        layer: 'A-WALL-MEAS',
        note: '沙發背牆',
        wall: { thicknessCm: 12.0, offsetSide: 'right' },
        openings: []
      },
      {
        id: 's5',
        startNodeId: 'n5',
        endNodeId: 'n1',
        length: 350.7,
        angleDeg: 270,
        layer: 'A-WALL-MEAS',
        note: '玄關側牆',
        wall: { thicknessCm: 15.0, offsetSide: 'right' },
        openings: [
          {
            id: 'op-sample-door',
            kind: 'door',
            offsetFromStartCm: 210.0,
            widthCm: 90.0,
            heightCm: 210.0,
            swingSide: 'left',
            hingeSide: 'end'
          }
        ]
      }
    ],
    checkLines: [
      {
        id: 'c1',
        label: '對角-1',
        start: { type: 'node', nodeId: 'n1', segmentId: null, t: null, x: 0.0, y: 0.0 },
        end: { type: 'node', nodeId: 'n3', segmentId: null, t: null, x: 420.5, y: 280.0 },
        measuredLength: 505.5,
        layer: 'A-CHECK',
        note: '玄關角至窗角對角檢核'
      },
      {
        id: 'c2',
        label: '十字-1',
        start: { type: 'segment', nodeId: null, segmentId: 's1', t: 0.5, x: 210.25, y: 0.0 },
        end: { type: 'segment', nodeId: null, segmentId: 's4', t: 0.4, x: 209.87359312880715, y: 350.71067811865476 },
        measuredLength: 350.8,
        layer: 'A-CHECK',
        note: '南北向中段十字淨距'
      }
    ],
    extensions: {
      ceilingBase: {
        mode: 'sh',
        heightCm: 315.0,
        slabHeightCm: null,
        floorLevelCm: 0
      },
      furniture: [],
      ceilings: [
        {
          id: 'clg-sample-1',
          kind: 'ch',
          x: 0.0,
          y: 290.71067811865476,
          widthCm: 349.8,
          depthCm: 60.0,
          heightCm: 255.0,
          label: '冷氣包管',
          layer: 'A-CLNG'
        }
      ],
      beams: [
        {
          id: 'bm-sample-1',
          start: { type: 'segment', nodeId: null, segmentId: 's1', t: 0.35, x: 147.175, y: 0.0 },
          end: { type: 'segment', nodeId: null, segmentId: 's4', t: 0.58, x: 146.911706695179, y: 350.71067811865476 },
          bottomHeightCm: 255.0,
          widthCm: 0,
          offsetSide: 'center',
          label: 'B1',
          note: '外露大梁',
          layer: 'S-BEAM'
        }
      ],
      columns: [],
      voiceNotes: []
    }
  };
}

export class MeasureStore {
  constructor() {
    this.projects = [];
    this.activeProjectId = null;
    this.activeNodeId = null; // 下一條線預設自動接續的端點
    this.selectedSegmentId = null;
    this.selectedCheckLineId = null;
    this.selectedBeamId = null;
    this.selectedCeilingZoneId = null;
    this.selectedFurnitureId = null;
    this.selectedColumnId = null;
    this.selectedRefLineId = null;
    this.selectedVoiceNoteId = null;
    this.selectedOpening = null;
    this.history = [];
    this.future = [];
    this.listeners = new Set();

    this.loadFromStorage();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    for (const fn of this.listeners) fn(this);
  }

  get project() {
    return this.projects.find((p) => p.id === this.activeProjectId) || this.projects[0];
  }

  get canUndo() {
    return this.history.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }

  loadFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
          this.projects = parsed.projects.map((p) => this.normalizeProject(p));
          this.activeProjectId = parsed.activeProjectId || this.projects[0].id;
          this.restoreActiveNode();
          return;
        }
      }
    } catch (err) {
      console.warn('讀取本機儲存失敗，改為建立預設空間', err);
    }

    const first = createEmptyProject('客廳丈量');
    this.projects = [first];
    this.activeProjectId = first.id;
    this.activeNodeId = null;
    this.saveToStorage();
  }

  normalizeProject(p) {
    const base = createEmptyProject(p.name || '未命名空間');
    const mergedSettings = {
      ...base.settings,
      ...(p.settings || {}),
      defaultWall: {
        ...base.settings.defaultWall,
        ...((p.settings && p.settings.defaultWall) || {})
      }
    };
    const baseExt = base.extensions;
    const rawExt = p.extensions || {};
    return {
      ...base,
      ...p,
      settings: mergedSettings,
      nodes: Array.isArray(p.nodes) ? p.nodes : [],
      segments: Array.isArray(p.segments) ? p.segments : [],
      checkLines: Array.isArray(p.checkLines) ? p.checkLines : [],
      extensions: {
        ...baseExt,
        ...rawExt,
        ceilingBase: {
          ...baseExt.ceilingBase,
          ...(rawExt.ceilingBase || {})
        },
        furniture: Array.isArray(rawExt.furniture) ? rawExt.furniture : [],
        ceilings: Array.isArray(rawExt.ceilings) ? rawExt.ceilings : [],
        beams: Array.isArray(rawExt.beams) ? rawExt.beams : [],
        columns: Array.isArray(rawExt.columns) ? rawExt.columns : [],
        refLines: Array.isArray(rawExt.refLines) ? rawExt.refLines : [],
        voiceNotes: Array.isArray(rawExt.voiceNotes) ? rawExt.voiceNotes : []
      }
    };
  }

  saveToStorage() {
    try {
      const p = this.project;
      if (p) p.updatedAt = new Date().toISOString();
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          activeProjectId: this.activeProjectId,
          projects: this.projects
        })
      );
    } catch (err) {
      console.warn('無法寫入 localStorage', err);
    }
  }

  restoreActiveNode() {
    const p = this.project;
    if (!p || p.segments.length === 0) {
      this.activeNodeId = null;
      return;
    }
    this.activeNodeId = p.segments[p.segments.length - 1].endNodeId;
  }

  pushHistory() {
    const snap = {
      project: deepClone(this.project),
      activeNodeId: this.activeNodeId
    };
    this.history.push(snap);
    if (this.history.length > MAX_HISTORY) this.history.shift();
    this.future = [];
  }

  undo() {
    if (!this.canUndo) return false;
    const currentSnap = {
      project: deepClone(this.project),
      activeNodeId: this.activeNodeId
    };
    this.future.push(currentSnap);
    const prev = this.history.pop();
    const idx = this.projects.findIndex((p) => p.id === this.activeProjectId);
    if (idx >= 0) this.projects[idx] = prev.project;
    this.activeNodeId = prev.activeNodeId;
    this.selectedSegmentId = null;
    this.selectedCheckLineId = null;
    this.selectedBeamId = null;
    this.selectedCeilingZoneId = null;
    this.selectedFurnitureId = null;
    this.selectedColumnId = null;
    this.selectedRefLineId = null;
    this.selectedVoiceNoteId = null;
    this.selectedOpening = null;
    this.saveToStorage();
    this.notify();
    return true;
  }

  redo() {
    if (!this.canRedo) return false;
    const currentSnap = {
      project: deepClone(this.project),
      activeNodeId: this.activeNodeId
    };
    this.history.push(currentSnap);
    const next = this.future.pop();
    const idx = this.projects.findIndex((p) => p.id === this.activeProjectId);
    if (idx >= 0) this.projects[idx] = next.project;
    this.activeNodeId = next.activeNodeId;
    this.selectedSegmentId = null;
    this.selectedCheckLineId = null;
    this.selectedBeamId = null;
    this.selectedCeilingZoneId = null;
    this.selectedFurnitureId = null;
    this.selectedColumnId = null;
    this.selectedRefLineId = null;
    this.selectedVoiceNoteId = null;
    this.selectedOpening = null;
    this.saveToStorage();
    this.notify();
    return true;
  }

  setAngleSnap(deg) {
    this.project.settings.angleSnapDeg = deg;
    this.saveToStorage();
    this.notify();
  }

  setDefaultWall({ thicknessCm, offsetSide }) {
    const cur = this.project.settings.defaultWall || { thicknessCm: 12.0, offsetSide: 'right' };
    const nextThickness = Number.isFinite(thicknessCm) ? Math.max(0, round1(thicknessCm)) : cur.thicknessCm;
    const nextSide = offsetSide || cur.offsetSide || 'right';
    this.project.settings.defaultWall = {
      thicknessCm: nextThickness,
      offsetSide: nextSide
    };
    this.saveToStorage();
    this.notify();
  }

  applyWallToAll({ thicknessCm, offsetSide }) {
    this.pushHistory();
    const t = Number.isFinite(thicknessCm) ? Math.max(0, round1(thicknessCm)) : 0;
    const side = offsetSide || 'right';
    this.project.settings.defaultWall = { thicknessCm: t, offsetSide: side };
    for (const seg of this.project.segments) {
      if (seg.isBridge) continue;
      seg.wall = t > 0 ? { thicknessCm: t, offsetSide: side } : null;
    }
    syncWallBridgesInProject(this.project);
    this.saveToStorage();
    this.notify();
  }

  setActiveNode(nodeId) {
    this.activeNodeId = nodeId;
    this.notify();
  }

  // 新增一條由尺寸驅動的牆線段（支援 crossWallShiftCm 從對側牆面起算，保留無形拓撲橋接）
  addSegment({ startNodeId, startPoint, angleDeg, lengthCm, snapEndNodeId = null, crossWallShiftCm = 0, note = '', isLowWall = false, wallHeightCm = null }) {
    this.pushHistory();
    const p = this.project;
    const nodeMap = getNodeMap(p);

    let sNode = startNodeId ? nodeMap.get(startNodeId) : null;
    if (!sNode) {
      sNode = { id: makeId('n'), x: startPoint.x, y: startPoint.y };
      p.nodes.push(sNode);
    }

    const rad = degToRad(angleDeg);

    // 若使用者選擇「從對側牆面起算」，先跨越主牆厚度建立輔助橋接段至對側表面
    if (crossWallShiftCm > 0.1) {
      const hostInfo = detectWallCrossing(p, sNode.id, angleDeg);
      const faceNode = {
        id: makeId('n'),
        x: sNode.x + Math.cos(rad) * crossWallShiftCm,
        y: sNode.y + Math.sin(rad) * crossWallShiftCm
      };
      p.nodes.push(faceNode);
      p.segments.push({
        id: makeId('s'),
        startNodeId: sNode.id,
        endNodeId: faceNode.id,
        length: round1(crossWallShiftCm),
        angleDeg: radToDeg(rad),
        layer: 'A-WALL-MEAS',
        isBridge: true,
        hostSegmentId: hostInfo ? hostInfo.hostSegmentId : null,
        note: '跨牆連結',
        wall: null,
        openings: []
      });
      sNode = faceNode;
    }

    const calcEndX = sNode.x + Math.cos(rad) * lengthCm;
    const calcEndY = sNode.y + Math.sin(rad) * lengthCm;

    let eNode = null;
    let closureGapCm = null;

    if (snapEndNodeId && snapEndNodeId !== sNode.id) {
      const targetNode = nodeMap.get(snapEndNodeId);
      if (targetNode) {
        closureGapCm = round1(distance({ x: calcEndX, y: calcEndY }, targetNode));
        // 若目標閉合誤差小於等於 1.5 cm，直接共點閉合；否則仍建獨立新端點並提示誤差，避免悄悄拉歪實測值
        if (closureGapCm <= 1.5) {
          eNode = targetNode;
        }
      }
    }

    if (!eNode) {
      eNode = { id: makeId('n'), x: calcEndX, y: calcEndY };
      p.nodes.push(eNode);
    }

    const actualAngle = radToDeg(Math.atan2(eNode.y - sNode.y, eNode.x - sNode.x));
    const dw = p.settings.defaultWall;
    const defaultWallObj =
      dw && Number.isFinite(dw.thicknessCm) && dw.thicknessCm > 0
        ? { thicknessCm: round1(dw.thicknessCm), offsetSide: dw.offsetSide || 'right' }
        : null;

    const lowFlag = Boolean(isLowWall);
    const lowH = lowFlag && Number.isFinite(Number(wallHeightCm)) && Number(wallHeightCm) > 0
      ? round1(Number(wallHeightCm))
      : null;

    const seg = {
      id: makeId('s'),
      startNodeId: sNode.id,
      endNodeId: eNode.id,
      length: round1(lengthCm),
      angleDeg: actualAngle,
      layer: 'A-WALL-MEAS',
      note,
      isLowWall: lowFlag,
      wallHeightCm: lowH,
      wall: defaultWallObj,
      openings: []
    };
    p.segments.push(seg);

    // 若成功閉合到既有節點，自動斷開接續起點；否則將新終點設為下一段自動接續點
    this.activeNodeId = snapEndNodeId && eNode.id === snapEndNodeId ? null : eNode.id;
    this.selectedSegmentId = null;
    this.selectedCheckLineId = null;
    this.selectedOpening = null;
    this.saveToStorage();
    this.notify();

    return { segment: seg, closureGapCm, closedToExisting: eNode.id === snapEndNodeId };
  }

  clearSelections({ notify = true } = {}) {
    const hadAny = Boolean(
      this.selectedSegmentId ||
        this.selectedCheckLineId ||
        this.selectedBeamId ||
        this.selectedCeilingZoneId ||
        this.selectedFurnitureId ||
        this.selectedColumnId ||
        this.selectedRefLineId ||
        this.selectedVoiceNoteId ||
        this.selectedOpening
    );
    this.selectedSegmentId = null;
    this.selectedCheckLineId = null;
    this.selectedBeamId = null;
    this.selectedCeilingZoneId = null;
    this.selectedFurnitureId = null;
    this.selectedColumnId = null;
    this.selectedRefLineId = null;
    this.selectedVoiceNoteId = null;
    this.selectedOpening = null;
    if (notify && hadAny) this.notify();
  }

  selectSegment(segmentId) {
    this.clearSelections({ notify: false });
    this.selectedSegmentId = segmentId;
    this.notify();
  }

  selectFurniture(furnitureId) {
    this.clearSelections({ notify: false });
    this.selectedFurnitureId = furnitureId;
    this.notify();
  }

  selectColumn(columnId) {
    this.clearSelections({ notify: false });
    this.selectedColumnId = columnId;
    this.notify();
  }

  selectCheckLine(checkLineId) {
    this.clearSelections({ notify: false });
    this.selectedCheckLineId = checkLineId;
    this.notify();
  }

  selectRefLine(refLineId) {
    this.clearSelections({ notify: false });
    this.selectedRefLineId = refLineId;
    this.notify();
  }

  addRefLine({ p1, p2 }) {
    if (!p1 || !p2) return null;
    this.pushHistory();
    const p = this.project;
    if (!Array.isArray(p.extensions.refLines)) p.extensions.refLines = [];
    const item = {
      id: makeId('ref'),
      p1: { x: round1(p1.x), y: round1(p1.y) },
      p2: { x: round1(p2.x), y: round1(p2.y) },
      layer: 'REF'
    };
    p.extensions.refLines.push(item);
    this.clearSelections({ notify: false });
    this.selectedRefLineId = item.id;
    this.saveToStorage();
    this.notify();
    return item;
  }

  moveRefLine(refLineId, dx, dy, { recordHistory = false } = {}) {
    const p = this.project;
    const item = (p.extensions.refLines || []).find((r) => r.id === refLineId);
    if (!item) return false;
    if (recordHistory) this.pushHistory();
    item.p1 = { x: round1(item.p1.x + dx), y: round1(item.p1.y + dy) };
    item.p2 = { x: round1(item.p2.x + dx), y: round1(item.p2.y + dy) };
    this.saveToStorage();
    this.notify();
    return true;
  }

  deleteRefLine(refLineId) {
    this.pushHistory();
    const p = this.project;
    p.extensions.refLines = (p.extensions.refLines || []).filter((r) => r.id !== refLineId);
    if (this.selectedRefLineId === refLineId) this.selectedRefLineId = null;
    this.saveToStorage();
    this.notify();
  }

  clearRefLines() {
    const p = this.project;
    if (!p.extensions.refLines || p.extensions.refLines.length === 0) return;
    this.pushHistory();
    p.extensions.refLines = [];
    this.selectedRefLineId = null;
    this.saveToStorage();
    this.notify();
  }

  selectOpening(segmentId, openingId) {
    this.clearSelections({ notify: false });
    this.selectedOpening = { segmentId, openingId };
    this.notify();
  }

  // 即時切換單段牆線的偏心位置（left / center / right），若原本為單線則帶入預設牆厚
  setSegmentWallOffset(segmentId, offsetSide) {
    const p = this.project;
    const seg = p.segments.find((s) => s.id === segmentId);
    if (!seg || seg.isBridge) return false;
    const side = offsetSide === 'left' || offsetSide === 'center' ? offsetSide : 'right';
    this.pushHistory();
    if (seg.wall && Number.isFinite(seg.wall.thicknessCm) && seg.wall.thicknessCm > 0) {
      seg.wall = { thicknessCm: round1(seg.wall.thicknessCm), offsetSide: side };
    } else {
      const dw = p.settings && p.settings.defaultWall;
      const t = dw && Number.isFinite(dw.thicknessCm) && dw.thicknessCm > 0 ? round1(dw.thicknessCm) : 12.0;
      seg.wall = { thicknessCm: t, offsetSide: side };
    }
    syncWallBridgesInProject(p);
    this.saveToStorage();
    this.notify();
    return true;
  }

  // 修改既有線段尺寸、牆厚與矮牆高度（雙模式：shift_downstream / move_end_only）
  updateSegment(segmentId, { lengthCm, mode = 'shift_downstream', note, wall, isLowWall, wallHeightCm }) {
    this.pushHistory();
    const p = this.project;
    const seg = p.segments.find((s) => s.id === segmentId);
    if (!seg) return { ok: false };

    const result = resizeSegmentInProject(p, segmentId, lengthCm, mode);
    if (typeof note === 'string') seg.note = note.trim();
    if (wall !== undefined) {
      if (wall && Number.isFinite(wall.thicknessCm) && wall.thicknessCm > 0) {
        seg.wall = {
          thicknessCm: round1(wall.thicknessCm),
          offsetSide: wall.offsetSide || 'right'
        };
      } else {
        seg.wall = null;
      }
      syncWallBridgesInProject(p);
    }
    if (typeof isLowWall === 'boolean') {
      seg.isLowWall = isLowWall;
      if (!isLowWall) {
        seg.wallHeightCm = null;
      } else {
        const h = Number(wallHeightCm);
        seg.wallHeightCm = Number.isFinite(h) && h > 0 ? round1(h) : 110;
      }
    } else if (seg.isLowWall && wallHeightCm !== undefined) {
      const h = Number(wallHeightCm);
      seg.wallHeightCm = Number.isFinite(h) && h > 0 ? round1(h) : null;
    }
    this.saveToStorage();
    this.notify();
    return result;
  }

  // 在既有牆線中段建立分支點並自動設為下筆起點（T 字隔間牆）
  branchSegmentAt(segmentId, offsetFromStartCm) {
    this.pushHistory();
    const p = this.project;
    const res = splitSegmentInProject(p, segmentId, offsetFromStartCm, makeId);
    if (!res.ok) {
      // 還原無效歷史紀錄
      this.history.pop();
      return res;
    }
    this.activeNodeId = res.branchNode.id;
    this.selectedSegmentId = null;
    this.selectedCheckLineId = null;
    this.saveToStorage();
    this.notify();
    return res;
  }

  // 在既有牆線段新增門窗開口（支援單開門 / 拉門 / 窗戶）
  addOpening(segmentId, { kind, offsetFromStartCm, widthCm, heightCm = null, sillHeightCm = null, swingSide = 'left', hingeSide = 'start' }) {
    this.pushHistory();
    const p = this.project;
    const seg = p.segments.find((s) => s.id === segmentId);
    if (!seg) return null;
    if (!Array.isArray(seg.openings)) seg.openings = [];

    const op = {
      id: makeId('op'),
      kind: kind || 'door',
      offsetFromStartCm: Math.max(0, round1(offsetFromStartCm)),
      widthCm: Math.max(10, round1(widthCm))
    };
    if (Number.isFinite(heightCm) && heightCm > 0) op.heightCm = round1(heightCm);
    if (op.kind === 'window' && Number.isFinite(sillHeightCm) && sillHeightCm >= 0) {
      op.sillHeightCm = round1(sillHeightCm);
    }
    if (op.kind === 'door') {
      op.swingSide = swingSide === 'right' ? 'right' : 'left';
      op.hingeSide = hingeSide === 'end' ? 'end' : 'start';
    }

    seg.openings.push(op);
    this.saveToStorage();
    this.notify();
    return op;
  }

  updateOpening(segmentId, openingId, patch, { recordHistory = true } = {}) {
    if (recordHistory) this.pushHistory();
    const p = this.project;
    const seg = p.segments.find((s) => s.id === segmentId);
    if (!seg || !Array.isArray(seg.openings)) return false;
    const op = seg.openings.find((o) => o.id === openingId);
    if (!op) return false;

    if (patch.kind) op.kind = patch.kind;
    if (Number.isFinite(patch.offsetFromStartCm)) op.offsetFromStartCm = Math.max(0, round1(patch.offsetFromStartCm));
    if (Number.isFinite(patch.widthCm)) op.widthCm = Math.max(10, round1(patch.widthCm));

    if (Number.isFinite(patch.heightCm) && patch.heightCm > 0) op.heightCm = round1(patch.heightCm);
    else if (patch.heightCm === null) delete op.heightCm;

    if (op.kind === 'window') {
      if (Number.isFinite(patch.sillHeightCm) && patch.sillHeightCm >= 0) op.sillHeightCm = round1(patch.sillHeightCm);
      else if (patch.sillHeightCm === null) delete op.sillHeightCm;
      delete op.swingSide;
      delete op.hingeSide;
    } else if (op.kind === 'door') {
      op.swingSide = patch.swingSide === 'right' ? 'right' : 'left';
      op.hingeSide = patch.hingeSide === 'end' ? 'end' : 'start';
      delete op.sillHeightCm;
    } else {
      delete op.swingSide;
      delete op.hingeSide;
      delete op.sillHeightCm;
    }

    this.saveToStorage();
    this.notify();
    return true;
  }

  deleteOpening(segmentId, openingId) {
    this.pushHistory();
    const p = this.project;
    const seg = p.segments.find((s) => s.id === segmentId);
    if (!seg || !Array.isArray(seg.openings)) return false;
    seg.openings = seg.openings.filter((o) => o.id !== openingId);
    if (this.selectedOpening && this.selectedOpening.openingId === openingId) {
      this.selectedOpening = null;
    }
    this.saveToStorage();
    this.notify();
    return true;
  }

  // 即時翻轉單開門的內外開向（left <-> right）
  flipOpeningSwing(segmentId, openingId) {
    const seg = this.project.segments.find((s) => s.id === segmentId);
    if (!seg || !Array.isArray(seg.openings)) return false;
    const op = seg.openings.find((o) => o.id === openingId);
    if (!op || op.kind !== 'door') return false;
    this.pushHistory();
    op.swingSide = op.swingSide === 'right' ? 'left' : 'right';
    this.saveToStorage();
    this.notify();
    return op;
  }

  // 即時翻轉單開門的絞鏈端點（start <-> end）
  flipOpeningHinge(segmentId, openingId) {
    const seg = this.project.segments.find((s) => s.id === segmentId);
    if (!seg || !Array.isArray(seg.openings)) return false;
    const op = seg.openings.find((o) => o.id === openingId);
    if (!op || op.kind !== 'door') return false;
    this.pushHistory();
    op.hingeSide = op.hingeSide === 'end' ? 'start' : 'end';
    this.saveToStorage();
    this.notify();
    return op;
  }

  deleteSegment(segmentId) {
    this.pushHistory();
    const p = this.project;
    const targetSeg = p.segments.find((s) => s.id === segmentId);
    const touchedNodeIds = new Set();
    if (targetSeg) {
      touchedNodeIds.add(targetSeg.startNodeId);
      touchedNodeIds.add(targetSeg.endNodeId);
    }

    p.segments = p.segments.filter((s) => s.id !== segmentId);

    // 若某跨牆輔助橋接段終點已無任何實體牆連接，一併清理並記錄其起點供檢查合併
    const realUsedNodes = new Set();
    for (const s of p.segments) {
      if (s.isBridge) continue;
      realUsedNodes.add(s.startNodeId);
      realUsedNodes.add(s.endNodeId);
    }
    const keptSegments = [];
    for (const s of p.segments) {
      if (s.isBridge && !realUsedNodes.has(s.endNodeId)) {
        touchedNodeIds.add(s.startNodeId);
        touchedNodeIds.add(s.endNodeId);
      } else {
        keptSegments.push(s);
      }
    }
    p.segments = keptSegments;

    this.cleanupOrphanNodes();
    // 解除綁定該線段的檢核線與外露梁錨點（保留其最後座標改為 free）
    const detachSeg = (anchor) => {
      if (anchor && anchor.segmentId === segmentId) {
        anchor.type = 'free';
        anchor.segmentId = null;
        anchor.t = null;
      }
    };
    for (const cl of p.checkLines) {
      detachSeg(cl.start);
      detachSeg(cl.end);
    }
    for (const bm of p.extensions.beams || []) {
      detachSeg(bm.start);
      detachSeg(bm.end);
    }

    // 無支線時自動將剩餘共線同牆厚主牆合併回單一長牆（例如 150 + 350 -> 500.0）
    const mergedResults = mergeCollinearWallsInProject(p, touchedNodeIds, makeId);

    this.restoreActiveNode();
    this.selectedSegmentId = null;
    this.saveToStorage();
    this.notify();

    return {
      mergedLengths: mergedResults.map((r) => r.lengthCm)
    };
  }

  cleanupOrphanNodes() {
    const p = this.project;
    const used = new Set();
    for (const s of p.segments) {
      used.add(s.startNodeId);
      used.add(s.endNodeId);
    }
    // 解除綁定已刪除節點的檢核線與外露梁
    const detachNode = (anchor) => {
      if (anchor && anchor.nodeId && !used.has(anchor.nodeId)) {
        anchor.type = 'free';
        anchor.nodeId = null;
      }
    };
    for (const cl of p.checkLines) {
      detachNode(cl.start);
      detachNode(cl.end);
    }
    for (const bm of p.extensions.beams || []) {
      detachNode(bm.start);
      detachNode(bm.end);
    }
    p.nodes = p.nodes.filter((n) => used.has(n.id));
  }

  // 新增一條十字線／對角檢核線
  addCheckLine({ start, end, measuredLength, label = '', note = '' }) {
    this.pushHistory();
    const p = this.project;
    const count = p.checkLines.length + 1;
    const isDiagonal = start.type === 'node' && end.type === 'node';
    const defaultLabel = isDiagonal ? `對角-${count}` : `十字-${count}`;

    const cl = {
      id: makeId('c'),
      label: label.trim() || defaultLabel,
      start: { ...start },
      end: { ...end },
      measuredLength: round1(measuredLength),
      layer: 'A-CHECK',
      note: note.trim()
    };
    p.checkLines.push(cl);
    syncCheckLines(p);
    this.selectedCheckLineId = cl.id;
    this.saveToStorage();
    this.notify();
    return cl;
  }

  updateCheckLine(checkLineId, { measuredLength, label, note }) {
    this.pushHistory();
    const p = this.project;
    const cl = p.checkLines.find((c) => c.id === checkLineId);
    if (!cl) return false;
    if (Number.isFinite(measuredLength)) cl.measuredLength = round1(measuredLength);
    if (typeof label === 'string' && label.trim()) cl.label = label.trim();
    if (typeof note === 'string') cl.note = note.trim();
    syncCheckLines(p);
    this.saveToStorage();
    this.notify();
    return true;
  }

  moveCheckLine(checkLineId, { start, end }, { recordHistory = true } = {}) {
    const p = this.project;
    const cl = p.checkLines.find((c) => c.id === checkLineId);
    if (!cl || !start || !end) return false;
    if (recordHistory) this.pushHistory();
    cl.start = { ...start };
    cl.end = { ...end };
    syncCheckLines(p);
    this.saveToStorage();
    this.notify();
    return true;
  }

  deleteCheckLine(checkLineId) {
    this.pushHistory();
    const p = this.project;
    p.checkLines = p.checkLines.filter((c) => c.id !== checkLineId);
    if (this.selectedCheckLineId === checkLineId) this.selectedCheckLineId = null;
    this.saveToStorage();
    this.notify();
  }

  // 依對角檢核線實測值進行三邊定位，校正相鄰兩牆夾角（支援一鍵復原）
  calibrateAngleByCheckLine(checkLineId, candidateIndex = 0) {
    const p = this.project;
    const cl = (p.checkLines || []).find((c) => c.id === checkLineId);
    if (!cl) return { ok: false, message: '找不到檢核線' };

    const check = findTriangulationCandidates(cl.start, cl.end, cl.measuredLength, p);
    if (check.validCandidates.length === 0) {
      return { ok: false, message: check.reason || '無法進行三邊定位校正' };
    }

    const safeIdx = Math.max(0, Math.min(check.validCandidates.length - 1, candidateIndex));
    const cand = check.validCandidates[safeIdx];

    this.pushHistory();
    const res = calibrateCornerByTriangle(p, cand);
    if (!res.ok) {
      this.history.pop();
      return res;
    }

    this.saveToStorage();
    this.notify();
    return res;
  }

  // ==================== 天花／樓板高程（SH / CH）與局部落差區 ====================

  setCeilingBase({ mode, heightCm, slabHeightCm = null, floorLevelCm = 0 }) {
    this.pushHistory();
    const p = this.project;
    p.extensions.ceilingBase = {
      mode: mode === 'ch' ? 'ch' : 'sh',
      heightCm: Number.isFinite(heightCm) && heightCm > 0 ? round1(heightCm) : null,
      slabHeightCm: mode === 'ch' && Number.isFinite(slabHeightCm) && slabHeightCm > 0 ? round1(slabHeightCm) : null,
      floorLevelCm: Number.isFinite(floorLevelCm) ? round1(floorLevelCm) : 0
    };
    this.saveToStorage();
    this.notify();
  }

  addCeilingZone({ kind = 'ch', x, y, widthCm, depthCm, heightCm, label = '' }) {
    this.pushHistory();
    const p = this.project;
    const list = p.extensions.ceilings;
    const normKind = kind === 'sh' || kind === 'fl' ? kind : 'ch';
    const zone = {
      id: makeId('clg'),
      kind: normKind,
      x: round1(x),
      y: round1(y),
      widthCm: Math.max(5, round1(widthCm)),
      depthCm: Math.max(5, round1(depthCm)),
      heightCm: round1(heightCm),
      label: label.trim() || (normKind === 'fl' ? `地坪-${list.length + 1}` : `落差-${list.length + 1}`),
      layer: 'A-CLNG'
    };
    list.push(zone);
    this.selectedCeilingZoneId = zone.id;
    this.saveToStorage();
    this.notify();
    return zone;
  }

  updateCeilingZone(zoneId, patch) {
    this.pushHistory();
    const p = this.project;
    const z = (p.extensions.ceilings || []).find((c) => c.id === zoneId);
    if (!z) return false;
    if (patch.kind === 'ch' || patch.kind === 'sh' || patch.kind === 'fl') z.kind = patch.kind;
    if (Number.isFinite(patch.heightCm) && (z.kind === 'fl' || patch.heightCm > 0)) z.heightCm = round1(patch.heightCm);
    if (Number.isFinite(patch.widthCm) && patch.widthCm >= 5) z.widthCm = round1(patch.widthCm);
    if (Number.isFinite(patch.depthCm) && patch.depthCm >= 5) z.depthCm = round1(patch.depthCm);
    if (typeof patch.label === 'string' && patch.label.trim()) z.label = patch.label.trim();
    this.saveToStorage();
    this.notify();
    return true;
  }

  deleteCeilingZone(zoneId) {
    this.pushHistory();
    const p = this.project;
    p.extensions.ceilings = (p.extensions.ceilings || []).filter((c) => c.id !== zoneId);
    if (this.selectedCeilingZoneId === zoneId) this.selectedCeilingZoneId = null;
    this.saveToStorage();
    this.notify();
  }

  // ==================== 外露梁（地板到梁底淨高） ====================

  addBeam({ start, end, bottomHeightCm, widthCm = 0, offsetSide = 'center', label = '', note = '' }) {
    this.pushHistory();
    const p = this.project;
    const list = p.extensions.beams;
    const bm = {
      id: makeId('bm'),
      start: { ...start },
      end: { ...end },
      bottomHeightCm: round1(bottomHeightCm),
      widthCm: Number.isFinite(widthCm) && widthCm > 0 ? round1(widthCm) : 0,
      offsetSide: offsetSide || 'center',
      label: label.trim() || `B${list.length + 1}`,
      note: note.trim(),
      layer: 'S-BEAM'
    };
    list.push(bm);
    syncBeams(p);
    this.selectedBeamId = bm.id;
    this.saveToStorage();
    this.notify();
    return bm;
  }

  updateBeam(beamId, patch) {
    this.pushHistory();
    const p = this.project;
    const bm = (p.extensions.beams || []).find((b) => b.id === beamId);
    if (!bm) return false;
    if (Number.isFinite(patch.bottomHeightCm) && patch.bottomHeightCm > 0) {
      bm.bottomHeightCm = round1(patch.bottomHeightCm);
    }
    if (Number.isFinite(patch.widthCm)) {
      bm.widthCm = patch.widthCm > 0 ? round1(patch.widthCm) : 0;
    }
    if (patch.offsetSide) bm.offsetSide = patch.offsetSide;
    if (typeof patch.label === 'string' && patch.label.trim()) bm.label = patch.label.trim();
    if (typeof patch.note === 'string') bm.note = patch.note.trim();
    syncBeams(p);
    this.saveToStorage();
    this.notify();
    return true;
  }

  deleteBeam(beamId) {
    this.pushHistory();
    const p = this.project;
    p.extensions.beams = (p.extensions.beams || []).filter((b) => b.id !== beamId);
    if (this.selectedBeamId === beamId) this.selectedBeamId = null;
    this.saveToStorage();
    this.notify();
  }

  // ==================== 簡易家具／固定櫃配置 ====================

  addFurniture({
    kind = 'movable',
    name = '家具',
    x = 0,
    y = 0,
    widthCm = 120,
    depthCm = 60,
    heightCm = null,
    angleDeg = 0,
    note = ''
  }) {
    this.pushHistory();
    const p = this.project;
    if (!Array.isArray(p.extensions.furniture)) p.extensions.furniture = [];
    const normKind = kind === 'fixed' ? 'fixed' : 'movable';
    const normAng = ((Number(angleDeg) || 0) % 360 + 360) % 360;
    const item = {
      id: makeId('furn'),
      kind: normKind,
      name: String(name || '').trim() || (normKind === 'fixed' ? '固定櫃' : '家具'),
      x: round1(x),
      y: round1(y),
      widthCm: Math.max(1, Math.min(3000, round1(widthCm))),
      depthCm: Math.max(1, Math.min(3000, round1(depthCm))),
      heightCm: Number.isFinite(heightCm) && heightCm > 0 ? round1(heightCm) : null,
      angleDeg: Math.round(normAng * 10) / 10,
      note: String(note || '').trim(),
      layer: normKind === 'fixed' ? 'A-CABN' : 'A-FURN'
    };
    p.extensions.furniture.push(item);
    this.selectedFurnitureId = item.id;
    this.selectedSegmentId = null;
    this.selectedCheckLineId = null;
    this.selectedBeamId = null;
    this.selectedCeilingZoneId = null;
    this.saveToStorage();
    this.notify();
    return item;
  }

  updateFurniture(furnitureId, patch, { recordHistory = true } = {}) {
    const p = this.project;
    const item = (p.extensions.furniture || []).find((f) => f.id === furnitureId);
    if (!item) return false;
    if (recordHistory) this.pushHistory();

    if (patch.kind === 'movable' || patch.kind === 'fixed') {
      item.kind = patch.kind;
      item.layer = patch.kind === 'fixed' ? 'A-CABN' : 'A-FURN';
    }
    if (typeof patch.name === 'string' && patch.name.trim()) {
      item.name = patch.name.trim();
    }
    if (Number.isFinite(patch.x)) item.x = round1(patch.x);
    if (Number.isFinite(patch.y)) item.y = round1(patch.y);
    if (Number.isFinite(patch.widthCm) && patch.widthCm >= 1) {
      item.widthCm = Math.min(3000, round1(patch.widthCm));
    }
    if (Number.isFinite(patch.depthCm) && patch.depthCm >= 1) {
      item.depthCm = Math.min(3000, round1(patch.depthCm));
    }
    if (patch.heightCm === null) {
      item.heightCm = null;
    } else if (Number.isFinite(patch.heightCm) && patch.heightCm > 0) {
      item.heightCm = round1(patch.heightCm);
    }
    if (Number.isFinite(patch.angleDeg)) {
      const normAng = ((Number(patch.angleDeg) % 360) + 360) % 360;
      item.angleDeg = Math.round(normAng * 10) / 10;
    }
    if (typeof patch.note === 'string') {
      item.note = patch.note.trim();
    }

    this.saveToStorage();
    this.notify();
    return true;
  }

  duplicateFurniture(furnitureId, offsetCm = 30) {
    const p = this.project;
    const src = (p.extensions.furniture || []).find((f) => f.id === furnitureId);
    if (!src) return null;
    return this.addFurniture({
      kind: src.kind,
      name: src.name,
      x: src.x + offsetCm,
      y: src.y - offsetCm,
      widthCm: src.widthCm,
      depthCm: src.depthCm,
      heightCm: src.heightCm,
      angleDeg: src.angleDeg,
      note: src.note
    });
  }

  // 鏡射家具位置與角度：優先依空間牆面中心線對稱鏡射；若已置中或無牆面則沿自身法向翻面
  mirrorFurniture(furnitureId) {
    const p = this.project;
    const src = (p.extensions.furniture || []).find((f) => f.id === furnitureId);
    if (!src) return false;
    this.pushHistory();

    let bounds = null;
    if (Array.isArray(p.nodes) && p.nodes.length >= 2) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of p.nodes) {
        minX = Math.min(minX, n.x);
        minY = Math.min(minY, n.y);
        maxX = Math.max(maxX, n.x);
        maxY = Math.max(maxY, n.y);
      }
      if (Number.isFinite(minX)) {
        bounds = { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
      }
    }
    const curAng = Number(src.angleDeg) || 0;

    if (bounds && bounds.width >= 20) {
      const midX = (bounds.minX + bounds.maxX) / 2;
      const midY = (bounds.minY + bounds.maxY) / 2;
      if (Math.abs(src.x - midX) > 4) {
        src.x = round1(2 * midX - src.x);
        src.angleDeg = Math.round((((180 - curAng) % 360) + 360) % 360 * 10) / 10;
      } else if (bounds.height >= 20 && Math.abs(src.y - midY) > 4) {
        src.y = round1(2 * midY - src.y);
        src.angleDeg = Math.round((((-curAng) % 360) + 360) % 360 * 10) / 10;
      } else {
        const rad = degToRad(curAng);
        const nx = -Math.sin(rad);
        const ny = Math.cos(rad);
        src.x = round1(src.x + nx * src.depthCm);
        src.y = round1(src.y + ny * src.depthCm);
        src.angleDeg = Math.round((((curAng + 180) % 360) + 360) % 360 * 10) / 10;
      }
    } else {
      const rad = degToRad(curAng);
      const nx = -Math.sin(rad);
      const ny = Math.cos(rad);
      src.x = round1(src.x + nx * src.depthCm);
      src.y = round1(src.y + ny * src.depthCm);
      src.angleDeg = Math.round((((curAng + 180) % 360) + 360) % 360 * 10) / 10;
    }

    this.saveToStorage();
    this.notify();
    return true;
  }

  deleteFurniture(furnitureId) {
    this.pushHistory();
    const p = this.project;
    p.extensions.furniture = (p.extensions.furniture || []).filter((f) => f.id !== furnitureId);
    if (this.selectedFurnitureId === furnitureId) this.selectedFurnitureId = null;
    this.saveToStorage();
    this.notify();
  }

  // ==================== 獨立柱 (S-COL 方柱／圓柱) ====================

  addColumn({
    shape = 'rect',
    name = '',
    x = 0,
    y = 0,
    widthCm = 60,
    depthCm = 60,
    diameterCm = 60,
    heightCm = null,
    angleDeg = 0,
    note = ''
  }) {
    this.pushHistory();
    const p = this.project;
    if (!Array.isArray(p.extensions.columns)) p.extensions.columns = [];
    const normShape = shape === 'circle' ? 'circle' : 'rect';
    const normAng = normShape === 'circle' ? 0 : (((Number(angleDeg) || 0) % 360) + 360) % 360;
    const w = Math.max(5, Math.min(1000, round1(widthCm || 60)));
    const d = Math.max(5, Math.min(1000, round1(depthCm || 60)));
    const dia = Math.max(5, Math.min(1000, round1(diameterCm || 60)));
    const idx = p.extensions.columns.length + 1;
    const item = {
      id: makeId('col'),
      shape: normShape,
      name: String(name || '').trim() || `C${idx}`,
      x: round1(x),
      y: round1(y),
      widthCm: w,
      depthCm: d,
      diameterCm: dia,
      angleDeg: Math.round(normAng * 10) / 10,
      heightCm: Number.isFinite(heightCm) && heightCm > 0 ? round1(heightCm) : null,
      note: String(note || '').trim(),
      layer: 'S-COL'
    };
    p.extensions.columns.push(item);
    this.clearSelections({ notify: false });
    this.selectedColumnId = item.id;
    this.saveToStorage();
    this.notify();
    return item;
  }

  updateColumn(columnId, patch, { recordHistory = true } = {}) {
    const p = this.project;
    const item = (p.extensions.columns || []).find((c) => c.id === columnId);
    if (!item) return false;
    if (recordHistory) this.pushHistory();

    if (patch.shape === 'rect' || patch.shape === 'circle') {
      item.shape = patch.shape;
      if (item.shape === 'circle') item.angleDeg = 0;
    }
    if (typeof patch.name === 'string' && patch.name.trim()) {
      item.name = patch.name.trim();
    }
    if (Number.isFinite(patch.x)) item.x = round1(patch.x);
    if (Number.isFinite(patch.y)) item.y = round1(patch.y);
    if (Number.isFinite(patch.widthCm) && patch.widthCm >= 5) {
      item.widthCm = Math.min(1000, round1(patch.widthCm));
    }
    if (Number.isFinite(patch.depthCm) && patch.depthCm >= 5) {
      item.depthCm = Math.min(1000, round1(patch.depthCm));
    }
    if (Number.isFinite(patch.diameterCm) && patch.diameterCm >= 5) {
      item.diameterCm = Math.min(1000, round1(patch.diameterCm));
    }
    if (patch.heightCm === null) {
      item.heightCm = null;
    } else if (Number.isFinite(patch.heightCm) && patch.heightCm > 0) {
      item.heightCm = round1(patch.heightCm);
    }
    if (Number.isFinite(patch.angleDeg) && item.shape !== 'circle') {
      const normAng = ((Number(patch.angleDeg) % 360) + 360) % 360;
      item.angleDeg = Math.round(normAng * 10) / 10;
    }
    if (typeof patch.note === 'string') {
      item.note = patch.note.trim();
    }

    this.saveToStorage();
    this.notify();
    return true;
  }

  duplicateColumn(columnId, offsetCm = 30) {
    const p = this.project;
    const src = (p.extensions.columns || []).find((c) => c.id === columnId);
    if (!src) return null;
    return this.addColumn({
      shape: src.shape,
      name: '',
      x: src.x + offsetCm,
      y: src.y - offsetCm,
      widthCm: src.widthCm,
      depthCm: src.depthCm,
      diameterCm: src.diameterCm,
      heightCm: src.heightCm,
      angleDeg: src.angleDeg,
      note: src.note
    });
  }

  mirrorColumn(columnId) {
    const p = this.project;
    const src = (p.extensions.columns || []).find((c) => c.id === columnId);
    if (!src) return false;
    this.pushHistory();

    let bounds = null;
    if (Array.isArray(p.nodes) && p.nodes.length >= 2) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of p.nodes) {
        minX = Math.min(minX, n.x);
        minY = Math.min(minY, n.y);
        maxX = Math.max(maxX, n.x);
        maxY = Math.max(maxY, n.y);
      }
      if (Number.isFinite(minX)) {
        bounds = { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
      }
    }
    const curAng = Number(src.angleDeg) || 0;

    if (bounds && bounds.width >= 20) {
      const midX = (bounds.minX + bounds.maxX) / 2;
      const midY = (bounds.minY + bounds.maxY) / 2;
      if (Math.abs(src.x - midX) > 4) {
        src.x = round1(2 * midX - src.x);
        if (src.shape !== 'circle') {
          src.angleDeg = Math.round((((180 - curAng) % 360) + 360) % 360 * 10) / 10;
        }
      } else if (bounds.height >= 20 && Math.abs(src.y - midY) > 4) {
        src.y = round1(2 * midY - src.y);
        if (src.shape !== 'circle') {
          src.angleDeg = Math.round((((-curAng) % 360) + 360) % 360 * 10) / 10;
        }
      } else if (src.shape !== 'circle') {
        src.angleDeg = Math.round((((curAng + 180) % 360) + 360) % 360 * 10) / 10;
      }
    } else if (src.shape !== 'circle') {
      src.angleDeg = Math.round((((curAng + 180) % 360) + 360) % 360 * 10) / 10;
    }

    this.saveToStorage();
    this.notify();
    return true;
  }

  deleteColumn(columnId) {
    this.pushHistory();
    const p = this.project;
    p.extensions.columns = (p.extensions.columns || []).filter((c) => c.id !== columnId);
    if (this.selectedColumnId === columnId) this.selectedColumnId = null;
    this.saveToStorage();
    this.notify();
  }

  // ==================== 物件群組 (groupId 綁定與整組操作) ====================

  getGroupMembers(groupId) {
    if (!groupId) return [];
    const p = this.project;
    const members = [];
    for (const f of (p.extensions && p.extensions.furniture) || []) {
      if (f.groupId === groupId) members.push({ type: 'furniture', item: f });
    }
    for (const c of (p.extensions && p.extensions.columns) || []) {
      if (c.groupId === groupId) members.push({ type: 'column', item: c });
    }
    return members;
  }

  setObjectGroup(kind, id, groupId) {
    const p = this.project;
    const list = kind === 'column' ? p.extensions.columns || [] : p.extensions.furniture || [];
    const target = list.find((x) => x.id === id);
    if (!target) return false;
    if (groupId) {
      target.groupId = groupId;
    } else {
      delete target.groupId;
    }
    this.saveToStorage();
    this.notify();
    return true;
  }

  ungroupById(groupId) {
    if (!groupId) return false;
    const members = this.getGroupMembers(groupId);
    if (members.length === 0) return false;
    this.pushHistory();
    for (const m of members) {
      delete m.item.groupId;
    }
    this.saveToStorage();
    this.notify();
    return true;
  }

  moveGroup(groupId, dx, dy, { recordHistory = false } = {}) {
    if (!groupId) return false;
    const members = this.getGroupMembers(groupId);
    if (members.length === 0) return false;
    if (recordHistory) this.pushHistory();
    for (const m of members) {
      m.item.x = round1(m.item.x + dx);
      m.item.y = round1(m.item.y + dy);
    }
    this.saveToStorage();
    this.notify();
    return true;
  }

  rotateGroup(groupId, deltaDeg = 45) {
    const members = this.getGroupMembers(groupId);
    if (members.length === 0) return false;
    this.pushHistory();
    let sumX = 0;
    let sumY = 0;
    for (const m of members) {
      sumX += m.item.x;
      sumY += m.item.y;
    }
    const cx = sumX / members.length;
    const cy = sumY / members.length;
    const rad = degToRad(deltaDeg);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    for (const m of members) {
      const dx = m.item.x - cx;
      const dy = m.item.y - cy;
      m.item.x = round1(cx + dx * cos - dy * sin);
      m.item.y = round1(cy + dx * sin + dy * cos);
      if (m.type !== 'column' || m.item.shape !== 'circle') {
        const nextAng = (((Number(m.item.angleDeg) || 0) + deltaDeg) % 360 + 360) % 360;
        m.item.angleDeg = Math.round(nextAng * 10) / 10;
      }
    }
    this.saveToStorage();
    this.notify();
    return true;
  }

  mirrorGroup(groupId) {
    const members = this.getGroupMembers(groupId);
    if (members.length === 0) return false;
    this.pushHistory();
    const p = this.project;
    let midX = null;
    if (Array.isArray(p.nodes) && p.nodes.length >= 2) {
      let minX = Infinity;
      let maxX = -Infinity;
      for (const n of p.nodes) {
        minX = Math.min(minX, n.x);
        maxX = Math.max(maxX, n.x);
      }
      if (Number.isFinite(minX) && maxX - minX >= 20) {
        midX = (minX + maxX) / 2;
      }
    }
    if (midX === null) {
      midX = members.reduce((acc, m) => acc + m.item.x, 0) / members.length;
    }
    for (const m of members) {
      m.item.x = round1(2 * midX - m.item.x);
      if (m.type !== 'column' || m.item.shape !== 'circle') {
        const curAng = Number(m.item.angleDeg) || 0;
        m.item.angleDeg = Math.round((((180 - curAng) % 360) + 360) % 360 * 10) / 10;
      }
    }
    this.saveToStorage();
    this.notify();
    return true;
  }

  duplicateGroup(groupId, offsetCm = 35) {
    const members = this.getGroupMembers(groupId);
    if (members.length === 0) return null;
    this.pushHistory();
    const p = this.project;
    const newGroupId = makeId('grp');
    let firstCreated = null;
    let firstType = null;

    for (const m of members) {
      if (m.type === 'furniture') {
        const src = m.item;
        const copy = {
          ...src,
          id: makeId('furn'),
          groupId: newGroupId,
          x: round1(src.x + offsetCm),
          y: round1(src.y - offsetCm)
        };
        p.extensions.furniture.push(copy);
        if (!firstCreated) {
          firstCreated = copy;
          firstType = 'furniture';
        }
      } else {
        const src = m.item;
        const copy = {
          ...src,
          id: makeId('col'),
          groupId: newGroupId,
          x: round1(src.x + offsetCm),
          y: round1(src.y - offsetCm)
        };
        p.extensions.columns.push(copy);
        if (!firstCreated) {
          firstCreated = copy;
          firstType = 'column';
        }
      }
    }
    if (firstCreated) {
      this.clearSelections({ notify: false });
      if (firstType === 'column') this.selectedColumnId = firstCreated.id;
      else this.selectedFurnitureId = firstCreated.id;
    }
    this.saveToStorage();
    this.notify();
    return { groupId: newGroupId, count: members.length };
  }

  // ==================== 現場錄音記事（中繼資料） ====================

  addVoiceNote({
    id = makeId('vnote'),
    audioId,
    title = '',
    durationSec = 0,
    mimeType = 'audio/webm',
    pin = null
  }) {
    const p = this.project;
    if (!Array.isArray(p.extensions.voiceNotes)) p.extensions.voiceNotes = [];
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const entry = {
      id,
      audioId: audioId || id,
      title: String(title || '').trim() || `現場錄音 ${hh}:${mm}`,
      durationSec: Math.max(0, round1(durationSec)),
      mimeType: String(mimeType || 'audio/webm'),
      createdAt: now.toISOString(),
      pin:
        pin && Number.isFinite(pin.x) && Number.isFinite(pin.y)
          ? { x: round1(pin.x), y: round1(pin.y) }
          : null
    };
    p.extensions.voiceNotes.unshift(entry);
    this.selectedVoiceNoteId = entry.id;
    this.saveToStorage();
    this.notify();
    return entry;
  }

  updateVoiceNote(voiceNoteId, patch) {
    const p = this.project;
    const vn = (p.extensions.voiceNotes || []).find((v) => v.id === voiceNoteId);
    if (!vn) return false;
    if (typeof patch.title === 'string' && patch.title.trim()) {
      vn.title = patch.title.trim();
    }
    if (patch.pin === null) {
      vn.pin = null;
    } else if (patch.pin && Number.isFinite(patch.pin.x) && Number.isFinite(patch.pin.y)) {
      vn.pin = { x: round1(patch.pin.x), y: round1(patch.pin.y) };
    }
    this.saveToStorage();
    this.notify();
    return true;
  }

  deleteVoiceNote(voiceNoteId) {
    const p = this.project;
    const target = (p.extensions.voiceNotes || []).find((v) => v.id === voiceNoteId);
    p.extensions.voiceNotes = (p.extensions.voiceNotes || []).filter((v) => v.id !== voiceNoteId);
    if (this.selectedVoiceNoteId === voiceNoteId) this.selectedVoiceNoteId = null;
    this.saveToStorage();
    this.notify();
    if (target && target.audioId) {
      deleteAudioBlob(target.audioId);
    }
  }

  // 專案管理
  createNewProject(name) {
    const p = createEmptyProject(name || `空間 ${this.projects.length + 1}`);
    this.projects.unshift(p);
    this.switchProject(p.id);
    return p;
  }

  loadSampleAsProject() {
    const sample = createSampleProject();
    this.projects.unshift(sample);
    this.switchProject(sample.id);
    return sample;
  }

  importProjectJson(rawObj) {
    const norm = this.normalizeProject(rawObj);
    norm.id = makeId('proj');
    this.projects.unshift(norm);
    this.switchProject(norm.id);
    return norm;
  }

  switchProject(projectId) {
    const found = this.projects.find((p) => p.id === projectId);
    if (!found) return;
    this.activeProjectId = found.id;
    this.history = [];
    this.future = [];
    this.selectedSegmentId = null;
    this.selectedCheckLineId = null;
    this.selectedBeamId = null;
    this.selectedCeilingZoneId = null;
    this.selectedFurnitureId = null;
    this.selectedColumnId = null;
    this.selectedRefLineId = null;
    this.selectedVoiceNoteId = null;
    this.selectedOpening = null;
    this.restoreActiveNode();
    this.saveToStorage();
    this.notify();
  }

  renameProject(projectId, newName) {
    const found = this.projects.find((p) => p.id === projectId);
    if (!found || !newName.trim()) return;
    found.name = newName.trim();
    this.saveToStorage();
    this.notify();
  }

  deleteProject(projectId) {
    if (this.projects.length <= 1) {
      this.clearCurrentProject();
      return;
    }
    const doomed = this.projects.find((p) => p.id === projectId);
    const doomedAudioIds =
      doomed && doomed.extensions && Array.isArray(doomed.extensions.voiceNotes)
        ? doomed.extensions.voiceNotes.map((v) => v.audioId).filter(Boolean)
        : [];
    this.projects = this.projects.filter((p) => p.id !== projectId);
    if (this.activeProjectId === projectId) {
      this.activeProjectId = this.projects[0].id;
    }
    this.history = [];
    this.future = [];
    this.restoreActiveNode();
    this.saveToStorage();
    this.notify();
    if (doomedAudioIds.length > 0) deleteAudioBlobs(doomedAudioIds);
  }

  clearCurrentProject() {
    this.pushHistory();
    const p = this.project;
    const oldAudioIds =
      p.extensions && Array.isArray(p.extensions.voiceNotes)
        ? p.extensions.voiceNotes.map((v) => v.audioId).filter(Boolean)
        : [];
    p.nodes = [];
    p.segments = [];
    p.checkLines = [];
    p.extensions.furniture = [];
    p.extensions.ceilings = [];
    p.extensions.beams = [];
    p.extensions.columns = [];
    p.extensions.voiceNotes = [];
    p.extensions.ceilingBase = { mode: 'sh', heightCm: null, slabHeightCm: null, floorLevelCm: 0 };
    this.activeNodeId = null;
    this.selectedSegmentId = null;
    this.selectedCheckLineId = null;
    this.selectedBeamId = null;
    this.selectedCeilingZoneId = null;
    this.selectedFurnitureId = null;
    this.selectedColumnId = null;
    this.selectedRefLineId = null;
    this.selectedVoiceNoteId = null;
    this.selectedOpening = null;
    this.saveToStorage();
    this.notify();
    if (oldAudioIds.length > 0) deleteAudioBlobs(oldAudioIds);
  }
}

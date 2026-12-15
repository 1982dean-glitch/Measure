// 手機觸控畫布與 LOD 渲染引擎（支援 1 cm ~ 4000 cm 無段縮放）
import {
  formatCm,
  formatSignedCm,
  degToRad,
  radToDeg,
  snapAngleDeg,
  distance,
  worldToScreen,
  screenToWorld,
  getNodeMap,
  getSegmentEndpoints,
  findNearestNode,
  findNearestSegment,
  findNearestCheckLine,
  findNearestBeam,
  findNearestCeilingZone,
  findNearestFurniture,
  findNearestVoicePin,
  findNearestOpening,
  getWallSideHandlePositions,
  findHitWallSideHandle,
  evaluateCheckLine,
  snapCheckEndpoint,
  detectWallCrossing,
  getWallOffsetRange,
  computeWallGeometries,
  computeOpeningGeometries,
  computeBeamGeometries,
  getFurnitureCorners,
  getColumnCorners,
  findNearestColumn,
  snapObjectToWallsAndNeighbors,
  findNearestReferenceWallsForObject,
  canShiftCheckLine,
  computeShiftedCheckLineAnchors,
  resolveNonOverlappingOpeningOffset,
  computeProjectBounds,
  chooseGridStepCm
} from './geometry.js';

export const MIN_SCALE = 0.04; // px/cm -> 360px 可顯示 9000 cm (> 4000 cm)
export const MAX_SCALE = 80.0; // px/cm -> 1 cm 顯示為 80 px

const DOUBLE_TAP_WINDOW_MS = 340;  // Google Maps 風格雙擊按住縮放判定時間
const DOUBLE_TAP_RADIUS_PX = 44;
const ONE_FINGER_ZOOM_SENSITIVITY = 0.009;
const LONG_PRESS_DRAW_MS = 300;    // 畫線模式空白處長按起筆判定時間
const NODE_DRAW_HIT_RADIUS_PX = 34; // 牆角端點單指抓拖熱區（便於大拇指對準）
const EDGE_PAN_MARGIN_PX = 40;     // 畫線拖曳貼近螢幕邊緣自動捲動區
const EDGE_PAN_MAX_SPEED_PX = 8.5;

export class MeasureCanvas {
  constructor(canvasEl, store, callbacks) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.store = store;
    this.cb = callbacks;

    this.mode = 'draw'; // 'draw' | 'check' | 'pan'
    this.showCheckLines = true;
    this.showLabels = true;
    this.layerVisibility = {
      checks: true,
      beams: true,
      ceilings: true,
      columns: true,
      refLines: true,
      movableFurniture: true,
      fixedFurniture: true,
      voicePins: true
    };
    this.dragSnapGuides = [];

    this.width = 0;
    this.height = 0;
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);

    // 視口狀態：scale = px / cm，offsetX/offsetY 為世界原點 (0,0) 在螢幕的像素位置
    this.view = {
      scale: 1.0,
      offsetX: 0,
      offsetY: 0
    };
    this.hasInitializedView = false;

    // 觸控與互動狀態
    this.pointers = new Map();
    this.pinchState = null;
    this.dragState = null;
    this.lastTapInfo = null;
    this.branchPreview = null;
    this.longPressTimer = null;
    this.edgePanRafId = null;

    this.bindEvents();
    this.resize();
  }

  setMode(mode) {
    this.clearLongPressTimer();
    this.stopEdgePan();
    this.mode = mode;
    this.dragState = null;
    this.canvas.style.cursor = mode === 'pan' ? 'grab' : 'crosshair';
    this.render();
  }

  clearLongPressTimer() {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  stopEdgePan() {
    if (this.edgePanRafId !== null) {
      cancelAnimationFrame(this.edgePanRafId);
      this.edgePanRafId = null;
    }
  }

  ensureEdgePanLoop() {
    if (this.edgePanRafId !== null) return;
    const step = () => {
      this.edgePanRafId = null;
      const st = this.dragState;
      if (!st || !st.moved) return;
      const canEdgePan =
        st.kind === 'draw' ||
        st.kind === 'check' ||
        st.kind === 'beam' ||
        st.kind === 'ref_line' ||
        st.kind === 'ceiling_zone';
      if (!canEdgePan || !st.currentScreen) return;

      const { x, y } = st.currentScreen;
      let vx = 0;
      let vy = 0;
      if (x < EDGE_PAN_MARGIN_PX) {
        vx = ((EDGE_PAN_MARGIN_PX - x) / EDGE_PAN_MARGIN_PX) * EDGE_PAN_MAX_SPEED_PX;
      } else if (x > this.width - EDGE_PAN_MARGIN_PX) {
        vx = -((x - (this.width - EDGE_PAN_MARGIN_PX)) / EDGE_PAN_MARGIN_PX) * EDGE_PAN_MAX_SPEED_PX;
      }
      if (y < EDGE_PAN_MARGIN_PX) {
        vy = ((EDGE_PAN_MARGIN_PX - y) / EDGE_PAN_MARGIN_PX) * EDGE_PAN_MAX_SPEED_PX;
      } else if (y > this.height - EDGE_PAN_MARGIN_PX) {
        vy = -((y - (this.height - EDGE_PAN_MARGIN_PX)) / EDGE_PAN_MARGIN_PX) * EDGE_PAN_MAX_SPEED_PX;
      }

      if (Math.abs(vx) < 0.25 && Math.abs(vy) < 0.25) return;

      this.view.offsetX += vx;
      this.view.offsetY += vy;
      this.updateDragPreviewGeometry(st.currentScreen);
      this.render();
      this.edgePanRafId = requestAnimationFrame(step);
    };
    this.edgePanRafId = requestAnimationFrame(step);
  }

  setShowCheckLines(show) {
    this.showCheckLines = Boolean(show);
    this.layerVisibility.checks = Boolean(show);
    this.render();
  }

  setShowLabels(show) {
    this.showLabels = Boolean(show);
    this.render();
  }

  setLayerVisibility(vis) {
    this.layerVisibility = {
      ...this.layerVisibility,
      ...vis
    };
    this.showCheckLines = Boolean(this.layerVisibility.checks);
    this.render();
  }

  isFurnitureVisible(item) {
    return item && item.kind === 'fixed'
      ? Boolean(this.layerVisibility.fixedFurniture)
      : Boolean(this.layerVisibility.movableFurniture);
  }

  setBranchPreview(preview) {
    this.branchPreview = preview;
    this.render();
  }

  bindEvents() {
    window.addEventListener('resize', () => this.resize());
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => this.resize());
    }
    if (typeof ResizeObserver !== 'undefined' && this.canvas.parentElement) {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.canvas.parentElement);
    }

    this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.canvas.addEventListener('pointerup', (e) => this.onPointerUp(e));
    this.canvas.addEventListener('pointercancel', (e) => this.onPointerCancel(e));
    this.canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.width = rect.width;
    this.height = rect.height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);

    if (!this.hasInitializedView) {
      this.view.offsetX = this.width * 0.25;
      this.view.offsetY = this.height * 0.72;
      this.view.scale = Math.max(0.6, Math.min(1.4, this.width / 360));
      this.hasInitializedView = true;
    }
    this.render();
    this.updateScaleHud();
  }

  zoomBy(factor, centerScreen = null) {
    const cx = centerScreen ? centerScreen.x : this.width / 2;
    const cy = centerScreen ? centerScreen.y : this.height / 2;
    const worldBefore = screenToWorld({ x: cx, y: cy }, this.view);
    const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, this.view.scale * factor));
    this.view.scale = nextScale;
    this.view.offsetX = cx - worldBefore.x * nextScale;
    this.view.offsetY = cy + worldBefore.y * nextScale;
    this.render();
    this.updateScaleHud();
  }

  fitToContent() {
    const bounds = computeProjectBounds(this.store.project);
    if (!bounds) {
      this.view.scale = Math.max(0.6, Math.min(1.4, this.width / 360));
      this.view.offsetX = this.width * 0.25;
      this.view.offsetY = this.height * 0.72;
      this.render();
      this.updateScaleHud();
      return;
    }

    const padX = Math.max(48, this.width * 0.14);
    const padY = Math.max(64, this.height * 0.16);
    const availW = Math.max(80, this.width - padX * 2);
    const availH = Math.max(80, this.height - padY * 2);

    const w = Math.max(bounds.width, 20);
    const h = Math.max(bounds.height, 20);
    const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.min(availW / w, availH / h)));

    const midX = (bounds.minX + bounds.maxX) / 2;
    const midY = (bounds.minY + bounds.maxY) / 2;
    this.view.scale = nextScale;
    this.view.offsetX = this.width / 2 - midX * nextScale;
    this.view.offsetY = this.height / 2 + midY * nextScale;

    this.render();
    this.updateScaleHud();
  }

  updateScaleHud() {
    if (this.cb && this.cb.onViewChange) {
      const stepCm = chooseGridStepCm(this.view.scale);
      const barPx = stepCm * this.view.scale;
      this.cb.onViewChange({ scale: this.view.scale, stepCm, barPx });
    }
  }

  getLocalPoint(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  onWheel(e) {
    e.preventDefault();
    const pt = this.getLocalPoint(e);
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    this.zoomBy(factor, pt);
  }

  onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    this.canvas.setPointerCapture(e.pointerId);
    const pt = this.getLocalPoint(e);
    this.pointers.set(e.pointerId, { x: pt.x, y: pt.y, pointerType: e.pointerType });

    // 雙指進入縮放/平移模式，立刻取消單指草稿避免誤畫
    if (this.pointers.size === 2) {
      this.clearLongPressTimer();
      this.stopEdgePan();
      this.dragState = null;
      this.lastTapInfo = null;
      const [pA, pB] = Array.from(this.pointers.values());
      this.pinchState = {
        startDist: Math.max(10, Math.hypot(pB.x - pA.x, pB.y - pA.y)),
        startMid: { x: (pA.x + pB.x) / 2, y: (pA.y + pB.y) / 2 },
        startView: { ...this.view }
      };
      this.render();
      return;
    }

    if (this.pointers.size > 2) return;

    const worldPt = screenToWorld(pt, this.view);
    const project = this.store.project;

    // 偵測 Google Maps 風格：快點兩下並按住，往上滑放大、往下滑縮小
    const now = performance.now();
    if (
      this.lastTapInfo &&
      now - this.lastTapInfo.time <= DOUBLE_TAP_WINDOW_MS &&
      Math.hypot(pt.x - this.lastTapInfo.x, pt.y - this.lastTapInfo.y) <= DOUBLE_TAP_RADIUS_PX
    ) {
      this.lastTapInfo = null;
      this.dragState = {
        kind: 'one-finger-zoom',
        pointerId: e.pointerId,
        anchorScreen: pt,
        anchorWorld: worldPt,
        startY: pt.y,
        currentY: pt.y,
        startScale: this.view.scale,
        moved: false
      };
      this.render();
      return;
    }

    if (this.mode === 'pan') {
      this.dragState = {
        kind: 'pan',
        pointerId: e.pointerId,
        downScreen: pt,
        startScreen: pt,
        lastScreen: pt,
        moved: false
      };
      return;
    }

    // 若已選取某家具（亮藍框狀態）且手指標準到該家具，任意非平移模式下皆可直接單指拖移位置
    if (
      this.store.selectedFurnitureId &&
      (this.mode === 'draw' || this.mode === 'furniture')
    ) {
      const hitSelFurn = findNearestFurniture(
        worldPt,
        project,
        this.view,
        18,
        (f) => f.id === this.store.selectedFurnitureId && this.isFurnitureVisible(f)
      );
      if (hitSelFurn) {
        this.dragState = {
          kind: 'drag-furniture',
          pointerId: e.pointerId,
          downScreen: pt,
          moved: false,
          furnitureId: hitSelFurn.furniture.id,
          startX: hitSelFurn.furniture.x,
          startY: hitSelFurn.furniture.y,
          grabWorld: worldPt,
          historyPushed: false
        };
        this.render();
        return;
      }
    }

    if (this.store.selectedOpening) {
      const selOp = this.store.selectedOpening;
      const hitOp = findNearestOpening(worldPt, project, this.view, 22);
      if (hitOp && hitOp.segment.id === selOp.segmentId && hitOp.opening.id === selOp.openingId) {
        const seg = hitOp.segment;
        const op = hitOp.opening;
        const ep = getSegmentEndpoints(seg, nodeMap);
        const segLen = ep ? distance(ep.p1, ep.p2) : 0;
        if (ep && segLen > 1e-6) {
          this.dragState = {
            kind: 'drag-opening',
            pointerId: e.pointerId,
            downScreen: pt,
            moved: false,
            segmentId: seg.id,
            openingId: op.id,
            startOffset: Number(op.offsetFromStartCm) || 0,
            ux: (ep.p2.x - ep.p1.x) / segLen,
            uy: (ep.p2.y - ep.p1.y) / segLen,
            grabWorld: worldPt,
            historyPushed: false
          };
          this.render();
          return;
        }
      }
    }

    if (this.store.selectedColumnId && this.layerVisibility.columns) {
      const hitSelCol = findNearestColumn(
        worldPt,
        project,
        this.view,
        22,
        (c) => c.id === this.store.selectedColumnId
      );
      if (hitSelCol) {
        this.dragState = {
          kind: 'drag-column',
          pointerId: e.pointerId,
          downScreen: pt,
          moved: false,
          columnId: hitSelCol.column.id,
          startX: hitSelCol.column.x,
          startY: hitSelCol.column.y,
          grabWorld: worldPt,
          historyPushed: false
        };
        this.render();
        return;
      }
    }

    if (this.store.selectedCheckLineId && this.layerVisibility.checks) {
      const hitSelCheck = findNearestCheckLine(worldPt, project, this.view, 24);
      if (hitSelCheck && hitSelCheck.checkLine.id === this.store.selectedCheckLineId && canShiftCheckLine(hitSelCheck.checkLine)) {
        this.dragState = {
          kind: 'drag-checkline',
          pointerId: e.pointerId,
          downScreen: pt,
          moved: false,
          checkLineId: hitSelCheck.checkLine.id,
          origStart: { ...hitSelCheck.checkLine.start },
          origEnd: { ...hitSelCheck.checkLine.end },
          grabWorld: worldPt,
          historyPushed: false
        };
        this.render();
        return;
      }
    }

    if (this.store.selectedRefLineId && this.layerVisibility.refLines) {
      const rl = ((project.extensions && project.extensions.refLines) || []).find(
        (r) => r.id === this.store.selectedRefLineId
      );
      if (rl && this.distPointToSegmentPx(worldPt, rl.p1, rl.p2) <= 22) {
        this.dragState = {
          kind: 'drag-refline',
          pointerId: e.pointerId,
          downScreen: pt,
          moved: false,
          refLineId: rl.id,
          lastWorld: worldPt,
          historyPushed: false
        };
        this.render();
        return;
      }
    }

    if (this.mode === 'draw') {
      // 方案二：按住既有端點立即拉出新牆；空白處滑動則為單指平移，長按空白 0.3s 才起筆另建新牆
      const nearNode = findNearestNode(worldPt, project, this.view, NODE_DRAW_HIT_RADIUS_PX);
      if (nearNode) {
        const startWorld = { x: nearNode.node.x, y: nearNode.node.y };
        this.dragState = {
          kind: 'draw',
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          downScreen: pt,
          currentScreen: pt,
          moved: false,
          longPressed: false,
          startNodeId: nearNode.node.id,
          startWorld,
          connectedFromActive: false,
          previewEndWorld: startWorld,
          snappedAngleDeg: 0,
          previewLengthCm: 0,
          snapEndNode: null
        };
        this.render();
        return;
      }

      const pendingState = {
        kind: 'draw-pending',
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        downScreen: pt,
        startScreen: pt,
        lastScreen: pt,
        currentScreen: pt,
        worldPt,
        moved: false
      };
      this.dragState = pendingState;
      this.clearLongPressTimer();
      this.longPressTimer = setTimeout(() => {
        this.longPressTimer = null;
        if (this.dragState !== pendingState || pendingState.moved) return;
        try {
          if (navigator && typeof navigator.vibrate === 'function') navigator.vibrate(18);
        } catch (_) {}
        this.dragState = {
          kind: 'draw',
          pointerId: pendingState.pointerId,
          pointerType: pendingState.pointerType,
          downScreen: pendingState.downScreen,
          currentScreen: pendingState.currentScreen,
          moved: false,
          longPressed: true,
          startNodeId: null,
          startWorld: pendingState.worldPt,
          connectedFromActive: false,
          previewEndWorld: pendingState.worldPt,
          snappedAngleDeg: 0,
          previewLengthCm: 0,
          snapEndNode: null
        };
        this.render();
      }, LONG_PRESS_DRAW_MS);
      return;
    }

    if (this.mode === 'check' || this.mode === 'beam' || this.mode === 'ref_line') {
      // 統一單手手勢：按在端點或牆線上立即起筆；空白處滑動＝平移，長按 0.3s＝自由起筆
      const nearNode = findNearestNode(worldPt, project, this.view, 30);
      const nearSeg = nearNode ? null : findNearestSegment(worldPt, project, this.view, 24);
      if (nearNode || nearSeg) {
        const startSnap = snapCheckEndpoint(worldPt, project, this.view, null, 0);
        this.dragState = {
          kind: this.mode,
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          downScreen: pt,
          currentScreen: pt,
          moved: false,
          startSnap,
          endSnap: startSnap,
          previewLengthCm: 0
        };
        this.render();
        return;
      }

      const targetMode = this.mode;
      const pendingState = {
        kind: 'draw-pending',
        pendingMode: targetMode,
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        downScreen: pt,
        startScreen: pt,
        lastScreen: pt,
        currentScreen: pt,
        worldPt,
        moved: false
      };
      this.dragState = pendingState;
      this.clearLongPressTimer();
      this.longPressTimer = setTimeout(() => {
        this.longPressTimer = null;
        if (this.dragState !== pendingState || pendingState.moved) return;
        try {
          if (navigator && typeof navigator.vibrate === 'function') navigator.vibrate(18);
        } catch (_) {}
        const startSnap = snapCheckEndpoint(pendingState.worldPt, project, this.view, null, 0);
        this.dragState = {
          kind: targetMode,
          pointerId: pendingState.pointerId,
          pointerType: pendingState.pointerType,
          downScreen: pendingState.downScreen,
          currentScreen: pendingState.currentScreen,
          moved: false,
          longPressed: true,
          startSnap,
          endSnap: startSnap,
          previewLengthCm: 0
        };
        this.render();
      }, LONG_PRESS_DRAW_MS);
      return;
    }

    // 在任何互動模式下（排除 pan/voice_pin），若點中「已選取的家具或獨立柱」皆可直接拖曳移動
    if (this.store.selectedFurnitureId) {
      const selFurn = ((project.extensions && project.extensions.furniture) || []).find(
        (f) => f.id === this.store.selectedFurnitureId
      );
      if (selFurn && this.isFurnitureVisible(selFurn)) {
        const hitFurn = findNearestFurniture(worldPt, project, this.view, 22, (f) => f.id === selFurn.id);
        if (hitFurn) {
          this.dragState = {
            kind: 'drag-furniture',
            pointerId: e.pointerId,
            downScreen: pt,
            moved: false,
            furnitureId: selFurn.id,
            startX: selFurn.x,
            startY: selFurn.y,
            grabWorld: worldPt,
            historyPushed: false
          };
          this.render();
          return;
        }
      }
    }

    if (this.store.selectedOpening) {
      const selOp = this.store.selectedOpening;
      const hitOp = findNearestOpening(worldPt, project, this.view, 22);
      if (hitOp && hitOp.segment.id === selOp.segmentId && hitOp.opening.id === selOp.openingId) {
        const seg = hitOp.segment;
        const op = hitOp.opening;
        const ep = getSegmentEndpoints(seg, nodeMap);
        const segLen = ep ? distance(ep.p1, ep.p2) : 0;
        if (ep && segLen > 1e-6) {
          this.dragState = {
            kind: 'drag-opening',
            pointerId: e.pointerId,
            downScreen: pt,
            moved: false,
            segmentId: seg.id,
            openingId: op.id,
            startOffset: Number(op.offsetFromStartCm) || 0,
            ux: (ep.p2.x - ep.p1.x) / segLen,
            uy: (ep.p2.y - ep.p1.y) / segLen,
            grabWorld: worldPt,
            historyPushed: false
          };
          this.render();
          return;
        }
      }
    }

    if (this.store.selectedColumnId && this.layerVisibility.columns) {
      const selCol = ((project.extensions && project.extensions.columns) || []).find(
        (c) => c.id === this.store.selectedColumnId
      );
      if (selCol) {
        const hitCol = findNearestColumn(worldPt, project, this.view, 22, (c) => c.id === selCol.id);
        if (hitCol) {
          this.dragState = {
            kind: 'drag-column',
            pointerId: e.pointerId,
            downScreen: pt,
            moved: false,
            columnId: selCol.id,
            startX: selCol.x,
            startY: selCol.y,
            grabWorld: worldPt,
            historyPushed: false
          };
          this.render();
          return;
        }
      }
    }

    if (this.mode === 'furniture' || this.mode === 'column') {
      // 方案 A 統一單手手勢：滑動＝單指平移、雙擊按住＝單指縮放、空白處長按 0.3s＝放置新物件
      const targetMode = this.mode;
      const pendingState = {
        kind: 'draw-pending',
        pendingMode: targetMode,
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        downScreen: pt,
        startScreen: pt,
        lastScreen: pt,
        currentScreen: pt,
        worldPt,
        moved: false
      };
      this.dragState = pendingState;
      this.clearLongPressTimer();
      this.longPressTimer = setTimeout(() => {
        this.longPressTimer = null;
        if (this.dragState !== pendingState || pendingState.moved) return;
        try {
          if (navigator && typeof navigator.vibrate === 'function') navigator.vibrate(18);
        } catch (_) {}
        this.dragState = null;
        this.lastTapInfo = null;
        if (targetMode === 'furniture' && this.cb && this.cb.onPlaceFurnitureAt) {
          this.cb.onPlaceFurnitureAt(pendingState.worldPt);
        } else if (targetMode === 'column' && this.cb && this.cb.onPlaceColumnAt) {
          this.cb.onPlaceColumnAt(pendingState.worldPt);
        }
        this.render();
      }, LONG_PRESS_DRAW_MS);
      return;
    }

    if (this.mode === 'voice_pin') {
      this.dragState = {
        kind: 'voice_pin',
        pointerId: e.pointerId,
        downScreen: pt,
        moved: false,
        worldPt
      };
      return;
    }

    if (this.mode === 'ceiling_zone') {
      const nearNode = findNearestNode(worldPt, project, this.view, 30);
      const nearSeg = nearNode ? null : findNearestSegment(worldPt, project, this.view, 24);
      if (nearNode || nearSeg) {
        const startSnap = snapCheckEndpoint(worldPt, project, this.view, null, 0);
        this.dragState = {
          kind: 'ceiling_zone',
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          downScreen: pt,
          currentScreen: pt,
          moved: false,
          startWorld: startSnap.anchor,
          endWorld: startSnap.anchor,
          rect: { x: startSnap.anchor.x, y: startSnap.anchor.y, widthCm: 0, depthCm: 0 },
          endLabel: startSnap.label
        };
        this.render();
        return;
      }

      const pendingState = {
        kind: 'draw-pending',
        pendingMode: 'ceiling_zone',
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        downScreen: pt,
        startScreen: pt,
        lastScreen: pt,
        currentScreen: pt,
        worldPt,
        moved: false
      };
      this.dragState = pendingState;
      this.clearLongPressTimer();
      this.longPressTimer = setTimeout(() => {
        this.longPressTimer = null;
        if (this.dragState !== pendingState || pendingState.moved) return;
        try {
          if (navigator && typeof navigator.vibrate === 'function') navigator.vibrate(18);
        } catch (_) {}
        const startSnap = snapCheckEndpoint(pendingState.worldPt, project, this.view, null, 0);
        this.dragState = {
          kind: 'ceiling_zone',
          pointerId: pendingState.pointerId,
          pointerType: pendingState.pointerType,
          downScreen: pendingState.downScreen,
          currentScreen: pendingState.currentScreen,
          moved: false,
          longPressed: true,
          startWorld: startSnap.anchor,
          endWorld: startSnap.anchor,
          rect: { x: startSnap.anchor.x, y: startSnap.anchor.y, widthCm: 0, depthCm: 0 },
          endLabel: startSnap.label
        };
        this.render();
      }, LONG_PRESS_DRAW_MS);
    }
  }

  onPointerMove(e) {
    if (!this.pointers.has(e.pointerId)) return;
    const pt = this.getLocalPoint(e);
    this.pointers.set(e.pointerId, { x: pt.x, y: pt.y, pointerType: e.pointerType });

    // 雙指捏合縮放＋平移
    if (this.pointers.size === 2 && this.pinchState) {
      const [pA, pB] = Array.from(this.pointers.values());
      const curDist = Math.max(10, Math.hypot(pB.x - pA.x, pB.y - pA.y));
      const curMid = { x: (pA.x + pB.x) / 2, y: (pA.y + pB.y) / 2 };

      const ratio = curDist / this.pinchState.startDist;
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, this.pinchState.startView.scale * ratio));
      const startMidWorld = screenToWorld(this.pinchState.startMid, this.pinchState.startView);

      this.view.scale = nextScale;
      this.view.offsetX = curMid.x - startMidWorld.x * nextScale;
      this.view.offsetY = curMid.y + startMidWorld.y * nextScale;

      this.render();
      this.updateScaleHud();
      return;
    }

    if (!this.dragState || this.dragState.pointerId !== e.pointerId) return;

    // 單指雙擊按住上下滑縮放：向上滑（dy < 0）放大、向下滑（dy > 0）縮小
    if (this.dragState.kind === 'one-finger-zoom') {
      const dy = pt.y - this.dragState.startY;
      if (Math.abs(dy) > 6) this.dragState.moved = true;
      this.dragState.currentY = pt.y;

      const factor = Math.exp(-dy * ONE_FINGER_ZOOM_SENSITIVITY);
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, this.dragState.startScale * factor));
      this.view.scale = nextScale;
      this.view.offsetX = this.dragState.anchorScreen.x - this.dragState.anchorWorld.x * nextScale;
      this.view.offsetY = this.dragState.anchorScreen.y + this.dragState.anchorWorld.y * nextScale;

      this.render();
      this.updateScaleHud();
      return;
    }

    if (this.dragState.kind === 'draw-pending') {
      if (Math.hypot(pt.x - this.dragState.startScreen.x, pt.y - this.dragState.startScreen.y) > 6) {
        // 長按尚未觸發即開始滑動：轉為 Google Maps 風格單指平移畫布
        this.clearLongPressTimer();
        const dx = pt.x - this.dragState.lastScreen.x;
        const dy = pt.y - this.dragState.lastScreen.y;
        this.dragState = {
          kind: 'pan',
          pointerId: this.dragState.pointerId,
          downScreen: this.dragState.downScreen,
          startScreen: this.dragState.startScreen,
          lastScreen: pt,
          moved: true
        };
        this.view.offsetX += dx;
        this.view.offsetY += dy;
        this.render();
      }
      return;
    }

    if (this.dragState.kind === 'pan') {
      const dx = pt.x - this.dragState.lastScreen.x;
      const dy = pt.y - this.dragState.lastScreen.y;
      if (Math.hypot(pt.x - this.dragState.startScreen.x, pt.y - this.dragState.startScreen.y) > 5) {
        this.dragState.moved = true;
      }
      this.view.offsetX += dx;
      this.view.offsetY += dy;
      this.dragState.lastScreen = pt;
      this.render();
      return;
    }

    const dragDistPx = Math.hypot(pt.x - this.dragState.downScreen.x, pt.y - this.dragState.downScreen.y);
    if (dragDistPx > 12) this.dragState.moved = true;
    this.dragState.currentScreen = pt;

    if (this.dragState.kind === 'drag-furniture') {
      if (dragDistPx > 8) this.dragState.moved = true;
      if (this.dragState.moved) {
        if (!this.dragState.historyPushed) {
          this.store.pushHistory();
          this.dragState.historyPushed = true;
        }
        const curWorld = screenToWorld(pt, this.view);
        const dx = curWorld.x - this.dragState.grabWorld.x;
        const dy = curWorld.y - this.dragState.grabWorld.y;
        const item = ((this.store.project.extensions && this.store.project.extensions.furniture) || []).find(
          (f) => f.id === this.dragState.furnitureId
        );
        const rawX = this.dragState.startX + dx;
        const rawY = this.dragState.startY + dy;
        let nextX = rawX;
        let nextY = rawY;
        if (item) {
          const snapped = snapObjectToWallsAndNeighbors({
            item: { ...item, x: rawX, y: rawY },
            isColumn: false,
            project: this.store.project,
            view: this.view,
            thresholdPx: 12,
            maxWorldCm: 8
          });
          nextX = snapped.x;
          nextY = snapped.y;
          this.dragSnapGuides = snapped.guides || [];
          const bypassGroup = Boolean(this.cb && this.cb.isGroupBypassMode && this.cb.isGroupBypassMode());
          if (item.groupId && !bypassGroup) {
            this.store.moveGroup(item.groupId, nextX - item.x, nextY - item.y, { recordHistory: false });
          } else {
            this.store.updateFurniture(
              this.dragState.furnitureId,
              { x: nextX, y: nextY },
              { recordHistory: false }
            );
          }
        }
        this.render();
      }
      return;
    }

    if (this.dragState.kind === 'drag-column') {
      if (dragDistPx > 8) this.dragState.moved = true;
      if (this.dragState.moved) {
        if (!this.dragState.historyPushed) {
          this.store.pushHistory();
          this.dragState.historyPushed = true;
        }
        const curWorld = screenToWorld(pt, this.view);
        const dx = curWorld.x - this.dragState.grabWorld.x;
        const dy = curWorld.y - this.dragState.grabWorld.y;
        const item = ((this.store.project.extensions && this.store.project.extensions.columns) || []).find(
          (c) => c.id === this.dragState.columnId
        );
        const rawX = this.dragState.startX + dx;
        const rawY = this.dragState.startY + dy;
        let nextX = rawX;
        let nextY = rawY;
        if (item) {
          const snapped = snapObjectToWallsAndNeighbors({
            item: { ...item, x: rawX, y: rawY },
            isColumn: true,
            project: this.store.project,
            view: this.view,
            thresholdPx: 12,
            maxWorldCm: 8
          });
          nextX = snapped.x;
          nextY = snapped.y;
          this.dragSnapGuides = snapped.guides || [];
          const bypassGroup = Boolean(this.cb && this.cb.isGroupBypassMode && this.cb.isGroupBypassMode());
          if (item.groupId && !bypassGroup) {
            this.store.moveGroup(item.groupId, nextX - item.x, nextY - item.y, { recordHistory: false });
          } else {
            this.store.updateColumn(
              this.dragState.columnId,
              { x: nextX, y: nextY },
              { recordHistory: false }
            );
          }
        }
        this.render();
      }
      return;
    }

    if (this.dragState.kind === 'drag-checkline') {
      if (dragDistPx > 8) this.dragState.moved = true;
      if (this.dragState.moved) {
        const curWorld = screenToWorld(pt, this.view);
        const deltaWorld = {
          x: curWorld.x - this.dragState.grabWorld.x,
          y: curWorld.y - this.dragState.grabWorld.y
        };
        const baseCheck = {
          id: this.dragState.checkLineId,
          start: this.dragState.origStart,
          end: this.dragState.origEnd
        };
        const shifted = computeShiftedCheckLineAnchors({
          checkLine: baseCheck,
          project: this.store.project,
          deltaWorld
        });
        if (shifted) {
          if (!this.dragState.historyPushed) {
            this.store.pushHistory();
            this.dragState.historyPushed = true;
          }
          this.store.moveCheckLine(
            this.dragState.checkLineId,
            { start: shifted.start, end: shifted.end },
            { recordHistory: false }
          );
          this.render();
        }
      }
      return;
    }

    if (this.dragState.kind === 'drag-opening') {
      if (dragDistPx > 8) this.dragState.moved = true;
      if (this.dragState.moved) {
        const seg = (this.store.project.segments || []).find((s) => s.id === this.dragState.segmentId);
        const op = seg && Array.isArray(seg.openings)
          ? seg.openings.find((o) => o.id === this.dragState.openingId)
          : null;
        if (seg && op) {
          if (!this.dragState.historyPushed) {
            this.store.pushHistory();
            this.dragState.historyPushed = true;
          }
          const curWorld = screenToWorld(pt, this.view);
          const dx = curWorld.x - this.dragState.grabWorld.x;
          const dy = curWorld.y - this.dragState.grabWorld.y;
          const deltaAlong = dx * this.dragState.ux + dy * this.dragState.uy;
          const desired = this.dragState.startOffset + deltaAlong;
          const resolved = resolveNonOverlappingOpeningOffset(seg, op.id, op.widthCm, desired, { snapCm: 1.5 });
          if (resolved) {
            this.store.updateOpening(seg.id, op.id, { offsetFromStartCm: resolved.offset }, { recordHistory: false });
          }
          this.render();
        }
      }
      return;
    }

    if (this.dragState.kind === 'drag-refline') {
      if (dragDistPx > 8) this.dragState.moved = true;
      if (this.dragState.moved) {
        if (!this.dragState.historyPushed) {
          this.store.pushHistory();
          this.dragState.historyPushed = true;
        }
        const curWorld = screenToWorld(pt, this.view);
        const dx = curWorld.x - this.dragState.lastWorld.x;
        const dy = curWorld.y - this.dragState.lastWorld.y;
        this.dragState.lastWorld = curWorld;
        this.store.moveRefLine(this.dragState.refLineId, dx, dy, { recordHistory: false });
        this.render();
      }
      return;
    }

    if (this.dragState.kind === 'place-furniture' && this.dragState.moved) {
      const touchOffsetY = this.dragState.pointerType === 'touch' ? -28 : 0;
      const aimedPt = { x: pt.x, y: pt.y + touchOffsetY };
      const worldPt = screenToWorld(aimedPt, this.view);
      const s = this.dragState.startWorld;
      this.dragState.rect = {
        x: (s.x + worldPt.x) / 2,
        y: (s.y + worldPt.y) / 2,
        widthCm: Math.abs(worldPt.x - s.x),
        depthCm: Math.abs(worldPt.y - s.y)
      };
      this.render();
      return;
    }

    if (this.updateDragPreviewGeometry(pt)) {
      this.ensureEdgePanLoop();
      this.render();
    }
  }

  updateDragPreviewGeometry(pt) {
    if (!this.dragState || !this.dragState.moved) return false;
    const touchOffsetY = this.dragState.pointerType === 'touch' ? -28 : 0;
    const project = this.store.project;

    if (this.dragState.kind === 'draw') {
      const angleSnap = project.settings.angleSnapDeg;
      let rawDxWorld;
      let rawDyWorld;

      if (this.dragState.connectedFromActive) {
        const downWorld = screenToWorld(this.dragState.downScreen, this.view);
        const curWorld = screenToWorld(pt, this.view);
        rawDxWorld = curWorld.x - downWorld.x;
        rawDyWorld = curWorld.y - downWorld.y;
      } else {
        const aimedPt = { x: pt.x, y: pt.y + touchOffsetY };
        const rawTargetWorld = screenToWorld(aimedPt, this.view);
        rawDxWorld = rawTargetWorld.x - this.dragState.startWorld.x;
        rawDyWorld = rawTargetWorld.y - this.dragState.startWorld.y;
      }

      const rawLen = Math.hypot(rawDxWorld, rawDyWorld);
      const rawDeg = radToDeg(Math.atan2(rawDyWorld, rawDxWorld));
      const snappedDeg = snapAngleDeg(rawDeg, angleSnap);
      const rad = degToRad(snappedDeg);

      let previewEndWorld = {
        x: this.dragState.startWorld.x + Math.cos(rad) * rawLen,
        y: this.dragState.startWorld.y + Math.sin(rad) * rawLen
      };
      let snapEndNode = null;

      const nearEnd = findNearestNode(previewEndWorld, project, this.view, 26, this.dragState.startNodeId);
      if (nearEnd) {
        snapEndNode = nearEnd.node;
        previewEndWorld = { x: nearEnd.node.x, y: nearEnd.node.y };
        this.dragState.snappedAngleDeg = radToDeg(
          Math.atan2(previewEndWorld.y - this.dragState.startWorld.y, previewEndWorld.x - this.dragState.startWorld.x)
        );
      } else {
        this.dragState.snappedAngleDeg = snappedDeg;
      }

      this.dragState.previewEndWorld = previewEndWorld;
      this.dragState.previewLengthCm = distance(this.dragState.startWorld, previewEndWorld);
      this.dragState.snapEndNode = snapEndNode;
      return true;
    }

    if (this.dragState.kind === 'check' || this.dragState.kind === 'beam' || this.dragState.kind === 'ref_line') {
      const aimedPt = { x: pt.x, y: pt.y + touchOffsetY };
      const worldPt = screenToWorld(aimedPt, this.view);
      const angleSnap = project.settings.angleSnapDeg;
      let endSnap = snapCheckEndpoint(worldPt, project, this.view, this.dragState.startSnap.anchor, angleSnap);

      if ((this.dragState.kind === 'beam' || this.dragState.kind === 'ref_line') && endSnap.snapKind === 'free' && angleSnap > 0) {
        const s = this.dragState.startSnap.anchor;
        const rawLen = Math.hypot(worldPt.x - s.x, worldPt.y - s.y);
        const rawDeg = radToDeg(Math.atan2(worldPt.y - s.y, worldPt.x - s.x));
        const snappedDeg = snapAngleDeg(rawDeg, angleSnap);
        const rad = degToRad(snappedDeg);
        endSnap = {
          anchor: {
            type: 'free',
            nodeId: null,
            segmentId: null,
            t: null,
            x: s.x + Math.cos(rad) * rawLen,
            y: s.y + Math.sin(rad) * rawLen
          },
          snapKind: 'free',
          label: `${snappedDeg}°`
        };
      }

      this.dragState.endSnap = endSnap;
      this.dragState.previewLengthCm = distance(this.dragState.startSnap.anchor, endSnap.anchor);
      return true;
    }

    if (this.dragState.kind === 'ceiling_zone') {
      const aimedPt = { x: pt.x, y: pt.y + touchOffsetY };
      const worldPt = screenToWorld(aimedPt, this.view);
      const endSnap = snapCheckEndpoint(worldPt, project, this.view, null, 0);
      const s = this.dragState.startWorld;
      const ePt = endSnap.anchor;
      this.dragState.endWorld = ePt;
      this.dragState.endLabel = endSnap.label;
      this.dragState.rect = {
        x: Math.min(s.x, ePt.x),
        y: Math.min(s.y, ePt.y),
        widthCm: Math.abs(ePt.x - s.x),
        depthCm: Math.abs(ePt.y - s.y)
      };
      return true;
    }

    return false;
  }

  onPointerUp(e) {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) {
      this.pinchState = null;
    }

    if (!this.dragState || this.dragState.pointerId !== e.pointerId) return;
    this.clearLongPressTimer();
    this.stopEdgePan();
    this.dragSnapGuides = [];
    const state = this.dragState;
    this.dragState = null;

    const pt = this.getLocalPoint(e);
    const worldPt = screenToWorld(pt, this.view);

    // 單指雙擊按住縮放結束（若雙擊未拖曳則比照 Google Maps 放大 1.5x）
    if (state.kind === 'one-finger-zoom') {
      if (!state.moved) {
        this.zoomBy(1.5, state.anchorScreen);
      }
      this.render();
      return;
    }

    // 空白處長按起筆後未拖曳即放手：單純取消該次起筆，不誤觸開窗
    if (state.longPressed && !state.moved) {
      this.render();
      return;
    }

    // 輕點（未拖曳）：選取既有檢核線、線段，或點節點設為下一個接續起點
    if (!state.moved) {
      const openedModal = this.handleTap(worldPt);
      if (!openedModal) {
        this.lastTapInfo = { time: performance.now(), x: pt.x, y: pt.y };
      } else {
        this.lastTapInfo = null;
      }
      this.render();
      return;
    }

    this.lastTapInfo = null;

    if (state.kind === 'draw' && state.previewLengthCm > 0.2) {
      if (this.cb && this.cb.onFinishDrawSegment) {
        this.cb.onFinishDrawSegment({
          startNodeId: state.startNodeId,
          startPoint: state.startWorld,
          angleDeg: state.snappedAngleDeg,
          approxLengthCm: state.previewLengthCm,
          snapEndNodeId: state.snapEndNode ? state.snapEndNode.id : null
        });
      }
    } else if (state.kind === 'check' && state.previewLengthCm > 0.2) {
      if (this.cb && this.cb.onFinishDrawCheckLine) {
        this.cb.onFinishDrawCheckLine({
          start: state.startSnap.anchor,
          end: state.endSnap.anchor,
          computedLengthCm: state.previewLengthCm
        });
      }
    } else if (state.kind === 'beam' && state.previewLengthCm > 0.2) {
      if (this.cb && this.cb.onFinishDrawBeam) {
        this.cb.onFinishDrawBeam({
          start: state.startSnap.anchor,
          end: state.endSnap.anchor,
          lengthCm: state.previewLengthCm
        });
      }
    } else if (state.kind === 'ref_line') {
      const p1 = state.startSnap && state.startSnap.anchor;
      const p2 = state.endSnap && state.endSnap.anchor;
      if (p1 && p2 && distance(p1, p2) > 0.5 && this.cb && this.cb.onFinishDrawRefLine) {
        this.cb.onFinishDrawRefLine({ p1, p2 });
      }
    } else if (state.kind === 'ceiling_zone' && state.rect.widthCm >= 5 && state.rect.depthCm >= 5) {
      if (this.cb && this.cb.onFinishDrawCeilingZone) {
        this.cb.onFinishDrawCeilingZone(state.rect);
      }
    } else if (state.kind === 'place-furniture' && state.rect.widthCm >= 10 && state.rect.depthCm >= 10) {
      if (this.cb && this.cb.onPlaceFurnitureBox) {
        this.cb.onPlaceFurnitureBox(state.rect);
      }
    }

    this.render();
  }

  onPointerCancel(e) {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchState = null;
    if (this.dragState && this.dragState.pointerId === e.pointerId) {
      this.clearLongPressTimer();
      this.stopEdgePan();
      this.dragSnapGuides = [];
      this.dragState = null;
    }
    this.render();
  }

  handleTap(worldPt) {
    const project = this.store.project;

    // 0. 若目前有選取牆線，優先檢查是否點擊牆線兩側的「偏心方向箭頭手柄」
    if (this.store.selectedSegmentId) {
      const hitSide = findHitWallSideHandle(worldPt, project, this.store.selectedSegmentId, this.view, 24);
      if (hitSide && this.cb && this.cb.onQuickSetWallSide) {
        this.cb.onQuickSetWallSide(this.store.selectedSegmentId, hitSide);
        return true;
      }
    }

    // 1. 優先檢查是否點到現場錄音圖釘（位置標記點，隱藏時略過避免誤觸）
    if (this.layerVisibility.voicePins) {
      const hitPin = findNearestVoicePin(worldPt, project, this.view, 22);
      if (hitPin) {
        this.store.clearSelections({ notify: false });
        this.store.selectedVoiceNoteId = hitPin.voiceNote.id;
        if (this.cb && this.cb.onSelectVoicePin) {
          this.cb.onSelectVoicePin(hitPin.voiceNote);
        }
        return true;
      }
    }

    // 2. 錄音圖釘擺放模式：在畫布任一點一下即落點
    if (this.mode === 'voice_pin') {
      if (this.cb && this.cb.onPlaceVoicePinAt) {
        this.cb.onPlaceVoicePinAt(worldPt);
      }
      return true;
    }

    // 3. 若開啟顯示檢核線，檢查是否點到檢核線：首次輕點先選取（可上下／左右平移），再點一次開編輯視窗
    if (this.layerVisibility.checks) {
      const hitCheck = findNearestCheckLine(worldPt, project, this.view, 22);
      if (hitCheck) {
        const isAlreadySel = this.store.selectedCheckLineId === hitCheck.checkLine.id;
        if (isAlreadySel) {
          if (this.cb && this.cb.onSelectCheckLine) {
            this.cb.onSelectCheckLine(hitCheck.checkLine);
          }
        } else {
          this.store.selectCheckLine(hitCheck.checkLine.id);
        }
        return true;
      }
    }

    // 4. 檢查是否點到外露梁（隱藏時不攔截點擊）
    if (this.layerVisibility.beams) {
      const hitBeam = findNearestBeam(worldPt, project, this.view, 22);
      if (hitBeam) {
        this.store.clearSelections({ notify: false });
        this.store.selectedBeamId = hitBeam.beam.id;
        if (this.cb && this.cb.onSelectBeam) {
          this.cb.onSelectBeam(hitBeam.beam);
        }
        return true;
      }
    }

    // 5. 檢查是否點到門窗開口：首次輕點先選取（可一鍵翻轉門開向），再點一次開詳細編輯視窗
    const hitOpening = findNearestOpening(worldPt, project, this.view, 20);
    if (hitOpening) {
      const isAlreadySel =
        this.store.selectedOpening &&
        this.store.selectedOpening.segmentId === hitOpening.segment.id &&
        this.store.selectedOpening.openingId === hitOpening.opening.id;
      if (isAlreadySel) {
        if (this.cb && this.cb.onEditOpening) {
          this.cb.onEditOpening(hitOpening.segment.id, hitOpening.opening.id);
        }
      } else {
        this.store.selectOpening(hitOpening.segment.id, hitOpening.opening.id);
      }
      return true;
    }

    // 6. 畫線模式中點既有節點：快速切換接續起點（方便分支畫隔間）
    if (this.store.selectedRefLineId && this.layerVisibility.refLines) {
      const rl = ((project.extensions && project.extensions.refLines) || []).find(
        (r) => r.id === this.store.selectedRefLineId
      );
      if (rl && this.distPointToSegmentPx(worldPt, rl.p1, rl.p2) <= 22) {
        this.dragState = {
          kind: 'drag-refline',
          pointerId: e.pointerId,
          downScreen: pt,
          moved: false,
          refLineId: rl.id,
          lastWorld: worldPt,
          historyPushed: false
        };
        this.render();
        return;
      }
    }

    if (this.mode === 'draw') {
      const hitNode = findNearestNode(worldPt, project, this.view, 22);
      if (hitNode) {
        this.store.setActiveNode(hitNode.node.id);
        if (this.cb && this.cb.onSelectNode) {
          this.cb.onSelectNode(hitNode.node);
        }
        return false;
      }
    }

    // 7. 點到既有牆線：首次輕點進入選取態（顯示兩側箭頭與左下偏心快捷列），再點一次開尺寸大鍵盤
    const hitSeg = findNearestSegment(worldPt, project, this.view, 22);
    if (hitSeg) {
      const isAlreadySel = this.store.selectedSegmentId === hitSeg.segment.id;
      if (isAlreadySel) {
        if (this.cb && this.cb.onSelectSegment) {
          this.cb.onSelectSegment(hitSeg.segment);
        }
      } else {
        this.store.selectSegment(hitSeg.segment.id);
      }
      return true;
    }

    // 8. 檢查是否點到可見的簡易家具／固定櫃：首次輕點選取（可拖移/距牆/旋轉/鏡射/複製/編組），再點一次開編輯視窗
    const hitFurn = findNearestFurniture(worldPt, project, this.view, 18, (f) => this.isFurnitureVisible(f));
    if (hitFurn) {
      if (this.cb && this.cb.isGroupPickMode && this.cb.isGroupPickMode()) {
        if (this.cb.onToggleGroupMember) {
          this.cb.onToggleGroupMember('furniture', hitFurn.furniture.id);
        }
        return true;
      }
      const isAlreadySel = this.store.selectedFurnitureId === hitFurn.furniture.id;
      if (isAlreadySel) {
        if (this.cb && this.cb.onSelectFurniture) {
          this.cb.onSelectFurniture(hitFurn.furniture);
        }
      } else {
        this.store.selectFurniture(hitFurn.furniture.id);
      }
      return true;
    }

    // 8b. 檢查是否點到獨立柱（S-COL）：首次輕點選取，再點一次開編輯視窗
    if (this.layerVisibility.columns) {
      const hitCol = findNearestColumn(worldPt, project, this.view, 18);
      if (hitCol) {
        if (this.cb && this.cb.isGroupPickMode && this.cb.isGroupPickMode()) {
          if (this.cb.onToggleGroupMember) {
            this.cb.onToggleGroupMember('column', hitCol.column.id);
          }
          return true;
        }
        const isAlreadySel = this.store.selectedColumnId === hitCol.column.id;
        if (isAlreadySel) {
          if (this.cb && this.cb.onSelectColumn) {
            this.cb.onSelectColumn(hitCol.column);
          }
        } else {
          this.store.selectColumn(hitCol.column.id);
        }
        return true;
      }
    }

    // 9. 檢查是否點到局部天花／樓板高低差矩形區
    if (this.layerVisibility.ceilings) {
      const hitZone = findNearestCeilingZone(worldPt, project, this.view, 18);
      if (hitZone) {
        this.store.clearSelections({ notify: false });
        this.store.selectedCeilingZoneId = hitZone.id;
        if (this.cb && this.cb.onSelectCeilingZone) {
          this.cb.onSelectCeilingZone(hitZone);
        }
        return true;
      }
    }

    // 9b. 檢查是否點到輔助參考線 (REF)
    if (this.layerVisibility.refLines) {
      const refLines = (project.extensions && project.extensions.refLines) || [];
      let hitRef = null;
      let bestDist = 20;
      for (const rl of refLines) {
        const d = this.distPointToSegmentPx(worldPt, rl.p1, rl.p2);
        if (d <= bestDist) {
          bestDist = d;
          hitRef = rl;
        }
      }
      if (hitRef) {
        this.store.selectRefLine(hitRef.id);
        return true;
      }
    }

    // 10. 點空白處一律只取消選取（回傳 false 以保留 Google Maps 雙擊按住單指縮放手勢；家具／獨立柱改由長按 0.3s 放置）
    this.store.clearSelections();
    return false;
  }

  // ==================== 繪圖渲染 ====================

  render() {
    const ctx = this.ctx;
    if (!ctx || !this.width || !this.height) return;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.save();
    try {

    // 1. 背景
    ctx.fillStyle = '#0d131a';
    ctx.fillRect(0, 0, this.width, this.height);

    // 2. 動態自適應格線
    this.drawGrid(ctx);

    const project = this.store.project;
    const nodeMap = getNodeMap(project);

    // 3. 空畫布新手引導提示
    if (project.segments.length === 0 && !this.dragState) {
      this.drawEmptyHint(ctx);
    }

    // 3b. 繪製局部天花／樓板高低差矩形區（底層，不遮擋牆線與門窗）
    if (this.layerVisibility.ceilings) {
      const ceilingZones = (project.extensions && project.extensions.ceilings) || [];
      for (const z of ceilingZones) {
        const isSelected = z.id === this.store.selectedCeilingZoneId;
        this.drawCeilingZone(ctx, z, isSelected);
      }
    }

    // 計算目前選取物件所屬的群組 ID（若開啟暫時單選模式則不高亮其他成員）
    const furnitureList = (project.extensions && project.extensions.furniture) || [];
    const columnList = (project.extensions && project.extensions.columns) || [];
    const bypassGroup = Boolean(this.cb && this.cb.isGroupBypassMode && this.cb.isGroupBypassMode());
    let activeGroupId = null;
    if (!bypassGroup) {
      if (this.store.selectedFurnitureId) {
        const sf = furnitureList.find((x) => x.id === this.store.selectedFurnitureId);
        if (sf && sf.groupId) activeGroupId = sf.groupId;
      } else if (this.store.selectedColumnId) {
        const sc = columnList.find((x) => x.id === this.store.selectedColumnId);
        if (sc && sc.groupId) activeGroupId = sc.groupId;
      }
    }

    // 3c. 繪製簡易家具／固定櫃體（依活動家具 / 固定櫃開關獨立隱顯）
    for (const f of furnitureList) {
      if (!this.isFurnitureVisible(f)) continue;
      const isSelected = f.id === this.store.selectedFurnitureId || Boolean(activeGroupId && f.groupId === activeGroupId);
      this.drawFurnitureItem(ctx, f, isSelected);
    }

    // 3d. 繪製獨立柱（S-COL 方柱／圓柱）
    if (this.layerVisibility.columns) {
      for (const col of columnList) {
        const isSelected = col.id === this.store.selectedColumnId || Boolean(activeGroupId && col.groupId === activeGroupId);
        this.drawColumnItem(ctx, col, isSelected);
      }
    }

    // 4. 繪製牆厚雙線體（含相鄰轉角自動斜接）
    const wallGeoms = computeWallGeometries(project, nodeMap);
    for (const wg of wallGeoms) {
      const isSelected = wg.segment.id === this.store.selectedSegmentId;
      this.drawWallThicknessBody(ctx, wg, isSelected);
    }

    // 4b. 繪製已丈量基準線與淨尺寸標籤
    for (const seg of project.segments) {
      const ep = getSegmentEndpoints(seg, nodeMap);
      if (!ep) continue;
      const isSelected = seg.id === this.store.selectedSegmentId;
      this.drawWallSegment(ctx, seg, ep.p1, ep.p2, isSelected);
    }

    // 4c. 繪製門窗開口簡潔 2D 示意（單開門 / 拉門 / 窗戶）
    const openingGeoms = computeOpeningGeometries(project, nodeMap);
    const selOpening = this.store.selectedOpening;
    for (const og of openingGeoms) {
      const isOpSel = Boolean(
        selOpening && selOpening.segmentId === og.segment.id && selOpening.openingId === og.opening.id
      );
      this.drawOpeningSymbol(ctx, og, isOpSel);
    }

    // 拖曳門窗平移時，即時顯示該牆「起／終」標記與門窗兩側距牆角實測距離
    if (this.dragState && this.dragState.kind === 'drag-opening' && this.dragState.moved) {
      const dragSeg = (project.segments || []).find((s) => s.id === this.dragState.segmentId);
      const dragOp = dragSeg && Array.isArray(dragSeg.openings)
        ? dragSeg.openings.find((o) => o.id === this.dragState.openingId)
        : null;
      const ep = dragSeg ? getSegmentEndpoints(dragSeg, nodeMap) : null;
      if (dragSeg && dragOp && ep) {
        const len = Math.max(1e-6, distance(ep.p1, ep.p2));
        const ux = (ep.p2.x - ep.p1.x) / len;
        const uy = (ep.p2.y - ep.p1.y) / len;
        const nx = -uy;
        const ny = ux;
        const offStart = Math.max(0, Number(dragOp.offsetFromStartCm) || 0);
        const widthCm = Math.max(0, Number(dragOp.widthCm) || 0);
        const offEnd = Math.max(0, dragSeg.length - offStart - widthCm);
        this.drawEndpointBadge(ctx, worldToScreen(ep.p1, this.view), '起', '#38bdf8');
        this.drawEndpointBadge(ctx, worldToScreen(ep.p2, this.view), '終', '#fbbf24');

        const drawDistPill = (worldPt, text, accent) => {
          const sp = worldToScreen(worldPt, this.view);
          ctx.save();
          ctx.font = '700 11px sans-serif';
          const padX = 7;
          const tw = ctx.measureText(text).width;
          const bw = tw + padX * 2;
          const bh = 20;
          ctx.fillStyle = 'rgba(13, 19, 26, 0.94)';
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.roundRect(sp.x - bw / 2, sp.y - bh / 2, bw, bh, 6);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#f1f5f9';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, sp.x, sp.y + 0.5);
          ctx.restore();
        };

        const offsetWorld = 24 / Math.max(0.2, this.view.scale);
        const startMid = offStart * 0.5;
        const endMid = offStart + widthCm + offEnd * 0.5;
        drawDistPill(
          { x: ep.p1.x + ux * startMid + nx * offsetWorld, y: ep.p1.y + uy * startMid + ny * offsetWorld },
          `起 ${formatCm(offStart)}`,
          '#38bdf8'
        );
        drawDistPill(
          { x: ep.p1.x + ux * endMid + nx * offsetWorld, y: ep.p1.y + uy * endMid + ny * offsetWorld },
          `終 ${formatCm(offEnd)}`,
          '#fbbf24'
        );
      }
    }

    // 4d. 若目前有選取牆線，顯示「起 / 終」徽章與兩側「偏心方向可點擊箭頭手柄」
    if (this.store.selectedSegmentId) {
      const selSeg = project.segments.find((s) => s.id === this.store.selectedSegmentId);
      if (selSeg) {
        const ep = getSegmentEndpoints(selSeg, nodeMap);
        if (ep) {
          this.drawEndpointBadge(ctx, worldToScreen(ep.p1, this.view), '起', '#38bdf8');
          this.drawEndpointBadge(ctx, worldToScreen(ep.p2, this.view), '終', '#fbbf24');
          const handles = getWallSideHandlePositions(selSeg, nodeMap, this.view);
          if (handles) {
            this.drawWallSideHandles(ctx, selSeg, handles);
          }

          // 正在輸入中段分支距離時，即時在牆線上顯示預覽分支圓點
          if (this.branchPreview && this.branchPreview.segmentId === selSeg.id) {
            const len = distance(ep.p1, ep.p2);
            if (len > 1e-6) {
              const t = Math.max(0, Math.min(1, this.branchPreview.offsetFromStartCm / len));
              const bp = worldToScreen(
                { x: ep.p1.x + (ep.p2.x - ep.p1.x) * t, y: ep.p1.y + (ep.p2.y - ep.p1.y) * t },
                this.view
              );
              ctx.save();
              ctx.beginPath();
              ctx.arc(bp.x, bp.y, 11, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(52, 211, 153, 0.25)';
              ctx.fill();
              ctx.lineWidth = 2;
              ctx.strokeStyle = '#34d399';
              ctx.stroke();
              ctx.beginPath();
              ctx.arc(bp.x, bp.y, 4.5, 0, Math.PI * 2);
              ctx.fillStyle = '#34d399';
              ctx.fill();
              ctx.restore();
            }
          }
        }
      }
    }

    // 5. 繪製空間十字線 / 對角檢核線
    if (this.layerVisibility.checks) {
      for (const cl of project.checkLines || []) {
        const ev = evaluateCheckLine(cl, project, nodeMap);
        const isSelected = cl.id === this.store.selectedCheckLineId;
        this.drawCheckLine(ctx, cl, ev, isSelected);
      }
    }

    // 5b. 繪製外露梁（S-BEAM 藍色虛線，含梁底淨高 BH 與自動換算梁深 D）
    if (this.layerVisibility.beams) {
      const beamGeoms = computeBeamGeometries(project, nodeMap);
      for (const bg of beamGeoms) {
        const isSelected = bg.beam.id === this.store.selectedBeamId;
        this.drawBeam(ctx, bg, isSelected);
      }
    }

    // 5c. 繪製輔助參考線（REF 灰色點虛線）
    if (this.layerVisibility.refLines) {
      const refLines = (project.extensions && project.extensions.refLines) || [];
      for (const rl of refLines) {
        const isSelected = rl.id === this.store.selectedRefLineId;
        this.drawRefLineItem(ctx, rl, isSelected);
      }
    }

    // 6. 繪製節點與啟用接續點光環
    for (const node of project.nodes) {
      const sp = worldToScreen(node, this.view);
      const isActive = node.id === this.store.activeNodeId;

      if (isActive && this.mode === 'draw') {
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 17, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#38bdf8';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 11, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.65)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(sp.x, sp.y, isActive ? 5.5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = isActive ? '#38bdf8' : '#f8fafc';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#0d131a';
      ctx.stroke();
    }

    // 6b. 繪製現場錄音圖釘標記
    if (this.layerVisibility.voicePins) {
      const voiceNotes = (project.extensions && project.extensions.voiceNotes) || [];
      let pinIndex = 0;
      for (const vn of voiceNotes) {
        if (!vn || !vn.pin || !Number.isFinite(vn.pin.x) || !Number.isFinite(vn.pin.y)) continue;
        pinIndex += 1;
        const isSelected = vn.id === this.store.selectedVoiceNoteId;
        this.drawVoicePin(ctx, vn, pinIndex, isSelected);
      }
    }

    // 6c. 選取家具／獨立柱時，顯示距牆淨距綠色虛線參考標註＋磁吸對齊線
    if (this.store.selectedFurnitureId || this.store.selectedColumnId) {
      this.drawSelectedObjectWallGuides(ctx, project);
    }

    // 7. 繪製拖曳預覽與手勢視覺回饋
    if (this.dragState) {
      if (this.dragState.kind === 'one-finger-zoom') {
        this.drawOneFingerZoomOverlay(ctx, this.dragState);
      } else if (this.dragState.longPressed && !this.dragState.moved) {
        const sp = worldToScreen(
          this.dragState.startWorld || (this.dragState.startSnap && this.dragState.startSnap.anchor) || { x: 0, y: 0 },
          this.view
        );
        ctx.save();
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 18, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#fbbf24';
        ctx.stroke();
        this.drawFloatingTag(ctx, sp.x, sp.y - 34, '新起點已就緒 · 滑動拉出線段', '#fbbf24');
        ctx.restore();
      } else if (this.dragState.moved) {
        if (this.dragState.kind === 'draw') {
          this.drawWallPreview(ctx, this.dragState);
        } else if (this.dragState.kind === 'check') {
          this.drawCheckPreview(ctx, this.dragState);
        } else if (this.dragState.kind === 'beam') {
          this.drawBeamPreview(ctx, this.dragState);
        } else if (this.dragState.kind === 'ref_line') {
          this.drawRefLinePreview(ctx, this.dragState);
        } else if (this.dragState.kind === 'ceiling_zone') {
          this.drawCeilingZonePreview(ctx, this.dragState);
        } else if (this.dragState.kind === 'place-furniture') {
          this.drawFurniturePreview(ctx, this.dragState);
        }
      }
    }
    } finally {
      ctx.restore();
    }
  }

  drawGrid(ctx) {
    const stepCm = chooseGridStepCm(this.view.scale);
    const majorStepCm = stepCm * 5;

    const topLeftWorld = screenToWorld({ x: 0, y: 0 }, this.view);
    const botRightWorld = screenToWorld({ x: this.width, y: this.height }, this.view);

    const minX = Math.floor(topLeftWorld.x / stepCm) * stepCm;
    const maxX = Math.ceil(botRightWorld.x / stepCm) * stepCm;
    const minY = Math.floor(botRightWorld.y / stepCm) * stepCm;
    const maxY = Math.ceil(topLeftWorld.y / stepCm) * stepCm;

    // 防止極端情況格線過多
    const countX = Math.min(200, Math.ceil((maxX - minX) / stepCm));
    const countY = Math.min(200, Math.ceil((maxY - minY) / stepCm));

    for (let i = 0; i <= countX; i++) {
      const wx = minX + i * stepCm;
      const sx = worldToScreen({ x: wx, y: 0 }, this.view).x;
      const isOrigin = Math.abs(wx) < 1e-6;
      const isMajor = Math.abs(wx % majorStepCm) < 1e-6;
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, this.height);
      ctx.strokeStyle = isOrigin ? 'rgba(56,189,248,0.28)' : isMajor ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.06)';
      ctx.lineWidth = isOrigin ? 1.5 : 1;
      ctx.stroke();
    }

    for (let j = 0; j <= countY; j++) {
      const wy = minY + j * stepCm;
      const sy = worldToScreen({ x: 0, y: wy }, this.view).y;
      const isOrigin = Math.abs(wy) < 1e-6;
      const isMajor = Math.abs(wy % majorStepCm) < 1e-6;
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(this.width, sy);
      ctx.strokeStyle = isOrigin ? 'rgba(56,189,248,0.28)' : isMajor ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.06)';
      ctx.lineWidth = isOrigin ? 1.5 : 1;
      ctx.stroke();
    }
  }

  drawEmptyHint(ctx) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
    ctx.font = '600 15.5px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif';
    ctx.fillText('空白處長按 0.3 秒拖曳可起筆畫第一條牆線', this.width / 2, this.height / 2 - 12);
    ctx.font = '400 12.5px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.56)';
    ctx.fillText('空白處單指滑動＝平移 · 按住藍色牆角＝接續畫牆 · 雙擊上下滑＝縮放', this.width / 2, this.height / 2 + 15);
    ctx.restore();
  }

  drawWallSegment(ctx, seg, p1, p2, isSelected) {
    const s1 = worldToScreen(p1, this.view);
    const s2 = worldToScreen(p2, this.view);

    // 跨牆輔助橋接段改以清晰琥珀虛線連結，方便辨識跨牆起算點非斷線
    if (seg.isBridge) {
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([4, 3]);
      ctx.moveTo(s1.x, s1.y);
      ctx.lineTo(s2.x, s2.y);
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      return;
    }

    const screenLen = Math.hypot(s2.x - s1.x, s2.y - s1.y);
    const isLow = Boolean(seg.isLowWall);

    ctx.save();
    ctx.beginPath();
    if (isLow) ctx.setLineDash([8, 4]);
    ctx.moveTo(s1.x, s1.y);
    ctx.lineTo(s2.x, s2.y);
    ctx.lineCap = 'round';
    ctx.lineWidth = isSelected ? 4.5 : (isLow ? 2.2 : 3);
    ctx.strokeStyle = isSelected ? '#fbbf24' : (isLow ? '#2dd4bf' : '#38bdf8');
    ctx.stroke();
    if (isLow) ctx.setLineDash([]);

    // LOD 防重疊：線段在螢幕投影超過 36px 才繪製尺寸標籤（關閉標籤時僅選取態顯示）
    if ((this.showLabels && screenLen >= 36) || isSelected) {
      let label = formatCm(seg.length);
      if (isLow) {
        const hVal = Number.isFinite(seg.wallHeightCm) && seg.wallHeightCm > 0 ? seg.wallHeightCm : 110;
        const hStr = Number.isInteger(hVal) ? String(hVal) : formatCm(hVal);
        label = `${label} · 矮H${hStr}`;
      }
      this.drawAlignedPillLabel(ctx, s1, s2, label, {
        offsetPx: 16,
        bg: isSelected ? 'rgba(251, 191, 36, 0.95)' : 'rgba(15, 23, 34, 0.88)',
        border: isSelected ? '#fbbf24' : (isLow ? 'rgba(45, 212, 191, 0.65)' : 'rgba(56, 189, 248, 0.45)'),
        fg: isSelected ? '#0d131a' : (isLow ? '#99f6e4' : '#f8fafc')
      });
    }
    ctx.restore();
  }

  drawCheckLine(ctx, cl, ev, isSelected) {
    const s1 = worldToScreen(ev.p1, this.view);
    const s2 = worldToScreen(ev.p2, this.view);
    const screenLen = Math.hypot(s2.x - s1.x, s2.y - s1.y);

    const colorMap = {
      ok: '#34d399',
      warn: '#fbbf24',
      bad: '#f87171'
    };
    const strokeColor = isSelected ? '#ffffff' : colorMap[ev.status] || '#34d399';

    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([7, 6]);
    ctx.moveTo(s1.x, s1.y);
    ctx.lineTo(s2.x, s2.y);
    ctx.lineWidth = isSelected ? 3 : 2;
    ctx.strokeStyle = strokeColor;
    ctx.stroke();
    ctx.setLineDash([]);

    // 檢核線端點小菱形標記
    for (const sp of [s1, s2]) {
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y - 4.5);
      ctx.lineTo(sp.x + 4.5, sp.y);
      ctx.lineTo(sp.x, sp.y + 4.5);
      ctx.lineTo(sp.x - 4.5, sp.y);
      ctx.closePath();
      ctx.fillStyle = strokeColor;
      ctx.fill();
    }

    if ((this.showLabels && screenLen >= 44) || isSelected) {
      const diffStr = formatSignedCm(ev.diff);
      const fullText = `${cl.label} ${formatCm(cl.measuredLength)} (Δ${diffStr})`;
      const shortText = `${cl.label} (Δ${diffStr})`;
      ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif';
      const fullW = ctx.measureText(fullText).width + 14;
      const shortW = ctx.measureText(shortText).width + 14;

      let displayText = null;
      if (isSelected || fullW <= screenLen - 16) {
        displayText = fullText;
      } else if (shortW <= screenLen - 12 && screenLen >= 48) {
        displayText = shortText;
      }

      if (displayText) {
        this.drawAlignedPillLabel(ctx, s1, s2, displayText, {
          offsetPx: -15,
          bg: 'rgba(13, 19, 26, 0.9)',
          border: strokeColor,
          fg: strokeColor
        });
      }
    }
    ctx.restore();
  }

  drawOpeningSymbol(ctx, og, isSelected = false) {
    const baseColor = og.kind === 'door' ? '#fbbf24' : og.kind === 'sliding_door' ? '#2dd4bf' : '#34d399';
    const color = isSelected ? '#38bdf8' : baseColor;

    ctx.save();
    // 繪製開口內淡色底遮罩，讓開口在牆線上更清晰
    const poly = [og.pos1, og.pos2, og.neg2, og.neg1].map((p) => worldToScreen(p, this.view));
    ctx.beginPath();
    ctx.moveTo(poly[0].x, poly[0].y);
    ctx.lineTo(poly[1].x, poly[1].y);
    ctx.lineTo(poly[2].x, poly[2].y);
    ctx.lineTo(poly[3].x, poly[3].y);
    ctx.closePath();
    ctx.fillStyle = isSelected ? 'rgba(56, 189, 248, 0.22)' : '#0d131a';
    ctx.fill();

    // 繪製門框／門扇／窗玻璃線段
    ctx.beginPath();
    for (const [a, b] of og.lines) {
      const sa = worldToScreen(a, this.view);
      const sb = worldToScreen(b, this.view);
      ctx.moveTo(sa.x, sa.y);
      ctx.lineTo(sb.x, sb.y);
    }
    ctx.lineWidth = isSelected ? 2.8 : 2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.stroke();

    // 若為單開門，繪製 90° 開門弧線
    if (og.arc) {
      const c = worldToScreen({ x: og.arc.cx, y: og.arc.cy }, this.view);
      const rPx = og.arc.radius * this.view.scale;
      if (rPx >= 4) {
        ctx.beginPath();
        ctx.setLineDash([4, 4]);
        ctx.arc(c.x, c.y, rPx, -degToRad(og.arc.startDeg), -degToRad(og.arc.endDeg), true);
        ctx.lineWidth = isSelected ? 2 : 1.4;
        ctx.strokeStyle = isSelected ? 'rgba(56, 189, 248, 0.92)' : 'rgba(251, 191, 36, 0.72)';
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // 開口螢幕寬度足夠時顯示簡潔標籤（如 門 90 / 拉門 160 / 窗 180）
    const s1 = worldToScreen(og.mid1, this.view);
    const s2 = worldToScreen(og.mid2, this.view);
    const screenW = Math.hypot(s2.x - s1.x, s2.y - s1.y);
    if (screenW >= 34) {
      const prefix = og.kind === 'door' ? '門' : og.kind === 'sliding_door' ? '拉門' : '窗';
      const wStr = Number.isInteger(og.opening.widthCm) ? String(og.opening.widthCm) : formatCm(og.opening.widthCm);
      this.drawAlignedPillLabel(ctx, s1, s2, `${prefix} ${wStr}`, {
        offsetPx: -14,
        bg: 'rgba(13, 19, 26, 0.92)',
        border: color,
        fg: color
      });
    }
    ctx.restore();
  }

  drawEndpointBadge(ctx, sp, text, color) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(sp.x, sp.y - 18, 10, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillStyle = '#0d131a';
    ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, sp.x, sp.y - 17.5);
    ctx.restore();
  }

  // 在選中牆線兩側繪製可點擊的偏心方向箭頭手柄（免去記憶左右，直接點要長出牆厚的那側）
  drawWallSideHandles(ctx, seg, handles) {
    const sMid = worldToScreen(handles.mid, this.view);
    const sLeft = worldToScreen(handles.leftPos, this.view);
    const sRight = worldToScreen(handles.rightPos, this.view);
    const activeSide = seg.wall && seg.wall.thicknessCm > 0 ? (seg.wall.offsetSide || 'right') : null;

    const drawSideBtn = (pt, sideKey) => {
      const isAct = activeSide === sideKey;
      const dx = pt.x - sMid.x;
      const dy = pt.y - sMid.y;
      const ang = Math.atan2(dy, dx);

      ctx.save();
      // 連結細導線
      ctx.beginPath();
      ctx.setLineDash([3, 3]);
      ctx.moveTo(sMid.x, sMid.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = isAct ? 'rgba(56, 189, 248, 0.8)' : 'rgba(148, 163, 184, 0.45)';
      ctx.stroke();
      ctx.setLineDash([]);

      // 圓形點擊按鈕（指向牆厚長出方向）
      ctx.translate(pt.x, pt.y);
      ctx.beginPath();
      ctx.arc(0, 0, isAct ? 14 : 12.5, 0, Math.PI * 2);
      ctx.fillStyle = isAct ? 'rgba(2, 132, 199, 0.92)' : 'rgba(15, 22, 31, 0.92)';
      ctx.fill();
      ctx.lineWidth = isAct ? 2 : 1.3;
      ctx.strokeStyle = isAct ? '#e0f2fe' : '#94a3b8';
      ctx.stroke();

      // 實心方向三角箭頭
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(5, 0);
      ctx.lineTo(-3.5, -4.5);
      ctx.lineTo(-3.5, 4.5);
      ctx.closePath();
      ctx.fillStyle = isAct ? '#ffffff' : '#cbd5e1';
      ctx.fill();
      ctx.restore();
    };

    drawSideBtn(sLeft, 'left');
    drawSideBtn(sRight, 'right');
  }

  drawWallThicknessBody(ctx, wg, isSelected) {
    const pts = wg.polygon.map((p) => worldToScreen(p, this.view));
    const ps = pts[0];
    const pe = pts[1];
    const ne = pts[2];
    const ns = pts[3];
    const isLow = Boolean(wg.segment && wg.segment.isLowWall);

    ctx.save();
    // 牆體半透明填色
    ctx.beginPath();
    ctx.moveTo(ps.x, ps.y);
    ctx.lineTo(pe.x, pe.y);
    ctx.lineTo(ne.x, ne.y);
    ctx.lineTo(ns.x, ns.y);
    ctx.closePath();
    ctx.fillStyle = isSelected
      ? 'rgba(251, 191, 36, 0.24)'
      : (isLow ? 'rgba(45, 212, 191, 0.13)' : 'rgba(56, 189, 248, 0.16)');
    ctx.fill();

    // 牆體雙線輪廓（斜接處不畫內部截線，僅在自由端或 T 叉封口；矮牆以細虛線區分）
    ctx.beginPath();
    if (isLow) ctx.setLineDash([6, 4]);
    ctx.moveTo(ps.x, ps.y);
    ctx.lineTo(pe.x, pe.y);
    ctx.moveTo(ns.x, ns.y);
    ctx.lineTo(ne.x, ne.y);
    if (wg.capStart) {
      ctx.moveTo(ps.x, ps.y);
      ctx.lineTo(ns.x, ns.y);
    }
    if (wg.capEnd) {
      ctx.moveTo(pe.x, pe.y);
      ctx.lineTo(ne.x, ne.y);
    }
    ctx.lineWidth = isSelected ? 2 : (isLow ? 1.2 : 1.4);
    ctx.strokeStyle = isSelected
      ? 'rgba(251, 191, 36, 0.9)'
      : (isLow ? 'rgba(45, 212, 191, 0.85)' : 'rgba(125, 211, 252, 0.72)');
    ctx.stroke();
    ctx.restore();
  }

  drawWallPreview(ctx, state) {
    let previewStart = state.startWorld;
    let crossInfo = null;
    if (state.startNodeId && !state.snapEndNode) {
      const detected = detectWallCrossing(this.store.project, state.startNodeId, state.snappedAngleDeg);
      if (detected && !detected.isCornerOnly && state.previewLengthCm > detected.shiftAlongRay) {
        crossInfo = detected;
        const rad = degToRad(state.snappedAngleDeg);
        previewStart = {
          x: state.startWorld.x + Math.cos(rad) * crossInfo.shiftAlongRay,
          y: state.startWorld.y + Math.sin(rad) * crossInfo.shiftAlongRay
        };
      }
    }

    const s1 = worldToScreen(previewStart, this.view);
    const s2 = worldToScreen(state.previewEndWorld, this.view);
    const previewNetLen = distance(previewStart, state.previewEndWorld);

    ctx.save();

    // 若已設定全域預設牆厚，預覽時即顯示半透明牆厚帶，方便直覺辨識偏移方向
    const dw = this.store.project.settings.defaultWall;
    const range = getWallOffsetRange(dw);
    if (range && previewNetLen > 0.5) {
      const dx = state.previewEndWorld.x - previewStart.x;
      const dy = state.previewEndWorld.y - previewStart.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const poly = [
        { x: previewStart.x + nx * range.dPos, y: previewStart.y + ny * range.dPos },
        { x: state.previewEndWorld.x + nx * range.dPos, y: state.previewEndWorld.y + ny * range.dPos },
        { x: state.previewEndWorld.x + nx * range.dNeg, y: state.previewEndWorld.y + ny * range.dNeg },
        { x: previewStart.x + nx * range.dNeg, y: previewStart.y + ny * range.dNeg }
      ].map((p) => worldToScreen(p, this.view));

      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      ctx.lineTo(poly[1].x, poly[1].y);
      ctx.lineTo(poly[2].x, poly[2].y);
      ctx.lineTo(poly[3].x, poly[3].y);
      ctx.closePath();
      ctx.fillStyle = 'rgba(251, 191, 36, 0.14)';
      ctx.fill();
    }

    ctx.beginPath();
    ctx.setLineDash([6, 5]);
    ctx.moveTo(s1.x, s1.y);
    ctx.lineTo(s2.x, s2.y);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = state.snapEndNode ? '#34d399' : '#fbbf24';
    ctx.stroke();
    ctx.setLineDash([]);

    // 端點準星
    ctx.beginPath();
    ctx.arc(s2.x, s2.y, state.snapEndNode ? 11 : 6, 0, Math.PI * 2);
    ctx.strokeStyle = state.snapEndNode ? '#34d399' : '#fbbf24';
    ctx.lineWidth = 2;
    ctx.stroke();

    const degText = `${Math.round(state.snappedAngleDeg)}°`;
    const snapText = state.snapEndNode
      ? ' · 吸附閉合'
      : crossInfo
        ? ` · 對側起算(跨${formatCm(crossInfo.wallThicknessOnSide)})`
        : '';
    const info = `${degText} · 約 ${formatCm(previewNetLen)} cm${snapText}`;
    this.drawFloatingTag(ctx, s2.x, s2.y - 24, info, state.snapEndNode ? '#34d399' : '#fbbf24');
    ctx.restore();
  }

  drawCheckPreview(ctx, state) {
    const s1 = worldToScreen(state.startSnap.anchor, this.view);
    const s2 = worldToScreen(state.endSnap.anchor, this.view);

    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([5, 5]);
    ctx.moveTo(s1.x, s1.y);
    ctx.lineTo(s2.x, s2.y);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#34d399';
    ctx.stroke();
    ctx.setLineDash([]);

    for (const sp of [s1, s2]) {
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 8, 0, Math.PI * 2);
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    const info = `檢核 · 圖面 ${formatCm(state.previewLengthCm)} cm (${state.endSnap.label})`;
    this.drawFloatingTag(ctx, s2.x, s2.y - 26, info, '#34d399');
    ctx.restore();
  }

  drawCeilingZone(ctx, z, isSelected) {
    const bl = worldToScreen({ x: z.x, y: z.y }, this.view);
    const tr = worldToScreen({ x: z.x + z.widthCm, y: z.y + z.depthCm }, this.view);
    const left = Math.min(bl.x, tr.x);
    const top = Math.min(bl.y, tr.y);
    const w = Math.abs(tr.x - bl.x);
    const h = Math.abs(tr.y - bl.y);

    const isFloor = z.kind === 'fl';
    const fillCol = isFloor
      ? (isSelected ? 'rgba(251, 146, 60, 0.24)' : 'rgba(251, 146, 60, 0.11)')
      : (isSelected ? 'rgba(232, 121, 249, 0.22)' : 'rgba(232, 121, 249, 0.1)');
    const strokeCol = isFloor
      ? (isSelected ? '#fed7aa' : '#fb923c')
      : (isSelected ? '#f5d0fe' : '#e879f9');
    const textCol = isFloor ? '#fed7aa' : '#f5d0fe';

    ctx.save();
    ctx.fillStyle = fillCol;
    ctx.fillRect(left, top, w, h);

    ctx.beginPath();
    ctx.setLineDash([6, 5]);
    ctx.rect(left, top, w, h);
    ctx.lineWidth = isSelected ? 2.4 : 1.5;
    ctx.strokeStyle = strokeCol;
    ctx.stroke();
    ctx.setLineDash([]);

    if ((this.showLabels && w >= 46 && h >= 26) || isSelected) {
      let valLabel;
      if (isFloor) {
        const flStr = Math.abs(z.heightCm) < 0.05 ? '±0.0' : formatSignedCm(z.heightCm);
        valLabel = `FL ${flStr}`;
      } else {
        const code = z.kind === 'sh' ? 'SH' : 'CH';
        valLabel = `${code} ${formatCm(z.heightCm)}`;
      }
      const label = `${z.label ? `${z.label} ` : ''}${valLabel}`;
      ctx.font = '600 11.5px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif';
      const tw = ctx.measureText(label).width + 12;
      const cx = left + w / 2;
      const cy = top + h / 2;
      ctx.fillStyle = 'rgba(13, 19, 26, 0.85)';
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 1;
      this.roundRect(ctx, cx - tw / 2, cy - 10, tw, 20, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = textCol;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cx, cy + 0.5);
    }
    ctx.restore();
  }

  drawCeilingZonePreview(ctx, state) {
    const r = state.rect;
    const bl = worldToScreen({ x: r.x, y: r.y }, this.view);
    const tr = worldToScreen({ x: r.x + r.widthCm, y: r.y + r.depthCm }, this.view);
    const left = Math.min(bl.x, tr.x);
    const top = Math.min(bl.y, tr.y);
    const w = Math.abs(tr.x - bl.x);
    const h = Math.abs(tr.y - bl.y);
    const s2 = worldToScreen(state.endWorld, this.view);

    ctx.save();
    ctx.fillStyle = 'rgba(232, 121, 249, 0.16)';
    ctx.fillRect(left, top, w, h);
    ctx.beginPath();
    ctx.setLineDash([5, 4]);
    ctx.rect(left, top, w, h);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#e879f9';
    ctx.stroke();
    ctx.setLineDash([]);

    const info = `局部落差 · ${formatCm(r.widthCm)} × ${formatCm(r.depthCm)} cm`;
    this.drawFloatingTag(ctx, s2.x, s2.y - 26, info, '#e879f9');
    ctx.restore();
  }

  drawBeam(ctx, bg, isSelected) {
    const color = isSelected ? '#ffffff' : '#60a5fa';
    const s1 = worldToScreen(bg.p1, this.view);
    const s2 = worldToScreen(bg.p2, this.view);
    const screenLen = Math.hypot(s2.x - s1.x, s2.y - s1.y);

    ctx.save();
    if (bg.polygon) {
      const poly = bg.polygon.map((p) => worldToScreen(p, this.view));
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      ctx.lineTo(poly[1].x, poly[1].y);
      ctx.lineTo(poly[2].x, poly[2].y);
      ctx.lineTo(poly[3].x, poly[3].y);
      ctx.closePath();
      ctx.fillStyle = isSelected ? 'rgba(96, 165, 250, 0.25)' : 'rgba(96, 165, 250, 0.12)';
      ctx.fill();
    }

    ctx.beginPath();
    ctx.setLineDash([8, 5]);
    for (const [a, b] of bg.lines) {
      const sa = worldToScreen(a, this.view);
      const sb = worldToScreen(b, this.view);
      ctx.moveTo(sa.x, sa.y);
      ctx.lineTo(sb.x, sb.y);
    }
    ctx.lineWidth = isSelected ? 3 : 2.2;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.setLineDash([]);

    if ((this.showLabels && screenLen >= 40) || isSelected) {
      const depthPart = bg.depthCm !== null ? ` D:${formatCm(bg.depthCm)}` : '';
      const text = `${bg.beam.label} 梁底 ${formatCm(bg.bottomHeightCm)}${depthPart}`;
      this.drawAlignedPillLabel(ctx, s1, s2, text, {
        offsetPx: 14,
        bg: 'rgba(13, 19, 26, 0.92)',
        border: color,
        fg: isSelected ? '#ffffff' : '#93c5fd'
      });
    }
    ctx.restore();
  }

  drawBeamPreview(ctx, state) {
    const s1 = worldToScreen(state.startSnap.anchor, this.view);
    const s2 = worldToScreen(state.endSnap.anchor, this.view);

    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([7, 5]);
    ctx.moveTo(s1.x, s1.y);
    ctx.lineTo(s2.x, s2.y);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#60a5fa';
    ctx.stroke();
    ctx.setLineDash([]);

    for (const sp of [s1, s2]) {
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 7, 0, Math.PI * 2);
      ctx.strokeStyle = '#60a5fa';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    const info = `外露梁 · 長 ${formatCm(state.previewLengthCm)} cm (${state.endSnap.label})`;
    this.drawFloatingTag(ctx, s2.x, s2.y - 26, info, '#60a5fa');
    ctx.restore();
  }

  distPointToSegmentPx(worldPt, p1, p2) {
    const sp = worldToScreen(worldPt, this.view);
    const s1 = worldToScreen(p1, this.view);
    const s2 = worldToScreen(p2, this.view);
    const vx = s2.x - s1.x;
    const vy = s2.y - s1.y;
    const lenSq = vx * vx + vy * vy;
    if (lenSq < 1e-6) return Math.hypot(sp.x - s1.x, sp.y - s1.y);
    const t = Math.max(0, Math.min(1, ((sp.x - s1.x) * vx + (sp.y - s1.y) * vy) / lenSq));
    return Math.hypot(sp.x - (s1.x + vx * t), sp.y - (s1.y + vy * t));
  }

  drawRefLineItem(ctx, rl, isSelected) {
    const s1 = worldToScreen(rl.p1, this.view);
    const s2 = worldToScreen(rl.p2, this.view);
    const screenLen = Math.hypot(s2.x - s1.x, s2.y - s1.y);
    const color = isSelected ? '#38bdf8' : 'rgba(148, 163, 184, 0.78)';

    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.moveTo(s1.x, s1.y);
    ctx.lineTo(s2.x, s2.y);
    ctx.lineWidth = isSelected ? 2.2 : 1.3;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.setLineDash([]);

    if (isSelected || (this.showLabels && screenLen >= 60)) {
      const lenCm = distance(rl.p1, rl.p2);
      this.drawAlignedPillLabel(ctx, s1, s2, `REF ${formatCm(lenCm)}`, {
        offsetPx: -12,
        bg: 'rgba(13, 19, 26, 0.84)',
        border: color,
        fg: isSelected ? '#bae6fd' : '#cbd5e1'
      });
    }
    ctx.restore();
  }

  drawRefLinePreview(ctx, state) {
    const s1 = worldToScreen(state.startSnap.anchor, this.view);
    const s2 = worldToScreen(state.endSnap.anchor, this.view);
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.moveTo(s1.x, s1.y);
    ctx.lineTo(s2.x, s2.y);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#94a3b8';
    ctx.stroke();
    ctx.setLineDash([]);
    this.drawFloatingTag(ctx, s2.x, s2.y - 26, `參考線 · ${formatCm(state.previewLengthCm)} cm (${state.endSnap.label})`, '#cbd5e1');
    ctx.restore();
  }

  drawFurnitureItem(ctx, item, isSelected) {
    const corners = getFurnitureCorners(item).map((pt) => worldToScreen(pt, this.view));
    const center = worldToScreen({ x: item.x, y: item.y }, this.view);
    const isFixed = item.kind === 'fixed';

    const strokeColor = isSelected ? '#38bdf8' : isFixed ? '#fbbf24' : '#34d399';
    const fillColor = isSelected
      ? 'rgba(56, 189, 248, 0.22)'
      : isFixed
        ? 'rgba(251, 191, 36, 0.14)'
        : 'rgba(52, 211, 153, 0.12)';

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(corners[0].x, corners[0].y);
    ctx.lineTo(corners[1].x, corners[1].y);
    ctx.lineTo(corners[2].x, corners[2].y);
    ctx.lineTo(corners[3].x, corners[3].y);
    ctx.closePath();
    ctx.fillStyle = fillColor;
    ctx.fill();

    if (!isFixed) ctx.setLineDash([6, 4]);
    ctx.lineWidth = isSelected ? 2.4 : 1.7;
    ctx.strokeStyle = strokeColor;
    ctx.stroke();
    ctx.setLineDash([]);

    // 固定家具／系統櫃：補繪一條對角線以便現場與平立面圖即時辨識
    if (isFixed) {
      ctx.beginPath();
      ctx.moveTo(corners[0].x, corners[0].y);
      ctx.lineTo(corners[2].x, corners[2].y);
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = isSelected ? 'rgba(56, 189, 248, 0.55)' : 'rgba(251, 191, 36, 0.48)';
      ctx.stroke();
    }

    const wPx = Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y);
    const dPx = Math.hypot(corners[3].x - corners[0].x, corners[3].y - corners[0].y);
    const longSidePx = Math.max(wPx, dPx);
    if ((this.showLabels && longSidePx >= 24) || isSelected) {
      const hPart = Number.isFinite(item.heightCm) && item.heightCm > 0 ? ` H${formatCm(item.heightCm)}` : '';
      const fullLabel = `${item.name} ${formatCm(item.widthCm)}×${formatCm(item.depthCm)}${hPart}`;
      const shortLabel = String(item.name || '').trim() || (isFixed ? '櫃' : '家具');

      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif';
      const fullBoxW = ctx.measureText(fullLabel).width + 10;
      const shortBoxW = ctx.measureText(shortLabel).width + 10;

      // LOD 三段式標籤：放大顯示完整尺寸 -> 中等縮小僅顯示名稱 -> 極小則隱藏標籤（選取態一律完整顯示）
      let displayLabel = null;
      let boxW = 0;
      if (isSelected || fullBoxW <= longSidePx - 6) {
        displayLabel = fullLabel;
        boxW = fullBoxW;
      } else if (shortBoxW <= longSidePx - 4) {
        displayLabel = shortLabel;
        boxW = shortBoxW;
      }

      if (displayLabel) {
        // 沿長邊方向排字（螢幕角度 Y 向下，故取 corners[0]->corners[1] 或 corners[0]->corners[3]）
        const pStart = corners[0];
        const pEnd = wPx >= dPx ? corners[1] : corners[3];
        let angle = Math.atan2(pEnd.y - pStart.y, pEnd.x - pStart.x);
        if (angle > Math.PI / 2 || angle <= -Math.PI / 2) angle += Math.PI;

        ctx.save();
        ctx.translate(center.x, center.y);
        ctx.rotate(angle);
        const boxH = 18;
        ctx.fillStyle = 'rgba(13, 19, 26, 0.86)';
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1;
        this.roundRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = isFixed ? '#fde68a' : '#a7f3d0';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(displayLabel, 0, 0.5);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  drawFurniturePreview(ctx, state) {
    const r = state.rect;
    if (!r || r.widthCm < 2 || r.depthCm < 2) return;
    const fakeItem = { x: r.x, y: r.y, widthCm: r.widthCm, depthCm: r.depthCm, angleDeg: 0 };
    const corners = getFurnitureCorners(fakeItem).map((pt) => worldToScreen(pt, this.view));
    const center = worldToScreen({ x: r.x, y: r.y }, this.view);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(corners[0].x, corners[0].y);
    ctx.lineTo(corners[1].x, corners[1].y);
    ctx.lineTo(corners[2].x, corners[2].y);
    ctx.lineTo(corners[3].x, corners[3].y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(52, 211, 153, 0.16)';
    ctx.fill();
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#34d399';
    ctx.stroke();
    ctx.setLineDash([]);

    this.drawFloatingTag(ctx, center.x, center.y - 20, `${formatCm(r.widthCm)} × ${formatCm(r.depthCm)} cm`, '#34d399');
    ctx.restore();
  }

  drawColumnItem(ctx, col, isSelected) {
    const isCircle = col.shape === 'circle';
    const center = worldToScreen({ x: col.x, y: col.y }, this.view);
    const strokeColor = isSelected ? '#38bdf8' : '#fb923c';
    const fillColor = isSelected ? 'rgba(56, 189, 248, 0.26)' : 'rgba(251, 146, 60, 0.2)';

    ctx.save();
    let labelAngle = 0;
    let maxSpanPx = 0;
    const hPart = Number.isFinite(col.heightCm) && col.heightCm > 0 ? ` H${formatCm(col.heightCm)}` : '';
    let label = '';

    if (isCircle) {
      const dia = Number(col.diameterCm) || 60;
      const rPx = (dia / 2) * this.view.scale;
      maxSpanPx = rPx * 2;
      label = `${col.name || '柱'} Ø${formatCm(dia)}${hPart}`;

      ctx.beginPath();
      ctx.arc(center.x, center.y, Math.max(3, rPx), 0, Math.PI * 2);
      ctx.fillStyle = fillColor;
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.6 : 1.9;
      ctx.strokeStyle = strokeColor;
      ctx.stroke();

      // 圓柱十字中心線
      ctx.beginPath();
      ctx.moveTo(center.x - rPx, center.y);
      ctx.lineTo(center.x + rPx, center.y);
      ctx.moveTo(center.x, center.y - rPx);
      ctx.lineTo(center.x, center.y + rPx);
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = isSelected ? 'rgba(56, 189, 248, 0.65)' : 'rgba(251, 146, 60, 0.65)';
      ctx.stroke();
    } else {
      const corners = getColumnCorners(col).map((pt) => worldToScreen(pt, this.view));
      const wPx = Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y);
      const dPx = Math.hypot(corners[3].x - corners[0].x, corners[3].y - corners[0].y);
      maxSpanPx = Math.max(wPx, dPx);
      label = `${col.name || '柱'} ${formatCm(col.widthCm)}×${formatCm(col.depthCm)}${hPart}`;

      ctx.beginPath();
      ctx.moveTo(corners[0].x, corners[0].y);
      ctx.lineTo(corners[1].x, corners[1].y);
      ctx.lineTo(corners[2].x, corners[2].y);
      ctx.lineTo(corners[3].x, corners[3].y);
      ctx.closePath();
      ctx.fillStyle = fillColor;
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.6 : 1.9;
      ctx.strokeStyle = strokeColor;
      ctx.stroke();

      // 方柱 X 交叉線（S-COL 結構柱慣例）
      ctx.beginPath();
      ctx.moveTo(corners[0].x, corners[0].y);
      ctx.lineTo(corners[2].x, corners[2].y);
      ctx.moveTo(corners[1].x, corners[1].y);
      ctx.lineTo(corners[3].x, corners[3].y);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = isSelected ? 'rgba(56, 189, 248, 0.65)' : 'rgba(251, 146, 60, 0.65)';
      ctx.stroke();

      const pStart = corners[0];
      const pEnd = wPx >= dPx ? corners[1] : corners[3];
      labelAngle = Math.atan2(pEnd.y - pStart.y, pEnd.x - pStart.x);
      if (labelAngle > Math.PI / 2 || labelAngle <= -Math.PI / 2) labelAngle += Math.PI;
    }

    if ((this.showLabels && maxSpanPx >= 20) || isSelected) {
      const shortLabel = String(col.name || '柱').trim();
      ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif';
      const fullBoxW = ctx.measureText(label).width + 10;
      const shortBoxW = ctx.measureText(shortLabel).width + 10;

      let displayLabel = null;
      let boxW = 0;
      if (isSelected || fullBoxW <= maxSpanPx - 4) {
        displayLabel = label;
        boxW = fullBoxW;
      } else if (shortBoxW <= maxSpanPx - 2) {
        displayLabel = shortLabel;
        boxW = shortBoxW;
      }

      if (displayLabel) {
        ctx.save();
        ctx.translate(center.x, center.y);
        ctx.rotate(labelAngle);
        const boxH = 18;
        ctx.fillStyle = 'rgba(13, 19, 26, 0.88)';
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1;
        this.roundRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isSelected ? '#bae6fd' : '#fed7aa';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(displayLabel, 0, 0.5);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  drawSelectedObjectWallGuides(ctx, project) {
    const isColumn = Boolean(this.store.selectedColumnId);
    const item = isColumn
      ? ((project.extensions && project.extensions.columns) || []).find((c) => c.id === this.store.selectedColumnId)
      : ((project.extensions && project.extensions.furniture) || []).find((f) => f.id === this.store.selectedFurnitureId);
    if (!item) return;

    const refs = findNearestReferenceWallsForObject({ item, isColumn, project });
    if (refs.length > 0) {
      ctx.save();
      for (const ref of refs) {
        const s1 = worldToScreen(ref.wallFacePt, this.view);
        const s2 = worldToScreen(ref.objEdgePt, this.view);
        const screenDist = Math.hypot(s2.x - s1.x, s2.y - s1.y);
        const isFlush = Math.abs(ref.netDistCm) < 0.15;

        ctx.beginPath();
        ctx.setLineDash([4, 4]);
        ctx.moveTo(s1.x, s1.y);
        ctx.lineTo(s2.x, s2.y);
        ctx.lineWidth = isFlush ? 2 : 1.5;
        ctx.strokeStyle = isFlush ? '#34d399' : 'rgba(52, 211, 153, 0.85)';
        ctx.stroke();
        ctx.setLineDash([]);

        // 端點小圓點
        for (const sp of [s1, s2]) {
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 3, 0, Math.PI * 2);
          ctx.fillStyle = '#34d399';
          ctx.fill();
        }

        const labelText = isFlush ? '貼牆 0.0 cm' : `${formatCm(ref.netDistCm)} cm`;
        const mx = (s1.x + s2.x) / 2;
        const my = (s1.y + s2.y) / 2;
        if (screenDist >= 20 || isFlush) {
          this.drawFloatingTag(ctx, mx, my - 12, labelText, '#34d399');
        }
      }
      ctx.restore();
    }

    // 若拖曳中有磁吸輔助線，畫出綠色高亮貼合線
    if (Array.isArray(this.dragSnapGuides) && this.dragSnapGuides.length > 0) {
      ctx.save();
      for (const g of this.dragSnapGuides) {
        const p1 = g && (g.p1 || g.a);
        const p2 = g && (g.p2 || g.b);
        if (!p1 || !p2 || !Number.isFinite(p1.x) || !Number.isFinite(p1.y) || !Number.isFinite(p2.x) || !Number.isFinite(p2.y)) {
          continue;
        }
        const a = worldToScreen(p1, this.view);
        const b = worldToScreen(p2, this.view);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#34d399';
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  drawVoicePin(ctx, vn, pinIndex, isSelected) {
    const sp = worldToScreen(vn.pin, this.view);
    const sec = Math.round(Number(vn.durationSec) || 0);
    const durTag = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    const shortTitle = vn.title.length > 10 ? `${vn.title.slice(0, 10)}…` : vn.title;

    const scale = this.view.scale;
    const pinR = isSelected ? 15 : scale < 0.4 ? 10 : 13;

    ctx.save();
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, pinR, 0, Math.PI * 2);
    ctx.fillStyle = isSelected ? 'rgba(56, 189, 248, 0.94)' : 'rgba(244, 63, 94, 0.92)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${scale < 0.4 && !isSelected ? 10 : 12}px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🎙', sp.x, sp.y + 0.5);

    // LOD 標籤：放大顯示完整標題；中等縮小僅顯示「#編號 (時長)」；大幅縮小或關閉標籤時僅留圖釘
    let pillText = null;
    if (isSelected) {
      pillText = `#${pinIndex} ${shortTitle} (${durTag})`;
    } else if (this.showLabels) {
      if (scale >= 0.75) {
        pillText = `#${pinIndex} ${shortTitle} (${durTag})`;
      } else if (scale >= 0.4) {
        pillText = `#${pinIndex} (${durTag})`;
      }
    }

    if (pillText) {
      ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif';
      const pw = ctx.measureText(pillText).width + 10;
      const ph = 17;
      ctx.fillStyle = 'rgba(13, 19, 26, 0.9)';
      ctx.strokeStyle = isSelected ? '#38bdf8' : 'rgba(244, 63, 94, 0.75)';
      ctx.lineWidth = 1;
      this.roundRect(ctx, sp.x - pw / 2, sp.y + pinR + 3, pw, ph, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffe4e6';
      ctx.fillText(pillText, sp.x, sp.y + pinR + 11.5);
    }
    ctx.restore();
  }

  drawAlignedPillLabel(ctx, s1, s2, text, { offsetPx, bg, border, fg }) {
    const midX = (s1.x + s2.x) / 2;
    const midY = (s1.y + s2.y) / 2;
    let angle = Math.atan2(s2.y - s1.y, s2.x - s1.x);

    // 防止文字上下顛倒
    if (angle > Math.PI / 2 || angle < -Math.PI / 2) {
      angle += Math.PI;
    }

    ctx.save();
    ctx.translate(midX, midY);
    ctx.rotate(angle);
    ctx.translate(0, -offsetPx);

    ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif';
    const textW = ctx.measureText(text).width;
    const padX = 7;
    const boxW = textW + padX * 2;
    const boxH = 20;

    ctx.fillStyle = bg;
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    this.roundRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, 0.5);
    ctx.restore();
  }

  drawFloatingTag(ctx, x, y, text, borderColor) {
    ctx.save();
    ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif';
    const w = ctx.measureText(text).width + 16;
    const h = 24;
    const clampedX = Math.max(w / 2 + 8, Math.min(this.width - w / 2 - 8, x));
    const clampedY = Math.max(24, y);

    ctx.fillStyle = 'rgba(13, 19, 26, 0.94)';
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1.5;
    this.roundRect(ctx, clampedX - w / 2, clampedY - h / 2, w, h, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, clampedX, clampedY + 0.5);
    ctx.restore();
  }

  drawOneFingerZoomOverlay(ctx, state) {
    const { x, y } = state.anchorScreen;
    const dy = state.currentY - state.startY;
    const dirLabel = dy < -8 ? '▲ 放大中' : dy > 8 ? '▼ 縮小中' : '▲ 上滑放大 / ▼ 下滑縮小';

    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 22, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#38bdf8';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#38bdf8';
    ctx.fill();

    this.drawFloatingTag(ctx, x, y - 36, dirLabel, '#38bdf8');
    ctx.restore();
  }

  roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}

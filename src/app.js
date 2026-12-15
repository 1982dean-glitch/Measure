// Measure PWA 主控應用程式
import {
  MIN_SEGMENT_CM,
  MAX_SEGMENT_CM,
  MAX_CHECKLINE_CM,
  round1,
  formatCm,
  formatSignedCm,
  evaluateCheckLine,
  syncCheckLines,
  syncBeams,
  getSlabHeightCm,
  getFloorLevelCm,
  evaluateMathExpression,
  findTriangulationCandidates,
  detectWallCrossing,
  getNodeMap,
  computeWallAttachedFurniturePose,
  findNearestReferenceWallsForObject,
  computeObjectPosFromWallDistances,
  canShiftCheckLine,
  getOpeningValidIntervals
} from './geometry.js';
import {
  saveAudioBlob,
  getAudioRecord,
  pickSupportedAudioMimeType,
  getAudioFileExtension
} from './audioStore.js';
import { MeasureStore } from './state.js';
import { MeasureCanvas } from './canvas.js';
import { generateDxf, downloadTextFile, buildExportFilename } from './dxf.js';
import { parseSpokenCm, VoiceInputController } from './voice.js';

const ANGLE_CYCLE = [45, 15, 0]; // 預設 45° -> 15° -> 自由角度
const VOICE_AUTO_KEY = 'measure_voice_auto_v1';
const LAYER_VIS_KEY = 'measure_layers_v1';
const DEFAULT_LAYERS = {
  checks: true,
  beams: true,
  ceilings: true,
  columns: true,
  refLines: true,
  movableFurniture: true,
  fixedFurniture: true,
  voicePins: true
};

class MeasureApp {
  constructor() {
    this.store = new MeasureStore();
    this.mode = 'draw'; // 'draw' | 'check' | 'beam' | 'column' | 'furniture' | 'ceiling_zone' | 'voice_pin' | 'pan'
    this.structureSubMode = 'beam'; // 'ceiling_zone' | 'column' | 'beam'
    this.listTab = 'checks'; // 'checks' | 'furniture' | 'voice'
    this.columnModalCtx = null;
    this.wallDistCtx = null;
    this.groupPickMode = false;
    this.groupPickGroupId = null;
    this.groupBypassMode = false;
    this.showLabels = true;
    this.layerVisibility = this.loadLayerVisibilityPref();
    this.toastTimer = null;

    // 家具與離線錄音記事草稿狀態
    this.furnDraft = null;
    this.voiceMemoDraft = null;
    this.pendingVoicePinNoteId = null;
    this.mediaRecorder = null;
    this.mediaStream = null;
    this.recordingChunks = [];
    this.recordingTimer = null;
    this.recordingStartedAt = 0;
    this.recordingCanceled = false;

    // 鍵盤彈窗與雙軌語音狀態
    this.keypadCtx = null; // { kind: 'new-seg'|'edit-seg'|'new-check'|'edit-check', ... }
    this.keypadBuffer = '';
    this.keypadFreshReplace = false; // 編輯既定值時，按第一個數字直接覆寫
    this.resizeMode = 'shift_downstream'; // 'shift_downstream' | 'move_end_only'
    this.voiceAutoListen = this.loadVoiceAutoPref();
    this.dictationConfirmTimer = null;

    this.bindDom();
    this.initVoice();
    this.initCanvas();
    this.canvasCtrl.setLayerVisibility(this.layerVisibility);
    this.bindUiEvents();
    this.setupSystemBackInterceptor();
    this.store.subscribe(() => {
      this.syncUi();
    });
    this.syncUi();
    this.registerServiceWorker();
  }

  bindDom() {
    this.el = {
      canvas: document.getElementById('measureCanvas'),
      btnTopMenu: document.getElementById('btnTopMenu'),
      projectTitle: document.getElementById('projectTitle'),
      topMenuPanel: document.getElementById('topMenuPanel'),
      btnProjects: document.getElementById('btnProjects'),
      btnUndo: document.getElementById('btnUndo'),
      btnRedo: document.getElementById('btnRedo'),
      btnFit: document.getElementById('btnFit'),
      btnExportDxf: document.getElementById('btnExportDxf'),
      toastBanner: document.getElementById('toastBanner'),
      btnParamDrawer: document.getElementById('btnParamDrawer'),
      paramSummaryText: document.getElementById('paramSummaryText'),
      paramDrawerArrow: document.getElementById('paramDrawerArrow'),
      selectionQuickBar: document.getElementById('selectionQuickBar'),
      segQuickActions: document.getElementById('segQuickActions'),
      btnQuickEditSeg: document.getElementById('btnQuickEditSeg'),
      btnQuickCloseSel1: document.getElementById('btnQuickCloseSel1'),
      furnQuickActions: document.getElementById('furnQuickActions'),
      btnQuickMoveFurn: document.getElementById('btnQuickMoveFurn'),
      btnQuickWallDist: document.getElementById('btnQuickWallDist'),
      btnQuickRotFurn: document.getElementById('btnQuickRotFurn'),
      btnQuickMirrorFurn: document.getElementById('btnQuickMirrorFurn'),
      btnQuickDupFurn: document.getElementById('btnQuickDupFurn'),
      btnQuickGroupFurn: document.getElementById('btnQuickGroupFurn'),
      btnQuickBypassGroup: document.getElementById('btnQuickBypassGroup'),
      btnQuickUngroupFurn: document.getElementById('btnQuickUngroupFurn'),
      btnQuickEditFurn: document.getElementById('btnQuickEditFurn'),
      btnQuickCloseSel2: document.getElementById('btnQuickCloseSel2'),
      openingQuickActions: document.getElementById('openingQuickActions'),
      btnQuickMoveOpening: document.getElementById('btnQuickMoveOpening'),
      btnQuickWallDistOpening: document.getElementById('btnQuickWallDistOpening'),
      btnQuickFlipSwing: document.getElementById('btnQuickFlipSwing'),
      btnQuickFlipHinge: document.getElementById('btnQuickFlipHinge'),
      btnQuickEditOpening: document.getElementById('btnQuickEditOpening'),
      btnQuickDeleteOpening: document.getElementById('btnQuickDeleteOpening'),
      btnQuickCloseSel3: document.getElementById('btnQuickCloseSel3'),
      checkQuickActions: document.getElementById('checkQuickActions'),
      btnQuickMoveCheck: document.getElementById('btnQuickMoveCheck'),
      btnQuickEditCheck: document.getElementById('btnQuickEditCheck'),
      btnQuickDelRef: document.getElementById('btnQuickDelRef'),
      btnQuickCloseSel4: document.getElementById('btnQuickCloseSel4'),
      paramDrawerPanel: document.getElementById('paramDrawerPanel'),
      btnCloseParamDrawer: document.getElementById('btnCloseParamDrawer'),
      btnAngleSnap: document.getElementById('btnAngleSnap'),
      btnWallDefault: document.getElementById('btnWallDefault'),
      btnCeilingBase: document.getElementById('btnCeilingBase'),
      btnDisconnect: document.getElementById('btnDisconnect'),
      layerDrawerCount: document.getElementById('layerDrawerCount'),
      btnLayerWallsOnly: document.getElementById('btnLayerWallsOnly'),
      btnLayerShowAll: document.getElementById('btnLayerShowAll'),
      layerToggleList: document.getElementById('layerToggleList'),
      btnRecordVoice: document.getElementById('btnRecordVoice'),
      btnCancelRecord: document.getElementById('btnCancelRecord'),
      btnOpenVoiceList: document.getElementById('btnOpenVoiceList'),
      structureSubBar: document.getElementById('structureSubBar'),
      btnSubCeiling: document.getElementById('btnSubCeiling'),
      btnSubColumn: document.getElementById('btnSubColumn'),
      btnSubBeam: document.getElementById('btnSubBeam'),
      checkMenuPanel: document.getElementById('checkMenuPanel'),
      btnMenuAddCheck: document.getElementById('btnMenuAddCheck'),
      btnMenuAddRefLine: document.getElementById('btnMenuAddRefLine'),
      btnMenuClearRefLines: document.getElementById('btnMenuClearRefLines'),
      btnMenuOpenList: document.getElementById('btnMenuOpenList'),
      scaleLabel: document.getElementById('scaleLabel'),
      scaleBar: document.getElementById('scaleBar'),
      modeDraw: document.getElementById('modeDraw'),
      modeFurniture: document.getElementById('modeFurniture'),
      modeStructure: document.getElementById('modeStructure'),
      btnToggleLabels: document.getElementById('btnToggleLabels'),
      modePan: document.getElementById('modePan'),
      btnCheckList: document.getElementById('btnCheckList'),
      checkCountBadge: document.getElementById('checkCountBadge'),
      beamCountBadge: document.getElementById('beamCountBadge'),

      // 鍵盤彈窗
      keypadModal: document.getElementById('keypadModal'),
      keypadTitle: document.getElementById('keypadTitle'),
      keypadSubtitle: document.getElementById('keypadSubtitle'),
      btnKeypadCancel: document.getElementById('btnKeypadCancel'),
      resizeModeBox: document.getElementById('resizeModeBox'),
      optShiftDownstream: document.getElementById('optShiftDownstream'),
      optMoveEndOnly: document.getElementById('optMoveEndOnly'),
      resizeModeHint: document.getElementById('resizeModeHint'),
      segWallSideGroup: document.getElementById('segWallSideGroup'),
      segWallPresetGroup: document.getElementById('segWallPresetGroup'),
      segWallCustomInput: document.getElementById('segWallCustomInput'),
      segWallHeightModeGroup: document.getElementById('segWallHeightModeGroup'),
      segLowWallRow: document.getElementById('segLowWallRow'),
      segWallHeightInput: document.getElementById('segWallHeightInput'),
      btnBranchWall: document.getElementById('btnBranchWall'),
      btnAddOpening: document.getElementById('btnAddOpening'),
      btnAddWallFurniture: document.getElementById('btnAddWallFurniture'),
      segOpeningsList: document.getElementById('segOpeningsList'),
      branchMetaBox: document.getElementById('branchMetaBox'),
      branchAnchorLabel: document.getElementById('branchAnchorLabel'),
      branchAnchorGroup: document.getElementById('branchAnchorGroup'),
      btnBranchMid: document.getElementById('btnBranchMid'),
      crossWallBox: document.getElementById('crossWallBox'),
      btnToggleCrossWall: document.getElementById('btnToggleCrossWall'),
      crossWallBadgeIcon: document.getElementById('crossWallBadgeIcon'),
      crossWallLabel: document.getElementById('crossWallLabel'),
      crossWallHint: document.getElementById('crossWallHint'),

      // 方式 A：門窗彈窗
      openingModal: document.getElementById('openingModal'),
      openingModalTitle: document.getElementById('openingModalTitle'),
      openingModalSub: document.getElementById('openingModalSub'),
      btnCloseOpeningModal: document.getElementById('btnCloseOpeningModal'),
      openingKindGroup: document.getElementById('openingKindGroup'),
      openingAnchorGroup: document.getElementById('openingAnchorGroup'),
      btnCenterOpening: document.getElementById('btnCenterOpening'),
      openingOffsetLabel: document.getElementById('openingOffsetLabel'),
      openingOffsetInput: document.getElementById('openingOffsetInput'),
      openingWidthInput: document.getElementById('openingWidthInput'),
      openingWidthPresets: document.getElementById('openingWidthPresets'),
      openingDoorOptions: document.getElementById('openingDoorOptions'),
      openingSwingGroup: document.getElementById('openingSwingGroup'),
      openingHingeGroup: document.getElementById('openingHingeGroup'),
      openingHeightInput: document.getElementById('openingHeightInput'),
      openingSillField: document.getElementById('openingSillField'),
      openingSillInput: document.getElementById('openingSillInput'),
      openingModalError: document.getElementById('openingModalError'),
      btnSaveOpening: document.getElementById('btnSaveOpening'),
      btnDeleteOpening: document.getElementById('btnDeleteOpening'),

      // 門窗距牆角獨立小彈窗
      openingWallDistModal: document.getElementById('openingWallDistModal'),
      openingWallDistTitle: document.getElementById('openingWallDistTitle'),
      openingWallDistSub: document.getElementById('openingWallDistSub'),
      btnCloseOpeningWallDistModal: document.getElementById('btnCloseOpeningWallDistModal'),
      openingWallDistRange: document.getElementById('openingWallDistRange'),
      btnCenterOpeningWallDist: document.getElementById('btnCenterOpeningWallDist'),
      openingWallDistStartInput: document.getElementById('openingWallDistStartInput'),
      openingWallDistEndInput: document.getElementById('openingWallDistEndInput'),
      openingWallDistError: document.getElementById('openingWallDistError'),
      btnApplyOpeningWallDist: document.getElementById('btnApplyOpeningWallDist'),

      // 全域預設牆厚彈窗
      wallDefaultModal: document.getElementById('wallDefaultModal'),
      btnCloseWallModal: document.getElementById('btnCloseWallModal'),
      globalWallPresetGroup: document.getElementById('globalWallPresetGroup'),
      globalWallCustomInput: document.getElementById('globalWallCustomInput'),
      globalWallSideGroup: document.getElementById('globalWallSideGroup'),
      btnApplyWallFuture: document.getElementById('btnApplyWallFuture'),
      btnApplyWallAll: document.getElementById('btnApplyWallAll'),
      checkMetaBox: document.getElementById('checkMetaBox'),
      checkComputedVal: document.getElementById('checkComputedVal'),
      checkDiffVal: document.getElementById('checkDiffVal'),
      checkTriangulateRow: document.getElementById('checkTriangulateRow'),
      btnCalibrateAngle: document.getElementById('btnCalibrateAngle'),
      triCalibrateLabel: document.getElementById('triCalibrateLabel'),
      btnSwapTriCorner: document.getElementById('btnSwapTriCorner'),
      checkLabelInput: document.getElementById('checkLabelInput'),
      beamMetaBox: document.getElementById('beamMetaBox'),
      beamSlabRefVal: document.getElementById('beamSlabRefVal'),
      beamDepthCalcVal: document.getElementById('beamDepthCalcVal'),
      beamSideGroup: document.getElementById('beamSideGroup'),
      beamWidthPresetGroup: document.getElementById('beamWidthPresetGroup'),
      beamWidthCustomInput: document.getElementById('beamWidthCustomInput'),
      beamLabelInput: document.getElementById('beamLabelInput'),
      ceilingZoneMetaBox: document.getElementById('ceilingZoneMetaBox'),
      zoneKindGroup: document.getElementById('zoneKindGroup'),
      zoneWidthInput: document.getElementById('zoneWidthInput'),
      zoneDepthInput: document.getElementById('zoneDepthInput'),
      zoneLabelInput: document.getElementById('zoneLabelInput'),
      ceilingBaseModal: document.getElementById('ceilingBaseModal'),
      btnCloseCeilingBase: document.getElementById('btnCloseCeilingBase'),
      ceilingBaseModeGroup: document.getElementById('ceilingBaseModeGroup'),
      ceilingBaseMainLabel: document.getElementById('ceilingBaseMainLabel'),
      ceilingBaseFloorInput: document.getElementById('ceilingBaseFloorInput'),
      floorLevelPresets: document.getElementById('floorLevelPresets'),
      ceilingBaseHeightInput: document.getElementById('ceilingBaseHeightInput'),
      ceilingBaseSlabField: document.getElementById('ceilingBaseSlabField'),
      ceilingBaseSlabInput: document.getElementById('ceilingBaseSlabInput'),
      ceilingHeightPresets: document.getElementById('ceilingHeightPresets'),
      btnSaveCeilingBase: document.getElementById('btnSaveCeilingBase'),
      btnStartCeilingZone: document.getElementById('btnStartCeilingZone'),
      ceilingZoneList: document.getElementById('ceilingZoneList'),
      noteRow: document.getElementById('noteRow'),
      itemNoteInput: document.getElementById('itemNoteInput'),
      btnVoiceStart: document.getElementById('btnVoiceStart'),
      voiceBtnText: document.getElementById('voiceBtnText'),
      voiceDictationInput: document.getElementById('voiceDictationInput'),
      btnVoiceAuto: document.getElementById('btnVoiceAuto'),
      voiceStatus: document.getElementById('voiceStatus'),
      keypadExprPreview: document.getElementById('keypadExprPreview'),
      keypadValue: document.getElementById('keypadValue'),
      btnKeypadDelete: document.getElementById('btnKeypadDelete'),
      btnKeypadZeroPad: document.getElementById('btnKeypadZeroPad'),
      btnKeypadConfirm: document.getElementById('btnKeypadConfirm'),

      // 檢核線 / 家具 / 錄音記事 整合清單抽屜
      checkListModal: document.getElementById('checkListModal'),
      listDrawerTitle: document.getElementById('listDrawerTitle'),
      listDrawerSub: document.getElementById('listDrawerSub'),
      listDrawerTabGroup: document.getElementById('listDrawerTabGroup'),
      btnCloseCheckList: document.getElementById('btnCloseCheckList'),
      checkSummaryBar: document.getElementById('checkSummaryBar'),
      checkListContainer: document.getElementById('checkListContainer'),
      btnAddCheckFromList: document.getElementById('btnAddCheckFromList'),

      // 簡易家具／固定櫃彈窗
      furnitureModal: document.getElementById('furnitureModal'),
      furnModalTitle: document.getElementById('furnModalTitle'),
      furnModalSub: document.getElementById('furnModalSub'),
      btnCloseFurnitureModal: document.getElementById('btnCloseFurnitureModal'),
      furnKindGroup: document.getElementById('furnKindGroup'),
      furnPresetTags: document.getElementById('furnPresetTags'),
      furnNameInput: document.getElementById('furnNameInput'),
      furnNoteInput: document.getElementById('furnNoteInput'),
      furnWidthInput: document.getElementById('furnWidthInput'),
      furnDepthInput: document.getElementById('furnDepthInput'),
      furnHeightInput: document.getElementById('furnHeightInput'),
      furnWallAttachBox: document.getElementById('furnWallAttachBox'),
      furnWallAlignGroup: document.getElementById('furnWallAlignGroup'),
      furnWallOffsetRow: document.getElementById('furnWallOffsetRow'),
      furnWallOffsetInput: document.getElementById('furnWallOffsetInput'),
      furnWallSideGroup: document.getElementById('furnWallSideGroup'),
      furnAngleBox: document.getElementById('furnAngleBox'),
      furnAngleInput: document.getElementById('furnAngleInput'),
      btnFurnRotM45: document.getElementById('btnFurnRotM45'),
      btnFurnRotP45: document.getElementById('btnFurnRotP45'),
      btnFurnRotP90: document.getElementById('btnFurnRotP90'),
      btnFurnRot0: document.getElementById('btnFurnRot0'),
      btnSaveFurniture: document.getElementById('btnSaveFurniture'),
      furnEditActionsRow: document.getElementById('furnEditActionsRow'),
      btnDuplicateFurniture: document.getElementById('btnDuplicateFurniture'),
      btnDeleteFurniture: document.getElementById('btnDeleteFurniture'),

      // 現場錄音記事彈窗
      voiceMemoModal: document.getElementById('voiceMemoModal'),
      voiceMemoTitleHead: document.getElementById('voiceMemoTitleHead'),
      voiceMemoSubHead: document.getElementById('voiceMemoSubHead'),
      btnCloseVoiceMemoModal: document.getElementById('btnCloseVoiceMemoModal'),
      voiceAudioPlayer: document.getElementById('voiceAudioPlayer'),
      voiceQuickTags: document.getElementById('voiceQuickTags'),
      voiceTitleInput: document.getElementById('voiceTitleInput'),
      voicePinStatusLabel: document.getElementById('voicePinStatusLabel'),
      btnUnpinVoice: document.getElementById('btnUnpinVoice'),
      btnPinVoiceOnCanvas: document.getElementById('btnPinVoiceOnCanvas'),
      btnSaveVoiceMemo: document.getElementById('btnSaveVoiceMemo'),
      btnDownloadVoiceAudio: document.getElementById('btnDownloadVoiceAudio'),
      btnDeleteVoiceMemo: document.getElementById('btnDeleteVoiceMemo'),

      // 專案管理抽屜
      projectModal: document.getElementById('projectModal'),
      btnCloseProjectModal: document.getElementById('btnCloseProjectModal'),
      btnNewProject: document.getElementById('btnNewProject'),
      btnOpenManual: document.getElementById('btnOpenManual'),
      manualModal: document.getElementById('manualModal'),
      btnCloseManualModal: document.getElementById('btnCloseManualModal'),
      btnModalExportDxf: document.getElementById('btnModalExportDxf'),
      btnExportJson: document.getElementById('btnExportJson'),
      btnImportJson: document.getElementById('btnImportJson'),
      btnClearCurrent: document.getElementById('btnClearCurrent'),
      jsonFileInput: document.getElementById('jsonFileInput'),
      projectListContainer: document.getElementById('projectListContainer'),

      // 獨立柱 (S-COL) 彈窗
      columnModal: document.getElementById('columnModal'),
      columnModalTitle: document.getElementById('columnModalTitle'),
      btnCloseColumnModal: document.getElementById('btnCloseColumnModal'),
      columnShapeGroup: document.getElementById('columnShapeGroup'),
      colNameInput: document.getElementById('colNameInput'),
      colRectFields: document.getElementById('colRectFields'),
      colWidthInput: document.getElementById('colWidthInput'),
      colDepthInput: document.getElementById('colDepthInput'),
      colCircleFields: document.getElementById('colCircleFields'),
      colDiameterInput: document.getElementById('colDiameterInput'),
      colHeightInput: document.getElementById('colHeightInput'),
      colAngleLabel: document.getElementById('colAngleLabel'),
      colAngleInput: document.getElementById('colAngleInput'),
      colNoteInput: document.getElementById('colNoteInput'),
      btnSaveColumn: document.getElementById('btnSaveColumn'),
      colEditExtraActions: document.getElementById('colEditExtraActions'),
      btnDuplicateColumn: document.getElementById('btnDuplicateColumn'),
      btnDeleteColumn: document.getElementById('btnDeleteColumn'),

      // 距牆精準定位彈窗
      wallDistModal: document.getElementById('wallDistModal'),
      wallDistModalTitle: document.getElementById('wallDistModalTitle'),
      btnCloseWallDistModal: document.getElementById('btnCloseWallDistModal'),
      wallDistRefALabel: document.getElementById('wallDistRefALabel'),
      btnCycleWallRefs: document.getElementById('btnCycleWallRefs'),
      wallDistAInput: document.getElementById('wallDistAInput'),
      wallDistBWrap: document.getElementById('wallDistBWrap'),
      wallDistRefBLabel: document.getElementById('wallDistRefBLabel'),
      wallDistBInput: document.getElementById('wallDistBInput'),
      btnApplyWallDist: document.getElementById('btnApplyWallDist')
    };
  }

  initCanvas() {
    this.canvasCtrl = new MeasureCanvas(this.el.canvas, this.store, {
      onViewChange: ({ stepCm, barPx }) => {
        this.el.scaleLabel.textContent = `${formatCm(stepCm)} cm`;
        this.el.scaleBar.style.width = `${Math.max(24, Math.min(140, Math.round(barPx)))}px`;
      },
      onFinishDrawSegment: (draft) => {
        this.openKeypadForNewSegment(draft);
      },
      onSelectSegment: (seg) => {
        this.openKeypadForEditSegment(seg);
      },
      onSelectNode: () => {
        this.showToast('已切換下一條線的接續起點');
      },
      onFinishDrawCheckLine: (draft) => {
        this.openKeypadForNewCheckLine(draft);
      },
      onSelectCheckLine: (cl) => {
        this.openKeypadForEditCheckLine(cl);
      },
      onFinishDrawBeam: (draft) => {
        this.openKeypadForNewBeam(draft);
      },
      onSelectBeam: (bm) => {
        this.openKeypadForEditBeam(bm);
      },
      onFinishDrawCeilingZone: (rect) => {
        this.openKeypadForNewCeilingZone(rect);
      },
      onFinishDrawRefLine: ({ p1, p2 }) => {
        const created = this.store.addRefLine({ p1, p2 });
        if (created) this.showToast('已建立輔助參考線 (REF)');
      },
      onSelectCeilingZone: (zone) => {
        this.openKeypadForEditCeilingZone(zone);
      },
      onPlaceFurnitureAt: (worldPt) => {
        this.openFurnitureModalForCanvasPoint(worldPt);
      },
      onPlaceFurnitureBox: (rect) => {
        this.openFurnitureModalForBox(rect);
      },
      onSelectFurniture: (furn) => {
        this.openFurnitureModalForEdit(furn);
      },
      onPlaceColumnAt: (worldPt) => {
        this.openColumnModalForCanvasPoint(worldPt);
      },
      onSelectColumn: (col) => {
        this.openColumnModalForEdit(col);
      },
      isGroupPickMode: () => this.groupPickMode,
      isGroupBypassMode: () => this.groupBypassMode,
      onToggleGroupMember: (kind, id) => {
        this.toggleGroupMemberPick(kind, id);
      },
      onQuickSetWallSide: (segmentId, side) => {
        if (this.store.setSegmentWallOffset(segmentId, side)) {
          const label = side === 'left' ? '左側' : side === 'center' ? '置中' : '右側';
          this.showToast(`牆厚偏心已切換：${label}`);
        }
      },
      onEditOpening: (segmentId, openingId) => {
        this.openOpeningModal(segmentId, openingId);
      },
      onSelectVoicePin: (vn) => {
        this.openVoiceMemoModalForEdit(vn);
      },
      onPlaceVoicePinAt: (worldPt) => {
        this.finishPlaceVoicePin(worldPt);
      }
    });
  }

  // 攔截手機系統「返回上一頁」（螢幕邊緣右滑 / 返回鍵）轉為關閉視窗或上一步復原，避免誤跳出 App
  setupSystemBackInterceptor() {
    this.lastEmptyBackAt = 0;

    this.pushBackGuard = () => {
      try {
        const curDepth = history.state && typeof history.state.depth === 'number' ? history.state.depth : 0;
        // 僅維持彈窗返回與防誤離哨兵，不介入主畫布 Undo 避免誤觸
        if (curDepth >= 24) return;
        history.pushState({ measureGuard: true, depth: curDepth + 1 }, '', window.location.href);
      } catch (err) {
        console.warn('pushState 略過：', err);
      }
    };

    const ensureAtLeastOneGuard = () => {
      if (!history.state || !history.state.measureGuard) {
        this.pushBackGuard();
      }
    };

    try {
      if (!history.state || (!history.state.measureGuard && !history.state.measureBase)) {
        history.replaceState({ measureBase: true, depth: 0 }, '', window.location.href);
        history.pushState({ measureGuard: true, depth: 1 }, '', window.location.href);
      } else if (history.state.measureBase) {
        history.pushState({ measureGuard: true, depth: 1 }, '', window.location.href);
      }
    } catch (err) {
      console.warn('初始化返回攔截略過：', err);
      return;
    }

    // 每次真實觸控時確保至少有一層防跳出哨兵（符合 Chromium User Activation 規則）
    window.addEventListener('pointerdown', ensureAtLeastOneGuard, { passive: true });

    window.addEventListener('popstate', (e) => {
      const depth = e.state && typeof e.state.depth === 'number' ? e.state.depth : 0;

      // 1. 若有開啟的彈窗或收合面板，系統返回優先關閉它
      if (!this.el.paramDrawerPanel.classList.contains('hidden')) {
        this.closeFloatingPanels();
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (!this.el.topMenuPanel.classList.contains('hidden')) {
        this.closeFloatingPanels();
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (!this.el.checkMenuPanel.classList.contains('hidden')) {
        this.closeFloatingPanels();
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (!this.el.openingWallDistModal.classList.contains('hidden')) {
        this.closeOpeningWallDistModal();
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (!this.el.wallDistModal.classList.contains('hidden')) {
        this.el.wallDistModal.classList.add('hidden');
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (!this.el.columnModal.classList.contains('hidden')) {
        this.el.columnModal.classList.add('hidden');
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (!this.el.voiceMemoModal.classList.contains('hidden')) {
        this.closeVoiceMemoModal();
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (!this.el.furnitureModal.classList.contains('hidden')) {
        this.closeFurnitureModal();
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (!this.el.openingModal.classList.contains('hidden')) {
        this.closeOpeningModal();
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (this.keypadCtx) {
        this.closeKeypad();
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (!this.el.wallDefaultModal.classList.contains('hidden')) {
        this.el.wallDefaultModal.classList.add('hidden');
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (!this.el.ceilingBaseModal.classList.contains('hidden')) {
        this.el.ceilingBaseModal.classList.add('hidden');
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (!this.el.checkListModal.classList.contains('hidden')) {
        this.el.checkListModal.classList.add('hidden');
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (!this.el.manualModal.classList.contains('hidden')) {
        this.el.manualModal.classList.add('hidden');
        if (depth === 0) this.pushBackGuard();
        return;
      }
      if (!this.el.projectModal.classList.contains('hidden')) {
        this.el.projectModal.classList.add('hidden');
        if (depth === 0) this.pushBackGuard();
        return;
      }

      // 若畫布上有選取中的物件（牆線/家具/獨立柱/門窗），系統返回先取消選取
      if (
        this.store.selectedSegmentId ||
        this.store.selectedFurnitureId ||
        this.store.selectedColumnId ||
        this.store.selectedCheckLineId ||
        this.store.selectedOpening
      ) {
        this.store.clearSelections();
        if (depth === 0) this.pushBackGuard();
        return;
      }

      // 2. 不自動觸發 Undo（防止側滑誤退步驟），僅保留 2 秒內連滑兩次返回才離開的防誤觸保護
      const now = Date.now();
      if (now - this.lastEmptyBackAt < 2000) {
        if (depth > 0) {
          history.go(-(depth + 1));
        } else {
          history.back();
        }
        return;
      }
      this.lastEmptyBackAt = now;
      this.showToast('2 秒內再滑一次返回可離開（欲復原步驟請點頂部 ↶）');
      if (depth === 0) this.pushBackGuard();
    });
  }

  bindUiEvents() {
    // 方案 B 收合面板控制（左上空間選單、下方參數與圖層抽屜）
    this.el.btnTopMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = this.el.topMenuPanel.classList.contains('hidden');
      this.closeFloatingPanels();
      if (willOpen) {
        this.el.topMenuPanel.classList.remove('hidden');
        this.el.btnTopMenu.classList.add('active');
        if (this.pushBackGuard) this.pushBackGuard();
      }
    });

    this.el.btnParamDrawer.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = this.el.paramDrawerPanel.classList.contains('hidden');
      this.closeFloatingPanels();
      if (willOpen) {
        this.renderLayerModalUi();
        this.el.paramDrawerPanel.classList.remove('hidden');
        this.syncUi();
        if (this.pushBackGuard) this.pushBackGuard();
      }
    });

    this.el.btnCloseParamDrawer.addEventListener('click', () => this.closeFloatingPanels());
    this.el.canvas.addEventListener('pointerdown', () => this.closeFloatingPanels(), { passive: true });

    // 底部選取物件／牆線／門窗快捷列事件
    this.el.segQuickActions.querySelectorAll('[data-wall-side]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const segId = this.store.selectedSegmentId;
        if (!segId) return;
        const side = btn.dataset.wallSide;
        if (this.store.setSegmentWallOffset(segId, side)) {
          const label = side === 'left' ? '左側' : side === 'center' ? '置中' : '右側';
          this.showToast(`已切換牆厚偏心：${label}`);
        }
      });
    });
    this.el.btnQuickEditSeg.addEventListener('click', () => {
      const seg = this.store.project.segments.find((s) => s.id === this.store.selectedSegmentId);
      if (seg) this.openKeypadForEditSegment(seg);
    });
    this.el.btnQuickMoveFurn.addEventListener('click', () => {
      this.showToast('請直接按住藍框物件拖曳移動（靠牆自動磁吸貼附）');
    });
    this.el.btnQuickWallDist.addEventListener('click', () => {
      this.openWallDistModal();
    });
    this.el.btnQuickRotFurn.addEventListener('click', () => {
      if (this.store.selectedColumnId) {
        const col = (this.store.project.extensions.columns || []).find((x) => x.id === this.store.selectedColumnId);
        if (!col) return;
        if (col.groupId && !this.groupBypassMode && this.store.getGroupMembers(col.groupId).length > 1) {
          this.store.rotateGroup(col.groupId, 45);
          this.showToast('已旋轉整組物件 45°');
          return;
        }
        if (col.shape === 'circle') return;
        const nextAng = (((Number(col.angleDeg) || 0) + 45) % 360 + 360) % 360;
        this.store.updateColumn(col.id, { angleDeg: nextAng });
        this.showToast(`已旋轉獨立柱至 ${Math.round(nextAng)}°`);
        return;
      }
      const f = (this.store.project.extensions.furniture || []).find((x) => x.id === this.store.selectedFurnitureId);
      if (!f) return;
      if (f.groupId && !this.groupBypassMode && this.store.getGroupMembers(f.groupId).length > 1) {
        this.store.rotateGroup(f.groupId, 45);
        this.showToast('已旋轉整組物件 45°');
        return;
      }
      const nextAng = (((Number(f.angleDeg) || 0) + 45) % 360 + 360) % 360;
      this.store.updateFurniture(f.id, { angleDeg: nextAng });
      this.showToast(`已旋轉至 ${Math.round(nextAng)}°`);
    });
    this.el.btnQuickMirrorFurn.addEventListener('click', () => {
      if (this.store.selectedColumnId) {
        const col = (this.store.project.extensions.columns || []).find((x) => x.id === this.store.selectedColumnId);
        if (col && col.groupId && !this.groupBypassMode && this.store.getGroupMembers(col.groupId).length > 1) {
          this.store.mirrorGroup(col.groupId);
          this.showToast('已鏡射整組物件');
          return;
        }
        if (this.store.mirrorColumn(this.store.selectedColumnId)) {
          this.showToast('已鏡射翻轉獨立柱');
        }
        return;
      }
      const fId = this.store.selectedFurnitureId;
      const f = (this.store.project.extensions.furniture || []).find((x) => x.id === fId);
      if (f && f.groupId && !this.groupBypassMode && this.store.getGroupMembers(f.groupId).length > 1) {
        this.store.mirrorGroup(f.groupId);
        this.showToast('已鏡射整組物件');
        return;
      }
      if (fId && this.store.mirrorFurniture(fId)) {
        this.showToast('已鏡射翻轉物件');
      }
    });
    this.el.btnQuickDupFurn.addEventListener('click', () => {
      if (this.store.selectedColumnId) {
        const col = (this.store.project.extensions.columns || []).find((x) => x.id === this.store.selectedColumnId);
        if (col && col.groupId && !this.groupBypassMode && this.store.getGroupMembers(col.groupId).length > 1) {
          const res = this.store.duplicateGroup(col.groupId, 35);
          if (res) this.showToast(`已複製整組 (${res.count} 件物件)`);
          return;
        }
        const copy = this.store.duplicateColumn(this.store.selectedColumnId, 35);
        if (copy) this.showToast(`已複製獨立柱「${copy.name}」，按住即可拖移`);
        return;
      }
      const fId = this.store.selectedFurnitureId;
      if (!fId) return;
      const f = (this.store.project.extensions.furniture || []).find((x) => x.id === fId);
      if (f && f.groupId && !this.groupBypassMode && this.store.getGroupMembers(f.groupId).length > 1) {
        const res = this.store.duplicateGroup(f.groupId, 35);
        if (res) this.showToast(`已複製整組 (${res.count} 件物件)`);
        return;
      }
      const copy = this.store.duplicateFurniture(fId, 35);
      if (copy) this.showToast(`已複製「${copy.name}」，按住即可拖移`);
    });
    this.el.btnQuickGroupFurn.addEventListener('click', () => {
      if (this.groupPickMode) {
        this.exitGroupPickMode();
        return;
      }
      const p = this.store.project;
      let selItem = null;
      let selKind = 'furniture';
      if (this.store.selectedColumnId) {
        selItem = (p.extensions.columns || []).find((x) => x.id === this.store.selectedColumnId);
        selKind = 'column';
      } else if (this.store.selectedFurnitureId) {
        selItem = (p.extensions.furniture || []).find((x) => x.id === this.store.selectedFurnitureId);
      }
      if (!selItem) return;
      this.store.pushHistory();
      let gid = selItem.groupId;
      if (!gid) {
        gid = `grp_${Date.now().toString(36)}`;
        this.store.setObjectGroup(selKind, selItem.id, gid);
      }
      this.groupPickMode = true;
      this.groupPickGroupId = gid;
      this.syncUi();
      this.showToast('編組模式：請點選其他家具或柱子加入群組，完成後點「✓ 完成」');
    });
    this.el.btnQuickBypassGroup.addEventListener('click', () => {
      this.groupBypassMode = !this.groupBypassMode;
      this.syncUi();
      this.showToast(
        this.groupBypassMode
          ? '🔓 已暫時打開群組：可單獨移動或編輯內部單一物件'
          : '🔒 已恢復群組連動'
      );
    });
    this.el.btnQuickUngroupFurn.addEventListener('click', () => {
      const p = this.store.project;
      const selItem = this.store.selectedColumnId
        ? (p.extensions.columns || []).find((x) => x.id === this.store.selectedColumnId)
        : (p.extensions.furniture || []).find((x) => x.id === this.store.selectedFurnitureId);
      if (!selItem || !selItem.groupId) return;
      this.exitGroupPickMode(true);
      this.store.ungroupById(selItem.groupId);
      this.showToast('已解散此群組，恢復各自獨立編輯');
    });
    this.el.btnQuickEditFurn.addEventListener('click', () => {
      if (this.store.selectedColumnId) {
        const col = (this.store.project.extensions.columns || []).find((x) => x.id === this.store.selectedColumnId);
        if (col) this.openColumnModalForEdit(col);
        return;
      }
      const f = (this.store.project.extensions.furniture || []).find((x) => x.id === this.store.selectedFurnitureId);
      if (f) this.openFurnitureModalForEdit(f);
    });
    this.el.btnQuickMoveOpening.addEventListener('click', () => {
      this.showToast('請直接按住高亮門窗沿牆拖曳平移');
    });
    this.el.btnQuickWallDistOpening.addEventListener('click', () => {
      this.openOpeningWallDistModal();
    });
    this.el.btnQuickFlipSwing.addEventListener('click', () => {
      const sel = this.store.selectedOpening;
      if (!sel) return;
      const op = this.store.flipOpeningSwing(sel.segmentId, sel.openingId);
      if (op) this.showToast(`門開向已翻轉為${op.swingSide === 'left' ? '左側開' : '右側開'}`);
    });
    this.el.btnQuickFlipHinge.addEventListener('click', () => {
      const sel = this.store.selectedOpening;
      if (!sel) return;
      const op = this.store.flipOpeningHinge(sel.segmentId, sel.openingId);
      if (op) this.showToast(`門絞鏈已切換至${op.hingeSide === 'end' ? '靠「終」端' : '靠「起」端'}`);
    });
    this.el.btnQuickEditOpening.addEventListener('click', () => {
      const sel = this.store.selectedOpening;
      if (sel) this.openOpeningModal(sel.segmentId, sel.openingId);
    });
    this.el.btnQuickDeleteOpening.addEventListener('click', () => {
      const sel = this.store.selectedOpening;
      if (!sel) return;
      if (this.store.deleteOpening(sel.segmentId, sel.openingId)) {
        this.showToast('已刪除門窗');
      }
    });
    this.el.btnQuickMoveCheck.addEventListener('click', () => {
      const cl = (this.store.project.checkLines || []).find((c) => c.id === this.store.selectedCheckLineId);
      if (!cl) return;
      if (canShiftCheckLine(cl)) {
        this.showToast('請直接按住高亮十字線拖曳，即可上下／左右平移避開物件');
      } else {
        this.showToast('此為綁定牆角之對角檢核線，維持鎖定牆角');
      }
    });
    this.el.btnQuickEditCheck.addEventListener('click', () => {
      const cl = (this.store.project.checkLines || []).find((c) => c.id === this.store.selectedCheckLineId);
      if (cl) this.openKeypadForEditCheckLine(cl);
    });
    this.el.btnQuickDelRef.addEventListener('click', () => {
      if (this.store.selectedRefLineId) {
        this.store.deleteRefLine(this.store.selectedRefLineId);
        this.showToast('已刪除參考線');
      }
    });
    [
      this.el.btnQuickCloseSel1,
      this.el.btnQuickCloseSel2,
      this.el.btnQuickCloseSel3,
      this.el.btnQuickCloseSel4
    ].forEach((btn) => {
      btn.addEventListener('click', () => this.store.clearSelections());
    });

    // 復原與重做、全圖縮放、DXF 匯出
    this.el.btnUndo.addEventListener('click', () => {
      if (this.store.undo()) this.showToast('已復原');
    });
    this.el.btnRedo.addEventListener('click', () => {
      if (this.store.redo()) this.showToast('已重做');
    });
    this.el.btnFit.addEventListener('click', () => {
      this.closeFloatingPanels();
      this.canvasCtrl.fitToContent();
    });
    this.el.btnExportDxf.addEventListener('click', () => {
      this.closeFloatingPanels();
      this.exportDxf();
    });

    // 繪圖參數按鈕（位於下方展開抽屜內）
    this.el.btnAngleSnap.addEventListener('click', () => {
      const cur = this.store.project.settings.angleSnapDeg;
      const idx = ANGLE_CYCLE.indexOf(cur);
      const next = ANGLE_CYCLE[(idx + 1) % ANGLE_CYCLE.length];
      this.store.setAngleSnap(next);
      this.showToast(next > 0 ? `轉折角度吸附：每 ${next}°` : '轉折角度：自由角度');
    });

    this.el.btnWallDefault.addEventListener('click', () => {
      this.closeFloatingPanels();
      this.openWallDefaultModal();
    });
    this.el.btnCeilingBase.addEventListener('click', () => {
      this.closeFloatingPanels();
      this.openCeilingBaseModal();
    });

    // 空間高程 (SH / CH) 與局部落差區彈窗事件
    this.el.btnCloseCeilingBase.addEventListener('click', () => this.el.ceilingBaseModal.classList.add('hidden'));
    this.el.ceilingBaseModal.addEventListener('click', (e) => {
      if (e.target === this.el.ceilingBaseModal) this.el.ceilingBaseModal.classList.add('hidden');
    });
    this.el.ceilingBaseModeGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.ceilingBaseDraft.mode = btn.dataset.mode;
        this.renderCeilingBaseModalUi();
      });
    });
    this.el.ceilingHeightPresets.querySelectorAll('.wall-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.el.ceilingBaseHeightInput.value = btn.dataset.h;
        this.syncCeilingPresetHighlight();
      });
    });
    this.el.ceilingBaseHeightInput.addEventListener('input', () => this.syncCeilingPresetHighlight());
    this.el.floorLevelPresets.querySelectorAll('.wall-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.el.ceilingBaseFloorInput.value = btn.dataset.fl;
        this.syncFloorPresetHighlight();
      });
    });
    this.el.ceilingBaseFloorInput.addEventListener('input', () => this.syncFloorPresetHighlight());
    this.el.btnSaveCeilingBase.addEventListener('click', () => this.saveCeilingBaseModal());
    this.el.btnStartCeilingZone.addEventListener('click', () => {
      this.el.ceilingBaseModal.classList.add('hidden');
      this.setMode('ceiling_zone');
      this.showToast('在畫布上對角拖曳拉出局部落差矩形框');
    });

    // 外露梁寬度與對齊晶片事件
    this.el.beamWidthPresetGroup.querySelectorAll('.wall-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.beamDraftMeta) return;
        this.beamDraftMeta.widthCm = parseFloat(btn.dataset.bw);
        this.renderBeamDraftUi();
      });
    });
    this.el.beamWidthCustomInput.addEventListener('input', () => {
      if (!this.beamDraftMeta) return;
      const v = parseFloat(this.el.beamWidthCustomInput.value);
      this.beamDraftMeta.widthCm = Number.isFinite(v) && v >= 0 ? Math.min(200, v) : 0;
      this.renderBeamDraftUi(true);
    });
    this.el.beamSideGroup.querySelectorAll('.side-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.beamDraftMeta) return;
        this.beamDraftMeta.offsetSide = btn.dataset.side;
        this.renderBeamDraftUi();
      });
    });

    // 局部落差類型切換
    this.el.zoneKindGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.zoneDraftMeta) return;
        this.zoneDraftMeta.kind = btn.dataset.kind;
        this.renderZoneKindUi();
        this.renderKeypadValue();
      });
    });

    // 全域牆厚彈窗事件
    this.el.btnCloseWallModal.addEventListener('click', () => this.el.wallDefaultModal.classList.add('hidden'));
    this.el.wallDefaultModal.addEventListener('click', (e) => {
      if (e.target === this.el.wallDefaultModal) this.el.wallDefaultModal.classList.add('hidden');
    });
    this.el.globalWallPresetGroup.querySelectorAll('.wall-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.globalWallDraft.thicknessCm = parseFloat(btn.dataset.thick);
        this.renderGlobalWallDraft();
      });
    });
    this.el.globalWallCustomInput.addEventListener('input', () => {
      const v = parseFloat(this.el.globalWallCustomInput.value);
      this.globalWallDraft.thicknessCm = Number.isFinite(v) && v >= 0 ? Math.min(200, v) : 0;
      this.renderGlobalWallDraft(true);
    });
    this.el.globalWallSideGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.globalWallDraft.offsetSide = btn.dataset.side;
        this.renderGlobalWallDraft();
      });
    });
    this.el.btnApplyWallFuture.addEventListener('click', () => {
      const { thicknessCm, offsetSide } = this.globalWallDraft;
      this.store.setDefaultWall({ thicknessCm, offsetSide });
      this.el.wallDefaultModal.classList.add('hidden');
      this.showToast(thicknessCm > 0 ? `後續新牆預設：${formatCm(thicknessCm)} cm` : '後續新牆預設：純單線');
    });
    this.el.btnApplyWallAll.addEventListener('click', () => {
      const { thicknessCm, offsetSide } = this.globalWallDraft;
      this.store.applyWallToAll({ thicknessCm, offsetSide });
      this.el.wallDefaultModal.classList.add('hidden');
      this.showToast(thicknessCm > 0 ? `已將全部既有牆套用為 ${formatCm(thicknessCm)} cm` : '已將全部既有牆恢復為純單線');
    });

    // 單段牆厚快捷微調事件（在修改線段彈窗內）
    this.el.segWallPresetGroup.querySelectorAll('.wall-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.segWallDraft.thicknessCm = parseFloat(btn.dataset.thick);
        this.renderSegWallDraft();
      });
    });
    this.el.segWallCustomInput.addEventListener('input', () => {
      const v = parseFloat(this.el.segWallCustomInput.value);
      this.segWallDraft.thicknessCm = Number.isFinite(v) && v >= 0 ? Math.min(200, v) : 0;
      this.renderSegWallDraft(true);
    });
    this.el.segWallSideGroup.querySelectorAll('.side-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.segWallDraft.offsetSide = btn.dataset.side;
        this.renderSegWallDraft();
      });
    });

    this.el.segWallHeightModeGroup.querySelectorAll('.side-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const isLow = btn.dataset.hmode === 'low';
        this.segWallDraft.isLowWall = isLow;
        if (isLow && (!Number.isFinite(this.segWallDraft.wallHeightCm) || this.segWallDraft.wallHeightCm <= 0)) {
          this.segWallDraft.wallHeightCm = 110;
        }
        this.renderSegWallDraft();
      });
    });
    this.el.segLowWallRow.querySelectorAll('.wall-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.segWallDraft.isLowWall = true;
        this.segWallDraft.wallHeightCm = parseFloat(btn.dataset.wh);
        this.renderSegWallDraft();
      });
    });
    this.el.segWallHeightInput.addEventListener('input', () => {
      const v = parseFloat(this.el.segWallHeightInput.value);
      this.segWallDraft.wallHeightCm = Number.isFinite(v) && v > 0 ? Math.min(400, v) : 0;
      this.renderSegWallDraft(true);
    });

    // 方式 A：此牆門窗入口、中段分支與門窗編輯彈窗事件
    this.el.btnBranchWall.addEventListener('click', () => {
      if (!this.keypadCtx || this.keypadCtx.kind !== 'edit-seg') return;
      const seg = this.store.project.segments.find((s) => s.id === this.keypadCtx.segmentId);
      if (seg) this.openKeypadForBranchSegment(seg);
    });

    this.el.branchAnchorGroup.querySelectorAll('.side-chip[data-anchor]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.keypadCtx || this.keypadCtx.kind !== 'branch-seg') return;
        const nextAnchor = btn.dataset.anchor;
        if (nextAnchor === this.keypadCtx.anchor) return;
        const curVal = parseFloat(this.keypadBuffer);
        if (Number.isFinite(curVal) && curVal >= 0 && curVal <= this.keypadCtx.segLength) {
          this.keypadBuffer = formatCm(Math.max(0, this.keypadCtx.segLength - curVal));
          this.keypadFreshReplace = true;
        }
        this.keypadCtx.anchor = nextAnchor;
        this.renderBranchAnchorUi();
        this.renderKeypadValue();
      });
    });

    this.el.btnBranchMid.addEventListener('click', () => {
      if (!this.keypadCtx || this.keypadCtx.kind !== 'branch-seg') return;
      this.keypadBuffer = formatCm(this.keypadCtx.segLength / 2);
      this.keypadFreshReplace = true;
      this.renderKeypadValue();
    });

    this.el.btnCalibrateAngle.addEventListener('click', () => this.applyTriangulationFromKeypad());
    this.el.btnSwapTriCorner.addEventListener('click', () => {
      this.checkTriCandidateIdx = (this.checkTriCandidateIdx || 0) + 1;
      this.renderKeypadValue();
    });

    this.el.btnToggleCrossWall.addEventListener('click', () => {
      if (!this.keypadCtx || this.keypadCtx.kind !== 'new-seg' || !this.keypadCtx.crossInfo) return;
      this.keypadCtx.useCrossWall = !this.keypadCtx.useCrossWall;
      this.renderCrossWallUi();
    });

    this.el.btnAddOpening.addEventListener('click', () => {
      if (!this.keypadCtx || this.keypadCtx.kind !== 'edit-seg') return;
      const segId = this.keypadCtx.segmentId;
      this.closeKeypad();
      this.openOpeningModal(segId, null);
    });

    this.el.btnAddWallFurniture.addEventListener('click', () => {
      if (!this.keypadCtx || this.keypadCtx.kind !== 'edit-seg') return;
      const segId = this.keypadCtx.segmentId;
      this.closeKeypad();
      this.openFurnitureModalForWall(segId);
    });

    // 簡易家具／固定櫃彈窗事件
    this.el.btnCloseFurnitureModal.addEventListener('click', () => this.closeFurnitureModal());
    this.el.furnitureModal.addEventListener('click', (e) => {
      if (e.target === this.el.furnitureModal) this.closeFurnitureModal();
    });
    this.el.furnKindGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.furnDraft) return;
        this.furnDraft.kind = btn.dataset.kind;
        this.renderFurnitureModalUi();
      });
    });
    this.el.furnPresetTags.querySelectorAll('.wall-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.furnDraft) return;
        this.furnDraft.kind = btn.dataset.kind || 'movable';
        this.el.furnNameInput.value = btn.dataset.name || '';
        if (!this.furnDraft.editingId || !this.furnDraft.dimsTouched) {
          if (btn.dataset.w) this.el.furnWidthInput.value = btn.dataset.w;
          if (btn.dataset.d) this.el.furnDepthInput.value = btn.dataset.d;
          this.el.furnHeightInput.value = btn.dataset.h || '';
        }
        this.renderFurnitureModalUi();
      });
    });
    [this.el.furnWidthInput, this.el.furnDepthInput, this.el.furnHeightInput].forEach((inp) => {
      inp.addEventListener('input', () => {
        if (this.furnDraft) this.furnDraft.dimsTouched = true;
      });
    });
    this.el.furnWallAlignGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.furnDraft) return;
        this.furnDraft.wallAlign = btn.dataset.align;
        this.renderFurnitureModalUi();
      });
    });
    this.el.furnWallSideGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.furnDraft) return;
        this.furnDraft.wallSide = btn.dataset.side;
        this.renderFurnitureModalUi();
      });
    });
    const nudgeFurnAngle = (delta) => {
      const cur = parseFloat(this.el.furnAngleInput.value) || 0;
      const next = ((cur + delta) % 360 + 360) % 360;
      this.el.furnAngleInput.value = String(Math.round(next * 10) / 10);
    };
    this.el.btnFurnRotM45.addEventListener('click', () => nudgeFurnAngle(-45));
    this.el.btnFurnRotP45.addEventListener('click', () => nudgeFurnAngle(45));
    this.el.btnFurnRotP90.addEventListener('click', () => nudgeFurnAngle(90));
    this.el.btnFurnRot0.addEventListener('click', () => {
      this.el.furnAngleInput.value = '0';
    });
    this.el.btnSaveFurniture.addEventListener('click', () => this.saveFurnitureModal());
    this.el.btnDuplicateFurniture.addEventListener('click', () => this.duplicateFurnitureFromModal());
    this.el.btnDeleteFurniture.addEventListener('click', () => this.deleteFurnitureFromModal());

    // 現場離線錄音記事事件
    this.el.btnRecordVoice.addEventListener('click', () => this.toggleVoiceRecording());
    this.el.btnCancelRecord.addEventListener('click', () => this.cancelVoiceRecording());
    this.el.btnOpenVoiceList.addEventListener('click', () => this.openCheckListModal('voice'));

    this.el.btnCloseVoiceMemoModal.addEventListener('click', () => this.closeVoiceMemoModal());
    this.el.voiceMemoModal.addEventListener('click', (e) => {
      if (e.target === this.el.voiceMemoModal) this.closeVoiceMemoModal();
    });
    this.el.voiceQuickTags.querySelectorAll('.wall-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tag = btn.dataset.tag || '';
        const cur = this.el.voiceTitleInput.value.trim();
        this.el.voiceTitleInput.value = cur && !cur.startsWith('現場錄音') ? `${tag} · ${cur}` : tag;
      });
    });
    this.el.btnUnpinVoice.addEventListener('click', () => {
      if (!this.voiceMemoDraft) return;
      this.voiceMemoDraft.pin = null;
      this.renderVoiceMemoModalUi();
    });
    this.el.btnPinVoiceOnCanvas.addEventListener('click', () => this.startPinVoiceOnCanvas());
    this.el.btnSaveVoiceMemo.addEventListener('click', () => this.saveVoiceMemoModal());
    this.el.btnDownloadVoiceAudio.addEventListener('click', () => this.downloadVoiceMemoAudio());
    this.el.btnDeleteVoiceMemo.addEventListener('click', () => this.deleteVoiceMemoFromModal());

    this.el.btnCloseOpeningModal.addEventListener('click', () => this.closeOpeningModal());
    this.el.openingModal.addEventListener('click', (e) => {
      if (e.target === this.el.openingModal) this.closeOpeningModal();
    });

    this.el.openingKindGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.openingDraft) return;
        const nextKind = btn.dataset.kind;
        this.openingDraft.kind = nextKind;
        if (!this.openingDraft.editingId && !this.openingDraft.widthTouched) {
          const defWidth = nextKind === 'door' ? 90 : nextKind === 'sliding_door' ? 160 : 150;
          this.el.openingWidthInput.value = String(defWidth);
        }
        this.renderOpeningModalUi();
      });
    });

    this.el.openingWidthInput.addEventListener('input', () => {
      if (this.openingDraft) this.openingDraft.widthTouched = true;
      this.setOpeningModalError('');
      this.syncOpeningWidthChipHighlight();
    });
    this.el.openingOffsetInput.addEventListener('input', () => {
      this.setOpeningModalError('');
    });

    this.el.openingAnchorGroup.querySelectorAll('.side-chip[data-anchor]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.openingDraft) return;
        const nextAnchor = btn.dataset.anchor;
        if (nextAnchor === this.openingDraft.anchor) return;
        const seg = this.store.project.segments.find((s) => s.id === this.openingDraft.segmentId);
        const segLen = seg ? seg.length : 0;
        const curOff = parseFloat(this.el.openingOffsetInput.value) || 0;
        const curW = parseFloat(this.el.openingWidthInput.value) || 0;
        const converted = Math.max(0, round1(segLen - curOff - curW));
        this.openingDraft.anchor = nextAnchor;
        this.el.openingOffsetInput.value = String(converted);
        this.renderOpeningModalUi();
      });
    });

    this.el.btnCenterOpening.addEventListener('click', () => {
      if (!this.openingDraft) return;
      const seg = this.store.project.segments.find((s) => s.id === this.openingDraft.segmentId);
      if (!seg) return;
      const curW = parseFloat(this.el.openingWidthInput.value) || 90;
      const centered = Math.max(0, round1((seg.length - curW) / 2));
      this.el.openingOffsetInput.value = String(centered);
    });

    this.el.openingSwingGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.openingDraft) return;
        this.openingDraft.swingSide = btn.dataset.swing;
        this.renderOpeningModalUi();
      });
    });

    this.el.openingHingeGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.openingDraft) return;
        this.openingDraft.hingeSide = btn.dataset.hinge;
        this.renderOpeningModalUi();
      });
    });

    this.el.btnSaveOpening.addEventListener('click', () => this.saveOpeningModal());
    this.el.btnDeleteOpening.addEventListener('click', () => this.deleteOpeningFromModal());

    this.el.btnDisconnect.addEventListener('click', () => {
      this.store.setActiveNode(null);
      this.closeFloatingPanels();
      this.showToast('已清除接續亮圈；按住任一牆角或長按空白 0.3 秒可起筆');
    });

    this.el.btnLayerWallsOnly.addEventListener('click', () => {
      this.setAllLayersVisible(false);
      this.showToast('已切換為「純看牆面」（資料完整保留，DXF 仍全部匯出）');
    });
    this.el.btnLayerShowAll.addEventListener('click', () => {
      this.setAllLayersVisible(true);
      this.showToast('已開啟全部圖層顯示');
    });
    this.el.layerToggleList.querySelectorAll('.layer-toggle-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const key = chip.dataset.layer;
        if (!key || !(key in this.layerVisibility)) return;
        this.updateLayerVisibility({ [key]: !this.layerVisibility[key] });
      });
    });

    // 底部 4 顆主操作列與模式切換（畫牆線 | 家具 | 結構 | 檢核表）
    this.el.modeDraw.addEventListener('click', () => {
      this.closeFloatingPanels();
      this.setMode('draw');
    });
    this.el.modeFurniture.addEventListener('click', () => {
      this.closeFloatingPanels();
      this.setMode('furniture');
      this.showToast('家具模式：長按空白 0.3 秒放置｜滑動平移、雙擊按住縮放');
    });
    this.el.modeStructure.addEventListener('click', () => {
      this.closeFloatingPanels();
      this.setMode(this.structureSubMode || 'beam');
    });
    this.el.btnToggleLabels.addEventListener('click', () => {
      this.closeFloatingPanels();
      this.showLabels = !this.showLabels;
      this.canvasCtrl.setShowLabels(this.showLabels);
      this.syncUi();
      this.showToast(this.showLabels ? '🏷️ 已顯示圖面文字標籤' : '🏷️ 已隱藏圖面文字標籤（點選物件仍可查看）');
    });
    this.el.modePan.addEventListener('click', () => {
      this.closeFloatingPanels();
      const nextMode = this.mode === 'pan' ? 'draw' : 'pan';
      this.setMode(nextMode);
      this.showToast(nextMode === 'pan' ? '已鎖定「純平移檢視」模式（不會誤畫線）' : '已切回「畫牆線」模式');
    });
    this.el.btnCheckList.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = this.el.checkMenuPanel.classList.contains('hidden');
      this.closeFloatingPanels();
      if (willOpen) {
        this.el.checkMenuPanel.classList.remove('hidden');
        this.el.btnCheckList.classList.add('active');
        if (this.pushBackGuard) this.pushBackGuard();
      }
    });
    this.el.btnMenuAddCheck.addEventListener('click', () => {
      this.closeFloatingPanels();
      this.setMode('check');
      this.showToast('十字檢核：拖曳節點/牆線立即拉線，滑動空白＝平移、長按＝自由起點');
    });
    this.el.btnMenuAddRefLine.addEventListener('click', () => {
      this.closeFloatingPanels();
      this.setMode('ref_line');
      this.showToast('輔助參考線 (REF)：按端點/牆線立即拉線，空白滑動＝平移、長按＝自由起點');
    });
    this.el.btnMenuClearRefLines.addEventListener('click', () => {
      this.closeFloatingPanels();
      this.store.clearRefLines();
      this.showToast('已清除全部輔助參考線');
    });
    this.el.btnMenuOpenList.addEventListener('click', () => {
      this.closeFloatingPanels();
      this.openCheckListModal();
    });

    this.el.btnSubCeiling.addEventListener('click', () => {
      this.structureSubMode = 'ceiling_zone';
      this.setMode('ceiling_zone');
    });
    this.el.btnSubColumn.addEventListener('click', () => {
      this.structureSubMode = 'column';
      this.setMode('column');
      this.showToast('獨立柱模式：長按空白 0.3 秒放置｜滑動平移、雙擊按住縮放');
    });
    this.el.btnSubBeam.addEventListener('click', () => {
      this.structureSubMode = 'beam';
      this.setMode('beam');
    });

    // 獨立柱 (S-COL) 彈窗事件
    this.el.btnCloseColumnModal.addEventListener('click', () => this.el.columnModal.classList.add('hidden'));
    this.el.columnModal.addEventListener('click', (e) => {
      if (e.target === this.el.columnModal) this.el.columnModal.classList.add('hidden');
    });
    this.el.columnShapeGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.columnModalCtx) return;
        this.columnModalCtx.shape = btn.dataset.shape === 'circle' ? 'circle' : 'rect';
        this.renderColumnModalShapeUi();
      });
    });
    this.el.btnSaveColumn.addEventListener('click', () => this.saveColumnModal());
    this.el.btnDuplicateColumn.addEventListener('click', () => {
      if (!this.columnModalCtx || !this.columnModalCtx.columnId) return;
      const copy = this.store.duplicateColumn(this.columnModalCtx.columnId, 35);
      this.el.columnModal.classList.add('hidden');
      if (copy) this.showToast(`已複製獨立柱「${copy.name}」，可拖曳位置`);
    });
    this.el.btnDeleteColumn.addEventListener('click', () => {
      if (!this.columnModalCtx || !this.columnModalCtx.columnId) return;
      this.store.deleteColumn(this.columnModalCtx.columnId);
      this.el.columnModal.classList.add('hidden');
      this.showToast('已刪除獨立柱');
    });

    // 距牆精準定位彈窗事件
    this.el.btnCloseWallDistModal.addEventListener('click', () => this.el.wallDistModal.classList.add('hidden'));
    this.el.wallDistModal.addEventListener('click', (e) => {
      if (e.target === this.el.wallDistModal) this.el.wallDistModal.classList.add('hidden');
    });
    this.el.btnCycleWallRefs.addEventListener('click', () => this.cycleWallDistReferences());
    this.el.btnApplyWallDist.addEventListener('click', () => this.applyWallDistModal());

    // 門窗距牆角獨立小彈窗事件（距「起」/「終」雙向連動）
    this.el.btnCloseOpeningWallDistModal.addEventListener('click', () => this.closeOpeningWallDistModal());
    this.el.openingWallDistModal.addEventListener('click', (e) => {
      if (e.target === this.el.openingWallDistModal) this.closeOpeningWallDistModal();
    });
    this.el.openingWallDistStartInput.addEventListener('input', () => {
      this.syncOpeningWallDistInputs('start');
    });
    this.el.openingWallDistEndInput.addEventListener('input', () => {
      this.syncOpeningWallDistInputs('end');
    });
    this.el.btnCenterOpeningWallDist.addEventListener('click', () => {
      this.centerOpeningWallDist();
    });
    this.el.btnApplyOpeningWallDist.addEventListener('click', () => this.applyOpeningWallDistModal());

    // 大鍵盤事件
    this.el.btnKeypadCancel.addEventListener('click', () => this.closeKeypad());
    this.el.keypadModal.addEventListener('click', (e) => {
      if (e.target === this.el.keypadModal) this.closeKeypad();
    });

    document.querySelectorAll('.keypad-grid .key-btn[data-key]').forEach((btn) => {
      btn.addEventListener('click', () => this.handleKeyInput(btn.dataset.key));
    });

    this.el.btnKeypadConfirm.addEventListener('click', () => this.confirmKeypad());
    this.el.btnKeypadDelete.addEventListener('click', () => this.deleteFromKeypad());

    // 雙軌語音控制：軌道 1（一鍵語音＋自動聽）與 軌道 2（離線鍵盤語音框）
    this.el.btnVoiceStart.addEventListener('click', () => {
      if (this.voiceCtrl.listening) {
        this.voiceCtrl.stop();
      } else {
        this.el.voiceDictationInput.blur();
        this.voiceCtrl.start();
      }
    });

    this.el.btnVoiceAuto.addEventListener('click', () => {
      this.voiceAutoListen = !this.voiceAutoListen;
      this.saveVoiceAutoPref(this.voiceAutoListen);
      this.el.btnVoiceAuto.classList.toggle('active', this.voiceAutoListen);
      this.showToast(this.voiceAutoListen ? '已開啟「自動聽」：畫完線會自動收音' : '已關閉自動語音收音');
    });

    this.el.voiceDictationInput.addEventListener('input', () => {
      this.handleOfflineDictationInput(this.el.voiceDictationInput.value);
    });

    // 雙模式修改切換（自動整體平移 vs 僅移終點）
    [this.el.optShiftDownstream, this.el.optMoveEndOnly].forEach((btn) => {
      btn.addEventListener('click', () => {
        this.resizeMode = btn.dataset.mode;
        this.updateResizeModeUi();
      });
    });

    // 實體鍵盤支援（桌機/藍牙鍵盤操作）
    window.addEventListener('keydown', (e) => {
      if (!this.keypadCtx) return;
      if (document.activeElement && document.activeElement.tagName === 'INPUT') {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.confirmKeypad();
        }
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        this.handleKeyInput(e.key);
      } else if (e.key === '.') {
        e.preventDefault();
        this.handleKeyInput('.');
      } else if (e.key === '+' || e.key === '-' || e.key === '*' || e.key === '/') {
        e.preventDefault();
        this.handleKeyInput(e.key);
      } else if (e.key === '=') {
        e.preventDefault();
        this.handleKeyInput('=');
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        this.handleKeyInput('backspace');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.closeKeypad();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.confirmKeypad();
      }
    });

    // 檢核 / 家具 / 錄音 整合清單抽屜
    this.el.btnCloseCheckList.addEventListener('click', () => this.el.checkListModal.classList.add('hidden'));
    this.el.checkListModal.addEventListener('click', (e) => {
      if (e.target === this.el.checkListModal) this.el.checkListModal.classList.add('hidden');
    });
    this.el.listDrawerTabGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.listTab = btn.dataset.tab || 'checks';
        this.openCheckListModal(this.listTab);
      });
    });
    this.el.btnAddCheckFromList.addEventListener('click', () => {
      this.el.checkListModal.classList.add('hidden');
      if (this.listTab === 'furniture') {
        this.setMode('furniture');
        this.showToast('在圖面空白處長按 0.3 秒即可放置家具／固定櫃（結構 → 獨立柱可放柱）');
      } else if (this.listTab === 'voice') {
        this.toggleVoiceRecording();
      } else {
        this.updateLayerVisibility({ checks: true });
        this.setMode('check');
        this.showToast('在空間內拖曳牆角或對牆即可拉出十字／對角檢核線');
      }
    });

    // 專案管理抽屜
    this.el.btnProjects.addEventListener('click', () => {
      this.closeFloatingPanels();
      this.openProjectModal();
    });
    this.el.btnCloseProjectModal.addEventListener('click', () => this.el.projectModal.classList.add('hidden'));
    this.el.projectModal.addEventListener('click', (e) => {
      if (e.target === this.el.projectModal) this.el.projectModal.classList.add('hidden');
    });

    this.el.btnNewProject.addEventListener('click', () => {
      const name = window.prompt('請輸入新空間名稱（例：主臥、廚房）：', `空間 ${this.store.projects.length + 1}`);
      if (name === null) return;
      this.store.createNewProject(name.trim() || `空間 ${this.store.projects.length + 1}`);
      this.el.projectModal.classList.add('hidden');
      this.canvasCtrl.fitToContent();
      this.showToast('已建立新空間');
    });

    this.el.btnOpenManual.addEventListener('click', () => {
      this.el.projectModal.classList.add('hidden');
      this.el.manualModal.classList.remove('hidden');
      if (this.pushBackGuard) this.pushBackGuard();
    });
    this.el.btnCloseManualModal.addEventListener('click', () => this.el.manualModal.classList.add('hidden'));
    this.el.manualModal.addEventListener('click', (e) => {
      if (e.target === this.el.manualModal) this.el.manualModal.classList.add('hidden');
    });

    this.el.btnModalExportDxf.addEventListener('click', () => {
      this.exportDxf();
      this.el.projectModal.classList.add('hidden');
    });

    this.el.btnExportJson.addEventListener('click', () => {
      const p = this.store.project;
      syncCheckLines(p);
      syncBeams(p);
      const fname = buildExportFilename(p.name, 'json');
      downloadTextFile(fname, JSON.stringify(p, null, 2), 'application/json;charset=utf-8');
      this.showToast(`已匯出備份：${fname}`);
    });

    this.el.btnImportJson.addEventListener('click', () => {
      this.el.jsonFileInput.value = '';
      this.el.jsonFileInput.click();
    });

    this.el.jsonFileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.segments)) {
            throw new Error('格式不符合丈量專案檔');
          }
          this.store.importProjectJson(parsed);
          this.el.projectModal.classList.add('hidden');
          this.canvasCtrl.fitToContent();
          this.showToast('已成功匯入專案');
        } catch (err) {
          this.showToast(`匯入失敗：${err.message}`);
        }
      };
      reader.readAsText(file);
    });

    this.el.btnClearCurrent.addEventListener('click', () => {
      if (!window.confirm('確定要清空目前空間的所有牆線與檢核線嗎？（可透過復原還原）')) return;
      this.store.clearCurrentProject();
      this.el.projectModal.classList.add('hidden');
      this.canvasCtrl.fitToContent();
      this.showToast('已清空目前畫布');
    });
  }

  setMode(mode) {
    this.mode = mode;
    this.canvasCtrl.setMode(mode);
    if (mode === 'beam' || mode === 'column' || mode === 'ceiling_zone') {
      this.structureSubMode = mode;
    }
    // 切換到特定物件編輯模式時，自動打開對應圖層避免畫出來看不到
    if (mode === 'check' && !this.layerVisibility.checks) {
      this.updateLayerVisibility({ checks: true });
    } else if (mode === 'beam' && !this.layerVisibility.beams) {
      this.updateLayerVisibility({ beams: true });
    } else if (mode === 'ceiling_zone' && !this.layerVisibility.ceilings) {
      this.updateLayerVisibility({ ceilings: true });
    } else if (mode === 'column' && !this.layerVisibility.columns) {
      this.updateLayerVisibility({ columns: true });
    } else if (mode === 'ref_line' && !this.layerVisibility.refLines) {
      this.updateLayerVisibility({ refLines: true });
    } else if (mode === 'furniture' && (!this.layerVisibility.movableFurniture || !this.layerVisibility.fixedFurniture)) {
      this.updateLayerVisibility({ movableFurniture: true, fixedFurniture: true });
    } else if (mode === 'voice_pin' && !this.layerVisibility.voicePins) {
      this.updateLayerVisibility({ voicePins: true });
    }
    this.syncUi();
  }

  loadLayerVisibilityPref() {
    try {
      const raw = localStorage.getItem(LAYER_VIS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          checks: parsed.checks !== false,
          beams: parsed.beams !== false,
          ceilings: parsed.ceilings !== false,
          columns: parsed.columns !== false,
          refLines: parsed.refLines !== false,
          movableFurniture: parsed.movableFurniture !== false,
          fixedFurniture: parsed.fixedFurniture !== false,
          voicePins: parsed.voicePins !== false
        };
      }
    } catch (_) {}
    return { ...DEFAULT_LAYERS };
  }

  saveLayerVisibilityPref() {
    try {
      localStorage.setItem(LAYER_VIS_KEY, JSON.stringify(this.layerVisibility));
    } catch (_) {}
  }

  updateLayerVisibility(patch) {
    this.layerVisibility = { ...this.layerVisibility, ...patch };
    this.saveLayerVisibilityPref();
    this.canvasCtrl.setLayerVisibility(this.layerVisibility);
    this.renderLayerModalUi();
    this.syncUi();
  }

  setAllLayersVisible(visible) {
    const v = Boolean(visible);
    this.updateLayerVisibility({
      checks: v,
      beams: v,
      ceilings: v,
      columns: v,
      refLines: v,
      movableFurniture: v,
      fixedFurniture: v,
      voicePins: v
    });
  }

  closeFloatingPanels() {
    if (this.el.topMenuPanel) this.el.topMenuPanel.classList.add('hidden');
    if (this.el.btnTopMenu) this.el.btnTopMenu.classList.remove('active');
    if (this.el.paramDrawerPanel) this.el.paramDrawerPanel.classList.add('hidden');
    if (this.el.btnParamDrawer) this.el.btnParamDrawer.classList.remove('active');
    if (this.el.paramDrawerArrow) this.el.paramDrawerArrow.textContent = '▴';
    if (this.el.checkMenuPanel) this.el.checkMenuPanel.classList.add('hidden');
    if (this.el.btnCheckList) this.el.btnCheckList.classList.remove('active');
  }

  openLayerModal() {
    this.renderLayerModalUi();
    this.el.paramDrawerPanel.classList.remove('hidden');
    this.syncUi();
    if (this.pushBackGuard) this.pushBackGuard();
  }

  renderLayerModalUi() {
    if (!this.el.layerToggleList) return;
    this.el.layerToggleList.querySelectorAll('.layer-toggle-chip').forEach((chip) => {
      const key = chip.dataset.layer;
      const isOn = Boolean(this.layerVisibility[key]);
      chip.classList.toggle('active', isOn);
      const mark = chip.querySelector('.layer-chip-mark');
      if (mark) mark.textContent = isOn ? '✓' : '○';
    });
  }

  syncUi() {
    const p = this.store.project;
    const angle = p.settings.angleSnapDeg;

    this.el.projectTitle.textContent = p.name;
    this.el.btnUndo.disabled = !this.store.canUndo;
    this.el.btnRedo.disabled = !this.store.canRedo;

    this.el.btnAngleSnap.textContent = angle > 0 ? `角度 ${angle}°` : '自由角度';
    this.el.btnAngleSnap.classList.toggle('active', angle > 0);

    const dw = p.settings.defaultWall || { thicknessCm: 12.0, offsetSide: 'right' };
    const thickShort = dw.thicknessCm > 0
      ? `${Number.isInteger(dw.thicknessCm) ? dw.thicknessCm : formatCm(dw.thicknessCm)}cm`
      : '單線';
    this.el.btnWallDefault.textContent = `牆厚 ${thickShort}`;
    this.el.btnWallDefault.classList.toggle('active', dw.thicknessCm > 0);

    const hasActiveNode = Boolean(this.store.activeNodeId) && this.mode === 'draw';
    this.el.btnDisconnect.classList.toggle('hidden', !hasActiveNode);

    const layerKeys = Object.keys(DEFAULT_LAYERS);
    const activeLayerCount = layerKeys.filter((k) => this.layerVisibility[k]).length;
    const allLayersOn = activeLayerCount === layerKeys.length;
    const layerTag = allLayersOn
      ? '圖層'
      : activeLayerCount === 0
        ? '純牆面'
        : `圖層 ${activeLayerCount}/${layerKeys.length}`;
    if (this.el.layerDrawerCount) {
      this.el.layerDrawerCount.textContent = `圖層開關 (${activeLayerCount}/${layerKeys.length})`;
    }

    const angShort = angle > 0 ? `${angle}°` : '自由';
    const panTag = this.mode === 'pan' ? ' · 平移鎖定' : '';
    this.el.paramSummaryText.textContent = `🎛 ${angShort} · ${thickShort} · ${layerTag}${panTag}`;
    const isParamOpen = !this.el.paramDrawerPanel.classList.contains('hidden');
    this.el.btnParamDrawer.classList.toggle('active', isParamOpen || !allLayersOn || this.mode === 'pan');
    this.el.paramDrawerArrow.textContent = isParamOpen ? '▾' : '▴';

    // 底部左下動態切換：「選取物件快捷列」vs「🎛 參數·圖層膠囊」
    const selSeg = this.store.selectedSegmentId
      ? p.segments.find((s) => s.id === this.store.selectedSegmentId && !s.isBridge)
      : null;
    const selFurn = this.store.selectedFurnitureId
      ? (p.extensions.furniture || []).find((f) => f.id === this.store.selectedFurnitureId)
      : null;
    const selCol = this.store.selectedColumnId
      ? (p.extensions.columns || []).find((c) => c.id === this.store.selectedColumnId)
      : null;
    const selCheck = this.store.selectedCheckLineId
      ? (p.checkLines || []).find((c) => c.id === this.store.selectedCheckLineId)
      : null;
    const selRef = this.store.selectedRefLineId
      ? ((p.extensions && p.extensions.refLines) || []).find((r) => r.id === this.store.selectedRefLineId)
      : null;
    let selOp = null;
    if (this.store.selectedOpening) {
      const oSeg = p.segments.find((s) => s.id === this.store.selectedOpening.segmentId);
      const oItem = oSeg && Array.isArray(oSeg.openings)
        ? oSeg.openings.find((o) => o.id === this.store.selectedOpening.openingId)
        : null;
      if (oSeg && oItem) selOp = oItem;
    }

    const hasQuickSelection = Boolean(selSeg || selFurn || selCol || selOp || selCheck || selRef);
    this.el.btnParamDrawer.classList.toggle('hidden', hasQuickSelection);
    this.el.selectionQuickBar.classList.toggle('hidden', !hasQuickSelection);
    this.el.segQuickActions.classList.toggle('hidden', !selSeg);
    this.el.furnQuickActions.classList.toggle('hidden', !(selFurn || selCol));
    this.el.openingQuickActions.classList.toggle('hidden', !selOp);
    this.el.checkQuickActions.classList.toggle('hidden', !(selCheck || selRef));

    if (selSeg) {
      const curSide = selSeg.wall && selSeg.wall.thicknessCm > 0 ? (selSeg.wall.offsetSide || 'right') : null;
      this.el.segQuickActions.querySelectorAll('[data-wall-side]').forEach((btn) => {
        btn.classList.toggle('active', curSide === btn.dataset.wallSide);
      });
    } else if (selCol || selFurn) {
      const activeItem = selCol || selFurn;
      const grpCount = activeItem.groupId ? this.store.getGroupMembers(activeItem.groupId).length : 0;
      const isMultiGroup = grpCount > 1;
      const isCircleOnly = Boolean(selCol && selCol.shape === 'circle' && (!isMultiGroup || this.groupBypassMode));
      this.el.btnQuickRotFurn.classList.toggle('hidden', isCircleOnly);
      this.el.btnQuickMirrorFurn.classList.toggle('hidden', isCircleOnly);
      this.el.btnQuickGroupFurn.classList.toggle('active', this.groupPickMode);
      this.el.btnQuickGroupFurn.textContent = this.groupPickMode ? '✓ 完成' : isMultiGroup ? `⊕ 組(${grpCount})` : '⊕ 編組';
      this.el.btnQuickBypassGroup.classList.toggle('hidden', !isMultiGroup);
      this.el.btnQuickBypassGroup.classList.toggle('active', this.groupBypassMode);
      this.el.btnQuickBypassGroup.textContent = this.groupBypassMode ? '🔒 群組' : '🔓 單選';
      this.el.btnQuickUngroupFurn.classList.toggle('hidden', !isMultiGroup);
    } else if (selOp) {
      const isDoor = selOp.kind === 'door';
      this.el.btnQuickFlipSwing.classList.toggle('hidden', !isDoor);
      this.el.btnQuickFlipHinge.classList.toggle('hidden', !isDoor);
    } else if (selCheck) {
      const shiftable = canShiftCheckLine(selCheck);
      this.el.btnQuickMoveCheck.classList.toggle('hidden', !shiftable);
      this.el.btnQuickEditCheck.classList.remove('hidden');
      this.el.btnQuickDelRef.classList.add('hidden');
    } else if (selRef) {
      this.el.btnQuickMoveCheck.classList.remove('hidden');
      this.el.btnQuickEditCheck.classList.add('hidden');
      this.el.btnQuickDelRef.classList.remove('hidden');
    }

    const refLinesCount = ((p.extensions && p.extensions.refLines) || []).length;
    if (this.el.btnMenuClearRefLines) {
      this.el.btnMenuClearRefLines.classList.toggle('hidden', refLinesCount === 0);
    }

    this.renderLayerModalUi();

    const checkCount = (p.checkLines || []).length;
    this.el.checkCountBadge.textContent = String(checkCount);
    this.el.checkCountBadge.classList.toggle('hidden', checkCount === 0);

    const beams = (p.extensions && p.extensions.beams) || [];
    const columns = (p.extensions && p.extensions.columns) || [];
    const ceilings = (p.extensions && p.extensions.ceilings) || [];
    const structCount = beams.length + columns.length + ceilings.length;
    this.el.beamCountBadge.textContent = String(structCount);
    this.el.beamCountBadge.classList.toggle('hidden', structCount === 0);

    const voiceNotes = (p.extensions && p.extensions.voiceNotes) || [];
    const isRecording = Boolean(this.mediaRecorder && this.mediaRecorder.state === 'recording');
    this.el.btnOpenVoiceList.textContent = `記事 ${voiceNotes.length}`;
    this.el.btnOpenVoiceList.classList.toggle('hidden', isRecording || voiceNotes.length === 0);

    const cBase = p.extensions && p.extensions.ceilingBase;
    const flCm = getFloorLevelCm(p);
    const hasH = Boolean(cBase && Number.isFinite(cBase.heightCm) && cBase.heightCm > 0);
    if (hasH) {
      const code = cBase.mode === 'ch' ? 'CH' : 'SH';
      const valStr = Number.isInteger(cBase.heightCm) ? String(cBase.heightCm) : formatCm(cBase.heightCm);
      const flTag = Math.abs(flCm) >= 0.05 ? ` FL${formatSignedCm(flCm)}` : '';
      this.el.btnCeilingBase.textContent = `${code} ${valStr}${flTag}`;
      this.el.btnCeilingBase.classList.add('active');
    } else if (Math.abs(flCm) >= 0.05) {
      this.el.btnCeilingBase.textContent = `FL ${formatSignedCm(flCm)}`;
      this.el.btnCeilingBase.classList.add('active');
    } else {
      this.el.btnCeilingBase.textContent = '高程 未設';
      this.el.btnCeilingBase.classList.remove('active');
    }

    const isStructMode = this.mode === 'beam' || this.mode === 'column' || this.mode === 'ceiling_zone';
    this.el.modeDraw.classList.toggle('active', this.mode === 'draw');
    this.el.modeFurniture.classList.toggle('active', this.mode === 'furniture');
    this.el.modeStructure.classList.toggle('active', isStructMode);
    if (this.el.btnToggleLabels) {
      this.el.btnToggleLabels.classList.toggle('active', this.showLabels);
    }
    this.el.modePan.classList.toggle('active', this.mode === 'pan');
    this.el.modePan.textContent = this.mode === 'pan' ? '✓ 取消純平移鎖定' : '✥ 純平移檢視模式';

    this.el.structureSubBar.classList.toggle('hidden', !isStructMode);
    this.el.btnSubCeiling.classList.toggle('active', this.mode === 'ceiling_zone');
    this.el.btnSubColumn.classList.toggle('active', this.mode === 'column');
    this.el.btnSubBeam.classList.toggle('active', this.mode === 'beam');
    this.el.btnSubCeiling.textContent = ceilings.length > 0 ? `⬜ 天花落差 (${ceilings.length})` : '⬜ 天花落差';
    this.el.btnSubColumn.textContent = columns.length > 0 ? `🏛️ 獨立柱 (${columns.length})` : '🏛️ 獨立柱';
    this.el.btnSubBeam.textContent = beams.length > 0 ? `═ 外露梁 (${beams.length})` : '═ 外露梁';

    this.canvasCtrl.render();
  }

  showToast(message) {
    this.el.toastBanner.textContent = message;
    this.el.toastBanner.classList.remove('hidden');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.el.toastBanner.classList.add('hidden');
    }, 2600);
  }

  // ==================== 鍵盤與尺寸輸入邏輯 ====================

  openKeypadForNewSegment(draft) {
    const crossInfo = !draft.snapEndNodeId
      ? detectWallCrossing(this.store.project, draft.startNodeId, draft.angleDeg)
      : null;

    this.keypadCtx = {
      kind: 'new-seg',
      draft,
      crossInfo,
      useCrossWall: Boolean(crossInfo && !crossInfo.isCornerOnly)
    };
    this.keypadBuffer = '';
    this.keypadFreshReplace = false;

    this.el.keypadTitle.textContent = '輸入線段長度';
    this.hideKeypadMetaBoxes();
    this.el.noteRow.classList.add('hidden');
    this.el.btnKeypadDelete.classList.add('hidden');
    this.el.btnKeypadZeroPad.classList.remove('hidden');

    this.renderCrossWallUi();
    this.renderKeypadValue();
    this.el.keypadModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
    this.prepareVoiceOnOpen(true);
  }

  renderCrossWallUi() {
    if (!this.keypadCtx || this.keypadCtx.kind !== 'new-seg') return;
    const { draft, crossInfo, useCrossWall } = this.keypadCtx;
    const snapHint = draft.snapEndNodeId ? ' · 預備閉合既有端點' : '';

    if (!crossInfo) {
      this.el.crossWallBox.classList.add('hidden');
      this.el.keypadSubtitle.textContent = `角度 ${Math.round(draft.angleDeg)}° · 手繪約 ${formatCm(draft.approxLengthCm)} cm${snapHint}`;
      return;
    }

    this.el.crossWallBox.classList.remove('hidden');
    this.el.btnToggleCrossWall.classList.toggle('active', useCrossWall);
    this.el.crossWallBadgeIcon.textContent = useCrossWall ? '✓' : '○';

    const shiftCm = crossInfo.shiftAlongRay;
    const wallCm = crossInfo.wallThicknessOnSide;
    if (useCrossWall) {
      this.el.crossWallLabel.textContent = `從對側牆面起算（自動跨過 ${formatCm(wallCm)} cm 牆厚）`;
      this.el.crossWallHint.textContent = '已扣除主牆厚，輸入左側/對側房間實測淨長即可（若事後修改主牆偏心會自動聯動對齊）。';
      const netApprox = Math.max(0, draft.approxLengthCm - shiftCm);
      this.el.keypadSubtitle.textContent = `角度 ${Math.round(draft.angleDeg)}° · 對側淨長手繪約 ${formatCm(netApprox)} cm`;
    } else {
      this.el.crossWallLabel.textContent = crossInfo.isCornerOnly
        ? `沿牆角基準起算（點此改為跨過 ${formatCm(wallCm)} cm 牆厚）`
        : `改為從原基準線起算（點擊切回跨過 ${formatCm(wallCm)} cm）`;
      this.el.crossWallHint.textContent = crossInfo.isCornerOnly
        ? '轉角預設緊接牆角端點，調整牆厚偏心時起點不會懸空；若要從牆另一面起算可點擊切換。'
        : '從主牆基準線直接起算（包含主牆厚度在內）。';
      this.el.keypadSubtitle.textContent = `角度 ${Math.round(draft.angleDeg)}° · 手繪約 ${formatCm(draft.approxLengthCm)} cm`;
    }
  }

  openKeypadForEditSegment(seg) {
    this.keypadCtx = { kind: 'edit-seg', segmentId: seg.id };
    this.keypadBuffer = formatCm(seg.length);
    this.keypadFreshReplace = true;
    this.resizeMode = 'shift_downstream';

    const dw = this.store.project.settings.defaultWall || { thicknessCm: 12.0, offsetSide: 'right' };
    const isLow = Boolean(seg.isLowWall);
    const lowH = isLow && Number.isFinite(seg.wallHeightCm) && seg.wallHeightCm > 0 ? seg.wallHeightCm : 110;
    this.segWallDraft = seg.wall && seg.wall.thicknessCm > 0
      ? { thicknessCm: seg.wall.thicknessCm, offsetSide: seg.wall.offsetSide || 'right', isLowWall: isLow, wallHeightCm: lowH }
      : { thicknessCm: 0, offsetSide: dw.offsetSide || 'right', isLowWall: isLow, wallHeightCm: lowH };

    this.el.keypadTitle.textContent = '修改線段尺寸與牆厚';
    const wallDesc = seg.wall && seg.wall.thicknessCm > 0 ? ` · 牆厚 ${formatCm(seg.wall.thicknessCm)} cm` : ' · 單線';
    const heightDesc = isLow ? ` · 矮牆 H${formatCm(lowH)}cm` : '';
    this.el.keypadSubtitle.textContent = `目前長度 ${formatCm(seg.length)} cm · 角度 ${Math.round(seg.angleDeg)}°${wallDesc}${heightDesc}`;
    this.hideKeypadMetaBoxes();
    this.el.resizeModeBox.classList.remove('hidden');
    this.el.noteRow.classList.remove('hidden');
    this.el.itemNoteInput.value = seg.note || '';
    this.el.btnKeypadDelete.classList.remove('hidden');
    this.el.btnKeypadZeroPad.classList.remove('hidden');

    this.updateResizeModeUi();
    this.renderSegWallDraft();
    this.renderSegOpeningsList(seg);
    this.renderKeypadValue();
    this.el.keypadModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
    this.prepareVoiceOnOpen(false);
  }

  hideKeypadMetaBoxes() {
    this.el.resizeModeBox.classList.add('hidden');
    this.el.checkMetaBox.classList.add('hidden');
    this.el.beamMetaBox.classList.add('hidden');
    this.el.ceilingZoneMetaBox.classList.add('hidden');
    this.el.branchMetaBox.classList.add('hidden');
    this.el.crossWallBox.classList.add('hidden');
  }

  openKeypadForBranchSegment(seg) {
    this.store.selectedSegmentId = seg.id;
    this.keypadCtx = {
      kind: 'branch-seg',
      segmentId: seg.id,
      segLength: seg.length,
      anchor: 'start'
    };
    this.keypadBuffer = formatCm(seg.length / 2);
    this.keypadFreshReplace = true;

    this.el.keypadTitle.textContent = '從此牆中段分支 (T 字牆)';
    this.el.keypadSubtitle.textContent = `本牆總長 ${formatCm(seg.length)} cm（畫布已標示 起／終 與預覽綠點）`;
    this.hideKeypadMetaBoxes();
    this.el.branchMetaBox.classList.remove('hidden');
    this.el.noteRow.classList.add('hidden');
    this.el.btnKeypadDelete.classList.add('hidden');
    this.el.btnKeypadZeroPad.classList.remove('hidden');

    this.renderBranchAnchorUi();
    this.renderKeypadValue();
    this.el.keypadModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
    this.prepareVoiceOnOpen(true);
  }

  renderBranchAnchorUi() {
    if (!this.keypadCtx || this.keypadCtx.kind !== 'branch-seg') return;
    const anchor = this.keypadCtx.anchor;
    this.el.branchAnchorGroup.querySelectorAll('.side-chip[data-anchor]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.anchor === anchor);
    });
    this.el.branchAnchorLabel.textContent = anchor === 'start' ? '距「起」牆角位置 (cm)' : '距「終」牆角位置 (cm)';
  }

  // ==================== 方式 A：門窗開口操作 ====================

  renderSegOpeningsList(seg) {
    const list = Array.isArray(seg.openings) ? seg.openings : [];
    this.el.segOpeningsList.innerHTML = '';
    if (list.length === 0) {
      this.el.segOpeningsList.innerHTML = '<span class="opening-empty-hint">尚未新增門窗（畫布已標示「起／終」端點）</span>';
      return;
    }

    const kindName = { door: '單開門', sliding_door: '拉門', window: '窗戶' };
    for (const op of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `opening-chip kind-${op.kind || 'door'}`;
      btn.textContent = `${kindName[op.kind] || '門窗'} ${formatCm(op.widthCm)} · 距起 ${formatCm(op.offsetFromStartCm)}`;
      btn.addEventListener('click', () => {
        this.closeKeypad();
        this.openOpeningModal(seg.id, op);
      });
      this.el.segOpeningsList.appendChild(btn);
    }
  }

  openOpeningModal(segmentId, existingOpOrId = null) {
    const seg = this.store.project.segments.find((s) => s.id === segmentId);
    if (!seg) return;

    const existingOp = typeof existingOpOrId === 'string'
      ? (seg.openings || []).find((o) => o.id === existingOpOrId) || null
      : existingOpOrId;

    this.store.selectedSegmentId = segmentId;
    this.canvasCtrl.render();

    const kind = existingOp ? existingOp.kind || 'door' : 'door';
    const defaultW = kind === 'door' ? 90 : kind === 'sliding_door' ? 160 : 150;
    const widthCm = existingOp ? existingOp.widthCm : Math.min(defaultW, Math.max(10, round1(seg.length)));
    const defaultOffset = existingOp ? existingOp.offsetFromStartCm : Math.max(0, round1((seg.length - widthCm) / 2));

    this.openingDraft = {
      segmentId,
      editingId: existingOp ? existingOp.id : null,
      kind,
      anchor: 'start',
      swingSide: existingOp && existingOp.swingSide ? existingOp.swingSide : 'left',
      hingeSide: existingOp && existingOp.hingeSide ? existingOp.hingeSide : 'start',
      widthTouched: Boolean(existingOp)
    };

    this.el.openingModalTitle.textContent = existingOp ? '編輯門窗' : '新增門窗';
    this.el.openingModalSub.textContent = `本牆總長 ${formatCm(seg.length)} cm（畫布已標示 起／終）`;
    this.el.openingOffsetInput.value = String(defaultOffset);
    this.el.openingWidthInput.value = String(widthCm);
    this.el.openingHeightInput.value = existingOp && Number.isFinite(existingOp.heightCm) ? String(existingOp.heightCm) : '';
    this.el.openingSillInput.value = existingOp && Number.isFinite(existingOp.sillHeightCm) ? String(existingOp.sillHeightCm) : '';
    this.el.btnDeleteOpening.classList.toggle('hidden', !existingOp);
    this.setOpeningModalError('');

    this.renderOpeningModalUi();
    this.el.openingModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  renderOpeningModalUi() {
    if (!this.openingDraft) return;
    const { kind, anchor, swingSide, hingeSide } = this.openingDraft;

    this.el.openingKindGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.kind === kind);
    });
    this.el.openingAnchorGroup.querySelectorAll('.side-chip[data-anchor]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.anchor === anchor);
    });
    this.el.openingOffsetLabel.textContent = anchor === 'start' ? '距「起」牆角 (cm)' : '距「終」牆角 (cm)';

    this.el.openingDoorOptions.classList.toggle('hidden', kind !== 'door');
    this.el.openingSillField.classList.toggle('hidden', kind !== 'window');

    this.el.openingSwingGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.swing === swingSide);
    });
    this.el.openingHingeGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.hinge === hingeSide);
    });

    // 依門窗類型切換常用寬度晶片
    const presets = kind === 'door' ? [80, 90, 100] : kind === 'sliding_door' ? [120, 160, 200] : [120, 150, 180, 240];
    this.el.openingWidthPresets.innerHTML = '';
    for (const w of presets) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'wall-chip';
      chip.dataset.w = String(w);
      chip.textContent = `${w} cm`;
      chip.addEventListener('click', () => {
        this.el.openingWidthInput.value = String(w);
        this.openingDraft.widthTouched = true;
        this.syncOpeningWidthChipHighlight();
      });
      this.el.openingWidthPresets.appendChild(chip);
    }
    this.syncOpeningWidthChipHighlight();
  }

  syncOpeningWidthChipHighlight() {
    const curW = parseFloat(this.el.openingWidthInput.value);
    this.el.openingWidthPresets.querySelectorAll('.wall-chip').forEach((btn) => {
      const v = parseFloat(btn.dataset.w);
      btn.classList.toggle('active', Number.isFinite(curW) && Math.abs(curW - v) < 0.05);
    });
  }

  setOpeningModalError(msg) {
    if (!this.el.openingModalError) return;
    if (msg) {
      this.el.openingModalError.textContent = msg;
      this.el.openingModalError.classList.remove('hidden');
    } else {
      this.el.openingModalError.textContent = '';
      this.el.openingModalError.classList.add('hidden');
    }
  }

  saveOpeningModal() {
    if (!this.openingDraft) return;
    const seg = this.store.project.segments.find((s) => s.id === this.openingDraft.segmentId);
    if (!seg) return;

    this.setOpeningModalError('');
    const width = parseFloat(this.el.openingWidthInput.value);
    const rawOffset = parseFloat(this.el.openingOffsetInput.value);
    if (!Number.isFinite(width) || width < 10) {
      const msg = '請輸入至少 10.0 cm 的開口寬度';
      this.setOpeningModalError(msg);
      this.showToast(msg);
      return;
    }
    if (width > seg.length + 0.05) {
      const msg = `開口寬度不可大於此牆總長 (${formatCm(seg.length)} cm)`;
      this.setOpeningModalError(msg);
      this.showToast(msg);
      return;
    }
    if (!Number.isFinite(rawOffset) || rawOffset < 0) {
      const msg = '距牆角距離需大於等於 0';
      this.setOpeningModalError(msg);
      this.showToast(msg);
      return;
    }

    let offsetFromStart = this.openingDraft.anchor === 'start'
      ? rawOffset
      : seg.length - rawOffset - width;

    if (offsetFromStart < -0.1 || offsetFromStart + width > seg.length + 0.1) {
      const msg = `開口超出此牆範圍（距起 ${formatCm(offsetFromStart)} + 寬 ${formatCm(width)} > 牆長 ${formatCm(seg.length)} cm）`;
      this.setOpeningModalError(msg);
      this.showToast(msg);
      return;
    }
    offsetFromStart = Math.max(0, Math.min(seg.length - width, round1(offsetFromStart)));

    const hVal = parseFloat(this.el.openingHeightInput.value);
    const sVal = parseFloat(this.el.openingSillInput.value);
    const payload = {
      kind: this.openingDraft.kind,
      offsetFromStartCm: offsetFromStart,
      widthCm: round1(width),
      heightCm: Number.isFinite(hVal) && hVal > 0 ? round1(hVal) : null,
      sillHeightCm: this.openingDraft.kind === 'window' && Number.isFinite(sVal) && sVal >= 0 ? round1(sVal) : null,
      swingSide: this.openingDraft.swingSide,
      hingeSide: this.openingDraft.hingeSide
    };

    const kindLabel = payload.kind === 'door' ? '單開門' : payload.kind === 'sliding_door' ? '拉門' : '窗戶';
    if (this.openingDraft.editingId) {
      this.store.updateOpening(seg.id, this.openingDraft.editingId, payload);
      this.showToast(`已更新${kindLabel} ${formatCm(payload.widthCm)} cm`);
    } else {
      this.store.addOpening(seg.id, payload);
      this.showToast(`已新增${kindLabel} ${formatCm(payload.widthCm)} cm`);
    }
    this.closeOpeningModal();
  }

  deleteOpeningFromModal() {
    if (!this.openingDraft || !this.openingDraft.editingId) return;
    this.store.deleteOpening(this.openingDraft.segmentId, this.openingDraft.editingId);
    this.showToast('已刪除門窗');
    this.closeOpeningModal();
  }

  closeOpeningModal() {
    this.openingDraft = null;
    this.el.openingModal.classList.add('hidden');
  }

  // ==================== 牆厚設定輔助 ====================

  openWallDefaultModal() {
    const dw = this.store.project.settings.defaultWall || { thicknessCm: 12.0, offsetSide: 'right' };
    this.globalWallDraft = {
      thicknessCm: Number.isFinite(dw.thicknessCm) ? dw.thicknessCm : 12.0,
      offsetSide: dw.offsetSide || 'right'
    };
    this.renderGlobalWallDraft();
    this.el.wallDefaultModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  renderGlobalWallDraft(skipInputSync = false) {
    const { thicknessCm, offsetSide } = this.globalWallDraft;
    this.el.globalWallPresetGroup.querySelectorAll('.wall-chip').forEach((btn) => {
      const v = parseFloat(btn.dataset.thick);
      btn.classList.toggle('active', Math.abs(v - thicknessCm) < 0.05);
    });
    if (!skipInputSync) {
      this.el.globalWallCustomInput.value = thicknessCm > 0 ? String(round1(thicknessCm)) : '0';
    }
    this.el.globalWallSideGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.side === offsetSide);
    });
  }

  renderSegWallDraft(skipInputSync = false) {
    const { thicknessCm, offsetSide, isLowWall, wallHeightCm } = this.segWallDraft;
    this.el.segWallPresetGroup.querySelectorAll('.wall-chip').forEach((btn) => {
      const v = parseFloat(btn.dataset.thick);
      btn.classList.toggle('active', Math.abs(v - thicknessCm) < 0.05);
    });
    if (!skipInputSync) {
      const isPreset = [0, 10, 12, 15, 20].some((p) => Math.abs(p - thicknessCm) < 0.05);
      this.el.segWallCustomInput.value = !isPreset && thicknessCm > 0 ? String(round1(thicknessCm)) : '';
    }
    this.el.segWallSideGroup.classList.toggle('disabled', thicknessCm <= 0);
    this.el.segWallSideGroup.querySelectorAll('.side-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.side === offsetSide);
    });

    const lowMode = Boolean(isLowWall);
    this.el.segWallHeightModeGroup.querySelectorAll('.side-chip').forEach((btn) => {
      btn.classList.toggle('active', (btn.dataset.hmode === 'low') === lowMode);
    });
    this.el.segLowWallRow.classList.toggle('hidden', !lowMode);
    if (lowMode) {
      const h = Number.isFinite(wallHeightCm) && wallHeightCm > 0 ? wallHeightCm : 110;
      this.el.segLowWallRow.querySelectorAll('.wall-chip').forEach((btn) => {
        const w = parseFloat(btn.dataset.wh);
        btn.classList.toggle('active', Math.abs(w - h) < 0.05);
      });
      if (!skipInputSync) {
        this.el.segWallHeightInput.value = String(round1(h));
      }
    }
  }

  openKeypadForNewCheckLine(draft) {
    const nextIdx = (this.store.project.checkLines || []).length + 1;
    const isDiag = draft.start.type === 'node' && draft.end.type === 'node';
    const autoLabel = isDiag ? `對角-${nextIdx}` : `十字-${nextIdx}`;

    this.keypadCtx = {
      kind: 'new-check',
      draft,
      computedLengthCm: draft.computedLengthCm
    };
    this.keypadBuffer = '';
    this.keypadFreshReplace = false;
    this.checkTriCandidateIdx = 0;

    this.el.keypadTitle.textContent = '輸入十字 / 對角檢核尺寸';
    this.el.keypadSubtitle.textContent = '請輸入現場實測淨距（cm，精度 0.0），即時比對圖面誤差';
    this.hideKeypadMetaBoxes();
    this.el.checkMetaBox.classList.remove('hidden');
    this.el.noteRow.classList.remove('hidden');
    this.el.checkLabelInput.value = autoLabel;
    this.el.itemNoteInput.value = '';
    this.el.btnKeypadDelete.classList.add('hidden');
    this.el.btnKeypadZeroPad.classList.remove('hidden');

    this.renderKeypadValue();
    this.el.keypadModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
    this.prepareVoiceOnOpen(true);
  }

  openKeypadForEditCheckLine(cl) {
    const ev = evaluateCheckLine(cl, this.store.project);
    this.keypadCtx = {
      kind: 'edit-check',
      checkLineId: cl.id,
      computedLengthCm: ev.computedLength
    };
    this.keypadBuffer = formatCm(cl.measuredLength);
    this.keypadFreshReplace = true;
    this.checkTriCandidateIdx = 0;

    this.el.keypadTitle.textContent = '編輯檢核線';
    this.el.keypadSubtitle.textContent = '修改現場實測尺寸或標籤，即時重新比對圖面距離';
    this.hideKeypadMetaBoxes();
    this.el.checkMetaBox.classList.remove('hidden');
    this.el.noteRow.classList.remove('hidden');
    this.el.checkLabelInput.value = cl.label || '';
    this.el.itemNoteInput.value = cl.note || '';
    this.el.btnKeypadDelete.classList.remove('hidden');
    this.el.btnKeypadZeroPad.classList.remove('hidden');

    this.renderKeypadValue();
    this.el.keypadModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
    this.prepareVoiceOnOpen(false);
  }

  // ==================== 空間高程 (SH / CH / FL)、局部落差矩形與外露梁 ====================

  openCeilingBaseModal() {
    const p = this.store.project;
    const base = (p.extensions && p.extensions.ceilingBase) || {
      mode: 'sh',
      heightCm: null,
      slabHeightCm: null,
      floorLevelCm: 0
    };
    this.ceilingBaseDraft = {
      mode: base.mode === 'ch' ? 'ch' : 'sh'
    };
    const flCm = Number.isFinite(base.floorLevelCm) ? round1(base.floorLevelCm) : 0;
    this.el.ceilingBaseFloorInput.value = flCm === 0 ? '0' : String(flCm);
    this.el.ceilingBaseHeightInput.value = Number.isFinite(base.heightCm) && base.heightCm > 0 ? String(base.heightCm) : '';
    this.el.ceilingBaseSlabInput.value = Number.isFinite(base.slabHeightCm) && base.slabHeightCm > 0 ? String(base.slabHeightCm) : '';
    this.renderCeilingBaseModalUi();
    this.renderCeilingZoneChips();
    this.el.ceilingBaseModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  renderCeilingBaseModalUi() {
    const isCh = this.ceilingBaseDraft.mode === 'ch';
    this.el.ceilingBaseModeGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === this.ceilingBaseDraft.mode);
    });
    this.el.ceilingBaseMainLabel.textContent = isCh ? '天花淨高 CH (cm)' : '樓板淨高 SH (cm)';
    this.el.ceilingBaseSlabField.classList.toggle('hidden', !isCh);
    this.syncCeilingPresetHighlight();
    this.syncFloorPresetHighlight();
  }

  syncCeilingPresetHighlight() {
    const cur = parseFloat(this.el.ceilingBaseHeightInput.value);
    this.el.ceilingHeightPresets.querySelectorAll('.wall-chip').forEach((btn) => {
      const h = parseFloat(btn.dataset.h);
      btn.classList.toggle('active', Number.isFinite(cur) && Math.abs(cur - h) < 0.05);
    });
  }

  syncFloorPresetHighlight() {
    const raw = parseFloat(this.el.ceilingBaseFloorInput.value);
    const cur = Number.isFinite(raw) ? raw : 0;
    this.el.floorLevelPresets.querySelectorAll('.wall-chip').forEach((btn) => {
      const f = parseFloat(btn.dataset.fl);
      btn.classList.toggle('active', Math.abs(cur - f) < 0.05);
    });
  }

  saveCeilingBaseModal() {
    const flRaw = parseFloat(this.el.ceilingBaseFloorInput.value);
    const floorLevelCm = Number.isFinite(flRaw) ? round1(Math.max(-500, Math.min(500, flRaw))) : 0;
    const hVal = parseFloat(this.el.ceilingBaseHeightInput.value);
    const sVal = parseFloat(this.el.ceilingBaseSlabInput.value);
    const heightCm = Number.isFinite(hVal) && hVal > 0 ? round1(hVal) : null;
    const slabHeightCm = Number.isFinite(sVal) && sVal > 0 ? round1(sVal) : null;
    this.store.setCeilingBase({
      mode: this.ceilingBaseDraft.mode,
      heightCm,
      slabHeightCm,
      floorLevelCm
    });
    this.el.ceilingBaseModal.classList.add('hidden');
    const flText = Math.abs(floorLevelCm) < 0.05 ? 'FL ±0.0' : `FL ${formatSignedCm(floorLevelCm)}`;
    if (heightCm) {
      const code = this.ceilingBaseDraft.mode === 'ch' ? 'CH' : 'SH';
      this.showToast(`已儲存全室高程：${code} ${formatCm(heightCm)} cm · ${flText}`);
    } else if (Math.abs(floorLevelCm) >= 0.05) {
      this.showToast(`已儲存全室地板高程：${flText} cm`);
    } else {
      this.showToast('已重設全室高程（FL ±0.0）');
    }
  }

  renderCeilingZoneChips() {
    const zones = (this.store.project.extensions && this.store.project.extensions.ceilings) || [];
    this.el.ceilingZoneList.innerHTML = '';
    if (zones.length === 0) {
      this.el.ceilingZoneList.innerHTML = '<span class="opening-empty-hint">尚未建立局部高低差區域</span>';
      return;
    }
    for (const z of zones) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'opening-chip kind-window';
      const code = z.kind === 'sh' ? 'SH' : z.kind === 'fl' ? 'FL' : 'CH';
      const hText = z.kind === 'fl'
        ? (Math.abs(z.heightCm) < 0.05 ? '±0.0' : formatSignedCm(z.heightCm))
        : formatCm(z.heightCm);
      chip.textContent = `${z.label} · ${code} ${hText} (${formatCm(z.widthCm)}×${formatCm(z.depthCm)})`;
      chip.addEventListener('click', () => {
        this.el.ceilingBaseModal.classList.add('hidden');
        this.openKeypadForEditCeilingZone(z);
      });
      this.el.ceilingZoneList.appendChild(chip);
    }
  }

  openKeypadForNewBeam(draft) {
    const nextIdx = ((this.store.project.extensions && this.store.project.extensions.beams) || []).length + 1;
    this.keypadCtx = { kind: 'new-beam', draft };
    this.keypadBuffer = '';
    this.keypadFreshReplace = false;
    this.beamDraftMeta = { widthCm: 0, offsetSide: 'center' };

    this.el.keypadTitle.textContent = '輸入外露梁底淨高';
    this.el.keypadSubtitle.textContent = `地板量到梁底 (cm，精度 0.0) · 梁長約 ${formatCm(draft.lengthCm)} cm`;
    this.hideKeypadMetaBoxes();
    this.el.beamMetaBox.classList.remove('hidden');
    this.el.noteRow.classList.remove('hidden');
    this.el.beamLabelInput.value = `B${nextIdx}`;
    this.el.itemNoteInput.value = '';
    this.el.btnKeypadDelete.classList.add('hidden');
    this.el.btnKeypadZeroPad.classList.remove('hidden');

    this.renderBeamDraftUi();
    this.renderKeypadValue();
    this.el.keypadModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
    this.prepareVoiceOnOpen(true);
  }

  openKeypadForEditBeam(bm) {
    this.keypadCtx = { kind: 'edit-beam', beamId: bm.id };
    this.keypadBuffer = formatCm(bm.bottomHeightCm);
    this.keypadFreshReplace = true;
    this.beamDraftMeta = {
      widthCm: Number.isFinite(bm.widthCm) ? bm.widthCm : 0,
      offsetSide: bm.offsetSide || 'center'
    };

    this.el.keypadTitle.textContent = '編輯外露梁';
    this.el.keypadSubtitle.textContent = `修改地板到梁底淨高 (cm) 或選填梁寬`;
    this.hideKeypadMetaBoxes();
    this.el.beamMetaBox.classList.remove('hidden');
    this.el.noteRow.classList.remove('hidden');
    this.el.beamLabelInput.value = bm.label || '';
    this.el.itemNoteInput.value = bm.note || '';
    this.el.btnKeypadDelete.classList.remove('hidden');
    this.el.btnKeypadZeroPad.classList.remove('hidden');

    this.renderBeamDraftUi();
    this.renderKeypadValue();
    this.el.keypadModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
    this.prepareVoiceOnOpen(false);
  }

  renderBeamDraftUi(skipInputSync = false) {
    if (!this.beamDraftMeta) return;
    const { widthCm, offsetSide } = this.beamDraftMeta;
    this.el.beamWidthPresetGroup.querySelectorAll('.wall-chip').forEach((btn) => {
      const v = parseFloat(btn.dataset.bw);
      btn.classList.toggle('active', Math.abs(v - widthCm) < 0.05);
    });
    if (!skipInputSync) {
      const isPreset = [0, 30, 40, 50].some((p) => Math.abs(p - widthCm) < 0.05);
      this.el.beamWidthCustomInput.value = !isPreset && widthCm > 0 ? String(round1(widthCm)) : '';
    }
    this.el.beamSideGroup.classList.toggle('disabled', widthCm <= 0);
    this.el.beamSideGroup.querySelectorAll('.side-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.side === offsetSide);
    });
  }

  openKeypadForNewCeilingZone(rect) {
    const nextIdx = ((this.store.project.extensions && this.store.project.extensions.ceilings) || []).length + 1;
    this.keypadCtx = { kind: 'new-zone', rect };
    this.keypadBuffer = '';
    this.keypadFreshReplace = false;
    this.zoneDraftMeta = { kind: 'ch' };

    this.el.keypadTitle.textContent = '輸入局部高低差高程';
    this.el.keypadSubtitle.textContent = `框選範圍 ${formatCm(rect.widthCm)} × ${formatCm(rect.depthCm)} cm（可選 CH / SH / FL ±）`;
    this.hideKeypadMetaBoxes();
    this.el.ceilingZoneMetaBox.classList.remove('hidden');
    this.el.noteRow.classList.add('hidden');
    this.el.zoneWidthInput.value = String(round1(rect.widthCm));
    this.el.zoneDepthInput.value = String(round1(rect.depthCm));
    this.el.zoneLabelInput.value = `落差-${nextIdx}`;
    this.el.btnKeypadDelete.classList.add('hidden');
    this.el.btnKeypadZeroPad.classList.remove('hidden');

    this.renderZoneKindUi();
    this.renderKeypadValue();
    this.el.keypadModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
    this.prepareVoiceOnOpen(true);
  }

  openKeypadForEditCeilingZone(zone) {
    this.keypadCtx = { kind: 'edit-zone', zoneId: zone.id };
    const safeKind = ['sh', 'ch', 'fl'].includes(zone.kind) ? zone.kind : 'ch';
    this.keypadBuffer = safeKind === 'fl' ? String(round1(zone.heightCm)) : formatCm(zone.heightCm);
    this.keypadFreshReplace = true;
    this.zoneDraftMeta = { kind: safeKind };

    this.el.keypadTitle.textContent = '編輯局部高低差';
    this.el.keypadSubtitle.textContent = `修改該區高度 / FL 高程、尺寸或標籤`;
    this.hideKeypadMetaBoxes();
    this.el.ceilingZoneMetaBox.classList.remove('hidden');
    this.el.noteRow.classList.add('hidden');
    this.el.zoneWidthInput.value = String(round1(zone.widthCm));
    this.el.zoneDepthInput.value = String(round1(zone.depthCm));
    this.el.zoneLabelInput.value = zone.label || '';
    this.el.btnKeypadDelete.classList.remove('hidden');
    this.el.btnKeypadZeroPad.classList.remove('hidden');

    this.renderZoneKindUi();
    this.renderKeypadValue();
    this.el.keypadModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
    this.prepareVoiceOnOpen(false);
  }

  renderZoneKindUi() {
    if (!this.zoneDraftMeta) return;
    this.el.zoneKindGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.kind === this.zoneDraftMeta.kind);
    });
  }

  isFloorZoneCtx() {
    return Boolean(
      this.keypadCtx &&
      (this.keypadCtx.kind === 'new-zone' || this.keypadCtx.kind === 'edit-zone') &&
      this.zoneDraftMeta &&
      this.zoneDraftMeta.kind === 'fl'
    );
  }

  // ==================== 雙軌語音輸入邏輯 ====================

  loadVoiceAutoPref() {
    try {
      return localStorage.getItem(VOICE_AUTO_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  saveVoiceAutoPref(enabled) {
    try {
      localStorage.setItem(VOICE_AUTO_KEY, enabled ? '1' : '0');
    } catch (_) {
      // 忽略無權限寫入
    }
  }

  initVoice() {
    this.voiceCtrl = new VoiceInputController({
      onStateChange: (isListening) => {
        this.el.btnVoiceStart.classList.toggle('listening', isListening);
        this.el.voiceBtnText.textContent = isListening ? '聆聽中' : '語音';
        if (isListening) {
          this.setVoiceStatus('正在聆聽… 請唸尺寸（如：三百二十五點五、兩米八）', 'warn');
        }
      },
      onResult: (transcript, isFinal) => {
        const parsed = parseSpokenCm(transcript);
        const isFl = this.isFloorZoneCtx();
        const isValidVal = parsed && (isFl ? (parsed.value >= -500 && parsed.value <= 500) : parsed.value >= MIN_SEGMENT_CM);
        if (isValidVal) {
          const hasExpr = Boolean(parsed.expression && /[+\-*/]/.test(parsed.expression.slice(1)));
          if (hasExpr) {
            this.keypadBuffer = parsed.expression;
            this.lastEvaluatedFormula = parsed.expression;
          } else {
            this.keypadBuffer = isFl ? String(round1(parsed.value)) : formatCm(parsed.value);
            this.lastEvaluatedFormula = '';
          }
          this.keypadFreshReplace = false;
          this.renderKeypadValue();
          const valStr = isFl ? formatSignedCm(parsed.value) : formatCm(parsed.value);
          this.setVoiceStatus(
            hasExpr ? `算式「${parsed.expression}」= ${valStr} cm` : `辨識「${transcript}」→ ${valStr} cm`,
            'ok'
          );
          if (isFinal && parsed.autoConfirm) {
            this.voiceCtrl.stop();
            this.confirmKeypad();
          }
        } else if (isFinal) {
          this.setVoiceStatus(`無法解析「${transcript}」，請再唸一次或用鍵盤輸入`, 'err');
        } else {
          this.setVoiceStatus(`聽取中：「${transcript}」…`, 'warn');
        }
      },
      onError: (msg) => {
        this.setVoiceStatus(msg, 'err');
      }
    });
  }

  setVoiceStatus(text, tone = '') {
    this.el.voiceStatus.textContent = text;
    this.el.voiceStatus.className = `voice-status${tone ? ` ${tone}` : ''}`;
  }

  prepareVoiceOnOpen(isNewEntry) {
    this.lastEvaluatedFormula = '';
    if (this.dictationConfirmTimer) {
      clearTimeout(this.dictationConfirmTimer);
      this.dictationConfirmTimer = null;
    }
    this.el.voiceDictationInput.value = '';
    this.el.btnVoiceAuto.classList.toggle('active', this.voiceAutoListen);
    this.setVoiceStatus('支援口語與連續加減：三百五減二十五減三十六、100+25+36');

    if (isNewEntry && this.voiceAutoListen) {
      if (this.voiceCtrl.supported && navigator.onLine !== false) {
        setTimeout(() => {
          if (this.keypadCtx) this.voiceCtrl.start();
        }, 120);
      } else {
        this.setVoiceStatus('離線模式：點上方「離線語音框」按手機鍵盤 🎤 即可離線語音輸入', 'warn');
      }
    }
  }

  handleOfflineDictationInput(rawText) {
    if (this.dictationConfirmTimer) {
      clearTimeout(this.dictationConfirmTimer);
      this.dictationConfirmTimer = null;
    }
    const trimmed = (rawText || '').trim();
    if (!trimmed) {
      this.setVoiceStatus('支援口語與連續加減：三百五減二十五減三十六、100+25+36');
      return;
    }

    const parsed = parseSpokenCm(trimmed);
    const isFl = this.isFloorZoneCtx();
    const isValidVal = parsed && (isFl ? (parsed.value >= -500 && parsed.value <= 500) : parsed.value >= MIN_SEGMENT_CM);
    if (isValidVal) {
      const hasExpr = Boolean(parsed.expression && /[+\-*/]/.test(parsed.expression.slice(1)));
      if (hasExpr) {
        this.keypadBuffer = parsed.expression;
        this.lastEvaluatedFormula = parsed.expression;
      } else {
        this.keypadBuffer = isFl ? String(round1(parsed.value)) : formatCm(parsed.value);
        this.lastEvaluatedFormula = '';
      }
      this.keypadFreshReplace = false;
      this.renderKeypadValue();
      const valStr = isFl ? formatSignedCm(parsed.value) : formatCm(parsed.value);
      this.setVoiceStatus(
        hasExpr ? `離線算式「${parsed.expression}」= ${valStr} cm` : `離線解析「${trimmed}」→ ${valStr} cm`,
        'ok'
      );

      if (parsed.autoConfirm) {
        this.dictationConfirmTimer = setTimeout(() => {
          if (this.keypadCtx) this.confirmKeypad();
        }, 400);
      }
    } else {
      this.setVoiceStatus(`解析中：「${trimmed}」…（可唸如 100+25+36 或 兩米八）`, 'warn');
    }
  }

  updateResizeModeUi() {
    const isShift = this.resizeMode === 'shift_downstream';
    this.el.optShiftDownstream.classList.toggle('active', isShift);
    this.el.optMoveEndOnly.classList.toggle('active', !isShift);
    this.el.resizeModeHint.textContent = isShift
      ? '後續相連的線段將保持原有角度與長度，整體跟著平移。'
      : '僅移動此線段終點座標，其他連到此端點的線段長度與角度會跟著改變。';
  }

  handleKeyInput(key) {
    if (key === 'clear') {
      this.keypadBuffer = '';
      this.keypadFreshReplace = false;
      this.lastEvaluatedFormula = '';
      this.renderKeypadValue();
      return;
    }

    if (key === 'backspace') {
      this.keypadFreshReplace = false;
      this.lastEvaluatedFormula = '';
      this.keypadBuffer = this.keypadBuffer.slice(0, -1);
      this.renderKeypadValue();
      return;
    }

    if (key === '=') {
      const res = evaluateMathExpression(this.keypadBuffer);
      if (!res) {
        this.showToast('算式尚未完成或無法計算');
        return;
      }
      if (res.hasOperator) {
        this.lastEvaluatedFormula = this.keypadBuffer.trim();
      }
      this.keypadBuffer = String(res.value);
      this.keypadFreshReplace = false;
      this.renderKeypadValue();
      return;
    }

    const isOp = key === '+' || key === '-' || key === '*' || key === '/';
    if (isOp) {
      // 若原值為帶入舊值，按運算符號保留原數值繼續加減乘除
      this.keypadFreshReplace = false;
      if (this.keypadBuffer === '') {
        if (key === '-') {
          this.keypadBuffer = '-';
          this.renderKeypadValue();
        }
        return;
      }
      if (this.keypadBuffer === '-' || this.keypadBuffer.endsWith('.')) return;
      if (/[+\-*/]$/.test(this.keypadBuffer)) {
        this.keypadBuffer = this.keypadBuffer.slice(0, -1) + key;
      } else if (this.keypadBuffer.length < 48) {
        this.keypadBuffer += key;
      }
      this.renderKeypadValue();
      return;
    }

    if (this.keypadFreshReplace) {
      this.keypadBuffer = '';
      this.keypadFreshReplace = false;
      this.lastEvaluatedFormula = '';
    } else {
      this.lastEvaluatedFormula = '';
    }

    const match = this.keypadBuffer.match(/^(.*[+\-*/])?([^+\-*/]*)$/);
    const prefix = (match && match[1]) || '';
    let term = (match && match[2]) || '';

    if (key === '.') {
      if (term.includes('.')) return;
      term = term === '' ? '0.' : `${term}.`;
    } else if (key === '00') {
      if (term.includes('.')) return;
      if (term === '' || term === '0') return;
      if (term.length + 2 <= 5) term += '00';
    } else {
      // 限制單一項小數點後最多 1 位（精度 0.0）
      const dotIdx = term.indexOf('.');
      if (dotIdx >= 0 && term.length - dotIdx > 1) return;
      // 整數部分最多 5 位數（便於連續運算）
      if (dotIdx < 0 && term.length >= 5) return;
      term = term === '0' ? key : `${term}${key}`;
    }

    if ((prefix + term).length <= 48) {
      this.keypadBuffer = prefix + term;
    }
    this.renderKeypadValue();
  }

  renderKeypadValue() {
    const isFl = this.isFloorZoneCtx();
    const displayStr = this.keypadBuffer === ''
      ? (isFl ? '±0.0' : '0.0')
      : this.keypadBuffer.replace(/\*/g, '×').replace(/\//g, '÷');
    this.el.keypadValue.textContent = displayStr;

    const evalRes = evaluateMathExpression(this.keypadBuffer);
    if (evalRes && evalRes.hasOperator) {
      const valText = isFl ? formatSignedCm(evalRes.value) : formatCm(evalRes.value);
      this.el.keypadExprPreview.textContent = `= ${valText} cm`;
      this.el.keypadExprPreview.classList.remove('hidden');
    } else {
      this.el.keypadExprPreview.textContent = '';
      this.el.keypadExprPreview.classList.add('hidden');
    }

    const val = evalRes ? evalRes.value : NaN;

    if (this.keypadCtx && (this.keypadCtx.kind === 'new-check' || this.keypadCtx.kind === 'edit-check')) {
      const comp = this.keypadCtx.computedLengthCm;
      this.el.checkComputedVal.textContent = `${formatCm(comp)} cm`;
      if (Number.isFinite(val) && val > 0) {
        const diff = round1(val - comp);
        const abs = Math.abs(diff);
        this.el.checkDiffVal.textContent = `${formatSignedCm(diff)} cm`;
        this.el.checkDiffVal.className = abs <= 1.0 ? 'diff-ok' : abs <= 3.0 ? 'diff-warn' : 'diff-bad';
      } else {
        this.el.checkDiffVal.textContent = '--';
        this.el.checkDiffVal.className = '';
      }

      const clObj = this.keypadCtx.kind === 'edit-check'
        ? (this.store.project.checkLines || []).find((c) => c.id === this.keypadCtx.checkLineId)
        : this.keypadCtx.draft;
      if (clObj) {
        const tri = findTriangulationCandidates(clObj.start, clObj.end, val, this.store.project);
        if (tri.hasTwoWallPath && tri.validCandidates.length > 0) {
          const idx = (this.checkTriCandidateIdx || 0) % tri.validCandidates.length;
          const cand = tri.validCandidates[idx];
          this.el.checkTriangulateRow.classList.remove('hidden');
          this.el.btnSwapTriCorner.classList.toggle('hidden', tri.validCandidates.length <= 1);
          if (Math.abs(cand.deltaAngleDeg) < 0.05) {
            this.el.triCalibrateLabel.textContent = `夾角已吻合（${cand.curAngleDeg.toFixed(1)}°）`;
            this.el.btnCalibrateAngle.disabled = true;
          } else {
            this.el.triCalibrateLabel.textContent = `依對角校正夾角：${cand.curAngleDeg.toFixed(1)}° → ${cand.targetAngleDeg.toFixed(1)}°`;
            this.el.btnCalibrateAngle.disabled = false;
          }
        } else if (tri.hasTwoWallPath && Number.isFinite(val) && val > 0 && tri.reason) {
          this.el.checkTriangulateRow.classList.remove('hidden');
          this.el.btnSwapTriCorner.classList.add('hidden');
          this.el.triCalibrateLabel.textContent = tri.reason;
          this.el.btnCalibrateAngle.disabled = true;
        } else {
          this.el.checkTriangulateRow.classList.add('hidden');
        }
      } else {
        this.el.checkTriangulateRow.classList.add('hidden');
      }
    } else {
      this.el.checkTriangulateRow.classList.add('hidden');
    }

    if (this.keypadCtx && (this.keypadCtx.kind === 'new-beam' || this.keypadCtx.kind === 'edit-beam')) {
      const sh = getSlabHeightCm(this.store.project);
      this.el.beamSlabRefVal.textContent = sh ? `${formatCm(sh)} cm` : '未設 SH';
      if (sh && Number.isFinite(val) && val > 0) {
        const depth = round1(sh - val);
        this.el.beamDepthCalcVal.textContent = depth > 0 ? `${formatCm(depth)} cm` : '超出身高';
        this.el.beamDepthCalcVal.className = depth > 0 ? 'diff-ok' : 'diff-bad';
      } else {
        this.el.beamDepthCalcVal.textContent = sh ? '--' : '設 SH 可算';
        this.el.beamDepthCalcVal.className = '';
      }
    }

    if (this.keypadCtx && this.keypadCtx.kind === 'branch-seg') {
      if (Number.isFinite(val) && val > 0 && val < this.keypadCtx.segLength) {
        const off = this.keypadCtx.anchor === 'start' ? val : this.keypadCtx.segLength - val;
        this.canvasCtrl.setBranchPreview({ segmentId: this.keypadCtx.segmentId, offsetFromStartCm: off });
      } else {
        this.canvasCtrl.setBranchPreview(null);
      }
    } else {
      this.canvasCtrl.setBranchPreview(null);
    }
  }

  buildKeypadFormulaParts(evalRes, rounded, isFlZone) {
    const exprText = evalRes && evalRes.hasOperator
      ? this.keypadBuffer.trim().replace(/\*/g, '×').replace(/\//g, '÷')
      : (this.lastEvaluatedFormula ? this.lastEvaluatedFormula.replace(/\*/g, '×').replace(/\//g, '÷') : '');
    const valDisplayForNote = isFlZone ? formatSignedCm(rounded) : formatCm(rounded);
    const formulaNote = exprText ? `算式: ${exprText} = ${valDisplayForNote}` : '';
    const mergeFormulaNote = (existingNote) => {
      const clean = (existingNote || '').trim();
      if (!formulaNote) return clean;
      if (!clean) return formulaNote;
      if (clean.includes(formulaNote)) return clean;
      if (/^算式:\s/.test(clean) && !clean.includes('；')) return formulaNote;
      return `${clean}；${formulaNote}`;
    };
    return { exprText, formulaNote, mergeFormulaNote };
  }

  applyTriangulationFromKeypad() {
    if (!this.keypadCtx || (this.keypadCtx.kind !== 'new-check' && this.keypadCtx.kind !== 'edit-check')) return;
    const evalRes = evaluateMathExpression(this.keypadBuffer);
    const val = evalRes ? evalRes.value : NaN;
    if (!Number.isFinite(val) || val < MIN_SEGMENT_CM || val > MAX_CHECKLINE_CM) {
      this.showToast(`請輸入 ${MIN_SEGMENT_CM.toFixed(1)} ～ ${MAX_CHECKLINE_CM.toFixed(1)} cm 的有效對角距離`);
      return;
    }

    const rounded = round1(val);
    const { mergeFormulaNote } = this.buildKeypadFormulaParts(evalRes, rounded, false);
    const label = this.el.checkLabelInput.value || '';
    const note = mergeFormulaNote(this.el.itemNoteInput.value);
    const ctx = this.keypadCtx;
    const candIdx = this.checkTriCandidateIdx || 0;
    this.closeKeypad();

    let targetCheckId = ctx.checkLineId;
    if (ctx.kind === 'new-check') {
      const cl = this.store.addCheckLine({
        start: ctx.draft.start,
        end: ctx.draft.end,
        measuredLength: rounded,
        label,
        note
      });
      targetCheckId = cl.id;
    } else {
      this.store.updateCheckLine(targetCheckId, {
        measuredLength: rounded,
        label,
        note
      });
    }

    const triRes = this.store.calibrateAngleByCheckLine(targetCheckId, candIdx);
    if (triRes.ok) {
      this.showToast(`已依三邊定位校正夾角：${triRes.curAngleDeg.toFixed(1)}° → ${triRes.targetAngleDeg.toFixed(1)}°`);
    } else {
      this.showToast(triRes.message || '無法依對角校正夾角');
    }
  }

  confirmKeypad() {
    if (!this.keypadCtx) return;
    const isFlZone = this.isFloorZoneCtx();
    const evalRes = evaluateMathExpression(this.keypadBuffer);
    const val = evalRes ? evalRes.value : NaN;
    const maxLimit =
      this.keypadCtx.kind === 'new-check' || this.keypadCtx.kind === 'edit-check'
        ? MAX_CHECKLINE_CM
        : MAX_SEGMENT_CM;

    if (isFlZone) {
      if (!Number.isFinite(val) || val < -500 || val > 500) {
        this.showToast('請輸入 -500.0 ～ +500.0 cm 的有效地板高程');
        return;
      }
    } else if (!Number.isFinite(val) || val < MIN_SEGMENT_CM || val > maxLimit) {
      this.showToast(`請輸入 ${MIN_SEGMENT_CM.toFixed(1)} ～ ${maxLimit.toFixed(1)} cm 的有效尺寸`);
      return;
    }

    const rounded = round1(val);
    const { exprText, formulaNote, mergeFormulaNote } = this.buildKeypadFormulaParts(evalRes, rounded, isFlZone);

    const ctx = this.keypadCtx;
    this.closeKeypad();

    if (ctx.kind === 'new-seg') {
      const crossWallShiftCm =
        ctx.crossInfo && ctx.useCrossWall ? ctx.crossInfo.shiftAlongRay : 0;
      const res = this.store.addSegment({
        startNodeId: ctx.draft.startNodeId,
        startPoint: ctx.draft.startPoint,
        angleDeg: ctx.draft.angleDeg,
        lengthCm: rounded,
        snapEndNodeId: ctx.draft.snapEndNodeId,
        crossWallShiftCm,
        note: formulaNote
      });

      const exprHint = exprText ? `（${exprText}）` : '';
      if (res.closureGapCm !== null) {
        if (res.closedToExisting) {
          this.showToast(`已自動閉合起點（誤差 ${formatCm(res.closureGapCm)} cm）`);
        } else {
          this.showToast(`提醒：依實測值距離目標端點尚差 ${formatCm(res.closureGapCm)} cm（已保留原始尺寸）`);
        }
      } else if (crossWallShiftCm > 0.1) {
        this.showToast(`已從對側牆面起算建立 ${formatCm(rounded)} cm${exprHint}（已自動跨過牆厚）`);
      } else {
        this.showToast(`已建立 ${formatCm(rounded)} cm${exprHint}，可直接畫下一條連接線`);
      }
      return;
    }

    if (ctx.kind === 'edit-seg') {
      const note = mergeFormulaNote(this.el.itemNoteInput.value);
      const wall = this.segWallDraft && this.segWallDraft.thicknessCm > 0
        ? { thicknessCm: round1(this.segWallDraft.thicknessCm), offsetSide: this.segWallDraft.offsetSide || 'right' }
        : null;
      const isLowWall = Boolean(this.segWallDraft && this.segWallDraft.isLowWall);
      const wallHeightCm = isLowWall
        ? (this.segWallDraft.wallHeightCm > 0 ? round1(this.segWallDraft.wallHeightCm) : 110)
        : null;
      const res = this.store.updateSegment(ctx.segmentId, {
        lengthCm: rounded,
        mode: this.resizeMode,
        note,
        wall,
        isLowWall,
        wallHeightCm
      });
      if (res.ok) {
        const modeText = this.resizeMode === 'shift_downstream' ? '自動整體平移' : '僅移動終點';
        const wallText = wall ? ` · 牆厚 ${formatCm(wall.thicknessCm)}cm` : ' · 單線';
        const heightText = isLowWall ? ` · 矮牆 H${formatCm(wallHeightCm)}` : '';
        this.showToast(`已更新 ${formatCm(rounded)} cm（${modeText}${wallText}${heightText}）`);
      }
      return;
    }

    if (ctx.kind === 'new-check') {
      const label = this.el.checkLabelInput.value || '';
      const note = mergeFormulaNote(this.el.itemNoteInput.value);
      const cl = this.store.addCheckLine({
        start: ctx.draft.start,
        end: ctx.draft.end,
        measuredLength: rounded,
        label,
        note
      });
      const ev = evaluateCheckLine(cl, this.store.project);
      this.showToast(`已新增 ${cl.label}：實測 ${formatCm(rounded)} / 圖面 ${formatCm(ev.computedLength)} (Δ${formatSignedCm(ev.diff)} cm)`);
      return;
    }

    if (ctx.kind === 'edit-check') {
      const label = this.el.checkLabelInput.value || '';
      const note = mergeFormulaNote(this.el.itemNoteInput.value);
      this.store.updateCheckLine(ctx.checkLineId, {
        measuredLength: rounded,
        label,
        note
      });
      this.showToast('已更新檢核線尺寸');
      return;
    }

    if (ctx.kind === 'new-beam') {
      const label = this.el.beamLabelInput.value || '';
      const note = mergeFormulaNote(this.el.itemNoteInput.value);
      const meta = this.beamDraftMeta || { widthCm: 0, offsetSide: 'center' };
      const bm = this.store.addBeam({
        start: ctx.draft.start,
        end: ctx.draft.end,
        bottomHeightCm: rounded,
        widthCm: meta.widthCm,
        offsetSide: meta.offsetSide,
        label,
        note
      });
      const sh = getSlabHeightCm(this.store.project);
      const dTxt = sh && sh > rounded ? `（梁深 ${formatCm(sh - rounded)} cm）` : '';
      this.showToast(`已新增外露梁 ${bm.label}：梁底 ${formatCm(rounded)} cm${dTxt}`);
      return;
    }

    if (ctx.kind === 'edit-beam') {
      const label = this.el.beamLabelInput.value || '';
      const note = mergeFormulaNote(this.el.itemNoteInput.value);
      const meta = this.beamDraftMeta || { widthCm: 0, offsetSide: 'center' };
      this.store.updateBeam(ctx.beamId, {
        bottomHeightCm: rounded,
        widthCm: meta.widthCm,
        offsetSide: meta.offsetSide,
        label,
        note
      });
      this.showToast('已更新外露梁資料');
      return;
    }

    if (ctx.kind === 'new-zone' || ctx.kind === 'edit-zone') {
      const kind = this.zoneDraftMeta ? this.zoneDraftMeta.kind : 'ch';
      const wIn = parseFloat(this.el.zoneWidthInput.value);
      const dIn = parseFloat(this.el.zoneDepthInput.value);
      const label = this.el.zoneLabelInput.value || '';
      const code = kind === 'sh' ? 'SH' : kind === 'fl' ? 'FL' : 'CH';
      const valDisplay = kind === 'fl'
        ? (Math.abs(rounded) < 0.05 ? '±0.0' : formatSignedCm(rounded))
        : formatCm(rounded);

      if (ctx.kind === 'new-zone') {
        const w = Number.isFinite(wIn) && wIn >= 5 ? wIn : ctx.rect.widthCm;
        const d = Number.isFinite(dIn) && dIn >= 5 ? dIn : ctx.rect.depthCm;
        this.store.addCeilingZone({
          kind,
          x: ctx.rect.x,
          y: ctx.rect.y,
          widthCm: w,
          depthCm: d,
          heightCm: rounded,
          label
        });
        this.setMode('draw');
        this.showToast(`已建立局部高低差：${code} ${valDisplay} cm`);
      } else {
        this.store.updateCeilingZone(ctx.zoneId, {
          kind,
          widthCm: Number.isFinite(wIn) && wIn >= 5 ? wIn : undefined,
          depthCm: Number.isFinite(dIn) && dIn >= 5 ? dIn : undefined,
          heightCm: rounded,
          label
        });
        this.showToast(`已更新局部高低差：${code} ${valDisplay} cm`);
      }
      return;
    }

    if (ctx.kind === 'branch-seg') {
      const offsetFromStart = ctx.anchor === 'start'
        ? rounded
        : round1(ctx.segLength - rounded);
      const res = this.store.branchSegmentAt(ctx.segmentId, offsetFromStart);
      if (!res.ok) {
        this.showToast(res.message || '無法在此位置建立分支');
        return;
      }
      this.setMode('draw');
      this.showToast(`已建立分支點（${formatCm(offsetFromStart)} / ${formatCm(ctx.segLength - offsetFromStart)} cm），請直接拖曳畫 T 字隔間牆`);
    }
  }

  deleteFromKeypad() {
    if (!this.keypadCtx) return;
    const ctx = this.keypadCtx;
    this.closeKeypad();
    if (ctx.kind === 'edit-seg') {
      const delRes = this.store.deleteSegment(ctx.segmentId);
      if (delRes && delRes.mergedLengths && delRes.mergedLengths.length > 0) {
        const lenStr = delRes.mergedLengths.map((l) => formatCm(l)).join('、');
        this.showToast(`已刪除線段，無支線主牆已自動合併回 ${lenStr} cm`);
      } else {
        this.showToast('已刪除線段');
      }
    } else if (ctx.kind === 'edit-check') {
      this.store.deleteCheckLine(ctx.checkLineId);
      this.showToast('已刪除檢核線');
    } else if (ctx.kind === 'edit-beam') {
      this.store.deleteBeam(ctx.beamId);
      this.showToast('已刪除外露梁');
    } else if (ctx.kind === 'edit-zone') {
      this.store.deleteCeilingZone(ctx.zoneId);
      this.showToast('已刪除局部落差區');
    }
  }

  closeKeypad() {
    if (this.voiceCtrl) this.voiceCtrl.stop();
    if (this.dictationConfirmTimer) {
      clearTimeout(this.dictationConfirmTimer);
      this.dictationConfirmTimer = null;
    }
    this.el.voiceDictationInput.blur();
    this.canvasCtrl.setBranchPreview(null);
    this.lastEvaluatedFormula = '';
    this.keypadCtx = null;
    this.el.keypadModal.classList.add('hidden');
  }

  // ==================== 簡易家具與固定櫃彈窗 ====================

  openFurnitureModalForCanvasPoint(worldPt) {
    this.furnDraft = {
      editingId: null,
      attachSegmentId: null,
      kind: 'movable',
      wallAlign: 'center',
      wallSide: 'left',
      x: round1(worldPt.x),
      y: round1(worldPt.y),
      angleDeg: 0,
      dimsTouched: false
    };
    this.el.furnModalTitle.textContent = '放置家具 / 固定櫃';
    this.el.furnModalSub.textContent = '選擇常用標籤或直接填入長寬大小';
    this.el.furnNameInput.value = '餐桌';
    this.el.furnNoteInput.value = '';
    this.el.furnWidthInput.value = '150';
    this.el.furnDepthInput.value = '80';
    this.el.furnHeightInput.value = '75';
    this.el.furnAngleInput.value = '0';
    this.renderFurnitureModalUi();
    this.el.furnitureModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  openFurnitureModalForBox(rect) {
    this.furnDraft = {
      editingId: null,
      attachSegmentId: null,
      kind: 'movable',
      wallAlign: 'center',
      wallSide: 'left',
      x: round1(rect.x),
      y: round1(rect.y),
      angleDeg: 0,
      dimsTouched: true
    };
    this.el.furnModalTitle.textContent = '新增框選家具 / 固定櫃';
    this.el.furnModalSub.textContent = '已帶入框選長寬，可再微調精確尺寸';
    this.el.furnNameInput.value = '家具';
    this.el.furnNoteInput.value = '';
    this.el.furnWidthInput.value = String(Math.max(10, round1(rect.widthCm)));
    this.el.furnDepthInput.value = String(Math.max(10, round1(rect.depthCm)));
    this.el.furnHeightInput.value = '';
    this.el.furnAngleInput.value = '0';
    this.renderFurnitureModalUi();
    this.el.furnitureModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  openFurnitureModalForWall(segmentId) {
    const seg = this.store.project.segments.find((s) => s.id === segmentId);
    if (!seg) return;
    // 若牆厚向右長，室內側通常在牆線左側；反之亦然
    const defaultWallSide = seg.wall && seg.wall.offsetSide === 'left' ? 'right' : 'left';
    this.furnDraft = {
      editingId: null,
      attachSegmentId: segmentId,
      kind: 'fixed',
      wallAlign: 'center',
      wallSide: defaultWallSide,
      x: 0,
      y: 0,
      angleDeg: seg.angleDeg || 0,
      dimsTouched: false
    };
    this.el.furnModalTitle.textContent = '貼牆放置家具 / 系統櫃';
    this.el.furnModalSub.textContent = `貼齊目前牆線（全長 ${formatCm(seg.length)} cm），自動對齊牆角與牆面`;
    this.el.furnNameInput.value = '衣櫃';
    this.el.furnNoteInput.value = '';
    this.el.furnWidthInput.value = String(Math.min(180, Math.max(40, Math.round(seg.length))));
    this.el.furnDepthInput.value = '60';
    this.el.furnHeightInput.value = '240';
    this.el.furnWallOffsetInput.value = '0';
    this.el.furnAngleInput.value = String(Math.round((seg.angleDeg || 0) * 10) / 10);
    this.renderFurnitureModalUi();
    this.el.furnitureModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  openFurnitureModalForEdit(item) {
    this.furnDraft = {
      editingId: item.id,
      attachSegmentId: null,
      kind: item.kind === 'fixed' ? 'fixed' : 'movable',
      wallAlign: 'center',
      wallSide: 'left',
      x: item.x,
      y: item.y,
      angleDeg: item.angleDeg || 0,
      dimsTouched: true
    };
    this.el.furnModalTitle.textContent = '編輯家具 / 固定櫃';
    this.el.furnModalSub.textContent = '在「家具配置」模式下也可直接拖移畫布中的位置';
    this.el.furnNameInput.value = item.name || '';
    this.el.furnNoteInput.value = item.note || '';
    this.el.furnWidthInput.value = String(round1(item.widthCm));
    this.el.furnDepthInput.value = String(round1(item.depthCm));
    this.el.furnHeightInput.value = Number.isFinite(item.heightCm) && item.heightCm > 0 ? String(round1(item.heightCm)) : '';
    this.el.furnAngleInput.value = String(round1(item.angleDeg || 0));
    this.renderFurnitureModalUi();
    this.el.furnitureModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  renderFurnitureModalUi() {
    if (!this.furnDraft) return;
    this.el.furnKindGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.kind === this.furnDraft.kind);
    });
    const isWallAttach = Boolean(this.furnDraft.attachSegmentId);
    this.el.furnWallAttachBox.classList.toggle('hidden', !isWallAttach);
    this.el.furnAngleBox.classList.toggle('hidden', isWallAttach);
    this.el.furnEditActionsRow.classList.toggle('hidden', !this.furnDraft.editingId);

    if (isWallAttach) {
      this.el.furnWallAlignGroup.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.align === this.furnDraft.wallAlign);
      });
      this.el.furnWallOffsetRow.classList.toggle('hidden', this.furnDraft.wallAlign === 'center');
      this.el.furnWallSideGroup.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.side === this.furnDraft.wallSide);
      });
    }
  }

  saveFurnitureModal() {
    if (!this.furnDraft) return;
    const widthCm = parseFloat(this.el.furnWidthInput.value);
    const depthCm = parseFloat(this.el.furnDepthInput.value);
    const rawH = parseFloat(this.el.furnHeightInput.value);
    const heightCm = Number.isFinite(rawH) && rawH > 0 ? round1(rawH) : null;
    const name = this.el.furnNameInput.value.trim() || (this.furnDraft.kind === 'fixed' ? '固定櫃' : '家具');
    const note = this.el.furnNoteInput.value.trim();

    if (!Number.isFinite(widthCm) || widthCm < 1 || !Number.isFinite(depthCm) || depthCm < 1) {
      this.showToast('寬度與深度至少須大於 1 cm');
      return;
    }

    let x = this.furnDraft.x;
    let y = this.furnDraft.y;
    let angleDeg = parseFloat(this.el.furnAngleInput.value);
    if (!Number.isFinite(angleDeg)) angleDeg = 0;

    if (this.furnDraft.attachSegmentId) {
      const seg = this.store.project.segments.find((s) => s.id === this.furnDraft.attachSegmentId);
      if (seg) {
        const offsetCm = Math.max(0, parseFloat(this.el.furnWallOffsetInput.value) || 0);
        const pose = computeWallAttachedFurniturePose({
          segment: seg,
          nodeMap: getNodeMap(this.store.project),
          align: this.furnDraft.wallAlign,
          wallSide: this.furnDraft.wallSide,
          offsetCm,
          widthCm,
          depthCm
        });
        if (pose) {
          x = pose.x;
          y = pose.y;
          angleDeg = pose.angleDeg;
        }
      }
    }

    if (this.furnDraft.editingId) {
      this.store.updateFurniture(this.furnDraft.editingId, {
        kind: this.furnDraft.kind,
        name,
        widthCm,
        depthCm,
        heightCm,
        angleDeg,
        note
      });
      this.showToast(`已更新「${name}」`);
    } else {
      this.store.addFurniture({
        kind: this.furnDraft.kind,
        name,
        x,
        y,
        widthCm,
        depthCm,
        heightCm,
        angleDeg,
        note
      });
      this.showToast(`已放置「${name}」${formatCm(widthCm)}×${formatCm(depthCm)} cm`);
    }

    const layerKey = this.furnDraft.kind === 'fixed' ? 'fixedFurniture' : 'movableFurniture';
    if (!this.layerVisibility[layerKey]) {
      this.updateLayerVisibility({ [layerKey]: true });
    }

    this.closeFurnitureModal();
  }

  duplicateFurnitureFromModal() {
    if (!this.furnDraft || !this.furnDraft.editingId) return;
    const copy = this.store.duplicateFurniture(this.furnDraft.editingId, 35);
    this.closeFurnitureModal();
    if (copy) this.showToast(`已複製「${copy.name}」，可直接拖曳調整位置`);
  }

  deleteFurnitureFromModal() {
    if (!this.furnDraft || !this.furnDraft.editingId) return;
    this.store.deleteFurniture(this.furnDraft.editingId);
    this.closeFurnitureModal();
    this.showToast('已刪除該家具物件');
  }

  closeFurnitureModal() {
    this.furnDraft = null;
    this.el.furnitureModal.classList.add('hidden');
  }

  // ==================== 現場離線錄音記事（MediaRecorder + IndexedDB） ====================

  async toggleVoiceRecording() {
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      this.stopVoiceRecording();
      return;
    }
    await this.startVoiceRecording();
  }

  async startVoiceRecording() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
      this.showToast('此瀏覽器不支援背景錄音功能');
      return;
    }
    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickSupportedAudioMimeType();
      this.recordingChunks = [];
      this.recordingCanceled = false;
      this.recordingStartedAt = Date.now();
      this.mediaRecorder = mimeType ? new MediaRecorder(this.mediaStream, { mimeType }) : new MediaRecorder(this.mediaStream);

      this.mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          this.recordingChunks.push(e.data);
        }
      };

      this.mediaRecorder.onstop = async () => {
        const elapsedSec = Math.max(0.5, (Date.now() - this.recordingStartedAt) / 1000);
        const actualMime = (this.mediaRecorder && this.mediaRecorder.mimeType) || mimeType || 'audio/webm';
        const chunks = this.recordingChunks;
        const wasCanceled = this.recordingCanceled;
        this.cleanupMediaStream();
        this.resetRecordButtonUi();

        if (wasCanceled || chunks.length === 0) {
          if (wasCanceled) this.showToast('已取消本次錄音');
          return;
        }

        const blob = new Blob(chunks, { type: actualMime });
        const audioId = `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        try {
          await saveAudioBlob({ id: audioId, blob, mimeType: actualMime, durationSec: round1(elapsedSec) });
          const created = this.store.addVoiceNote({
            audioId,
            durationSec: round1(elapsedSec),
            mimeType: actualMime,
            pin: null
          });
          this.openVoiceMemoModalForNew(created, blob);
        } catch (err) {
          this.showToast(`儲存錄音失敗：${err.message || '容量或權限異常'}`);
        }
      };

      this.mediaRecorder.start(250);
      this.el.btnRecordVoice.classList.add('recording');
      this.el.btnCancelRecord.classList.remove('hidden');
      this.el.btnOpenVoiceList.classList.add('hidden');
      this.updateRecordTimerLabel();
      this.recordingTimer = setInterval(() => this.updateRecordTimerLabel(), 400);
      this.showToast('開始錄音中… 講完點右上角「停止」即可');
    } catch (err) {
      this.cleanupMediaStream();
      this.resetRecordButtonUi();
      const msg = err && err.name === 'NotAllowedError'
        ? '請在瀏覽器允許麥克風權限才能錄音'
        : `無法啟動麥克風：${(err && err.message) || '未知錯誤'}`;
      this.showToast(msg);
    }
  }

  updateRecordTimerLabel() {
    const sec = Math.max(0, Math.floor((Date.now() - this.recordingStartedAt) / 1000));
    const mm = Math.floor(sec / 60);
    const ss = String(sec % 60).padStart(2, '0');
    this.el.btnRecordVoice.textContent = `⏹ ${mm}:${ss} 停止`;
  }

  stopVoiceRecording() {
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      this.mediaRecorder.stop();
    }
  }

  cancelVoiceRecording() {
    this.recordingCanceled = true;
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      this.mediaRecorder.stop();
    } else {
      this.cleanupMediaStream();
      this.resetRecordButtonUi();
    }
  }

  cleanupMediaStream() {
    if (this.recordingTimer) {
      clearInterval(this.recordingTimer);
      this.recordingTimer = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        try { track.stop(); } catch (_) {}
      }
      this.mediaStream = null;
    }
    this.mediaRecorder = null;
    this.recordingChunks = [];
  }

  resetRecordButtonUi() {
    this.el.btnRecordVoice.classList.remove('recording');
    this.el.btnRecordVoice.textContent = '🎙️ 錄音';
    this.el.btnCancelRecord.classList.add('hidden');
    this.syncUi();
  }

  openVoiceMemoModalForNew(entry, blob) {
    this.revokeVoiceAudioUrl();
    const audioUrl = URL.createObjectURL(blob);
    this.voiceMemoDraft = {
      editingId: entry.id,
      audioId: entry.audioId,
      blob,
      mimeType: entry.mimeType,
      durationSec: entry.durationSec,
      pin: entry.pin,
      audioUrl
    };
    this.el.voiceMemoTitleHead.textContent = '儲存現場錄音記事';
    this.el.voiceMemoSubHead.textContent = `長度 ${this.formatDurationSec(entry.durationSec)} · 已離線存妥，可命名或釘在圖面`;
    this.el.voiceTitleInput.value = entry.title || '';
    this.el.voiceAudioPlayer.src = audioUrl;
    this.renderVoiceMemoModalUi();
    this.el.voiceMemoModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  async openVoiceMemoModalForEdit(entry) {
    this.revokeVoiceAudioUrl();
    let blob = null;
    let audioUrl = '';
    try {
      const rec = await getAudioRecord(entry.audioId);
      if (rec && rec.blob) {
        blob = rec.blob;
        audioUrl = URL.createObjectURL(rec.blob);
      }
    } catch (_) {}

    this.voiceMemoDraft = {
      editingId: entry.id,
      audioId: entry.audioId,
      blob,
      mimeType: entry.mimeType,
      durationSec: entry.durationSec,
      pin: entry.pin ? { ...entry.pin } : null,
      audioUrl
    };
    this.el.voiceMemoTitleHead.textContent = '錄音記事內容';
    this.el.voiceMemoSubHead.textContent = blob
      ? `長度 ${this.formatDurationSec(entry.durationSec)} · 點下方即可重聽或下載音檔`
      : '找不到此裝置的本機音檔（可能此專案係由其他裝置匯入）';
    this.el.voiceTitleInput.value = entry.title || '';
    this.el.voiceAudioPlayer.src = audioUrl || '';
    this.renderVoiceMemoModalUi();
    this.el.voiceMemoModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  renderVoiceMemoModalUi() {
    if (!this.voiceMemoDraft) return;
    const hasPin = Boolean(this.voiceMemoDraft.pin);
    this.el.voicePinStatusLabel.textContent = hasPin
      ? `已釘於圖面座標 (${formatCm(this.voiceMemoDraft.pin.x)}, ${formatCm(this.voiceMemoDraft.pin.y)})`
      : '尚未釘在圖面（目前僅存於記事清單）';
    this.el.btnUnpinVoice.classList.toggle('hidden', !hasPin);
    this.el.btnPinVoiceOnCanvas.textContent = hasPin ? '📍 更換圖面圖釘位置' : '📍 在畫布點一下標記圖釘位置';
    this.el.btnDownloadVoiceAudio.disabled = !this.voiceMemoDraft.blob;
  }

  saveVoiceMemoModal() {
    if (!this.voiceMemoDraft) return;
    const title = this.el.voiceTitleInput.value.trim();
    this.store.updateVoiceNote(this.voiceMemoDraft.editingId, {
      title: title || '現場錄音',
      pin: this.voiceMemoDraft.pin
    });
    this.closeVoiceMemoModal();
    this.showToast('已更新錄音記事');
  }

  startPinVoiceOnCanvas() {
    if (!this.voiceMemoDraft) return;
    const title = this.el.voiceTitleInput.value.trim();
    if (title) {
      this.store.updateVoiceNote(this.voiceMemoDraft.editingId, { title });
    }
    this.pendingVoicePinNoteId = this.voiceMemoDraft.editingId;
    this.closeVoiceMemoModal();
    this.setMode('voice_pin');
    this.showToast('請直接在平面圖上點一下要釘選此錄音的位置');
  }

  finishPlaceVoicePin(worldPt) {
    const noteId = this.pendingVoicePinNoteId;
    this.pendingVoicePinNoteId = null;
    if (noteId) {
      this.store.updateVoiceNote(noteId, {
        pin: { x: round1(worldPt.x), y: round1(worldPt.y) }
      });
      this.showToast('已將錄音圖釘 📍 標記於圖面');
    }
    this.setMode('pan');
  }

  downloadVoiceMemoAudio() {
    if (!this.voiceMemoDraft || !this.voiceMemoDraft.blob) {
      this.showToast('無可下載的本機音檔');
      return;
    }
    const ext = getAudioFileExtension(this.voiceMemoDraft.mimeType);
    const title = (this.el.voiceTitleInput.value.trim() || '現場錄音').replace(/[\\/:*?"<>|]/g, '_');
    const fname = `${this.store.project.name}_${title}.${ext}`;
    const url = URL.createObjectURL(this.voiceMemoDraft.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1200);
    this.showToast(`已下載音檔：${fname}`);
  }

  deleteVoiceMemoFromModal() {
    if (!this.voiceMemoDraft) return;
    if (!window.confirm('確定要刪除這段現場錄音嗎？刪除後無法復原。')) return;
    this.store.deleteVoiceNote(this.voiceMemoDraft.editingId);
    this.closeVoiceMemoModal();
    this.showToast('已刪除現場錄音');
  }

  revokeVoiceAudioUrl() {
    if (this.voiceMemoDraft && this.voiceMemoDraft.audioUrl) {
      try {
        this.el.voiceAudioPlayer.pause();
        this.el.voiceAudioPlayer.removeAttribute('src');
        this.el.voiceAudioPlayer.load();
        URL.revokeObjectURL(this.voiceMemoDraft.audioUrl);
      } catch (_) {}
      this.voiceMemoDraft.audioUrl = '';
    }
  }

  closeVoiceMemoModal() {
    this.revokeVoiceAudioUrl();
    this.voiceMemoDraft = null;
    this.el.voiceMemoModal.classList.add('hidden');
  }

  formatDurationSec(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  // ==================== 檢核 / 家具 / 錄音 整合清單抽屜 ====================

  openCheckListModal(tabOverride = null) {
    if (tabOverride) this.listTab = tabOverride;
    const activeTab = this.listTab || 'checks';
    const p = this.store.project;
    const checks = p.checkLines || [];
    const furnList = (p.extensions && p.extensions.furniture) || [];
    const colList = (p.extensions && p.extensions.columns) || [];
    const voiceNotes = (p.extensions && p.extensions.voiceNotes) || [];

    this.el.listDrawerTabGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      const t = btn.dataset.tab;
      btn.classList.toggle('active', t === activeTab);
      if (t === 'checks') btn.textContent = `檢核線 (${checks.length})`;
      else if (t === 'furniture') btn.textContent = `家具/柱 (${furnList.length + colList.length})`;
      else if (t === 'voice') btn.textContent = `🎙️ 錄音 (${voiceNotes.length})`;
    });

    this.el.checkListContainer.innerHTML = '';

    if (activeTab === 'checks') {
      this.el.listDrawerTitle.textContent = '空間十字 / 對角檢核表';
      this.el.listDrawerSub.textContent = '同一空間可加入多條十字線與斜向對角線進行誤差比對';
      this.el.btnAddCheckFromList.textContent = '＋ 新增十字 / 對角檢核線';

      let okCount = 0;
      let warnCount = 0;
      let badCount = 0;

      const evaluated = checks.map((cl) => {
        const ev = evaluateCheckLine(cl, p);
        if (ev.status === 'ok') okCount += 1;
        else if (ev.status === 'warn') warnCount += 1;
        else badCount += 1;
        return { cl, ev };
      });

      this.el.checkSummaryBar.innerHTML = `
        <span class="summary-pill">共 ${checks.length} 條檢核線</span>
        <span class="summary-pill diff-ok">通過 ≤1.0cm：${okCount}</span>
        <span class="summary-pill diff-warn">偏差 1~3cm：${warnCount}</span>
        <span class="summary-pill diff-bad">異常 >3cm：${badCount}</span>
      `;

      if (evaluated.length === 0) {
        this.el.checkListContainer.innerHTML = `
          <div class="empty-state">
            尚未建立十字線或對角檢核線。<br/>
            點擊下方按鈕，在空間內從牆角拉到對角、或從牆面拉到對牆，即可新增檢核尺寸比對誤差。
          </div>
        `;
      } else {
        for (const { cl, ev } of evaluated) {
          const diffCls = ev.status === 'ok' ? 'diff-ok' : ev.status === 'warn' ? 'diff-warn' : 'diff-bad';
          const tri = findTriangulationCandidates(cl.start, cl.end, cl.measuredLength, p);
          const triCand = tri.validCandidates.length > 0 ? tri.validCandidates[0] : null;
          const canCalibrate = Boolean(triCand && Math.abs(triCand.deltaAngleDeg) >= 0.05);
          const row = document.createElement('div');
          row.className = 'list-item';
          row.innerHTML = `
            <div class="list-item-main">
              <div class="list-item-title">${this.escapeHtml(cl.label)}${cl.note ? ` · ${this.escapeHtml(cl.note)}` : ''}</div>
              <div class="list-item-sub">
                實測 <strong>${formatCm(cl.measuredLength)}</strong> cm ／ 圖面 ${formatCm(ev.computedLength)} cm ／
                <strong class="${diffCls}">Δ ${formatSignedCm(ev.diff)} cm</strong>
              </div>
            </div>
            <div class="list-item-actions">
              ${canCalibrate ? `<button class="mini-btn accent" type="button" data-action="tri">校正 ${triCand.targetAngleDeg.toFixed(1)}°</button>` : ''}
              <button class="mini-btn" type="button" data-action="edit">編輯</button>
              <button class="mini-btn danger" type="button" data-action="del">刪除</button>
            </div>
          `;
          const triBtn = row.querySelector('[data-action="tri"]');
          if (triBtn) {
            triBtn.addEventListener('click', () => {
              const triRes = this.store.calibrateAngleByCheckLine(cl.id, 0);
              if (triRes.ok) {
                this.showToast(`已依三邊定位校正夾角：${triRes.curAngleDeg.toFixed(1)}° → ${triRes.targetAngleDeg.toFixed(1)}°`);
                this.openCheckListModal('checks');
              } else {
                this.showToast(triRes.message || '無法依對角校正夾角');
              }
            });
          }
          row.querySelector('[data-action="edit"]').addEventListener('click', () => {
            this.el.checkListModal.classList.add('hidden');
            this.openKeypadForEditCheckLine(cl);
          });
          row.querySelector('[data-action="del"]').addEventListener('click', () => {
            this.store.deleteCheckLine(cl.id);
            this.openCheckListModal('checks');
          });
          this.el.checkListContainer.appendChild(row);
        }
      }
    } else if (activeTab === 'furniture') {
      this.el.listDrawerTitle.textContent = '家具、櫃體與獨立柱清單';
      this.el.listDrawerSub.textContent = '點擊項目編輯尺寸或角度，於圖面選取後可使用「📍 距牆」精準定位';
      this.el.btnAddCheckFromList.textContent = '＋ 切換「家具」模式點放';

      const movCount = furnList.filter((f) => f.kind !== 'fixed').length;
      const fixCount = furnList.filter((f) => f.kind === 'fixed').length;
      this.el.checkSummaryBar.innerHTML = `
        <span class="summary-pill">活動家具：${movCount}</span>
        <span class="summary-pill diff-warn">固定櫃體：${fixCount}</span>
        <span class="summary-pill diff-ok">獨立柱：${colList.length}</span>
      `;

      if (furnList.length === 0 && colList.length === 0) {
        this.el.checkListContainer.innerHTML = `
          <div class="empty-state">
            尚未加入家具、固定櫃或獨立柱。<br/>
            點底部「家具」或「結構 ▴ → 獨立柱」即可在圖面點放。
          </div>
        `;
      } else {
        for (const col of colList) {
          const isCircle = col.shape === 'circle';
          const hText = Number.isFinite(col.heightCm) && col.heightCm > 0 ? ` × H${formatCm(col.heightCm)}` : '';
          const sizeText = isCircle
            ? `圓柱 Ø${formatCm(col.diameterCm)}${hText} cm`
            : `方柱 ${formatCm(col.widthCm)} × ${formatCm(col.depthCm)}${hText} cm · ${Math.round(col.angleDeg || 0)}°`;
          const row = document.createElement('div');
          row.className = 'list-item';
          row.innerHTML = `
            <div class="list-item-main">
              <div class="list-item-title">🏛️ ${this.escapeHtml(col.name || '柱')}${col.note ? ` · ${this.escapeHtml(col.note)}` : ''}</div>
              <div class="list-item-sub">獨立柱 (S-COL) · ${sizeText}</div>
            </div>
            <div class="list-item-actions">
              <button class="mini-btn" type="button" data-action="edit">編輯</button>
              <button class="mini-btn danger" type="button" data-action="del">刪除</button>
            </div>
          `;
          row.querySelector('[data-action="edit"]').addEventListener('click', () => {
            this.el.checkListModal.classList.add('hidden');
            this.openColumnModalForEdit(col);
          });
          row.querySelector('[data-action="del"]').addEventListener('click', () => {
            this.store.deleteColumn(col.id);
            this.openCheckListModal('furniture');
          });
          this.el.checkListContainer.appendChild(row);
        }
        for (const f of furnList) {
          const kindTag = f.kind === 'fixed' ? '固定櫃 (A-CABN)' : '活動家具 (A-FURN)';
          const hText = Number.isFinite(f.heightCm) && f.heightCm > 0 ? ` × H${formatCm(f.heightCm)}` : '';
          const row = document.createElement('div');
          row.className = 'list-item';
          row.innerHTML = `
            <div class="list-item-main">
              <div class="list-item-title">${this.escapeHtml(f.name)}${f.note ? ` · ${this.escapeHtml(f.note)}` : ''}</div>
              <div class="list-item-sub">${kindTag} · ${formatCm(f.widthCm)} × ${formatCm(f.depthCm)}${hText} cm · ${Math.round(f.angleDeg || 0)}°</div>
            </div>
            <div class="list-item-actions">
              <button class="mini-btn" type="button" data-action="edit">編輯</button>
              <button class="mini-btn danger" type="button" data-action="del">刪除</button>
            </div>
          `;
          row.querySelector('[data-action="edit"]').addEventListener('click', () => {
            this.el.checkListModal.classList.add('hidden');
            this.openFurnitureModalForEdit(f);
          });
          row.querySelector('[data-action="del"]').addEventListener('click', () => {
            this.store.deleteFurniture(f.id);
            this.openCheckListModal('furniture');
          });
          this.el.checkListContainer.appendChild(row);
        }
      }
    } else {
      this.el.listDrawerTitle.textContent = '現場離線錄音記事';
      this.el.listDrawerSub.textContent = '音檔存於本機 IndexedDB，不佔平面圖容量；建議回到辦公室下載備份';
      this.el.btnAddCheckFromList.textContent = '🎙️ 立即新增現場錄音';

      const totalSec = voiceNotes.reduce((acc, v) => acc + (Number(v.durationSec) || 0), 0);
      const pinCount = voiceNotes.filter((v) => v && v.pin).length;
      this.el.checkSummaryBar.innerHTML = `
        <span class="summary-pill">共 ${voiceNotes.length} 段錄音</span>
        <span class="summary-pill">總長 ${this.formatDurationSec(totalSec)}</span>
        <span class="summary-pill diff-ok">圖面圖釘：${pinCount}</span>
      `;

      if (voiceNotes.length === 0) {
        this.el.checkListContainer.innerHTML = `
          <div class="empty-state">
            目前尚無現場錄音。<br/>
            直接點擊畫布右上角「🎙️ 錄音」或下方按鈕即可離線錄下現場難以繪圖的口述細節。
          </div>
        `;
      } else {
        for (const vn of voiceNotes) {
          const pinText = vn.pin ? `📍 圖釘 (${formatCm(vn.pin.x)}, ${formatCm(vn.pin.y)})` : '僅存於清單';
          const row = document.createElement('div');
          row.className = 'list-item';
          row.innerHTML = `
            <div class="list-item-main">
              <div class="list-item-title">${this.escapeHtml(vn.title)}</div>
              <div class="list-item-sub">${this.formatDurationSec(vn.durationSec)} · ${pinText}</div>
            </div>
            <div class="list-item-actions">
              <button class="mini-btn accent" type="button" data-action="play">播放 / 編輯</button>
              <button class="mini-btn danger" type="button" data-action="del">刪除</button>
            </div>
          `;
          row.querySelector('[data-action="play"]').addEventListener('click', () => {
            this.el.checkListModal.classList.add('hidden');
            this.openVoiceMemoModalForEdit(vn);
          });
          row.querySelector('[data-action="del"]').addEventListener('click', () => {
            if (!window.confirm(`確定刪除「${vn.title}」嗎？`)) return;
            this.store.deleteVoiceNote(vn.id);
            this.openCheckListModal('voice');
          });
          this.el.checkListContainer.appendChild(row);
        }
      }
    }

    this.el.checkListModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  // ==================== 專案管理與 DXF 匯出 ====================

  openProjectModal() {
    this.el.projectListContainer.innerHTML = '';
    for (const p of this.store.projects) {
      const isActive = p.id === this.store.activeProjectId;
      const row = document.createElement('div');
      row.className = `list-item${isActive ? ' active-item' : ''}`;
      row.innerHTML = `
        <div class="list-item-main">
          <div class="list-item-title">${this.escapeHtml(p.name)}${isActive ? '（目前）' : ''}</div>
          <div class="list-item-sub">${p.segments.length} 條牆線 · ${(p.checkLines || []).length} 條檢核線</div>
        </div>
        <div class="list-item-actions">
          ${!isActive ? '<button class="mini-btn" type="button" data-action="open">開啟</button>' : ''}
          <button class="mini-btn" type="button" data-action="rename">改名</button>
          <button class="mini-btn danger" type="button" data-action="del">刪除</button>
        </div>
      `;
      const openBtn = row.querySelector('[data-action="open"]');
      if (openBtn) {
        openBtn.addEventListener('click', () => {
          this.store.switchProject(p.id);
          this.el.projectModal.classList.add('hidden');
          this.canvasCtrl.fitToContent();
        });
      }
      row.querySelector('[data-action="rename"]').addEventListener('click', () => {
        const nextName = window.prompt('修改空間名稱：', p.name);
        if (nextName && nextName.trim()) {
          this.store.renameProject(p.id, nextName.trim());
          this.openProjectModal();
        }
      });
      row.querySelector('[data-action="del"]').addEventListener('click', () => {
        if (!window.confirm(`確定刪除「${p.name}」嗎？`)) return;
        this.store.deleteProject(p.id);
        this.openProjectModal();
        this.canvasCtrl.fitToContent();
      });
      this.el.projectListContainer.appendChild(row);
    }

    this.el.projectModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  exportDxf() {
    const p = this.store.project;
    const beams = (p.extensions && p.extensions.beams) || [];
    const ceilings = (p.extensions && p.extensions.ceilings) || [];
    const columns = (p.extensions && p.extensions.columns) || [];
    const furniture = (p.extensions && p.extensions.furniture) || [];
    const voicePins = ((p.extensions && p.extensions.voiceNotes) || []).filter((v) => v && v.pin);
    if (
      p.segments.length === 0 &&
      (p.checkLines || []).length === 0 &&
      beams.length === 0 &&
      ceilings.length === 0 &&
      columns.length === 0 &&
      furniture.length === 0 &&
      voicePins.length === 0
    ) {
      this.showToast('畫布尚無可匯出的圖元');
      return;
    }
    syncCheckLines(p);
    syncBeams(p);
    const dxfContent = generateDxf(p);
    const fname = buildExportFilename(p.name, 'dxf');
    downloadTextFile(fname, dxfContent, 'application/dxf');
    this.showToast(`已匯出 AutoCAD 2D 圖檔：${fname}`);
  }

  // ==================== 獨立柱 (S-COL) 彈窗 ====================

  renderColumnModalShapeUi() {
    const isCircle = this.columnModalCtx && this.columnModalCtx.shape === 'circle';
    this.el.columnShapeGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.shape === (isCircle ? 'circle' : 'rect'));
    });
    this.el.colRectFields.classList.toggle('hidden', isCircle);
    this.el.colCircleFields.classList.toggle('hidden', !isCircle);
    this.el.colAngleLabel.classList.toggle('hidden', isCircle);
  }

  openColumnModalForCanvasPoint(worldPt) {
    const p = this.store.project;
    const nextIdx = ((p.extensions && p.extensions.columns) || []).length + 1;
    this.columnModalCtx = {
      mode: 'new',
      columnId: null,
      shape: 'rect',
      x: round1(worldPt.x),
      y: round1(worldPt.y)
    };
    this.el.columnModalTitle.textContent = '新增獨立結構柱 (S-COL)';
    this.el.colNameInput.value = `C${nextIdx}`;
    this.el.colWidthInput.value = '60';
    this.el.colDepthInput.value = '60';
    this.el.colDiameterInput.value = '60';
    this.el.colHeightInput.value = '';
    this.el.colAngleInput.value = '0';
    this.el.colNoteInput.value = '';
    this.el.btnSaveColumn.textContent = '確定放置獨立柱';
    this.el.colEditExtraActions.classList.add('hidden');
    this.renderColumnModalShapeUi();
    this.el.columnModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  openColumnModalForEdit(col) {
    this.columnModalCtx = {
      mode: 'edit',
      columnId: col.id,
      shape: col.shape === 'circle' ? 'circle' : 'rect',
      x: col.x,
      y: col.y
    };
    this.el.columnModalTitle.textContent = `編輯獨立柱：${col.name || '柱'}`;
    this.el.colNameInput.value = col.name || '';
    this.el.colWidthInput.value = formatCm(col.widthCm || 60);
    this.el.colDepthInput.value = formatCm(col.depthCm || 60);
    this.el.colDiameterInput.value = formatCm(col.diameterCm || 60);
    this.el.colHeightInput.value = Number.isFinite(col.heightCm) && col.heightCm > 0 ? formatCm(col.heightCm) : '';
    this.el.colAngleInput.value = String(Math.round(col.angleDeg || 0));
    this.el.colNoteInput.value = col.note || '';
    this.el.btnSaveColumn.textContent = '儲存變更';
    this.el.colEditExtraActions.classList.remove('hidden');
    this.renderColumnModalShapeUi();
    this.el.columnModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  saveColumnModal() {
    if (!this.columnModalCtx) return;
    const isCircle = this.columnModalCtx.shape === 'circle';
    const name = this.el.colNameInput.value.trim();
    const w = parseFloat(this.el.colWidthInput.value) || 60;
    const d = parseFloat(this.el.colDepthInput.value) || 60;
    const dia = parseFloat(this.el.colDiameterInput.value) || 60;
    const hRaw = parseFloat(this.el.colHeightInput.value);
    const h = Number.isFinite(hRaw) && hRaw > 0 ? hRaw : null;
    const ang = isCircle ? 0 : parseFloat(this.el.colAngleInput.value) || 0;
    const note = this.el.colNoteInput.value.trim();

    if (this.columnModalCtx.mode === 'edit' && this.columnModalCtx.columnId) {
      this.store.updateColumn(this.columnModalCtx.columnId, {
        shape: this.columnModalCtx.shape,
        name: name || 'C1',
        widthCm: w,
        depthCm: d,
        diameterCm: dia,
        heightCm: h,
        angleDeg: ang,
        note
      });
      this.showToast('已更新獨立柱參數');
    } else {
      const created = this.store.addColumn({
        shape: this.columnModalCtx.shape,
        name,
        x: this.columnModalCtx.x,
        y: this.columnModalCtx.y,
        widthCm: w,
        depthCm: d,
        diameterCm: dia,
        heightCm: h,
        angleDeg: ang,
        note
      });
      if (created) this.showToast(`已放置「${created.name}」，可拖曳或點「📍 距牆」定位`);
    }
    this.el.columnModal.classList.add('hidden');
  }

  // ==================== 距牆精準定位彈窗 ====================

  getAllWallRefsSortedForItem(item, isColumn) {
    const p = this.store.project;
    // 先取最近的兩面作為預設 A/B，其餘牆線依距離排序供輪換
    const top2 = findNearestReferenceWallsForObject({ item, isColumn, project: p });
    return top2;
  }

  openWallDistModal() {
    const p = this.store.project;
    const isColumn = Boolean(this.store.selectedColumnId);
    const item = isColumn
      ? (p.extensions.columns || []).find((c) => c.id === this.store.selectedColumnId)
      : (p.extensions.furniture || []).find((f) => f.id === this.store.selectedFurnitureId);
    if (!item) return;

    const refs = findNearestReferenceWallsForObject({ item, isColumn, project: p });
    if (refs.length === 0) {
      this.showToast('畫布上尚無可作為參考基準的牆線');
      return;
    }

    this.wallDistCtx = {
      isColumn,
      itemId: item.id,
      refs,
      swapOrder: false
    };
    this.renderWallDistModalFields(item);
    this.el.wallDistModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  renderWallDistModalFields(item) {
    if (!this.wallDistCtx || !this.wallDistCtx.refs.length) return;
    const { refs, swapOrder, isColumn } = this.wallDistCtx;
    const refA = swapOrder && refs.length > 1 ? refs[1] : refs[0];
    const refB = refs.length > 1 ? (swapOrder ? refs[0] : refs[1]) : null;

    this.el.wallDistModalTitle.textContent = `距牆定位：${item.name || (isColumn ? '獨立柱' : '家具')}`;
    const fmtWallTitle = (r, idx) => {
      const note = r.segment.note ? ` (${r.segment.note})` : '';
      return `參考牆 ${idx}${note} · 長 ${formatCm(r.segLen)} cm`;
    };
    this.el.wallDistRefALabel.textContent = fmtWallTitle(refA, 1);
    this.el.wallDistAInput.value = formatCm(Math.max(0, refA.netDistCm));

    if (refB) {
      this.el.wallDistBWrap.classList.remove('hidden');
      this.el.wallDistRefBLabel.textContent = fmtWallTitle(refB, 2);
      this.el.wallDistBInput.value = formatCm(Math.max(0, refB.netDistCm));
      this.el.btnCycleWallRefs.classList.remove('hidden');
    } else {
      this.el.wallDistBWrap.classList.add('hidden');
      this.el.wallDistBInput.value = '';
      this.el.btnCycleWallRefs.classList.add('hidden');
    }
  }

  cycleWallDistReferences() {
    if (!this.wallDistCtx || this.wallDistCtx.refs.length < 2) return;
    const p = this.store.project;
    const { isColumn, itemId } = this.wallDistCtx;
    const item = isColumn
      ? (p.extensions.columns || []).find((c) => c.id === itemId)
      : (p.extensions.furniture || []).find((f) => f.id === itemId);
    if (!item) return;
    this.wallDistCtx.swapOrder = !this.wallDistCtx.swapOrder;
    this.renderWallDistModalFields(item);
  }

  applyWallDistModal() {
    if (!this.wallDistCtx) return;
    const p = this.store.project;
    const { isColumn, itemId, refs, swapOrder } = this.wallDistCtx;
    const item = isColumn
      ? (p.extensions.columns || []).find((c) => c.id === itemId)
      : (p.extensions.furniture || []).find((f) => f.id === itemId);
    if (!item) return;

    const refA = swapOrder && refs.length > 1 ? refs[1] : refs[0];
    const refB = refs.length > 1 ? (swapOrder ? refs[0] : refs[1]) : null;
    const distA = parseFloat(this.el.wallDistAInput.value);
    if (!Number.isFinite(distA)) {
      this.showToast('請輸入參考牆 1 的有效淨距數值');
      return;
    }

    const rawB = this.el.wallDistBInput.value.trim();
    const distB = refB && rawB !== '' ? parseFloat(rawB) : null;
    if (refB && rawB !== '' && !Number.isFinite(distB)) {
      this.showToast('參考牆 2 的淨距格式無效');
      return;
    }

    const nextPos = computeObjectPosFromWallDistances({
      item,
      isColumn,
      project: p,
      refA,
      distA,
      refB: Number.isFinite(distB) ? refB : null,
      distB
    });

    if (!nextPos) {
      this.showToast('兩面參考牆幾乎平行，無法交叉定位，請留空參考牆 2 改用單牆定位');
      return;
    }

    if (isColumn) {
      this.store.updateColumn(item.id, { x: nextPos.x, y: nextPos.y });
    } else {
      this.store.updateFurniture(item.id, { x: nextPos.x, y: nextPos.y });
    }
    this.el.wallDistModal.classList.add('hidden');
    this.showToast(`已精準定位（距牆 ${formatCm(distA)} cm${Number.isFinite(distB) ? ` / ${formatCm(distB)} cm` : ''}）`);
  }

  openOpeningWallDistModal() {
    const sel = this.store.selectedOpening;
    if (!sel) return;
    const seg = this.store.project.segments.find((s) => s.id === sel.segmentId);
    const op = seg && Array.isArray(seg.openings) ? seg.openings.find((o) => o.id === sel.openingId) : null;
    if (!seg || !op) return;

    const intervals = getOpeningValidIntervals(seg, op.id, op.widthCm);
    const curStart = Math.max(0, round1(op.offsetFromStartCm));
    const curEnd = Math.max(0, round1(seg.length - curStart - op.widthCm));
    const curInterval = intervals.find(([a, b]) => curStart >= a - 0.1 && curStart <= b + 0.1) || intervals[0] || [0, Math.max(0, round1(seg.length - op.widthCm))];

    this.openingWallDistCtx = {
      segmentId: seg.id,
      openingId: op.id,
      segLength: seg.length,
      widthCm: op.widthCm,
      intervals,
      curInterval
    };

    const kindLabel = op.kind === 'door' ? '單開門' : op.kind === 'sliding_door' ? '拉門' : '窗戶';
    this.el.openingWallDistTitle.textContent = `距牆角定位：${kindLabel} ${formatCm(op.widthCm)} cm`;
    this.el.openingWallDistSub.textContent = `本牆總長 ${formatCm(seg.length)} cm（畫布已標示 起／終）`;
    const rangeText = intervals.length > 0
      ? intervals.map(([a, b]) => `${formatCm(a)}～${formatCm(b)}`).join('、')
      : '無可用空間';
    this.el.openingWallDistRange.textContent = `距「起」可用範圍：${rangeText} cm`;
    this.el.openingWallDistStartInput.value = formatCm(curStart);
    this.el.openingWallDistEndInput.value = formatCm(curEnd);
    this.setOpeningWallDistError('');
    this.el.openingWallDistModal.classList.remove('hidden');
    if (this.pushBackGuard) this.pushBackGuard();
  }

  closeOpeningWallDistModal() {
    this.openingWallDistCtx = null;
    this.el.openingWallDistModal.classList.add('hidden');
  }

  setOpeningWallDistError(msg) {
    if (!this.el.openingWallDistError) return;
    if (msg) {
      this.el.openingWallDistError.textContent = msg;
      this.el.openingWallDistError.classList.remove('hidden');
    } else {
      this.el.openingWallDistError.textContent = '';
      this.el.openingWallDistError.classList.add('hidden');
    }
  }

  syncOpeningWallDistInputs(changedSide) {
    if (!this.openingWallDistCtx) return;
    this.setOpeningWallDistError('');
    const { segLength, widthCm } = this.openingWallDistCtx;
    if (changedSide === 'start') {
      const s = parseFloat(this.el.openingWallDistStartInput.value);
      if (Number.isFinite(s)) {
        this.el.openingWallDistEndInput.value = formatCm(Math.max(0, round1(segLength - s - widthCm)));
      }
    } else {
      const e = parseFloat(this.el.openingWallDistEndInput.value);
      if (Number.isFinite(e)) {
        this.el.openingWallDistStartInput.value = formatCm(Math.max(0, round1(segLength - e - widthCm)));
      }
    }
  }

  centerOpeningWallDist() {
    if (!this.openingWallDistCtx) return;
    const { segLength, widthCm, curInterval } = this.openingWallDistCtx;
    const midStart = round1((curInterval[0] + curInterval[1]) / 2);
    const midEnd = Math.max(0, round1(segLength - midStart - widthCm));
    this.el.openingWallDistStartInput.value = formatCm(midStart);
    this.el.openingWallDistEndInput.value = formatCm(midEnd);
    this.setOpeningWallDistError('');
  }

  applyOpeningWallDistModal() {
    if (!this.openingWallDistCtx) return;
    const { segmentId, openingId, segLength, widthCm, intervals } = this.openingWallDistCtx;
    const startVal = parseFloat(this.el.openingWallDistStartInput.value);
    if (!Number.isFinite(startVal) || startVal < 0) {
      const msg = '距「起」牆角距離需大於等於 0';
      this.setOpeningWallDistError(msg);
      this.showToast(msg);
      return;
    }
    if (startVal + widthCm > segLength + 0.05) {
      const msg = `超出本牆總長 ${formatCm(segLength)} cm，請縮小距離`;
      this.setOpeningWallDistError(msg);
      this.showToast(msg);
      return;
    }
    const valid = intervals.some(([a, b]) => startVal >= a - 0.05 && startVal <= b + 0.05);
    if (!valid) {
      const msg = '此位置會與同牆其他門窗重疊，請改在可用範圍內';
      this.setOpeningWallDistError(msg);
      this.showToast(msg);
      return;
    }
    const nextOffset = Math.max(0, Math.min(segLength - widthCm, round1(startVal)));
    this.store.updateOpening(segmentId, openingId, { offsetFromStartCm: nextOffset });
    this.closeOpeningWallDistModal();
    this.showToast(`已定位門窗（距起 ${formatCm(nextOffset)} cm）`);
  }

  toggleGroupMemberPick(kind, id) {
    if (!this.groupPickMode || !this.groupPickGroupId) return;
    const p = this.store.project;
    const list = kind === 'column' ? p.extensions.columns || [] : p.extensions.furniture || [];
    const target = list.find((x) => x.id === id);
    if (!target) return;

    const alreadyIn = target.groupId === this.groupPickGroupId;
    this.store.setObjectGroup(kind, id, alreadyIn ? null : this.groupPickGroupId);
    const cnt = this.store.getGroupMembers(this.groupPickGroupId).length;
    this.showToast(alreadyIn ? `已移出群組（目前 ${cnt} 件）` : `已加入群組（目前 ${cnt} 件）`);
  }

  exitGroupPickMode(silent = false) {
    if (!this.groupPickMode) return;
    const gid = this.groupPickGroupId;
    this.groupPickMode = false;
    this.groupPickGroupId = null;
    this.groupBypassMode = false;
    this.showLabels = true;
    if (gid && this.store.getGroupMembers(gid).length <= 1) {
      // 若只剩單一物件則自動清除無意義的群組標籤
      const members = this.store.getGroupMembers(gid);
      for (const m of members) {
        delete m.item.groupId;
      }
      this.store.saveToStorage();
    }
    this.syncUi();
    if (!silent && gid) {
      const cnt = this.store.getGroupMembers(gid).length;
      if (cnt > 1) this.showToast(`已完成 ${cnt} 件物件群組綁定`);
    }
  }

  escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  registerServiceWorker() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      const hadController = Boolean(navigator.serviceWorker.controller);
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController && !reloaded) {
          reloaded = true;
          window.location.reload();
        }
      });

      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              reg.update().catch(() => {});
            }
          });
        })
        .catch((err) => {
          console.warn('ServiceWorker 註冊略過：', err);
        });
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__measureApp = new MeasureApp();
});

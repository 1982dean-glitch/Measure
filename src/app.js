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
  detectWallCrossing
} from './geometry.js';
import { MeasureStore } from './state.js';
import { MeasureCanvas } from './canvas.js';
import { generateDxf, downloadTextFile, buildExportFilename } from './dxf.js';
import { parseSpokenCm, VoiceInputController } from './voice.js';

const ANGLE_CYCLE = [45, 15, 0]; // 預設 45° -> 15° -> 自由角度
const VOICE_AUTO_KEY = 'measure_voice_auto_v1';

class MeasureApp {
  constructor() {
    this.store = new MeasureStore();
    this.mode = 'draw'; // 'draw' | 'check' | 'pan'
    this.showCheckLines = true;
    this.toastTimer = null;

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
    this.bindUiEvents();
    this.lastHistoryLen = this.store.history.length;
    this.setupSystemBackInterceptor();
    this.store.subscribe(() => {
      // 每新增一步可復原紀錄（必在使用者真實點擊互動內），推入一筆真實互動歷史節點以支援連續多次系統返回復原
      if (this.store.history.length > this.lastHistoryLen) {
        this.pushBackGuard();
      }
      this.lastHistoryLen = this.store.history.length;
      this.syncUi();
    });
    this.syncUi();
    this.registerServiceWorker();
  }

  bindDom() {
    this.el = {
      canvas: document.getElementById('measureCanvas'),
      projectTitle: document.getElementById('projectTitle'),
      btnProjects: document.getElementById('btnProjects'),
      btnUndo: document.getElementById('btnUndo'),
      btnRedo: document.getElementById('btnRedo'),
      btnFit: document.getElementById('btnFit'),
      btnExportDxf: document.getElementById('btnExportDxf'),
      modeBadge: document.getElementById('modeBadge'),
      toastBanner: document.getElementById('toastBanner'),
      btnAngleSnap: document.getElementById('btnAngleSnap'),
      btnWallDefault: document.getElementById('btnWallDefault'),
      btnCeilingBase: document.getElementById('btnCeilingBase'),
      btnDisconnect: document.getElementById('btnDisconnect'),
      btnToggleChecks: document.getElementById('btnToggleChecks'),
      scaleLabel: document.getElementById('scaleLabel'),
      scaleBar: document.getElementById('scaleBar'),
      btnZoomIn: document.getElementById('btnZoomIn'),
      btnZoomOut: document.getElementById('btnZoomOut'),
      modeDraw: document.getElementById('modeDraw'),
      modeCheck: document.getElementById('modeCheck'),
      modeBeam: document.getElementById('modeBeam'),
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
      btnSaveOpening: document.getElementById('btnSaveOpening'),
      btnDeleteOpening: document.getElementById('btnDeleteOpening'),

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

      // 檢核表抽屜
      checkListModal: document.getElementById('checkListModal'),
      btnCloseCheckList: document.getElementById('btnCloseCheckList'),
      checkSummaryBar: document.getElementById('checkSummaryBar'),
      checkListContainer: document.getElementById('checkListContainer'),
      btnAddCheckFromList: document.getElementById('btnAddCheckFromList'),

      // 專案管理抽屜
      projectModal: document.getElementById('projectModal'),
      btnCloseProjectModal: document.getElementById('btnCloseProjectModal'),
      btnNewProject: document.getElementById('btnNewProject'),
      btnLoadSample: document.getElementById('btnLoadSample'),
      btnModalExportDxf: document.getElementById('btnModalExportDxf'),
      btnExportJson: document.getElementById('btnExportJson'),
      btnImportJson: document.getElementById('btnImportJson'),
      btnClearCurrent: document.getElementById('btnClearCurrent'),
      jsonFileInput: document.getElementById('jsonFileInput'),
      projectListContainer: document.getElementById('projectListContainer')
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
      onSelectCeilingZone: (zone) => {
        this.openKeypadForEditCeilingZone(zone);
      }
    });
  }

  // 攔截手機系統「返回上一頁」（螢幕邊緣右滑 / 返回鍵）轉為關閉視窗或上一步復原，避免誤跳出 App
  setupSystemBackInterceptor() {
    this.lastEmptyBackAt = 0;

    this.pushBackGuard = () => {
      try {
        const curDepth = history.state && typeof history.state.depth === 'number' ? history.state.depth : 0;
        // 控制堆疊上限避免過深，仍足以支援連續數十次上一步
        if (curDepth >= 65) return;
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

      // 1. 若有開啟的彈窗或抽屜，系統返回優先關閉它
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
      if (!this.el.projectModal.classList.contains('hidden')) {
        this.el.projectModal.classList.add('hidden');
        if (depth === 0) this.pushBackGuard();
        return;
      }

      // 2. 在主畫布有可復原紀錄時：執行上一步（Undo）
      if (this.store.canUndo) {
        this.lastEmptyBackAt = 0;
        this.store.undo();
        this.showToast('↶ 已返回上一步');
        if (depth === 0) this.pushBackGuard();
        return;
      }

      // 3. 已無上一步可復原：2 秒內再滑一次返回才真正離開 App，防止誤退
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
      this.showToast('已無上一步（2 秒內再返回一次可離開）');
      if (depth === 0) this.pushBackGuard();
    });
  }

  bindUiEvents() {
    // 頂部工具列
    this.el.btnUndo.addEventListener('click', () => {
      if (this.store.undo()) this.showToast('已復原');
    });
    this.el.btnRedo.addEventListener('click', () => {
      if (this.store.redo()) this.showToast('已重做');
    });
    this.el.btnFit.addEventListener('click', () => this.canvasCtrl.fitToContent());
    this.el.btnExportDxf.addEventListener('click', () => this.exportDxf());

    // HUD 按鈕
    this.el.btnAngleSnap.addEventListener('click', () => {
      const cur = this.store.project.settings.angleSnapDeg;
      const idx = ANGLE_CYCLE.indexOf(cur);
      const next = ANGLE_CYCLE[(idx + 1) % ANGLE_CYCLE.length];
      this.store.setAngleSnap(next);
      this.showToast(next > 0 ? `轉折角度吸附：每 ${next}°` : '轉折角度：自由角度');
    });

    this.el.btnWallDefault.addEventListener('click', () => this.openWallDefaultModal());
    this.el.btnCeilingBase.addEventListener('click', () => this.openCeilingBaseModal());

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
      this.syncOpeningWidthChipHighlight();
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
      this.showToast('已斷開連續起點，下一條將建立新線段');
    });

    this.el.btnToggleChecks.addEventListener('click', () => {
      this.showCheckLines = !this.showCheckLines;
      this.canvasCtrl.setShowCheckLines(this.showCheckLines);
      this.syncUi();
    });

    // 縮放鈕
    this.el.btnZoomIn.addEventListener('click', () => this.canvasCtrl.zoomBy(1.35));
    this.el.btnZoomOut.addEventListener('click', () => this.canvasCtrl.zoomBy(1 / 1.35));

    // 底部模式切換
    this.el.modeDraw.addEventListener('click', () => this.setMode('draw'));
    this.el.modeCheck.addEventListener('click', () => this.setMode('check'));
    this.el.modeBeam.addEventListener('click', () => this.setMode('beam'));
    this.el.modePan.addEventListener('click', () => this.setMode('pan'));
    this.el.btnCheckList.addEventListener('click', () => this.openCheckListModal());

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

    // 檢核清單抽屜
    this.el.btnCloseCheckList.addEventListener('click', () => this.el.checkListModal.classList.add('hidden'));
    this.el.checkListModal.addEventListener('click', (e) => {
      if (e.target === this.el.checkListModal) this.el.checkListModal.classList.add('hidden');
    });
    this.el.btnAddCheckFromList.addEventListener('click', () => {
      this.el.checkListModal.classList.add('hidden');
      this.showCheckLines = true;
      this.canvasCtrl.setShowCheckLines(true);
      this.setMode('check');
      this.showToast('在空間內拖曳牆角或對牆即可拉出十字／對角檢核線');
    });

    // 專案管理抽屜
    this.el.btnProjects.addEventListener('click', () => this.openProjectModal());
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

    this.el.btnLoadSample.addEventListener('click', () => {
      this.store.loadSampleAsProject();
      this.el.projectModal.classList.add('hidden');
      this.canvasCtrl.fitToContent();
      this.showToast('已載入範例平面圖（含 45° 斜角與 2 條檢核線）');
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
    if (mode === 'check' && !this.showCheckLines) {
      this.showCheckLines = true;
      this.canvasCtrl.setShowCheckLines(true);
    }
    this.syncUi();
  }

  syncUi() {
    const p = this.store.project;
    const angle = p.settings.angleSnapDeg;

    this.el.projectTitle.textContent = p.name;
    this.el.btnUndo.disabled = !this.store.canUndo;
    this.el.btnRedo.disabled = !this.store.canRedo;

    this.el.btnAngleSnap.textContent = angle > 0 ? `角度 ${angle}°` : '自由角度';
    this.el.btnAngleSnap.classList.toggle('active', angle > 0);

    const dw = p.settings.defaultWall || { thicknessCm: 15.0, offsetSide: 'right' };
    const thickLabel = dw.thicknessCm > 0
      ? `牆厚 ${Number.isInteger(dw.thicknessCm) ? dw.thicknessCm : formatCm(dw.thicknessCm)}cm`
      : '牆厚 單線';
    this.el.btnWallDefault.textContent = thickLabel;
    this.el.btnWallDefault.classList.toggle('active', dw.thicknessCm > 0);

    const hasActiveNode = Boolean(this.store.activeNodeId) && this.mode === 'draw';
    this.el.btnDisconnect.classList.toggle('hidden', !hasActiveNode);

    this.el.btnToggleChecks.textContent = this.showCheckLines ? '檢核：顯示' : '檢核：隱藏';
    this.el.btnToggleChecks.classList.toggle('active', this.showCheckLines);

    const checkCount = (p.checkLines || []).length;
    this.el.checkCountBadge.textContent = String(checkCount);
    this.el.checkCountBadge.classList.toggle('hidden', checkCount === 0);

    const beams = (p.extensions && p.extensions.beams) || [];
    this.el.beamCountBadge.textContent = String(beams.length);
    this.el.beamCountBadge.classList.toggle('hidden', beams.length === 0);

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

    this.el.modeDraw.classList.toggle('active', this.mode === 'draw');
    this.el.modeCheck.classList.toggle('active', this.mode === 'check');
    this.el.modeBeam.classList.toggle('active', this.mode === 'beam');
    this.el.modePan.classList.toggle('active', this.mode === 'pan');

    if (this.mode === 'draw') {
      const connHint = this.store.activeNodeId ? '自動連接上一段' : '起筆建立新線';
      const angHint = angle > 0 ? `${angle}°吸附` : '自由角';
      this.el.modeBadge.textContent = `畫牆線 · ${connHint} · ${angHint} · cm (0.0)`;
    } else if (this.mode === 'check') {
      this.el.modeBadge.textContent = '十字/對角檢核 · 拖曳兩端點或對牆輸入實測值';
    } else if (this.mode === 'beam') {
      this.el.modeBadge.textContent = '外露梁 · 拖曳梁線走向，輸入「地板→梁底」淨高';
    } else if (this.mode === 'ceiling_zone') {
      this.el.modeBadge.textContent = '局部天花落差 · 對角拖曳拉出矩形框並填入高度';
    } else {
      this.el.modeBadge.textContent = '平移檢視 · 拖曳移動畫布 · 點物件可修改';
    }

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
      useCrossWall: Boolean(crossInfo)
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
      this.el.crossWallHint.textContent = '已扣除主牆厚，輸入左側/對側房間實測淨長即可（亮藍線不穿牆）。';
      const netApprox = Math.max(0, draft.approxLengthCm - shiftCm);
      this.el.keypadSubtitle.textContent = `角度 ${Math.round(draft.angleDeg)}° · 對側淨長手繪約 ${formatCm(netApprox)} cm`;
    } else {
      this.el.crossWallLabel.textContent = `改為從原基準線起算（點擊切回跨過 ${formatCm(wallCm)} cm）`;
      this.el.crossWallHint.textContent = '從主牆基準線直接起算（包含主牆厚度在內）。';
      this.el.keypadSubtitle.textContent = `角度 ${Math.round(draft.angleDeg)}° · 手繪約 ${formatCm(draft.approxLengthCm)} cm`;
    }
  }

  openKeypadForEditSegment(seg) {
    this.keypadCtx = { kind: 'edit-seg', segmentId: seg.id };
    this.keypadBuffer = formatCm(seg.length);
    this.keypadFreshReplace = true;
    this.resizeMode = 'shift_downstream';

    const dw = this.store.project.settings.defaultWall || { thicknessCm: 15.0, offsetSide: 'right' };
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

  openOpeningModal(segmentId, existingOp = null) {
    const seg = this.store.project.segments.find((s) => s.id === segmentId);
    if (!seg) return;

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

  saveOpeningModal() {
    if (!this.openingDraft) return;
    const seg = this.store.project.segments.find((s) => s.id === this.openingDraft.segmentId);
    if (!seg) return;

    const width = parseFloat(this.el.openingWidthInput.value);
    const rawOffset = parseFloat(this.el.openingOffsetInput.value);
    if (!Number.isFinite(width) || width < 10) {
      this.showToast('請輸入至少 10.0 cm 的開口寬度');
      return;
    }
    if (width > seg.length + 0.05) {
      this.showToast(`開口寬度不可大於此牆總長 (${formatCm(seg.length)} cm)`);
      return;
    }
    if (!Number.isFinite(rawOffset) || rawOffset < 0) {
      this.showToast('距牆角距離需大於等於 0');
      return;
    }

    let offsetFromStart = this.openingDraft.anchor === 'start'
      ? rawOffset
      : seg.length - rawOffset - width;

    if (offsetFromStart < -0.1 || offsetFromStart + width > seg.length + 0.1) {
      this.showToast(`開口超出此牆範圍（總長 ${formatCm(seg.length)} cm），請檢查距離與寬度`);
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
    const dw = this.store.project.settings.defaultWall || { thicknessCm: 15.0, offsetSide: 'right' };
    this.globalWallDraft = {
      thicknessCm: Number.isFinite(dw.thicknessCm) ? dw.thicknessCm : 15.0,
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

  // ==================== 檢核清單抽屜 ====================

  openCheckListModal() {
    const p = this.store.project;
    const list = p.checkLines || [];

    let okCount = 0;
    let warnCount = 0;
    let badCount = 0;

    const evaluated = list.map((cl) => {
      const ev = evaluateCheckLine(cl, p);
      if (ev.status === 'ok') okCount += 1;
      else if (ev.status === 'warn') warnCount += 1;
      else badCount += 1;
      return { cl, ev };
    });

    this.el.checkSummaryBar.innerHTML = `
      <span class="summary-pill">共 ${list.length} 條檢核線</span>
      <span class="summary-pill diff-ok">通過 ≤1.0cm：${okCount}</span>
      <span class="summary-pill diff-warn">偏差 1~3cm：${warnCount}</span>
      <span class="summary-pill diff-bad">異常 >3cm：${badCount}</span>
    `;

    if (evaluated.length === 0) {
      this.el.checkListContainer.innerHTML = `
        <div class="empty-state">
          尚未建立十字線或對角檢核線。<br/>
          點擊下方按鈕，在空間內從牆角拉到對角、或從牆面拉到對牆，即可新增多條檢核尺寸比對斜牆與誤差。
        </div>
      `;
    } else {
      this.el.checkListContainer.innerHTML = '';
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
              this.openCheckListModal();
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
          this.openCheckListModal();
        });
        this.el.checkListContainer.appendChild(row);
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
    if (p.segments.length === 0 && (p.checkLines || []).length === 0 && beams.length === 0 && ceilings.length === 0) {
      this.showToast('畫布尚無可匯出的線段');
      return;
    }
    syncCheckLines(p);
    syncBeams(p);
    const dxfContent = generateDxf(p);
    const fname = buildExportFilename(p.name, 'dxf');
    downloadTextFile(fname, dxfContent, 'application/dxf');
    this.showToast(`已匯出 AutoCAD 2D 圖檔：${fname}`);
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

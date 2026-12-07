// 台灣現場丈量口語數字解析器與瀏覽器語音辨識（Web Speech API）封裝
import { round1 } from './geometry.js';

const DIGIT_MAP = {
  '0': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
  '０': 0, '１': 1, '２': 2, '３': 3, '４': 4, '５': 5, '６': 6, '７': 7, '８': 8, '９': 9,
  '零': 0, '〇': 0, '洞': 0,
  '一': 1, '壹': 1, '么': 1, '幺': 1,
  '二': 2, '貳': 2, '兩': 2, '两': 2,
  '三': 3, '參': 3, '叁': 3,
  '四': 4, '肆': 4,
  '五': 5, '伍': 5,
  '六': 6, '陸': 6,
  '七': 7, '柒': 7,
  '八': 8, '捌': 8,
  '九': 9, '玖': 9
};

const UNIT_MAP = {
  '十': 10, '拾': 10,
  '百': 100, '佰': 100,
  '千': 1000, '仟': 1000
};

// 解析中文或阿拉伯數字的整數部分（支援：三百二十五、一百五、三二五、325、十五）
function parseIntegerPart(str) {
  if (!str) return null;
  if (/^\d+$/.test(str)) return parseInt(str, 10);

  // 純逐位報數（不含十百千單位，例如「三二五」「三兩洞」「一零五」）
  const hasUnit = /[十拾百佰千仟]/.test(str);
  if (!hasUnit) {
    let digits = '';
    for (const ch of str) {
      if (ch in DIGIT_MAP) digits += String(DIGIT_MAP[ch]);
      else return null;
    }
    return digits ? parseInt(digits, 10) : null;
  }

  // 含中文位值單位（支援口語省略尾單位：一百五=150、兩百八=280、一千二=1200、三百零五=305）
  let total = 0;
  let currentDigit = null;
  let lastUnit = 0;
  let sawZero = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch in DIGIT_MAP) {
      const d = DIGIT_MAP[ch];
      if (d === 0) {
        sawZero = true;
        currentDigit = null;
      } else {
        // 混合阿拉伯數字如 "3百2"
        if (currentDigit !== null) {
          currentDigit = currentDigit * 10 + d;
        } else {
          currentDigit = d;
        }
      }
    } else if (ch in UNIT_MAP) {
      const u = UNIT_MAP[ch];
      const mult = currentDigit === null ? 1 : currentDigit;
      total += mult * u;
      currentDigit = null;
      lastUnit = u;
      sawZero = false;
    } else {
      return null;
    }
  }

  if (currentDigit !== null) {
    // 若緊接在大單位（百/千）後且前面沒有「零」，口語「一百五」表示 150、「一千二」表示 1200
    if (!sawZero && lastUnit >= 100 && currentDigit < 10) {
      total += currentDigit * (lastUnit / 10);
    } else {
      total += currentDigit;
    }
  }

  return total;
}

// 解析小數部分（支援「五」-> 0.5、「二五」-> 0.25、「5」-> 0.5）
function parseDecimalPart(str) {
  if (!str) return null;
  let digits = '';
  for (const ch of str) {
    if (ch in DIGIT_MAP) digits += String(DIGIT_MAP[ch]);
    else return null;
  }
  if (!digits) return null;
  return parseFloat(`0.${digits}`);
}

// 解析不含單位的單純數值字串（整數或小數）
function parsePureNumber(raw) {
  const s = raw.replace(/[點点\.。]/g, '.');
  const parts = s.split('.');
  if (parts.length > 2) return null;

  if (parts.length === 1) {
    return parseIntegerPart(parts[0]);
  }

  const intPart = parts[0] === '' ? 0 : parseIntegerPart(parts[0]);
  const decPart = parseDecimalPart(parts[1]);
  if (intPart === null || decPart === null) return null;
  return intPart + decPart;
}

/**
 * 解析台灣現場丈量口語文字為公分數值（cm，精度 0.0）
 * 範例：
 *  - "三百二十五點五" -> 325.5
 *  - "三二五點五" / "325.5公分" -> 325.5
 *  - "兩米八" / "二公尺八" -> 280.0
 *  - "一米二五" / "1.25米" -> 125.0
 *  - "一米零五" -> 105.0
 *  - "一百五" -> 150.0
 *  - "3250毫米" / "3250mm" -> 325.0
 *  - "三百二十五點五確認" -> { value: 325.5, autoConfirm: true }
 */
export function parseSpokenCm(transcript) {
  if (!transcript || typeof transcript !== 'string') return null;

  let text = transcript.trim();
  if (!text) return null;

  // 檢查尾音是否帶有確認指令
  const confirmRe = /(確認|确认|確定|确定|套用|完成|好了|好)$/;
  const autoConfirm = confirmRe.test(text);
  text = text.replace(confirmRe, '').trim();

  // 去除常見語助詞、空白、標點
  text = text
    .replace(/[\s,，、!！?？~～]/g, '')
    .replace(/^(大概|大約|約|長度|尺寸|寬度|高度|淨距|是|為|改成|改為)/, '')
    .trim();

  if (!text) return null;

  // 1. 處理「X米Y / X公尺Y」口語格式（例：兩米八=280、一米二五=125、一米零五=105、兩米半=250）
  const meterSplit = text.match(/^(.+?)(?:公尺|米|m)(.+)?$/i);
  if (meterSplit && !/^(mm|cm)$/i.test(text)) {
    // 排除 cm / mm 被誤判（上面 regex 只會抓公尺/米/m，但需確認不是 cm/mm 結尾）
    const beforeUnit = meterSplit[1];
    const afterUnit = meterSplit[2] || '';
    const isCmOrMm = /[cCmM]$/.test(beforeUnit);

    if (!isCmOrMm) {
      // 「兩米半」特例
      if (afterUnit === '半') {
        const mVal = parsePureNumber(beforeUnit);
        if (mVal !== null) {
          return { value: round1((mVal + 0.5) * 100), autoConfirm, raw: transcript };
        }
      }

      const mVal = parsePureNumber(beforeUnit);
      if (mVal !== null) {
        if (!afterUnit) {
          return { value: round1(mVal * 100), autoConfirm, raw: transcript };
        }
        // 後面帶小數公分口語：一米二 -> 120、一米二五 -> 125、一米零五 -> 105、一米三十五 -> 135
        const afterClean = afterUnit.replace(/(公分|厘米|cm)$/i, '');
        if (/^[十拾百佰]/.test(afterClean) || /[十拾]/.test(afterClean)) {
          const extraCm = parsePureNumber(afterClean);
          if (extraCm !== null) {
            return { value: round1(mVal * 100 + extraCm), autoConfirm, raw: transcript };
          }
        } else {
          // 「兩米八」-> 2.8m = 280cm、「一米二五」-> 1.25m = 125cm、「一米零五」-> 1.05m = 105cm
          const frac = parseDecimalPart(afterClean);
          if (frac !== null) {
            return { value: round1((mVal + frac) * 100), autoConfirm, raw: transcript };
          }
        }
      }
    }
  }

  // 2. 處理毫米 / 公釐 / mm（自動除以 10 轉 cm）
  const mmMatch = text.match(/^(.+?)(?:毫米|公釐|公厘|mm)$/i);
  if (mmMatch) {
    const mmVal = parsePureNumber(mmMatch[1]);
    if (mmVal !== null) {
      return { value: round1(mmVal / 10), autoConfirm, raw: transcript };
    }
  }

  // 3. 處理公分 / 厘米 / cm 或純數值
  const cmText = text.replace(/(公分|厘米|cm)$/i, '');
  const cmVal = parsePureNumber(cmText);
  if (cmVal !== null) {
    return { value: round1(cmVal), autoConfirm, raw: transcript };
  }

  // 4. 容錯：若句子裡混了其他字，抓取最後一段阿拉伯數字（如 "這面牆 325.5"）
  const fallbackNum = text.match(/(\d+(?:\.\d+)?)/g);
  if (fallbackNum && fallbackNum.length > 0) {
    const val = parseFloat(fallbackNum[fallbackNum.length - 1]);
    if (Number.isFinite(val)) {
      return { value: round1(val), autoConfirm, raw: transcript };
    }
  }

  return null;
}

// 瀏覽器 Web Speech API 控制器（支援自動偵測相容性與離線回退提示）
export class VoiceInputController {
  constructor(callbacks) {
    this.cb = callbacks || {};
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.supported = Boolean(SpeechRec);
    this.SpeechRec = SpeechRec || null;
    this.recognition = null;
    this.listening = false;
  }

  start() {
    if (!this.supported) {
      if (this.cb.onError) {
        this.cb.onError('此瀏覽器不支援網頁一鍵語音，請改點右側「離線語音框」使用手機鍵盤麥克風');
      }
      return false;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (this.cb.onError) {
        this.cb.onError('目前處於離線狀態，請點右側「離線語音框」使用手機鍵盤本機語音');
      }
      return false;
    }

    this.stop();

    try {
      const rec = new this.SpeechRec();
      rec.lang = 'zh-TW';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 3;

      rec.onstart = () => {
        this.listening = true;
        if (this.cb.onStateChange) this.cb.onStateChange(true);
      };

      rec.onresult = (event) => {
        let interim = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const txt = res[0] ? res[0].transcript : '';
          if (res.isFinal) finalText += txt;
          else interim += txt;
        }
        if (finalText && this.cb.onResult) {
          this.cb.onResult(finalText, true);
        } else if (interim && this.cb.onResult) {
          this.cb.onResult(interim, false);
        }
      };

      rec.onerror = (event) => {
        this.listening = false;
        if (this.cb.onStateChange) this.cb.onStateChange(false);
        const code = event.error;
        if (code === 'aborted') return;
        let msg = '語音辨識失敗，可改用離線語音框或下方數字鍵盤';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          msg = '尚未允許麥克風權限，請在瀏覽器允許麥克風，或改用離線語音框';
        } else if (code === 'network') {
          msg = '網路語音連線失敗，請改點「離線語音框」使用手機本機語音';
        } else if (code === 'no-speech') {
          msg = '未偵測到語音，請再試一次';
        }
        if (this.cb.onError) this.cb.onError(msg);
      };

      rec.onend = () => {
        this.listening = false;
        this.recognition = null;
        if (this.cb.onStateChange) this.cb.onStateChange(false);
      };

      this.recognition = rec;
      rec.start();
      return true;
    } catch (err) {
      this.listening = false;
      if (this.cb.onStateChange) this.cb.onStateChange(false);
      if (this.cb.onError) {
        this.cb.onError('無法啟動語音收音，請改點離線語音框或手動輸入');
      }
      return false;
    }
  }

  stop() {
    if (this.recognition) {
      try {
        this.recognition.abort();
      } catch (_) {
        // 忽略重複中止錯誤
      }
      this.recognition = null;
    }
    if (this.listening) {
      this.listening = false;
      if (this.cb.onStateChange) this.cb.onStateChange(false);
    }
  }
}

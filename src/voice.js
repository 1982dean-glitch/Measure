// 台灣現場丈量口語數字解析器與瀏覽器語音辨識（Web Speech API）封裝
import { round1, evaluateMathExpression } from './geometry.js';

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

// 解析單一丈量數字項目（支援負號、米/公尺、毫米/mm、公分/cm 與中文口語）
function parseSingleTermCm(rawText) {
  if (!rawText) return null;
  let text = rawText.trim();
  if (!text) return null;

  let sign = 1;
  if (/^(?:負|负|-|－)/.test(text)) {
    sign = -1;
    text = text.replace(/^(?:負|负|-|－)/, '').trim();
  } else if (/^(?:正|\+|＋)/.test(text)) {
    text = text.replace(/^(?:正|\+|＋)/, '').trim();
  }
  if (!text) return null;

  // 1. 處理「X米Y / X公尺Y」口語格式（例：兩米八=280、一米二五=125、一米零五=105、兩米半=250）
  const meterSplit = text.match(/^(.+?)(?:公尺|米|m)(.+)?$/i);
  if (meterSplit && !/^(mm|cm)$/i.test(text)) {
    const beforeUnit = meterSplit[1];
    const afterUnit = meterSplit[2] || '';
    const isCmOrMm = /[cCmM]$/.test(beforeUnit);

    if (!isCmOrMm) {
      if (afterUnit === '半') {
        const mVal = parsePureNumber(beforeUnit);
        if (mVal !== null) return round1(sign * (mVal + 0.5) * 100);
      }

      const mVal = parsePureNumber(beforeUnit);
      if (mVal !== null) {
        if (!afterUnit) return round1(sign * mVal * 100);
        const afterClean = afterUnit.replace(/(公分|厘米|cm)$/i, '');
        if (/^[十拾百佰]/.test(afterClean) || /[十拾]/.test(afterClean)) {
          const extraCm = parsePureNumber(afterClean);
          if (extraCm !== null) return round1(sign * (mVal * 100 + extraCm));
        } else {
          const frac = parseDecimalPart(afterClean);
          if (frac !== null) return round1(sign * (mVal + frac) * 100);
        }
      }
    }
  }

  // 2. 處理毫米 / 公釐 / mm（自動除以 10 轉 cm）
  const mmMatch = text.match(/^(.+?)(?:毫米|公釐|公厘|mm)$/i);
  if (mmMatch) {
    const mmVal = parsePureNumber(mmMatch[1]);
    if (mmVal !== null) return round1(sign * (mmVal / 10));
  }

  // 3. 處理公分 / 厘米 / cm 或純數值
  const cmText = text.replace(/(公分|厘米|cm)$/i, '');
  const cmVal = parsePureNumber(cmText);
  if (cmVal !== null) return round1(sign * cmVal);

  return null;
}

function formatExprNumber(n) {
  return Number.isInteger(n) ? String(n) : String(round1(n));
}

/**
 * 解析台灣現場丈量口語文字為公分數值或連續四則運算式（cm，精度 0.0）
 * 支援單值與連加減乘除，例如：
 *  - "100+25+36" / "一百加二十五加三十六" -> value: 161.0, expression: "100+25+36"
 *  - "350-25-36" / "三百五減二十五減三十六" -> value: 289.0, expression: "350-25-36"
 *  - "兩米八加五十" -> value: 330.0, expression: "280+50"
 *  - "負三點五" -> value: -3.5, expression: "-3.5"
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
    .replace(/^(大概|大約|約|長度|尺寸|寬度|高度|淨距|地板|高程|是|為|改成|改為)/, '')
    .trim();

  if (!text) return null;

  // 將口語運算詞轉換為標準算術符號
  const exprNormalized = text
    .replace(/(加上|再加|加|＋)/g, '+')
    .replace(/(減去|減掉|扣掉|減|扣|－|−)/g, '-')
    .replace(/(乘以|乘上|乘|×)/g, '*')
    .replace(/(除以|除|÷)/g, '/');

  // 檢查是否包含中置運算子（排除開頭的負號）
  const hasBinaryOp = /[+\-*/]/.test(exprNormalized.slice(1));
  if (hasBinaryOp) {
    const parts = exprNormalized.split(/([+\-*/])/);
    let exprStr = '';
    let expectTerm = true;
    let pendingSign = '';
    let valid = true;

    for (const part of parts) {
      if (part === '') continue;
      if (expectTerm) {
        if ((part === '-' || part === '+') && !pendingSign) {
          pendingSign = part === '-' ? '-' : '';
          continue;
        }
        const val = parseSingleTermCm(pendingSign + part);
        if (val === null) {
          valid = false;
          break;
        }
        exprStr += formatExprNumber(val);
        pendingSign = '';
        expectTerm = false;
      } else {
        if (part === '+' || part === '-' || part === '*' || part === '/') {
          exprStr += part;
          expectTerm = true;
        } else {
          valid = false;
          break;
        }
      }
    }

    if (valid && !expectTerm) {
      const evaluated = evaluateMathExpression(exprStr);
      if (evaluated) {
        return {
          value: evaluated.value,
          expression: exprStr,
          autoConfirm,
          raw: transcript
        };
      }
    }
  }

  // 單一數值解析
  const singleVal = parseSingleTermCm(text);
  if (singleVal !== null) {
    return {
      value: singleVal,
      expression: formatExprNumber(singleVal),
      autoConfirm,
      raw: transcript
    };
  }

  // 容錯：若句子裡混了其他字，抓取最後一段阿拉伯數字（如 "這面牆 325.5"）
  const fallbackNum = text.match(/(-?\d+(?:\.\d+)?)/g);
  if (fallbackNum && fallbackNum.length > 0) {
    const val = parseFloat(fallbackNum[fallbackNum.length - 1]);
    if (Number.isFinite(val)) {
      const r = round1(val);
      return { value: r, expression: formatExprNumber(r), autoConfirm, raw: transcript };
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

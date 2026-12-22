/*
 * 刷题小助手 · 题库解析器
 * 纯 JavaScript，无依赖：把 Word(.docx) 经 mammoth 转成的 HTML 解析成题目。
 * 浏览器中暴露为 window.QuizParser；Node 中可 require 用于测试。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QuizParser = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var TYPE_LABELS = { single: '单选题', multiple: '多选题', fill: '填空题', judge: '判断题' };

  /* ------------------------------------------------------------------ *
   * 基础文本工具
   * ------------------------------------------------------------------ */

  var ENTITY_MAP = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    ensp: ' ', emsp: ' ', thinsp: ' ', hellip: '…', mdash: '—', ndash: '–',
    middot: '·', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', times: '×',
    divide: '÷', deg: '°', plusmn: '±', le: '≤', ge: '≥', ne: '≠', sup2: '²', sup3: '³'
  };

  function decodeEntities(s) {
    return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);/g, function (m, code) {
      if (code.charAt(0) === '#') {
        var n = code.charAt(1).toLowerCase() === 'x'
          ? parseInt(code.slice(2), 16)
          : parseInt(code.slice(1), 10);
        if (isFinite(n) && n > 0 && n <= 0x10ffff) {
          try { return String.fromCodePoint(n); } catch (e) { return m; }
        }
        return m;
      }
      return Object.prototype.hasOwnProperty.call(ENTITY_MAP, code) ? ENTITY_MAP[code] : m;
    });
  }

  // 全角字母数字 → 半角；全角空格/nbsp → 普通空格；去掉零宽字符（长度不变，方便和 mask 对齐）
  function normalizeChars(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xff10 && c <= 0xff19) out += String.fromCharCode(c - 0xfee0);
      else if (c >= 0xff21 && c <= 0xff3a) out += String.fromCharCode(c - 0xfee0);
      else if (c >= 0xff41 && c <= 0xff5a) out += String.fromCharCode(c - 0xfee0);
      else if (c === 0x3000 || c === 0x00a0) out += ' ';
      else if (c === 0x200b || c === 0xfeff || c === 0x200e || c === 0x200f) out += '';
      else out += s.charAt(i);
    }
    return out;
  }

  function trimPair(text, mask) {
    if (!mask || mask.length !== text.length) mask = new Array(text.length + 1).join('0');
    var lead = (text.match(/^\s+/) || [''])[0].length;
    var trail = (text.match(/\s+$/) || [''])[0].length;
    if (lead + trail >= text.length) return { text: '', mask: '' };
    return { text: text.slice(lead, text.length - trail), mask: mask.slice(lead, text.length - trail) };
  }

  function collapseSpaces(s) {
    return s.replace(/\s+/g, ' ').trim();
  }

  /* ------------------------------------------------------------------ *
   * HTML → 行（保留加粗/下划线标记，识别表格、列表编号）
   * ------------------------------------------------------------------ */

  function newBuilder(listNum) {
    return { text: '', mask: '', listNum: listNum == null ? null : listNum, nested: 0 };
  }

  function appendText(builder, text, emph) {
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === '\n') {
        if (builder.text && builder.text.charAt(builder.text.length - 1) !== '\n') {
          builder.text += '\n';
          builder.mask += '0';
        }
        continue;
      }
      if (ch === '​' || ch === '﻿') continue;
      if (/\s/.test(ch)) {
        if (builder.text.length) {
          var last = builder.text.charAt(builder.text.length - 1);
          if (last !== ' ' && last !== '\n') {
            builder.text += ' ';
            builder.mask += '0';
          }
        }
        continue;
      }
      builder.text += ch;
      builder.mask += emph ? '1' : '0';
    }
  }

  function builderToLines(builder, extra) {
    var out = [];
    var parts = builder.text.split('\n');
    var masks = builder.mask.split('\n');
    var first = true;
    for (var i = 0; i < parts.length; i++) {
      var t = trimPair(parts[i], masks[i] || '');
      if (!t.text) continue;
      out.push({
        text: t.text,
        mask: t.mask,
        listNum: first ? builder.listNum : null,
        rowId: extra && extra.rowId != null ? extra.rowId : null,
        cellIndex: extra && extra.cellIndex != null ? extra.cellIndex : null
      });
      first = false;
    }
    return out;
  }

  var BLOCK_TAGS = { p: 1, h1: 1, h2: 1, h3: 1, h4: 1, h5: 1, h6: 1, li: 1, blockquote: 1, div: 1 };
  var EMPH_TAGS = { strong: 1, b: 1, u: 1, ins: 1, mark: 1 };

  function extractLinesFromHtml(html) {
    html = String(html || '');
    var lines = [];
    var cur = null;
    var cell = null;
    var listStack = [];
    var emphDepth = 0;
    var rowCounter = 0;
    var curRowId = null;
    var cellIdx = 0;
    var tableDepth = 0;

    var re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)/g;
    var m;
    while ((m = re.exec(html))) {
      if (m[4] !== undefined) {
        var text = decodeEntities(m[4]);
        if (cell) appendText(cell, text, emphDepth > 0);
        else if (cur) appendText(cur, text, emphDepth > 0);
        continue;
      }
      var closing = m[1] === '/';
      var tag = m[2].toLowerCase();
      var attrs = m[3] || '';
      var selfClosing = /\/\s*$/.test(attrs) || tag === 'br' || tag === 'img' || tag === 'hr';

      if (tag === 'table') {
        if (!closing) { tableDepth++; curRowId = null; cellIdx = 0; }
        else { tableDepth = Math.max(0, tableDepth - 1); if (!tableDepth) { curRowId = null; cellIdx = 0; } }
        continue;
      }
      if (tag === 'tr') {
        if (!closing) {
          if (cur) { lines = lines.concat(builderToLines(cur)); cur = null; }
          if (cell) { lines = lines.concat(builderToLines(cell, { rowId: curRowId, cellIndex: cellIdx })); cell = null; }
          curRowId = ++rowCounter;
          cellIdx = 0;
        }
        continue;
      }
      if (tag === 'td' || tag === 'th') {
        if (!closing) {
          cell = newBuilder(null);
        } else if (cell) {
          lines = lines.concat(builderToLines(cell, { rowId: curRowId, cellIndex: cellIdx }));
          cell = null;
          cellIdx++;
        }
        continue;
      }
      if (tableDepth > 0) {
        // 表格里只处理 br 和强调标签
        if (tag === 'br' && cell) { cell.text += '\n'; cell.mask += '0'; }
        else if (EMPH_TAGS[tag]) emphDepth = Math.max(0, emphDepth + (closing ? -1 : 1));
        continue;
      }

      if (tag === 'br') {
        if (cur && !selfClosing) { /* ignore malformed */ }
        if (cur) { cur.text += '\n'; cur.mask += '0'; }
        continue;
      }
      if (tag === 'img' || tag === 'hr') continue;

      if (tag === 'ol' || tag === 'ul') {
        if (!closing) {
          if (tag === 'ol') {
            var sm = attrs.match(/start\s*=\s*["']?(\d+)/i);
            listStack.push({ type: 'ol', n: sm ? parseInt(sm[1], 10) : 1 });
          } else {
            listStack.push({ type: 'ul', n: 1 });
          }
        } else {
          listStack.pop();
        }
        continue;
      }

      if (EMPH_TAGS[tag]) {
        emphDepth = Math.max(0, emphDepth + (closing ? -1 : 1));
        continue;
      }

      if (BLOCK_TAGS[tag]) {
        if (!closing) {
          if (tag === 'li') {
            if (cur) { lines = lines.concat(builderToLines(cur)); cur = null; }
            var top = listStack[listStack.length - 1];
            var ln = null;
            if (top && top.type === 'ol') { ln = top.n; top.n++; }
            cur = newBuilder(ln);
          } else if (!cur) {
            cur = newBuilder(null);
          } else {
            cur.nested++;
          }
        } else {
          if (cur) {
            if (tag === 'li' || cur.nested === 0) {
              lines = lines.concat(builderToLines(cur));
              cur = null;
            } else {
              cur.nested--;
            }
          }
        }
        continue;
      }
      // 其他行内标签（a、span、sup、sub、em、i、s 等）只保留文字
    }
    if (cell) lines = lines.concat(builderToLines(cell, { rowId: curRowId, cellIndex: cellIdx }));
    if (cur) lines = lines.concat(builderToLines(cur));
    return lines;
  }

  // 规范每一行：字符宽度转换、补列表编号
  function normalizeLineObj(line) {
    var text = normalizeChars(line.text);
    var mask = line.mask && line.mask.length === line.text.length ? line.mask : new Array(line.text.length + 1).join('0');
    // 补编号会导致长度变化，先 trim mask 对应
    if (mask.length !== text.length) mask = new Array(text.length + 1).join('0');
    var t = trimPair(text, mask);
    text = t.text; mask = t.mask;
    if (line.listNum != null && text) {
      var already = /^(?:第\s*)?\d{1,4}\s*(?:题\s*)?[.．、)）:：]/.test(text) || /^[（(]\s*\d{1,4}\s*[)）]/.test(text);
      if (!already) {
        var prefix = line.listNum + '. ';
        text = prefix + text;
        mask = new Array(prefix.length + 1).join('0') + mask;
      }
    }
    return { text: text, mask: mask, rowId: line.rowId != null ? line.rowId : null, cellIndex: line.cellIndex != null ? line.cellIndex : null };
  }

  function groupItems(lines) {
    var items = [];
    var i = 0;
    while (i < lines.length) {
      var l = lines[i];
      if (l.rowId != null) {
        var cellsRaw = [];
        var j = i;
        while (j < lines.length && lines[j].rowId === l.rowId) { cellsRaw.push(lines[j]); j++; }
        // 同一个 cellIndex 里可能有多行，合并
        var byCell = {};
        var order = [];
        for (var k = 0; k < cellsRaw.length; k++) {
          var ci = cellsRaw[k].cellIndex != null ? cellsRaw[k].cellIndex : k;
          if (!byCell[ci]) { byCell[ci] = []; order.push(ci); }
          byCell[ci].push(cellsRaw[k]);
        }
        order.sort(function (a, b) { return a - b; });
        var cells = order.map(function (ci) {
          var arr = byCell[ci];
          return {
            text: arr.map(function (x) { return x.text; }).join(' '),
            mask: arr.map(function (x) { return x.mask; }).join('0'),
            lines: arr
          };
        });
        items.push({ kind: 'row', cells: cells, text: cells.map(function (c) { return c.text; }).join(' | ') });
        i = j;
      } else {
        items.push({ kind: 'line', text: l.text, mask: l.mask });
        i++;
      }
    }
    return items;
  }

  /* ------------------------------------------------------------------ *
   * 正则与识别辅助
   * ------------------------------------------------------------------ */

  var TYPE_WORDS = '单项选择题|单选题|单项选择|多项选择题|多选题|多项选择|不定项选择题|不定项选择|选择题|填空题|判断题|正误判断题|判断改错题|简答题|问答题|名词解释题?|论述题|计算题|案例分析题?';

  function mapTypeWord(word) {
    if (/^单选|^单项选择/.test(word)) return 'single';
    if (/^多选|^多项选择|^不定项/.test(word)) return 'multiple';
    if (/^填空/.test(word)) return 'fill';
    if (/^判断|^正误判断|^判断改错/.test(word)) return 'judge';
    if (/^选择/.test(word)) return null; // 含糊，按答案推断
    return 'skip';
  }

  function detectSectionType(line) {
    var s = line.trim();
    if (!s || s.length > 60) return null;
    // 去掉 "第一部分 / 一、 / （一）" 之类前缀
    var candidates = [s];
    var c1 = s.replace(/^第\s*[一二三四五六七八九十百\d]+\s*(?:部分|大题|单元|模块|篇|卷)\s*[、.．,，:：\-—]?\s*/, '');
    if (c1 !== s) candidates.push(c1);
    var c2 = s.replace(/^[（(]?\s*[一二三四五六七八九十]+\s*[)）]?\s*[、.．,，:：]\s*/, '');
    if (c2 !== s) candidates.push(c2);
    var c3 = s.replace(/^[（(]\s*[一二三四五六七八九十]+\s*[)）]\s*/, '');
    if (c3 !== s) candidates.push(c3);
    var c4 = s.replace(/^\d{1,2}\s*[、.．,，:：]\s*/, '');
    if (c4 !== s && new RegExp('^(' + TYPE_WORDS + ')').test(c4)) candidates.push(c4);
    for (var i = 0; i < candidates.length; i++) {
      var cand = candidates[i].trim();
      var m = cand.match(new RegExp('^(' + TYPE_WORDS + ')\\s*(.*)$'));
      if (!m) continue;
      var word = m[1];
      var rest = m[2] || '';
      // 后面只能是括号/计分说明，不能是一句正文
      var okRest = !rest.trim() ||
        /^[（(【\[）)]/.test(rest.trim()) ||
        /^[:：]\s*$/.test(rest.trim()) ||
        /^[:：]\s*(?:共|每|本|说明|注意|请)/.test(rest.trim()) ||
        /^(?:共|每|本大题|说明|注意|请)/.test(rest.trim());
      if (!okRest) continue;
      var type = mapTypeWord(word);
      if (word === '选择题') {
        if (/多选|多项|不定项/.test(rest)) type = 'multiple';
        else if (/单选|单项/.test(rest)) type = 'single';
        else type = null;
      }
      return { type: type, raw: word };
    }
    return null;
  }

  // 答案区里的分节标题，可能同一行还带答案，如 "一、单选题 1-5 ABCDA"
  function matchKeySectionLine(line) {
    var s = line.trim();
    if (!s || s.length > 80) return null;
    var candidates = [s];
    var c1 = s.replace(/^第\s*[一二三四五六七八九十百\d]+\s*(?:部分|大题|单元|模块|篇|卷)\s*[、.．,，:：\-—]?\s*/, '');
    if (c1 !== s) candidates.push(c1);
    var c2 = s.replace(/^[（(]?\s*[一二三四五六七八九十]+\s*[)）]?\s*[、.．,，:：]\s*/, '');
    if (c2 !== s) candidates.push(c2);
    var c3 = s.replace(/^[（(]\s*[一二三四五六七八九十]+\s*[)）]\s*/, '');
    if (c3 !== s) candidates.push(c3);
    var c4 = s.replace(/^\d{1,2}\s*[、.．,，:：]\s*/, '');
    if (c4 !== s && new RegExp('^(' + TYPE_WORDS + ')').test(c4)) candidates.push(c4);
    for (var i = 0; i < candidates.length; i++) {
      var m = candidates[i].trim().match(new RegExp('^(' + TYPE_WORDS + ')\\s*(.*)$'));
      if (!m) continue;
      var type = mapTypeWord(m[1]);
      var rest = (m[2] || '').trim();
      // 去掉题干后的计分括号，如 单选题（每题2分） 1-5 ...
      rest = rest.replace(/^[（(][^）)]*[）)]\s*/, '').trim();
      rest = rest.replace(/^[:：]\s*/, '').trim();
      if (!rest) return { type: type === 'skip' ? null : type, rest: '' };
      if (looksLikeKeyText(rest) || /^\d{1,4}\s*[-~—–至到]\s*\d{1,4}/.test(rest)) {
        return { type: type === 'skip' ? null : type, rest: rest };
      }
      if (/^(?:共|每|本|说明|注意|请)/.test(rest) && !/\d\s*[.．、:：]\s*[A-H√×]/i.test(rest)) {
        return { type: type === 'skip' ? null : type, rest: '' };
      }
    }
    return null;
  }

  function matchQuestionStart(text) {
    var m = text.match(/^第\s*(\d{1,4})\s*题\s*[.．、:：)）]?\s*(.*)$/);
    if (m) return { num: parseInt(m[1], 10), rest: m[2], restOffset: m[0].length - m[2].length };
    m = text.match(/^[（(]\s*(\d{1,4})\s*[)）]\s*(.*)$/);
    if (m) return { num: parseInt(m[1], 10), rest: m[2], restOffset: m[0].length - m[2].length };
    m = text.match(/^(\d{1,4})\s*(?:题\s*)?(?:[.．](?!\d)|[、)）])\s*(.*)$/);
    if (m) return { num: parseInt(m[1], 10), rest: m[2], restOffset: m[0].length - m[2].length };
    return null;
  }

  var ANS_TOKEN = '(?:[A-Ha-h](?:\\s*[,，、]?\\s*[A-Ha-h]){0,7}|正确|错误|√|×|✓|✗|✔|✘|对|错|[TtFf])';
  var INLINE_ANSWER_RES = [
    new RegExp('[（(【\\[]?\\s*(?:参考|正确|标准)?答案\\s*[】\\]）)]?\\s*[:：]\\s*【?\\s*(' + ANS_TOKEN + ')\\s*】?\\s*[。.]?\\s*$'),
    new RegExp('【\\s*(?:参考|正确|标准)?答案\\s*】\\s*[:：]?\\s*(' + ANS_TOKEN + ')\\s*[。.]?\\s*$'),
    new RegExp('[（(]\\s*(?:参考|正确|标准)?答案\\s*[:：]?\\s*(' + ANS_TOKEN + ')\\s*[)）]\\s*[。.]?\\s*$'),
    new RegExp('(?:故)?选\\s*[:：]?\\s*([A-Ha-h]{1,8})\\s*[。.]?\\s*$'),
    new RegExp('(?:故)?答案(?:为|是)\\s*[:：]?\\s*(' + ANS_TOKEN + ')\\s*[。.]?\\s*$')
  ];

  function extractInlineAnswerFromEnd(text, mask) {
    for (var i = 0; i < INLINE_ANSWER_RES.length; i++) {
      var m = text.match(INLINE_ANSWER_RES[i]);
      if (m) {
        var raw = m[1];
        return {
          answer: raw,
          text: text.slice(0, m.index),
          mask: (mask || '').slice(0, m.index)
        };
      }
    }
    return null;
  }

  // 匹配行首的整行答案（填空答案可以是任意文字）
  function matchAnswerLine(text) {
    var m = text.match(/^(?:【\s*(?:参考|正确|标准)?答案\s*】|(?:参考|正确|标准)?答案\s*[:：]|答\s*[:：])\s*(.*)$/);
    if (m) return { content: m[1] };
    m = text.match(/^(?:故)?答案(?:为|是)\s*[:：]?\s*(.*)$/);
    if (m) return { content: m[1] };
    m = text.match(/^故选\s*[:：]?\s*([A-Ha-h]{1,8})\s*[。.]?\s*$/);
    if (m) return { content: m[1] };
    return null;
  }

  function matchKeyHeader(text) {
    var t = text.trim();
    if (!t) return null;
    if (/^(?:参考|正确|标准|模拟|测试)?答案(?:及|与)?(?:解析|详解|解答|分析)?\s*[:：]?\s*$/.test(t)) {
      return { headerOnly: true, rest: '', keyword: /参考|正确|标准|模拟|测试|解析|详解|解答|分析/.test(t) };
    }
    if (/^(?:参考|正确|标准)?答案(?:部分|汇总|一览|表)\s*[:：]?\s*$/.test(t)) {
      return { headerOnly: true, rest: '', keyword: true };
    }
    var m = t.match(/^(?:参考|正确|标准)?答案(?:及|与)?(?:解析|详解)?\s*[:：]\s*(.+)$/);
    if (m && looksLikeKeyText(m[1])) return { headerOnly: false, rest: m[1], keyword: true };
    return null;
  }

  function looksLikeKeyText(s) {
    s = String(s || '').trim();
    if (!s) return false;
    if (/^[（(]?\s*\d{1,4}\s*[-~—–至到]\s*\d{1,4}\s*[:：.、]?\s*[A-Ha-h√×✓✗✔✘对错TF]/i.test(s)) return true;
    var pairs = s.match(/(?:^|[\s,，;；])(?:[（(]?\d{1,4}[)）.．、:：])\s*(?:[A-Ha-h]{1,8}|正确|错误|√|×|✓|✗|✔|✘|对|错|[TF])(?=[\s,，;；]|$)/g);
    if (pairs && pairs.length >= 2) return true;
    if (/^[（(]?\d{1,4}\s*[)）.．、:：]\s*(?:[A-Ha-h]{1,8}|正确|错误|√|×|✓|✗|✔|✘|对|错|[TF])\s*$/.test(s)) return true;
    return false;
  }

  // 行内 "【解析】..." / "解析：" 拆出来
  function splitInlineExplanation(text, mask, cur) {
    var m = text.match(/(?:【\s*(?:解析|详解|分析|解答|解答过程)\s*】\s*[:：]?|(?:^|\s)(?:解析|详解|分析|解答)\s*[:：]\s*)/);
    if (!m) return { text: text, mask: mask, changed: false };
    var idx = m.index;
    var before = text.slice(0, idx).replace(/\s+$/, '');
    var after = text.slice(idx + m[0].length).trim();
    if (cur && after) appendExplanation(cur, after);
    if (!cur) return { text: text, mask: mask, changed: false };
    return { text: before.trim(), mask: (mask || '').slice(0, before.length), changed: true, explainOnly: !before.trim() };
  }

  /* ------------------------------------------------------------------ *
   * 选项切分
   * ------------------------------------------------------------------ */

  function findOptionMarker(text, from, letter) {
    // 选项标记：行首/空白/标点后，A. A、 A) A） A: （A） (A)
    var re = new RegExp('(^|[\\s。；;，,、：:？?！!）)])[（(]?\\s*' + letter + '\\s*[)）.．、:：]\\s*', 'gi');
    // 从 from 前一个字符开始找，这样紧跟在 from 位置、前面分隔符已被上一次匹配消耗的标记也能命中
    re.lastIndex = Math.max(0, from - 1);
    var m;
    while ((m = re.exec(text))) {
      var start = m.index + m[1].length;
      if (start < from) {
        if (re.lastIndex <= m.index) re.lastIndex = m.index + 1;
        continue;
      }
      return { start: start, end: m.index + m[0].length };
    }
    return null;
  }

  function extractOptionLetterAt(text, idx) {
    // 行首是否为 "A. xxx" 形式的选项（用于判断题答案行的判断）
    var m = text.slice(idx).match(/^[（(]?\s*([A-Ha-h])\s*[)）.．、:：]\s*/);
    return m ? m[1].toUpperCase() : null;
  }

  // 把 text 从 from 开始按连续的选项字母切分；返回新增的选项草稿
  function parseOptionSeries(text, mask, from, expectedLetter) {
    var options = [];
    var letter = expectedLetter;
    var pos = from;
    var guard = 0;
    while (pos < text.length && letter.charCodeAt(0) <= 72 && guard++ < 12) {
      var m = findOptionMarker(text, pos, letter);
      if (!m) break;
      // 找下一个字母的标记
      var nextLetter = String.fromCharCode(letter.charCodeAt(0) + 1);
      var next = nextLetter.charCodeAt(0) <= 72 ? findOptionMarker(text, m.end, nextLetter) : null;
      var segEnd = next ? next.start : text.length;
      var t = trimPair(text.slice(m.end, segEnd), (mask || '').slice(m.end, segEnd));
      options.push({ key: letter, text: t.text, mask: t.mask });
      letter = nextLetter;
      if (!next) break;
      pos = next.start;
    }
    return options;
  }

  /* ------------------------------------------------------------------ *
   * 答案解析
   * ------------------------------------------------------------------ */

  function extractLetters(raw) {
    var s = String(raw || '').toUpperCase();
    var seen = {};
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (ch >= 'A' && ch <= 'H' && !seen[ch]) { seen[ch] = true; out.push(ch); }
    }
    out.sort();
    return out;
  }

  function isJudgeToken(raw) {
    if (raw == null) return false;
    var s = String(raw).trim().replace(/^[（(【\[]+|[）)】\]]+$/g, '').trim();
    if (!s) return false;
    if (/^[√×✓✗✔✘]$/.test(s)) return true;
    if (/^(对|错|正确|错误|是|否|T|F|TRUE|FALSE)$/i.test(s)) return true;
    return false;
  }

  function normalizeJudgeRaw(raw) {
    if (raw == null) return null;
    var s = String(raw).trim().replace(/^[（(【\[]+|[）)】\]]+$/g, '').trim();
    if (!s) return null;
    var first = s.charAt(0);
    var up = s.toUpperCase();
    if ('√✓✔对正是Y'.indexOf(first) >= 0) return 'A';
    if ('×✗✘错否N'.indexOf(first) >= 0) return 'B';
    if (first === 'T' || up === 'TRUE') return 'A';
    if (first === 'F' || up === 'FALSE') return 'B';
    if (first === 'A') return 'A';
    if (first === 'B') return 'B';
    if (first.toLowerCase() === 'x') return 'B';
    return null;
  }

  function countBlanks(stem) {
    var s = String(stem || '');
    var n = 0;
    var re = /_{2,}|＿{2,}|[（(]\s*[)）]/g;
    while (re.exec(s)) n++;
    return n;
  }

  function cleanFillRaw(raw) {
    var s = String(raw || '').trim();
    s = s.replace(/^【\s*(?:参考|正确|标准)?答案\s*】\s*[:：]?\s*/, '');
    s = s.replace(/^(?:参考|正确|标准)?答案\s*[:：]\s*/, '');
    s = s.replace(/^[（(【\[]+|[）)】\]]+$/g, '').trim();
    s = s.replace(/\s*【?\s*(?:解析|详解|解答|分析)\s*】?\s*[:：]?[\s\S]*$/, '');
    s = s.replace(/[。.]+$/, '').trim();
    return s;
  }

  function splitNumberedAnswers(s) {
    // ① ② ③
    if (/[①②③④⑤⑥⑦⑧⑨⑩]/.test(s)) {
      var circ = s.split(/[①②③④⑤⑥⑦⑧⑨⑩]\s*/).map(function (x) { return x.trim(); }).filter(Boolean);
      if (circ.length >= 2) return circ;
    }
    // 1. xx 2. xx  （数字前后有空白）
    var re = /(?:^|\s)[（(]?(\d{1,2})[)）.．、:：]\s*/g;
    var markers = [];
    var m;
    while ((m = re.exec(s))) {
      markers.push({ num: parseInt(m[1], 10), start: m.index, contentStart: m.index + m[0].length });
    }
    if (markers.length >= 2) {
      var contiguous = true;
      for (var i = 0; i < markers.length; i++) if (markers[i].num !== i + 1) { contiguous = false; break; }
      if (contiguous) {
        var parts = [];
        for (var j = 0; j < markers.length; j++) {
          var end = j + 1 < markers.length ? markers[j + 1].start : s.length;
          parts.push(s.slice(markers[j].contentStart, end).trim());
        }
        return parts;
      }
    }
    return [];
  }

  function splitFillAnswer(raw, stem) {
    var s = cleanFillRaw(raw);
    if (!s) return [];
    var blanks = Math.max(1, countBlanks(stem));
    if (blanks > 1) {
      var numbered = splitNumberedAnswers(s);
      if (numbered.length === blanks) return numbered;
      var bySemi = s.split(/[;；]+/).map(function (x) { return x.trim(); }).filter(Boolean);
      if (bySemi.length === blanks) return bySemi;
      var byDun = s.split(/[、，,]+/).map(function (x) { return x.trim(); }).filter(Boolean);
      if (byDun.length === blanks) return byDun;
      var byBar = s.split(/\s*[|｜]\s*/).map(function (x) { return x.trim(); }).filter(Boolean);
      if (byBar.length === blanks) return byBar;
      var bySpace = s.split(/\s+/).filter(Boolean);
      if (bySpace.length === blanks) return bySpace;
    }
    return [s];
  }

  function normalizeFill(s) {
    var t = String(s == null ? '' : s);
    try { t = t.normalize('NFKC'); } catch (e) { /* ignore */ }
    return t.toLowerCase()
      .replace(/[\s　]+/g, '')
      .replace(/^[\"'“”‘’]+|[\"'“”‘’]+$/g, '')
      .replace(/[。.，,；;]+$/g, '');
  }

  function fillAlternatives(answerPart) {
    var raw = String(answerPart == null ? '' : answerPart).trim();
    if (!raw) return [];
    var parts = raw.split(/\s*(?:[|｜]|或|\/)\s*/).map(function (x) { return x.trim(); }).filter(Boolean);
    if (!parts.length) parts = [raw];
    // 单个空时也把分号当作可选答案
    if (parts.length === 1 && /[;；]/.test(raw)) {
      var extra = raw.split(/[;；]+/).map(function (x) { return x.trim(); }).filter(Boolean);
      if (extra.length > 1) parts = extra;
    }
    var out = [];
    var seen = {};
    for (var i = 0; i < parts.length; i++) {
      var n = normalizeFill(parts[i]);
      if (n && !seen[n]) { seen[n] = true; out.push(n); }
    }
    return out;
  }

  // 检查填空题作答；inputs 为数组
  function checkFill(question, inputs) {
    var answers = question && question.answer ? question.answer : [];
    inputs = inputs || [];
    var perBlank = [];
    var allOk = answers.length > 0 && inputs.length >= answers.length;
    for (var i = 0; i < answers.length; i++) {
      var userN = normalizeFill(inputs[i] == null ? '' : inputs[i]);
      var alts = fillAlternatives(answers[i]);
      var ok = !!userN && alts.indexOf(userN) >= 0;
      perBlank.push(ok);
      if (!ok) allOk = false;
    }
    return { correct: allOk, perBlank: perBlank };
  }

  /* ------------------------------------------------------------------ *
   * 题干预处理（括号里的答案、空）
   * ------------------------------------------------------------------ */

  function extractBracketAnswer(q) {
    var stem = q.stem || '';
    var re = /[（(]\s*([^（）()]{1,12}?)\s*[)）]/g;
    var m;
    var best = null;
    var maxKey = q.options.length ? q.options[q.options.length - 1].key : 'H';
    while ((m = re.exec(stem))) {
      var inner = m[1].trim();
      if (!inner) continue;
      var after = stem.slice(m.index + m[0].length);
      var nearEnd = /^[\s。.？?！!；;，,]*$/.test(after);
      var hasSpace = /\s/.test(m[1]);
      var raw = null;
      if (/^[A-Ha-h](?:[\s,，、]*[A-Ha-h]){0,7}$/.test(inner)) {
        if (q.options.length >= 2) {
          var letters = extractLetters(inner);
          var allValid = letters.length > 0 && letters.every(function (ch) { return ch <= maxKey; });
          if (allValid && (hasSpace || nearEnd || letters.length >= 2)) raw = letters.join('');
        }
      } else if (q.options.length === 0 && /^(?:√|×|✓|✗|✔|✘|对|错|正确|错误|T|F)$/i.test(inner)) {
        raw = inner;
      }
      if (raw) {
        if (nearEnd || !best) best = { index: m.index, length: m[0].length, raw: raw, full: m[0] };
        if (nearEnd) break;
      }
    }
    if (best) {
      var blank = best.full.charAt(0) === '（' ? '（　）' : '( )';
      q.stem = stem.slice(0, best.index) + blank + stem.slice(best.index + best.length);
      q.stem = q.stem.replace(/\s+/g, ' ').trim();
      return best.raw;
    }
    return null;
  }

  function computeEmphasisAnswer(q) {
    if (!q.options || q.options.length < 2) return null;
    var markedKeys = [];
    for (var i = 0; i < q.options.length; i++) {
      var o = q.options[i];
      var text = o.text || '';
      var mask = o.mask || '';
      var total = 0, emph = 0;
      for (var j = 0; j < text.length; j++) {
        if (/\s/.test(text.charAt(j))) continue;
        total++;
        if (mask.charAt(j) === '1') emph++;
      }
      if (total > 0 && emph === total) markedKeys.push(o.key);
    }
    if (markedKeys.length >= 1 && markedKeys.length < q.options.length) return markedKeys.join('');
    return null;
  }

  function extractAnswerFromExplanation(text) {
    var s = String(text || '');
    var m = s.match(/(?:故选|故答案(?:为|是)?|答案(?:为|是)|正确答案(?:为|是)?|应选)\s*[:：]?\s*([A-H]{1,8})(?![A-Za-z一-鿿])/);
    if (m) return m[1];
    m = s.match(/(?:故选|故答案(?:为|是)?|答案(?:为|是)|正确答案(?:为|是)?|应选)\s*[:：]?\s*(正确|错误|√|×|对|错|T|F)(?![一-鿿A-Za-z])/);
    if (m) return m[1];
    // "所以错误" / "因此该说法正确" 之类
    m = s.match(/(?:所以|因此|故|可见|综上)[^。；;！!？?]{0,12}?(不正确|不对|正确|错误|对的|错的)(?![一-鿿])/);
    if (m) {
      var w = m[1];
      if (w === '不正确' || w === '不对' || w === '错误' || w === '错的') return '错误';
      return '正确';
    }
    return null;
  }

  // 题干里夹带的题型标记，如 "（多选题）" / "【判断题】"
  function extractTypeMarkerFromStem(q) {
    var re = /[（(【\[]\s*(单选|多选|多项选择|单项选择|不定项选择|不定项|填空|判断)\s*题?\s*[)）】\]]/;
    var m = (q.stem || '').match(re);
    if (!m) return;
    if (!q.explicitType) q.explicitType = mapMarkerWord(m[1]);
    q.stem = q.stem.replace(re, ' ').replace(/\s+/g, ' ').trim();
  }

  /* ------------------------------------------------------------------ *
   * 答案区（末尾答案表）解析
   * ------------------------------------------------------------------ */

  var JUDGE_WORD_RE = /^(正确|错误|TRUE|FALSE|对|错|T|F)(?![A-Za-z])/i;

  function extractAnswerTokens(str, max) {
    var toks = [];
    var i = 0;
    var lastConsumed = 0;
    while (i < str.length && toks.length < max) {
      var ch = str.charAt(i);
      if (/[A-Ha-h]/.test(ch)) {
        // 字母后面紧跟小写字母/中文，多半是单词或填空文本，不算选项答案
        var nextCh = str.charAt(i + 1);
        if (/[a-z一-鿿]/.test(nextCh) && !/[A-H]/.test(ch)) {
          // 小写字母后接普通文本，跳过
          break;
        }
        toks.push(ch.toUpperCase());
        i++;
        lastConsumed = i;
        continue;
      }
      if (/[√×✓✗✔✘]/.test(ch)) { toks.push(ch); i++; lastConsumed = i; continue; }
      var rest = str.slice(i);
      var wm = rest.match(JUDGE_WORD_RE);
      if (wm) {
        var w = wm[1];
        // 单独的 A-H 已经在上面的分支处理；T/F/正确/错误/对/错 在这里
        toks.push(w);
        i += w.length;
        lastConsumed = i;
        continue;
      }
      if (/[\s,，、;；|]/.test(ch)) { i++; continue; }
      break;
    }
    return { tokens: toks, consumed: lastConsumed };
  }

  function cleanCellAnswer(raw) {
    var s = String(raw || '').trim();
    s = s.replace(/^(?:参考|正确|标准)?答案\s*[:：]\s*/, '');
    s = s.replace(/\s*【?\s*(?:解析|详解|解答|分析)\s*】?\s*[:：]?[\s\S]*$/, '');
    s = s.replace(/[。.]+$/, '').trim();
    return s;
  }

  function extractKeyExplanation(str) {
    var m = String(str || '').match(/^[\s。.]*(?:【\s*(?:解析|详解|分析|解答|解答过程)\s*】\s*[:：]?|(?:解析|详解|分析|解答)\s*[:：]\s*)([\s\S]+)$/);
    return m ? m[1].trim() : '';
  }

  function parseKeyChunk(text) {
    var entries = [];
    var s = String(text || '').trim();
    if (!s) return entries;
    var i = 0;
    var foundCompact = false;
    while (i < s.length) {
      var prev = i === 0 ? '' : s.charAt(i - 1);
      var boundary = i === 0 || /[\s,，;；、|：:]/.test(prev);
      if (!boundary) { i++; continue; }
      var sub = s.slice(i);
      // 区间：1-5 ABCDA
      var m = sub.match(/^[（(]?\s*(\d{1,4})\s*[-~—–至到]\s*(\d{1,4})\s*[:：.、]?\s*/);
      if (m) {
        var a = parseInt(m[1], 10), b = parseInt(m[2], 10);
        if (b >= a && b - a < 200) {
          var tk = extractAnswerTokens(sub.slice(m[0].length), b - a + 1);
          if (tk.tokens.length === b - a + 1) {
            for (var k = 0; k < tk.tokens.length; k++) entries.push({ num: a + k, raw: tk.tokens[k] });
            i += m[0].length + tk.consumed;
            foundCompact = true;
            continue;
          }
        }
      }
      // 编号 + 答案：1.A / 1、A / (1)A
      m = sub.match(/^[（(]?\s*(\d{1,4})\s*[)）.．、:：]\s*/);
      if (m) {
        var num = parseInt(m[1], 10);
        var after = sub.slice(m[0].length);
        // 跳过 "【答案】" / "答案：" 之类前缀（答案及解析格式）
        var prefixLen = 0;
        var pm = after.match(/^(?:【\s*(?:参考|正确|标准)?答案\s*】\s*[:：]?|(?:参考|正确|标准)?答案\s*[:：])\s*/);
        if (pm) { prefixLen = pm[0].length; after = after.slice(prefixLen); }
        var am = after.match(/^([A-Ha-h](?:[\s,，、]*[A-Ha-h])*)/);
        var used = false;
        if (am) {
          var restAfter = after.charAt(am[0].length);
          var okTail = am[0].length > 0 && (restAfter === '' || /[\s,，;；、|)）\]】\[【。.]/.test(restAfter));
          if (okTail) {
            var letters = am[0].toUpperCase().replace(/[^A-H]/g, '');
            if (letters) {
              var entry = { num: num, raw: letters };
              var expl = extractKeyExplanation(after.slice(am[0].length));
              if (expl) entry.explanation = expl;
              entries.push(entry);
              i += m[0].length + prefixLen + am[0].length;
              if (expl) i = s.length;
              foundCompact = true;
              used = true;
            }
          }
        }
        if (!used) {
          var tokenMatch = after.match(JUDGE_WORD_RE) || after.match(/^[√×✓✗✔✘]/);
          if (tokenMatch) {
            var tail = after.charAt(tokenMatch[0].length);
            if (tail === '' || /[\s,，;；、|)）\]】\[【。.]/.test(tail)) {
              var entryJ = { num: num, raw: tokenMatch[0] };
              var explJ = extractKeyExplanation(after.slice(tokenMatch[0].length));
              if (explJ) entryJ.explanation = explJ;
              entries.push(entryJ);
              i += m[0].length + prefixLen + tokenMatch[0].length;
              if (explJ) i = s.length;
              foundCompact = true;
              used = true;
            }
          }
        }
        if (!used) { i++; continue; }
        continue;
      }
      i++;
    }
    if (entries.length) return entries;

    // 填空答案区：一行一个 "1. 北京"，或 "1.北京 2.上海"
    var chunks = s.split(/\s+(?=[（(]?\d{1,4}\s*[)）.．、:：]\s*\S)/);
    if (chunks.length > 1) {
      var all = [];
      for (var ci = 0; ci < chunks.length; ci++) {
        var fm = chunks[ci].match(/^[（(]?\s*(\d{1,4})\s*[)）.．、:：]\s*(.+)$/);
        if (fm) all.push({ num: parseInt(fm[1], 10), raw: cleanFillRaw(fm[2]) });
      }
      if (all.length) return all;
    }
    var single = s.match(/^[（(]?\s*(\d{1,4})\s*[)）.．、:：]\s*(.+)$/);
    if (single) {
      var rawFill = cleanFillRaw(single[2]);
      if (rawFill) return [{ num: parseInt(single[1], 10), raw: rawFill }];
    }
    return entries;
  }

  /* ------------------------------------------------------------------ *
   * 主解析流程
   * ------------------------------------------------------------------ */

  function appendStem(q, text, mask) {
    var t = trimPair(text || '', mask);
    if (!t.text) return;
    if (!q.stem) { q.stem = t.text; q.stemMask = t.mask; return; }
    var needSpace = /[A-Za-z0-9]$/.test(q.stem) && /^[A-Za-z0-9]/.test(t.text);
    q.stem += (needSpace ? ' ' : '') + t.text;
    q.stemMask += (needSpace ? '0' : '') + t.mask;
  }

  function appendOptionText(q, text, mask) {
    if (!q.options.length) return;
    var o = q.options[q.options.length - 1];
    var t = trimPair(text || '', mask);
    if (!t.text) return;
    if (!o.text) { o.text = t.text; o.mask = t.mask; return; }
    var needSpace = /[A-Za-z0-9]$/.test(o.text) && /^[A-Za-z0-9]/.test(t.text);
    o.text += (needSpace ? ' ' : '') + t.text;
    o.mask += (needSpace ? '0' : '') + t.mask;
  }

  function appendExplanation(q, text) {
    var t = collapseSpaces(String(text || ''));
    if (!t) return;
    if (!q.explanation) { q.explanation = t; return; }
    var needSpace = /[A-Za-z0-9]$/.test(q.explanation) && /^[A-Za-z0-9]/.test(t);
    q.explanation += (needSpace ? ' ' : '') + t;
  }

  function cleanAnswerRaw(raw) {
    var s = String(raw == null ? '' : raw).trim();
    s = s.replace(/^[\s:：]+/, '');
    s = s.replace(/^[（(【\[]+|[）)】\]]+$/g, '').trim();
    s = s.replace(/[。.]+$/, '').trim();
    return s;
  }

  var TYPE_MARKER_RE = /^[（(【\[]\s*(单选|多选|多项选择|单项选择|不定项选择|不定项|填空|判断)\s*题?\s*[)）】\]]\s*[:：]?\s*/;

  function mapMarkerWord(w) {
    if (w === '单选' || w === '单项选择') return 'single';
    if (w === '多选' || w === '多项选择' || w === '不定项选择' || w === '不定项') return 'multiple';
    if (w === '填空') return 'fill';
    if (w === '判断') return 'judge';
    return null;
  }

  function parseItems(items) {
    var questions = [];
    var rawQuestions = [];
    var keyEntries = [];
    var section = 0;
    var sectionType = null; // null=未知(按答案推断), 'skip'=跳过
    var cur = null;
    var target = 'stem'; // 'stem' | 'option' | 'explanation'
    var keyMode = false;
    var keySectionType = null;
    var pendingNumberRow = null;
    var pendingAnswerHeader = false;

    function newQuestion(num, rest, restMask) {
      var q = {
        num: num,
        section: section,
        sectionType: sectionType,
        explicitType: null,
        stem: '', stemMask: '',
        options: [],
        explicitRaw: null,
        keyRaw: null,
        keyExplanation: null,
        bracketRaw: null,
        emphasisRaw: null,
        explanation: '',
        warnings: []
      };
      rawQuestions.push(q);
      return q;
    }

    function finalizeCur() {
      pendingAnswerHeader = false;
      if (!cur) return;
      var q = cur;
      cur = null;
      target = 'stem';
      // 去掉开头/结尾空白
      var st = trimPair(q.stem || '', q.stemMask || '');
      q.stem = st.text; q.stemMask = st.mask;
      for (var i = 0; i < q.options.length; i++) {
        var t = trimPair(q.options[i].text, q.options[i].mask);
        q.options[i].text = t.text; q.options[i].mask = t.mask;
      }
      if (!q.stem && !q.options.length) {
        // 空题，丢掉
        rawQuestions.pop();
        return;
      }
      if (q.sectionType === 'skip' && !q.explicitType) {
        rawQuestions.pop();
        return;
      }
      // 题干里的题型标记（如 "（多选题）"）
      extractTypeMarkerFromStem(q);
      // 括号里的答案
      var br = extractBracketAnswer(q);
      if (br != null) q.bracketRaw = br;
      // 加粗/下划线标出的答案（弱证据）
      if (q.emphasisRaw == null) q.emphasisRaw = computeEmphasisAnswer(q);
      // 解析里可能有“故选 A”
      if (q.explicitRaw == null && q.explanation) {
        var fromExp = extractAnswerFromExplanation(q.explanation);
        if (fromExp) q.explicitRaw = fromExp;
      }
      questions.push(q);
    }

    function setExplicit(raw) {
      if (!cur) return false;
      var c = cleanAnswerRaw(raw);
      if (!c) return false;
      if (cur.explicitRaw == null) cur.explicitRaw = c;
      return true;
    }

    function consumeQuestionLine(text, mask, first) {
      // 1) 行内解析已在上层拆走；这里处理行内答案、题型标记、选项
      var res = extractInlineAnswerFromEnd(text, mask);
      if (res) {
        if (res.text.trim()) {
          if (!cur.explicitRaw) setExplicit(res.answer);
          text = res.text;
          mask = res.mask;
        } else {
          if (!cur.explicitRaw) setExplicit(res.answer);
          target = 'explanation';
          return;
        }
      }
      if (first) {
        var tm = text.match(TYPE_MARKER_RE);
        if (tm) {
          cur.explicitType = mapMarkerWord(tm[1]);
          text = text.slice(tm[0].length);
          mask = (mask || '').slice(tm[0].length);
        }
      }
      if (!text.trim()) return;

      // 2) 尝试找选项标记
      var expected = String.fromCharCode(65 + cur.options.length);
      if (cur.options.length < 8) {
        var marker = findOptionMarker(text, 0, expected);
        if (marker) {
          var accept = true;
          if (cur.options.length === 0) {
            // 第一个选项标记在句中时，要求后面还能找到 B 标记，避免把题干里的 "A、B 两地" 当选项
            var atStart = text.slice(0, marker.start).trim() === '';
            var nextM = findOptionMarker(text, marker.end, 'B');
            if (!atStart && !nextM) accept = false;
          }
          if (accept) {
            var prefixText = text.slice(0, marker.start);
            var prefixMask = (mask || '').slice(0, marker.start);
            if (target === 'option' && cur.options.length) appendOptionText(cur, prefixText, prefixMask);
            else appendStem(cur, prefixText, prefixMask);
            var newOpts = parseOptionSeries(text, mask, marker.start, expected);
            for (var i = 0; i < newOpts.length; i++) cur.options.push(newOpts[i]);
            if (newOpts.length) target = 'option';
            return;
          }
        }
      }
      // 3) 普通续行
      if (target === 'option' && cur.options.length) appendOptionText(cur, text, mask);
      else if (target === 'explanation') appendExplanation(cur, text);
      else appendStem(cur, text, mask);
    }

    function processLineItem(item) {
      var text = item.text;
      var mask = item.mask;
      if (!text) return;

      if (pendingAnswerHeader) {
        pendingAnswerHeader = false;
        var isSpecial = matchQuestionStart(text) || detectSectionType(text) || matchAnswerLine(text) || matchKeyHeader(text);
        var optAtStart = /^[（(]?\s*[A-Ha-h]\s*[)）.．、:：]\s*\S/.test(text);
        if (cur && !isSpecial && !optAtStart) {
          setExplicit(text);
          target = 'explanation';
          return;
        }
      }

      // 行内解析拆分
      var expSplit = splitInlineExplanation(text, mask, cur);
      if (expSplit.changed) {
        target = 'explanation';
        if (expSplit.explainOnly) return;
        text = expSplit.text;
        mask = expSplit.mask;
      }

      // 答案区标题
      var kh = matchKeyHeader(text);
      if (kh) {
        if (!kh.headerOnly) {
          finalizeCur();
          keyMode = true;
          keySectionType = null;
          pendingNumberRow = null;
          handleKeyText(kh.rest);
          return;
        }
        if (looksLikeKeyAhead(items, currentItemIndex + 1, kh.keyword && !cur)) {
          finalizeCur();
          keyMode = true;
          keySectionType = null;
          pendingNumberRow = null;
          return;
        }
        if (cur) { pendingAnswerHeader = true; return; }
        return;
      }

      // 分节标题
      var sec = detectSectionType(text);
      if (sec) {
        finalizeCur();
        section++;
        sectionType = sec.type === 'skip' ? 'skip' : sec.type; // null 表示按答案推断
        return;
      }

      // 整行答案
      var al = matchAnswerLine(text);
      if (al) {
        if (cur) {
          var content = al.content;
          if (content && content.trim()) {
            setExplicit(content);
            target = 'explanation';
          } else {
            pendingAnswerHeader = true;
          }
        }
        return;
      }

      // 新题目
      var qs = matchQuestionStart(text);
      if (qs) {
        finalizeCur();
        var rest = qs.rest || '';
        var restMask = (mask || '').slice(qs.restOffset);
        cur = newQuestion(qs.num, rest, restMask);
        target = 'stem';
        consumeQuestionLine(rest, restMask, true);
        return;
      }

      // 普通续行
      if (cur) consumeQuestionLine(text, mask, false);
    }

    // 供 lookahead 使用的索引
    var currentItemIndex = 0;
    var itemsRef = items;

    function looksLikeKeyAhead(list, start, noCurStrong) {
      var checked = 0;
      for (var idx = start; idx < list.length && checked < 5; idx++) {
        var it = list[idx];
        if (it.kind === 'row') {
          var cells = it.cells.map(function (c) { return c.text.trim(); });
          if (!cells.length) continue;
          if (/^(题号|序号|题\s*号)$/.test(cells[0])) return true;
          if (/^\d{1,4}$/.test(cells[0]) && cells.length >= 2) return true;
          if (/^(参考)?(正确)?答案/.test(cells[0])) return true;
          // 行内文字也检查一下
          var joined = cells.join(' ');
          if (looksLikeKeyText(joined)) return true;
          return noCurStrong && looksLikeNumberedText(joined);
        }
        var t = it.text;
        var ks = matchKeySectionLine(t);
        if (ks) {
          if (ks.rest) return true;
          continue;
        }
        if (detectSectionType(t)) continue;
        if (matchKeyHeader(t)) continue;
        if (looksLikeKeyText(t)) return true;
        if (looksLikeNumberedText(t)) {
          var next = findNextNonSectionLine(list, idx + 1);
          if (next && looksLikeNumberedText(next)) return true;
          if (noCurStrong) return true;
        }
        return false;
      }
      return false;
    }

    function looksLikeNumberedText(t) {
      return /^[（(]?\s*\d{1,4}\s*[)）.．、:：]\s*\S/.test(String(t || '').trim());
    }

    function findNextNonSectionLine(list, start) {
      for (var idx = start; idx < list.length && idx < start + 5; idx++) {
        var it = list[idx];
        if (it.kind === 'row') return it.cells.map(function (c) { return c.text; }).join(' ');
        if (!detectSectionType(it.text) && !matchKeyHeader(it.text)) return it.text;
      }
      return null;
    }

    function handleKeyText(text) {
      var entries = parseKeyChunk(text);
      for (var i = 0; i < entries.length; i++) {
        entries[i].sectionType = keySectionType;
        keyEntries.push(entries[i]);
      }
    }

    function handleKeyRow(item) {
      var cells = item.cells.map(function (c) { return c.text.trim(); });
      if (!cells.length) return;
      if (/^(题号|序号|题\s*号)$/.test(cells[0])) {
        pendingNumberRow = cells.slice(1).map(function (x) { return x.replace(/[^\d]/g, ''); }).filter(Boolean);
        return;
      }
      if (pendingNumberRow && /^(参考|正确)?答案/.test(cells[0])) {
        for (var j = 0; j < pendingNumberRow.length; j++) {
          var rawCell = cells[j + 1];
          if (rawCell == null) continue;
          var cleaned = cleanCellAnswer(rawCell);
          if (cleaned) keyEntries.push({ num: parseInt(pendingNumberRow[j], 10), raw: cleaned, sectionType: keySectionType });
        }
        pendingNumberRow = null;
        return;
      }
      pendingNumberRow = null;
      // 交替的 [题号, 答案, 题号, 答案]
      var alternating = cells.length >= 2 && cells.length % 2 === 0;
      if (alternating) {
        for (var k = 0; k < cells.length; k += 2) {
          if (!/^\d{1,4}$/.test(cells[k])) { alternating = false; break; }
          if (/^\d{1,4}$/.test(cells[k + 1]) && cells.length === 2) { /* 两列允许数字答案 */ }
        }
      }
      if (alternating) {
        for (var a = 0; a < cells.length; a += 2) {
          var r = cleanCellAnswer(cells[a + 1]);
          if (r) keyEntries.push({ num: parseInt(cells[a], 10), raw: r, sectionType: keySectionType });
        }
        return;
      }
      if (cells.length === 2 && /^\d{1,4}$/.test(cells[0])) {
        var rr = cleanCellAnswer(cells[1]);
        if (rr) keyEntries.push({ num: parseInt(cells[0], 10), raw: rr, sectionType: keySectionType });
        return;
      }
      // 其他：每格当文本解析
      for (var c = 0; c < cells.length; c++) {
        if (detectSectionType(cells[c])) {
          var st = detectSectionType(cells[c]);
          keySectionType = st.type === 'skip' ? null : st.type;
          continue;
        }
        handleKeyText(cells[c]);
      }
    }

    for (var i = 0; i < items.length; i++) {
      currentItemIndex = i;
      var item = items[i];
      if (item.kind === 'row') {
        if (keyMode) { handleKeyRow(item); continue; }
        // 普通模式：按单元格顺序当作多行
        var cellLines = [];
        for (var c = 0; c < item.cells.length; c++) {
          var cell = item.cells[c];
          for (var li = 0; li < cell.lines.length; li++) cellLines.push(cell.lines[li]);
        }
        for (var cl = 0; cl < cellLines.length; cl++) processLineItem({ kind: 'line', text: cellLines[cl].text, mask: cellLines[cl].mask });
        continue;
      }
      if (keyMode) {
        var kt = item.text;
        if (!kt) continue;
        var ksLine = matchKeySectionLine(kt);
        if (ksLine) {
          keySectionType = ksLine.type;
          if (ksLine.rest) { pendingNumberRow = null; handleKeyText(ksLine.rest); }
          continue;
        }
        var ksec = detectSectionType(kt);
        if (ksec) { keySectionType = ksec.type === 'skip' ? null : ksec.type; continue; }
        var keyExpl = extractKeyExplanation(kt);
        if (keyExpl && keyEntries.length && /^(?:【\s*(?:解析|详解|分析|解答)\s*】|(?:解析|详解|分析|解答)\s*[:：])/.test(kt)) {
          var lastKey = keyEntries[keyEntries.length - 1];
          lastKey.explanation = ((lastKey.explanation || '') + ' ' + keyExpl).trim();
          continue;
        }
        if (pendingNumberRow) pendingNumberRow = null;
        handleKeyText(kt);
        continue;
      }
      processLineItem(item);
    }
    finalizeCur();

    applyKeyEntries(questions, keyEntries);
    return buildQuestions(questions);
  }

  function findKeyForQuestion(q, entries, ptr) {
    // 顺序匹配：当前指针对得上就用；否则向后找相同题号
    if (ptr.index >= entries.length) return null;
    var e = entries[ptr.index];
    var qNum = q.num;
    if (qNum != null && e.num === qNum) return { entry: e, ptr: ptr.index + 1 };
    if (qNum != null) {
      for (var j = ptr.index + 1; j < entries.length; j++) {
        if (entries[j].num === qNum) return { entry: entries[j], ptr: j + 1 };
      }
    }
    return null;
  }

  function applyKeyEntries(questions, entries) {
    if (!entries.length || !questions.length) return;
    var needs = questions.filter(function (q) { return q.explicitRaw == null; });
    if (!needs.length) return;

    // 1) 全局题号唯一时，按题号直接映射
    var qNums = {};
    var qUnique = questions.every(function (q) {
      if (q.num == null) return false;
      if (qNums[q.num]) return false;
      qNums[q.num] = true;
      return true;
    });
    var kNums = {};
    var kUnique = entries.every(function (e) {
      if (e.num == null || kNums[e.num]) return false;
      kNums[e.num] = true;
      return true;
    });
    if (qUnique && kUnique) {
      var byNum = {};
      entries.forEach(function (e) { byNum[e.num] = e; });
      needs.forEach(function (q) {
        if (byNum[q.num]) {
          q.keyRaw = byNum[q.num].raw;
          if (byNum[q.num].explanation) q.keyExplanation = byNum[q.num].explanation;
        }
      });
      return;
    }

    // 2) 顺序匹配（支持每个大题题号重新从 1 开始）
    var ptr = { index: 0 };
    var remainingNeeds = needs.length;
    for (var i = 0; i < needs.length; i++) {
      var q = needs[i];
      var found = findKeyForQuestion(q, entries, ptr);
      if (found) {
        q.keyRaw = found.entry.raw;
        if (found.entry.explanation) q.keyExplanation = found.entry.explanation;
        ptr.index = found.ptr;
      } else if (entries.length - ptr.index === remainingNeeds) {
        // 剩余数量刚好相等，直接顺延
        q.keyRaw = entries[ptr.index].raw;
        if (entries[ptr.index].explanation) q.keyExplanation = entries[ptr.index].explanation;
        ptr.index++;
      }
      remainingNeeds--;
    }
  }

  function buildQuestions(rawQuestions) {
    var out = [];
    for (var i = 0; i < rawQuestions.length; i++) {
      var q = rawQuestions[i];
      var raw = null;
      var source = null;
      if (q.explicitRaw != null) { raw = q.explicitRaw; source = 'explicit'; }
      else if (q.keyRaw != null) { raw = q.keyRaw; source = 'key'; }
      else if (q.bracketRaw != null) { raw = q.bracketRaw; source = 'bracket'; }
      else if (q.emphasisRaw != null) { raw = q.emphasisRaw; source = 'emphasis'; }

      var hint = q.explicitType || (q.sectionType && q.sectionType !== 'skip' ? q.sectionType : null);
      var hasOpts = q.options.length >= 2;
      var type;
      var warnings = [];

      if (hint === 'judge') {
        type = 'judge';
      } else if (hasOpts) {
        if (hint === 'single' || hint === 'multiple') {
          type = hint;
          if (type === 'single' && raw && extractLetters(raw).length > 1) type = 'multiple';
        } else {
          var ls = raw ? extractLetters(raw) : [];
          type = ls.length > 1 ? 'multiple' : 'single';
        }
      } else {
        if (hint === 'fill') type = 'fill';
        else if (hint === 'single' || hint === 'multiple') {
          type = (raw != null && isJudgeToken(raw) && countBlanks(q.stem) === 0) ? 'judge' : 'fill';
          if (type === 'fill') warnings.push('未识别到选项，已按填空题处理');
        } else {
          type = (raw != null && isJudgeToken(raw) && countBlanks(q.stem) === 0) ? 'judge' : 'fill';
        }
      }

      var options = [];
      var answer = [];
      if (type === 'judge') {
        if (q.options.length >= 2) {
          options = q.options.map(function (o) { return { key: o.key, text: o.text }; });
        } else {
          options = [{ key: 'A', text: '正确' }, { key: 'B', text: '错误' }];
        }
        var jl = normalizeJudgeRaw(raw);
        if (jl) answer = [jl];
        else if (raw == null) warnings.push('未识别到答案');
        else warnings.push('答案「' + raw + '」无法识别为正确/错误');
      } else if (type === 'single' || type === 'multiple') {
        options = q.options.map(function (o) { return { key: o.key, text: o.text }; });
        if (options.length < 2) warnings.push('未识别到选项');
        var validKeys = {};
        options.forEach(function (o) { validKeys[o.key] = true; });
        var letters = raw ? extractLetters(raw) : [];
        if (raw != null && letters.length) {
          var filtered = letters.filter(function (ch) { return validKeys[ch]; });
          if (filtered.length !== letters.length) warnings.push('答案包含不存在的选项「' + letters.join('') + '」');
          letters = filtered;
        }
        if (letters.length > 1 && type === 'single') type = 'multiple';
        if (letters.length) answer = letters;
        else if (raw == null) warnings.push('未识别到答案');
        else warnings.push('答案「' + raw + '」无法识别');
      } else {
        type = 'fill';
        if (raw != null) answer = splitFillAnswer(raw, q.stem);
        if (!answer.length) warnings.push('未识别到答案');
      }

      if (!q.stem && options.length) warnings.push('未识别到题干');

      out.push({
        id: null,
        num: q.num,
        type: type,
        stem: q.stem,
        options: options,
        answer: answer,
        answerRaw: raw == null ? '' : String(raw),
        explanation: q.explanation || q.keyExplanation || '',
        warnings: warnings
      });
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * 对外接口
   * ------------------------------------------------------------------ */

  function parseHtml(html) {
    var rawLines = extractLinesFromHtml(html);
    var lines = [];
    for (var i = 0; i < rawLines.length; i++) {
      var l = normalizeLineObj(rawLines[i]);
      if (l.text) lines.push(l);
    }
    var items = groupItems(lines);
    var questions = parseItems(items);
    return { questions: questions, totalLines: lines.length };
  }

  function parseText(text) {
    var rawLines = String(text || '').split(/\r?\n/);
    var lines = [];
    for (var i = 0; i < rawLines.length; i++) {
      var t = rawLines[i].trim();
      if (t) lines.push({ text: t, mask: new Array(t.length + 1).join('0'), rowId: null, cellIndex: null });
    }
    var items = groupItems(lines);
    return { questions: parseItems(items), totalLines: lines.length };
  }

  function isQuestionValid(q) {
    if (!q || !q.stem && !(q.options && q.options.length)) return false;
    if (q.type === 'fill') {
      return Array.isArray(q.answer) && q.answer.length > 0 && q.answer.every(function (a) { return String(a || '').trim() !== ''; });
    }
    if (!q.options || q.options.length < 2) return false;
    if (!Array.isArray(q.answer) || !q.answer.length) return false;
    var keys = {};
    q.options.forEach(function (o) { keys[o.key] = true; });
    if (!q.answer.every(function (a) { return keys[a]; })) return false;
    if ((q.type === 'single' || q.type === 'judge') && q.answer.length !== 1) return false;
    return true;
  }

  return {
    TYPE_LABELS: TYPE_LABELS,
    parseHtml: parseHtml,
    parseText: parseText,
    extractLinesFromHtml: extractLinesFromHtml,
    isQuestionValid: isQuestionValid,
    extractLetters: extractLetters,
    isJudgeToken: isJudgeToken,
    normalizeJudgeRaw: normalizeJudgeRaw,
    countBlanks: countBlanks,
    splitFillAnswer: splitFillAnswer,
    cleanFillRaw: cleanFillRaw,
    normalizeFill: normalizeFill,
    fillAlternatives: fillAlternatives,
    checkFill: checkFill,
    parseKeyChunk: parseKeyChunk
  };
});

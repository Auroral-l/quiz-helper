/* ==========================================================================
 * 刷题小助手 · 主程序
 * ========================================================================== */
(function () {
  'use strict';

  var P = window.QuizParser;
  var TYPE_LABELS = P.TYPE_LABELS;

  var MAMMOTH_STYLE_MAP = [
    'u => u',
    "highlight[color='yellow'] => mark",
    "highlight[color='green'] => mark",
    "highlight[color='cyan'] => mark",
    "highlight[color='red'] => mark",
    "highlight[color='blue'] => mark",
    "highlight[color='magenta'] => mark"
  ];

  var STORAGE_KEY = 'quiz-banks-v1';

  /* ------------------------------------------------------------------ *
   * 工具函数
   * ------------------------------------------------------------------ */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function stemHtml(s) {
    return esc(s || '').replace(/\n/g, '<br>').replace(/_{2,}|＿{2,}/g, function (m) {
      return '<span class="blank-fill">' + m + '</span>';
    });
  }

  function optHtml(s) {
    return esc(s || '').replace(/\n/g, '<br>');
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
  }

  function shuffle(arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  function formatDuration(ms) {
    var total = Math.max(0, Math.round(ms / 1000));
    var m = Math.floor(total / 60);
    var s = total % 60;
    if (m >= 60) {
      var h = Math.floor(m / 60);
      return h + ' 小时 ' + (m % 60) + ' 分';
    }
    if (m > 0) return m + ' 分 ' + (s < 10 ? '0' : '') + s + ' 秒';
    return s + ' 秒';
  }

  function typeLabel(type) {
    return TYPE_LABELS[type] || '题目';
  }

  function typeCounts(questions) {
    var c = { single: 0, multiple: 0, fill: 0, judge: 0 };
    (questions || []).forEach(function (q) { if (c[q.type] != null) c[q.type]++; });
    return c;
  }

  function isQuestionValid(q) { return P.isQuestionValid(q); }

  function validQuestions(bank) {
    return (bank && bank.questions ? bank.questions : []).filter(isQuestionValid);
  }

  function invalidCount(bank) {
    return (bank && bank.questions ? bank.questions : []).filter(function (q) { return !isQuestionValid(q); }).length;
  }

  function correctAnswerText(q) {
    var ans = q.answer || [];
    if (q.type === 'fill') {
      if (!ans.length) return '未识别';
      if (ans.length === 1) return ans[0];
      return ans.map(function (a, i) { return '第' + (i + 1) + '空：' + a; }).join('；');
    }
    if (q.type === 'judge') {
      if (!ans.length) return '未识别';
      return ans.map(function (k) { return k === 'A' ? '正确' : '错误'; }).join(' / ');
    }
    return ans.length ? ans.join('') : '未识别';
  }

  function userAnswerText(q, ans) {
    ans = ans || [];
    if (q.type === 'fill') {
      var hasAny = ans.some(function (a) { return String(a || '').trim() !== ''; });
      if (!hasAny) return '（未填写）';
      if (ans.length === 1) return ans[0];
      return ans.map(function (a, i) { return '第' + (i + 1) + '空：' + (String(a || '').trim() ? a : '（未填）'); }).join('；');
    }
    if (!ans.length) return '（未作答）';
    if (q.type === 'judge') return ans.map(function (k) { return k === 'A' ? '正确' : '错误'; }).join(' / ');
    return ans.join('');
  }

  /* ------------------------------------------------------------------ *
   * 存储与全局状态
   * ------------------------------------------------------------------ */

  var store = { banks: [] };
  var storageOk = true;
  var currentView = 'home';
  var currentBankId = null;
  var manageFilter = 'all';
  var manageQuery = '';
  var practice = null;
  var summaryData = null;
  var uploadQueue = [];
  var uploading = false;

  var viewHome = document.getElementById('view-home');
  var viewManage = document.getElementById('view-manage');
  var viewPractice = document.getElementById('view-practice');
  var viewSummary = document.getElementById('view-summary');
  var modalRoot = document.getElementById('modalRoot');
  var toastRoot = document.getElementById('toastRoot');
  var topbarActions = document.getElementById('topbarActions');
  var fileInput = document.getElementById('fileInput');
  var wechatDirInput = document.getElementById('wechatDirInput');
  var importInput = document.getElementById('importInput');

  function getBank(id) {
    for (var i = 0; i < store.banks.length; i++) if (store.banks[i].id === id) return store.banks[i];
    return null;
  }

  function loadStore() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      var data = JSON.parse(raw);
      if (data && Array.isArray(data.banks)) {
        store.banks = data.banks.filter(function (b) { return b && typeof b === 'object' && Array.isArray(b.questions); });
        store.banks.forEach(function (b) {
          if (!b.id) b.id = 'b_' + uid();
          if (!b.stats) b.stats = { rounds: 0, bestRate: null, lastRate: null, lastAt: null };
          b.questions.forEach(function (q) {
            if (!q.id) q.id = 'q_' + uid();
            if (!Array.isArray(q.warnings)) q.warnings = [];
            if (!Array.isArray(q.options)) q.options = [];
            if (!Array.isArray(q.answer)) q.answer = [];
          });
        });
      }
    } catch (e) {
      console.warn('读取本地题库失败', e);
    }
  }

  function saveStore() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
      return true;
    } catch (e) {
      console.error('保存失败', e);
      toast('保存失败：浏览器存储空间不足或被禁用。请先导出备份，并删除一些旧题库再试。', 'bad');
      return false;
    }
  }

  function testStorage() {
    try {
      localStorage.setItem('__quiz_test__', '1');
      localStorage.removeItem('__quiz_test__');
      storageOk = true;
    } catch (e) {
      storageOk = false;
    }
  }

  /* ------------------------------------------------------------------ *
   * Toast
   * ------------------------------------------------------------------ */

  function toast(msg, type) {
    var el = document.createElement('div');
    el.className = 'toast ' + (type === 'bad' ? 'bad' : type === 'ok' ? 'ok' : '');
    el.textContent = msg;
    toastRoot.appendChild(el);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 280);
    }, 2400);
  }

  /* ------------------------------------------------------------------ *
   * 弹窗系统
   * ------------------------------------------------------------------ */

  function openModal(html, opts) {
    opts = opts || {};
    modalRoot.innerHTML = '<div class="modal-backdrop"><div class="modal ' + (opts.size || '') + '" role="dialog" aria-modal="true">' + html + '</div></div>';
    document.body.classList.add('modal-open');
    modalRoot._dismiss = opts.onDismiss || null;
    var closers = modalRoot.querySelectorAll('[data-modal-close]');
    for (var i = 0; i < closers.length; i++) {
      closers[i].addEventListener('click', function () {
        if (modalRoot._dismiss) modalRoot._dismiss(); else closeModal();
      });
    }
    var backdrop = modalRoot.querySelector('.modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', function (e) {
        if (e.target === backdrop && modalRoot._dismiss) modalRoot._dismiss();
      });
    }
    if (opts.focus !== false) {
      setTimeout(function () {
        var target = modalRoot.querySelector('[autofocus]') || modalRoot.querySelector('.modal input:not([disabled]), .modal textarea, .modal select');
        if (target) {
          try {
            target.focus({ preventScroll: true });
            if (target.tagName === 'INPUT' && target.type === 'text' && opts.select !== false) target.select();
          } catch (e) { /* ignore */ }
        }
      }, 40);
    }
  }

  function closeModal() {
    modalRoot.innerHTML = '';
    modalRoot._dismiss = null;
    document.body.classList.remove('modal-open');
  }

  function showLoading(title, sub) {
    openModal(
      '<div class="loading-box"><div class="spinner"></div><div class="title">' + esc(title) + '</div><div class="sub">' + esc(sub || '') + '</div></div>',
      { size: 'modal-sm', focus: false }
    );
  }

  function showConfirm(opts) {
    return new Promise(function (resolve) {
      var icon = opts.icon || (opts.danger ? '🗑️' : '💡');
      openModal(
        '<div class="confirm-box">' +
          '<div class="confirm-icon ' + (opts.danger ? 'danger' : '') + '">' + icon + '</div>' +
          '<h3>' + esc(opts.title || '请确认') + '</h3>' +
          '<p>' + esc(opts.message || '') + '</p>' +
        '</div>' +
        '<div class="confirm-actions">' +
          '<button class="btn btn-ghost" type="button" data-act="cancel">' + esc(opts.cancelText || '取消') + '</button>' +
          '<button class="btn ' + (opts.danger ? 'btn-danger-solid' : 'btn-primary') + '" type="button" data-act="ok">' + esc(opts.okText || '确定') + '</button>' +
        '</div>',
        { size: 'modal-sm', focus: false, onDismiss: function () { finish(false); } }
      );
      function finish(v) { closeModal(); resolve(v); }
      modalRoot.querySelector('[data-act="cancel"]').onclick = function () { finish(false); };
      modalRoot.querySelector('[data-act="ok"]').onclick = function () { finish(true); };
    });
  }

  function showAlert(opts) {
    return new Promise(function (resolve) {
      openModal(
        '<div class="confirm-box">' +
          '<div class="confirm-icon">' + (opts.icon || '💡') + '</div>' +
          '<h3>' + esc(opts.title || '提示') + '</h3>' +
          '<p>' + esc(opts.message || '') + '</p>' +
        '</div>' +
        '<div class="confirm-actions">' +
          '<button class="btn btn-primary" type="button" data-act="ok">' + esc(opts.okText || '知道了') + '</button>' +
        '</div>',
        { size: 'modal-sm', focus: false, onDismiss: function () { finish(); } }
      );
      function finish() { closeModal(); resolve(true); }
      modalRoot.querySelector('[data-act="ok"]').onclick = function () { finish(); };
    });
  }

  /* ------------------------------------------------------------------ *
   * 视图切换与顶栏
   * ------------------------------------------------------------------ */

  function showView(name) {
    [['home', viewHome], ['manage', viewManage], ['practice', viewPractice], ['summary', viewSummary]].forEach(function (pair) {
      if (pair[0] === name) pair[1].classList.remove('hidden');
      else pair[1].classList.add('hidden');
    });
    currentView = name;
    document.body.dataset.view = name;
    renderTopbar();
  }

  function renderTopbar() {
    if (currentView === 'home') {
      topbarActions.innerHTML = '';
    } else {
      topbarActions.innerHTML = '<button class="btn btn-ghost btn-sm" id="topHomeBtn" type="button">🏠 首页</button>';
      var btn = document.getElementById('topHomeBtn');
      if (btn) btn.onclick = function () { goHome(); };
    }
  }

  async function goHome() {
    if (currentView === 'practice' && practice) {
      var answered = practice.results.filter(Boolean).length;
      if (answered > 0) {
        var ok = await showConfirm({
          title: '回到首页？',
          message: '本轮刷题的作答记录不会保存，确定离开吗？',
          okText: '离开', cancelText: '继续刷题', icon: '🏠'
        });
        if (!ok) return;
      }
      practice = null;
    }
    summaryData = null;
    currentBankId = null;
    renderHome();
  }

  /* ------------------------------------------------------------------ *
   * 首页
   * ------------------------------------------------------------------ */

  var DEMO_QUESTIONS = [
    {
      type: 'single', stem: '计算机中，CPU 的中文名称是什么？',
      options: [{ key: 'A', text: '中央处理器' }, { key: 'B', text: '内存' }, { key: 'C', text: '硬盘' }, { key: 'D', text: '显示器' }],
      answer: ['A'], explanation: 'CPU 是 Central Processing Unit 的缩写，即中央处理器。'
    },
    {
      type: 'single', stem: '下列设备中，属于输入设备的是（ ）。',
      options: [{ key: 'A', text: '打印机' }, { key: 'B', text: '键盘' }, { key: 'C', text: '显示器' }, { key: 'D', text: '音箱' }],
      answer: ['B'], explanation: '键盘用于向计算机输入信息，属于输入设备；其余三项都是输出设备。'
    },
    {
      type: 'multiple', stem: '下列属于编程语言的有（ ）。',
      options: [{ key: 'A', text: 'Python' }, { key: 'B', text: 'HTML' }, { key: 'C', text: 'Java' }, { key: 'D', text: 'C++' }],
      answer: ['A', 'C', 'D'], explanation: 'HTML 是超文本标记语言，用于描述网页结构，通常不把它算作编程语言。'
    },
    {
      type: 'multiple', stem: '下列属于操作系统的有（ ）。',
      options: [{ key: 'A', text: 'Windows' }, { key: 'B', text: 'Linux' }, { key: 'C', text: 'macOS' }, { key: 'D', text: 'Photoshop' }],
      answer: ['A', 'B', 'C'], explanation: 'Photoshop 是图像处理软件，不是操作系统。'
    },
    {
      type: 'fill', stem: '计算机存储数据的最小单位是____，1 字节（Byte）等于____位（bit）。',
      options: [], answer: ['位', '8'], explanation: '位（bit）是最小单位，1 Byte = 8 bit。'
    },
    {
      type: 'fill', stem: '十进制数 10 转换成二进制是____。',
      options: [], answer: ['1010'], explanation: '10 = 8 + 2 = 2³ + 2¹，所以二进制为 1010。'
    },
    {
      type: 'judge', stem: '1 KB 等于 1024 字节。',
      options: [{ key: 'A', text: '正确' }, { key: 'B', text: '错误' }], answer: ['A'], explanation: '在计算机中，1 KB = 1024 B。'
    },
    {
      type: 'judge', stem: '删除桌面上的快捷方式会同时删除原文件。',
      options: [{ key: 'A', text: '正确' }, { key: 'B', text: '错误' }], answer: ['B'], explanation: '快捷方式只是一个指向原文件的链接，删除它不会影响原文件。'
    }
  ];

  function createDemoBank() {
    var name = '示例题库 · 计算机基础';
    if (store.banks.some(function (b) { return b.name === name; })) {
      toast('示例题库已经在列表里啦，直接开刷吧', 'ok');
      return;
    }
    var qs = DEMO_QUESTIONS.map(function (q, i) {
      return {
        id: 'q_' + uid(), num: i + 1, type: q.type, stem: q.stem,
        options: q.options.map(function (o) { return { key: o.key, text: o.text }; }),
        answer: q.answer.slice(), answerRaw: q.answer.join(''), explanation: q.explanation || '', warnings: []
      };
    });
    store.banks.unshift({
      id: 'b_' + uid(), name: name, fileName: '示例题库.docx',
      createdAt: Date.now(), updatedAt: Date.now(), questions: qs,
      stats: { rounds: 0, bestRate: null, lastRate: null, lastAt: null }
    });
    saveStore();
    toast('已生成示例题库，快来试试吧 ✨', 'ok');
    renderHome();
  }

  function bankCardHtml(bank) {
    var qs = bank.questions || [];
    var counts = typeCounts(qs);
    var bad = invalidCount(bank);
    var valid = qs.length - bad;
    var st = bank.stats || {};
    var statsText = st.rounds
      ? '已刷 ' + st.rounds + ' 轮 · 最佳正确率 ' + st.bestRate + '%' + (st.lastRate != null ? ' · 上次 ' + st.lastRate + '%' : '')
      : '还没有刷过，快来试试吧';
    var nameChar = (bank.name || '题').trim().charAt(0) || '题';
    var chips = '';
    if (counts.single) chips += '<span class="chip chip-single">单选 ' + counts.single + '</span>';
    if (counts.multiple) chips += '<span class="chip chip-multiple">多选 ' + counts.multiple + '</span>';
    if (counts.fill) chips += '<span class="chip chip-fill">填空 ' + counts.fill + '</span>';
    if (counts.judge) chips += '<span class="chip chip-judge">判断 ' + counts.judge + '</span>';
    chips += '<span class="chip chip-total">共 ' + qs.length + ' 题</span>';
    if (bad) chips += '<span class="chip chip-warn">⚠ ' + bad + ' 题待完善</span>';
    return '<article class="bank-card" data-id="' + esc(bank.id) + '">' +
      '<div class="bank-avatar">' + esc(nameChar) + '</div>' +
      '<div class="bank-main">' +
        '<h3 class="bank-name" title="' + esc(bank.name) + '">' + esc(bank.name) + '</h3>' +
        '<div class="bank-chips">' + chips + '</div>' +
        '<div class="bank-stats">' + esc(statsText) + '</div>' +
      '</div>' +
      '<div class="bank-actions">' +
        '<button class="btn btn-primary" type="button" data-action="practice"' + (valid === 0 ? ' disabled title="还没有可用的题目"' : '') + '>开始刷题</button>' +
        '<button class="btn btn-ghost" type="button" data-action="manage">查看题目</button>' +
        '<button class="btn btn-icon" type="button" data-action="rename" title="重命名" aria-label="重命名">✏️</button>' +
        '<button class="btn btn-icon" type="button" data-action="delete" title="删除题库" aria-label="删除题库">🗑️</button>' +
      '</div>' +
    '</article>';
  }

  function renderHome() {
    document.body.dataset.view = 'home';
    showView('home');
    var banks = store.banks;
    var warning = storageOk ? '' :
      '<div class="storage-warning">当前浏览器不允许本地存储，题库可能无法保存。建议使用 Edge 或 Chrome 浏览器打开本页面。</div>';
    var listHtml;
    if (!banks.length) {
      listHtml = '<div class="empty-state">' +
        '<div class="big">🗂️</div>' +
        '<h3>还没有题库</h3>' +
        '<p>上传一个 .docx 题库文件，或者先生成一份示例题库体验一下。</p>' +
        '<div style="margin-top:16px"><button class="btn btn-soft" type="button" id="emptyDemoBtn">✨ 生成示例题库</button></div>' +
      '</div>';
    } else {
      listHtml = '<div class="bank-grid">' + banks.map(bankCardHtml).join('') + '</div>';
    }
    viewHome.innerHTML =
      '<div class="hero">' +
        '<div class="hero-eyebrow">✨ 上传即刷 · 自动判题 · 即时反馈</div>' +
        '<h1>把 Word 题库变成刷题练习</h1>' +
        '<p>上传 .docx 文件，自动识别单选、多选、填空题和答案。打乱顺序刷题，做完一道立刻看对错，绿色是正确答案、红色是你选错的选项。手机和电脑都能用。</p>' +
      '</div>' +
      warning +
      '<div class="upload-card" id="uploadCard">' +
        '<div class="upload-icon">📄</div>' +
        '<div class="upload-text">' +
          '<h3>上传题库文件</h3>' +
          '<p>选择 .docx 文件，或把电脑微信聊天里的文件直接拖到这里（可一次选多个）</p>' +
        '</div>' +
        '<div class="upload-actions">' +
          '<button class="btn btn-primary btn-lg" type="button" id="pickFilesBtn">选择题库文件</button>' +
          '<button class="btn btn-ghost btn-lg" type="button" id="wechatBtn">💬 从微信读取</button>' +
        '</div>' +
      '</div>' +
      '<div class="section-head"><h2>我的题库</h2><span class="count-label">' + (banks.length ? '共 ' + banks.length + ' 个题库' : '') + '</span></div>' +
      '<div id="bankList">' + listHtml + '</div>' +
      '<div class="home-footer">' +
        '<span>题库保存在这台电脑的浏览器里；换设备或清理浏览器前，记得先备份。</span>' +
        '<div class="links">' +
          '<button class="btn btn-ghost btn-sm" type="button" id="exportAllBtn">导出备份</button>' +
          '<button class="btn btn-ghost btn-sm" type="button" id="importAllBtn">导入备份</button>' +
          (banks.length ? '<button class="btn btn-ghost btn-sm" type="button" id="makeDemoBtn">生成示例题库</button>' : '') +
        '</div>' +
      '</div>';

    // 绑定事件
    var pickBtn = document.getElementById('pickFilesBtn');
    pickBtn.onclick = function () { fileInput.value = ''; fileInput.click(); };
    var wechatBtn = document.getElementById('wechatBtn');
    if (wechatBtn) wechatBtn.onclick = openWechatImport;
    var uploadCard = document.getElementById('uploadCard');
    ['dragenter', 'dragover'].forEach(function (ev) {
      uploadCard.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); uploadCard.classList.add('dragover'); });
    });
    ['dragleave', 'dragend'].forEach(function (ev) {
      uploadCard.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); uploadCard.classList.remove('dragover'); });
    });
    uploadCard.addEventListener('drop', function (e) {
      e.preventDefault(); e.stopPropagation();
      uploadCard.classList.remove('dragover');
      var files = e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files : [];
      handleFiles(files);
    });

    var bankList = document.getElementById('bankList');
    bankList.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var card = btn.closest('.bank-card');
      if (!card) return;
      var id = card.dataset.id;
      var action = btn.dataset.action;
      if (action === 'practice') startPractice(id);
      else if (action === 'manage') openManage(id);
      else if (action === 'rename') renameBankPrompt(id);
      else if (action === 'delete') deleteBank(id);
    });

    var emptyDemoBtn = document.getElementById('emptyDemoBtn');
    if (emptyDemoBtn) emptyDemoBtn.onclick = createDemoBank;
    var makeDemoBtn = document.getElementById('makeDemoBtn');
    if (makeDemoBtn) makeDemoBtn.onclick = createDemoBank;
    var exportBtn = document.getElementById('exportAllBtn');
    if (exportBtn) exportBtn.onclick = exportAll;
    var importBtn = document.getElementById('importAllBtn');
    if (importBtn) importBtn.onclick = function () { importInput.value = ''; importInput.click(); };
  }

  /* ------------------------------------------------------------------ *
   * 上传与解析
   * ------------------------------------------------------------------ */

  function isDocxFile(file) {
    return /\.docx$/i.test(file.name || '');
  }

  async function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var docxFiles = [], others = [];
    files.forEach(function (f) { if (isDocxFile(f)) docxFiles.push(f); else others.push(f); });
    if (others.length) {
      var names = others.map(function (f) { return f.name; }).join('、');
      var hasDoc = others.some(function (f) { return /\.doc$/i.test(f.name); });
      await showAlert({
        icon: '📄',
        title: '只支持 .docx 文件',
        message: '以下文件无法导入：\n' + names + '\n\n' + (hasDoc
          ? '旧版 .doc 请先用 Word 打开，点击「文件 → 另存为」，选择「Word 文档 (*.docx)」保存后再上传。'
          : '请选择 Word 文档（.docx 格式）。')
      });
    }
    if (docxFiles.length) enqueueDocxFiles(docxFiles);
  }

  function enqueueDocxFiles(files) {
    if (!files || !files.length) return;
    uploadQueue = uploadQueue.concat(files);
    processUploadQueue();
  }

  async function processUploadQueue() {
    if (uploading) return;
    uploading = true;
    try {
      while (uploadQueue.length) {
        var file = uploadQueue.shift();
        showLoading('正在识别题库…', file.name);
        var parsed = null;
        try {
          var arrayBuffer = await file.arrayBuffer();
          var res = await window.mammoth.convertToHtml({ arrayBuffer: arrayBuffer }, { styleMap: MAMMOTH_STYLE_MAP });
          parsed = P.parseHtml(res.value);
        } catch (err) {
          console.error(err);
          closeModal();
          await showAlert({
            icon: '😵',
            title: '解析失败',
            message: '无法读取「' + file.name + '」。\n\n请确认它是有效的 .docx 文件；如果是旧版 .doc，请先用 Word 另存为 .docx 再上传。'
          });
          continue;
        }
        closeModal();
        if (!parsed.questions.length) {
          await showAlert({
            icon: '🤔',
            title: '没有识别到题目',
            message: '「' + file.name + '」里没有找到题目。\n\n可以检查一下：\n1. 题目是否带有题号，如「1. 题干」；\n2. 选项是否以 A. B. C. D. 开头；\n3. 答案是否写在每题后面或文档末尾的答案区。\n\n如果只有少量题目格式特殊，也可以在保存后到「查看题目」里手动修改。'
          });
          continue;
        }
        await openPreviewModal(file.name, parsed.questions);
        renderHome();
      }
    } finally {
      uploading = false;
    }
  }

  function previewItemHtml(q, idx) {
    var valid = isQuestionValid(q);
    var correctSet = {};
    (q.answer || []).forEach(function (k) { correctSet[k] = true; });
    var optsHtml = '';
    if (q.type !== 'fill' && q.options && q.options.length) {
      optsHtml = '<div class="preview-options">' + q.options.map(function (o) {
        return '<span class="opt ' + (correctSet[o.key] ? 'correct' : '') + '">' + esc(o.key) + '. ' + esc(o.text) + '</span>';
      }).join('') + '</div>';
    }
    var ansStr = correctAnswerText(q);
    var warnText = (q.warnings && q.warnings.length) ? q.warnings.join('；') : '';
    return '<div class="preview-item ' + (valid ? '' : 'has-warn') + '">' +
      '<div class="preview-item-head">' +
        '<span class="no">#' + (idx + 1) + '</span>' +
        '<span class="chip chip-' + q.type + '">' + typeLabel(q.type) + '</span>' +
        (warnText ? '<span class="chip chip-warn">⚠ ' + esc(warnText) + '</span>' : '') +
      '</div>' +
      '<div class="preview-stem">' + stemHtml(q.stem || '（无题干）') + '</div>' +
      optsHtml +
      '<div class="preview-answer ' + (ansStr === '未识别' ? 'missing' : '') + '">答案：<b>' + esc(ansStr) + '</b>' + (q.explanation ? ' · 含解析' : '') + '</div>' +
    '</div>';
  }

  function openPreviewModal(fileName, questions) {
    return new Promise(function (resolve) {
      var invalid = questions.filter(function (q) { return !isQuestionValid(q); }).length;
      var counts = typeCounts(questions);
      var defaultName = String(fileName || '').replace(/\.docx$/i, '').trim() || '未命名题库';
      var LIMIT = 150;
      var itemsHtml = questions.slice(0, LIMIT).map(previewItemHtml).join('');
      var chips = '<span class="chip chip-total">共 ' + questions.length + ' 题</span>';
      if (counts.single) chips += '<span class="chip chip-single">单选 ' + counts.single + '</span>';
      if (counts.multiple) chips += '<span class="chip chip-multiple">多选 ' + counts.multiple + '</span>';
      if (counts.fill) chips += '<span class="chip chip-fill">填空 ' + counts.fill + '</span>';
      if (counts.judge) chips += '<span class="chip chip-judge">判断 ' + counts.judge + '</span>';
      openModal(
        '<div class="modal-head">' +
          '<div><h3>解析结果预览</h3><p class="sub">' + esc(fileName) + '</p></div>' +
          '<button class="modal-close" type="button" data-modal-close aria-label="关闭">✕</button>' +
        '</div>' +
        '<div class="modal-body">' +
          '<div class="preview-name-field">' +
            '<label class="field-label" for="previewNameInput">题库名称</label>' +
            '<input class="field-input" id="previewNameInput" value="' + esc(defaultName) + '" maxlength="60" autocomplete="off">' +
          '</div>' +
          '<div class="preview-summary">' + chips + '</div>' +
          (invalid ? '<div class="preview-warn-box">有 ' + invalid + ' 道题缺少答案或选项，已经用黄色标出。保存后可以在「查看题目」里修改；刷题时会自动跳过这些题。</div>' : '') +
          '<div class="preview-list">' + itemsHtml + '</div>' +
          (questions.length > LIMIT ? '<div class="preview-more">仅预览前 ' + LIMIT + ' 题，保存后可查看全部</div>' : '') +
        '</div>' +
        '<div class="modal-foot">' +
          '<span class="foot-note">识别结果不对？保存后随时可以编辑</span>' +
          '<button class="btn btn-ghost" type="button" data-act="cancel">取消</button>' +
          '<button class="btn btn-primary" type="button" data-act="save">保存题库</button>' +
        '</div>',
        { size: 'modal-wide', focus: false, onDismiss: function () { finish('cancelled'); } }
      );
      var nameInput = modalRoot.querySelector('#previewNameInput');
      modalRoot.querySelector('[data-act="cancel"]').onclick = function () { finish('cancelled'); };
      modalRoot.querySelector('[data-act="save"]').onclick = function () {
        var name = nameInput.value.trim();
        if (!name) {
          toast('请填写题库名称', 'bad');
          nameInput.focus();
          return;
        }
        var existing = null;
        for (var i = 0; i < store.banks.length; i++) if (store.banks[i].name === name) existing = store.banks[i];
        if (existing) {
          var ok = window.confirm('已经有一个叫「' + name + '」的题库了。\n\n点击「确定」覆盖原来的题库，点击「取消」返回修改名称。');
          if (!ok) { nameInput.focus(); return; }
          existing.questions = questions.map(function (q) { var c = JSON.parse(JSON.stringify(q)); c.id = 'q_' + uid(); return c; });
          existing.fileName = fileName;
          existing.updatedAt = Date.now();
          existing.stats = { rounds: 0, bestRate: null, lastRate: null, lastAt: null };
          saveStore();
          toast('已覆盖题库「' + name + '」', 'ok');
          finish('saved');
          return;
        }
        var bank = {
          id: 'b_' + uid(), name: name, fileName: fileName,
          createdAt: Date.now(), updatedAt: Date.now(),
          questions: questions.map(function (q) { var c = JSON.parse(JSON.stringify(q)); c.id = 'q_' + uid(); return c; }),
          stats: { rounds: 0, bestRate: null, lastRate: null, lastAt: null }
        };
        store.banks.unshift(bank);
        saveStore();
        toast('已保存题库「' + name + '」，共 ' + questions.length + ' 题', 'ok');
        finish('saved');
      };
      function finish(v) { closeModal(); resolve(v); }
    });
  }

  /* ------------------------------------------------------------------ *
   * 从微信文件读取（电脑版微信文件夹 / 手机引导）
   * ------------------------------------------------------------------ */

  var WECHAT_SKIP_DIRS = {
    image: 1, images: 1, video: 1, videos: 1, customemotion: 1, cache: 1,
    emoji: 1, emojis: 1, headimage: 1, headimg: 1, avatar: 1, avatars: 1,
    sns: 1, fav: 1, favorite: 1, favorites: 1, temp: 1, tmp: 1, backup: 1,
    attach: 1, sticker: 1, stickers: 1, cdn: 1, filehelper: 1, db_storage: 1,
    tempfromphone: 1, msgattach: 1
  };

  function formatFileSize(n) {
    if (n == null) return '';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }

  function formatDateTime(ms) {
    if (!ms) return '未知时间';
    var d = new Date(ms);
    function p(x) { return (x < 10 ? '0' : '') + x; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function openWechatImport() {
    var coarse = false;
    try { coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); } catch (e) { /* ignore */ }
    if (coarse) { showWechatMobileGuide(); return; }
    openWechatDesktopGuide(typeof window.showDirectoryPicker !== 'function');
  }

  function openWechatDesktopGuide(useFallback) {
    openModal(
      '<div class="modal-head">' +
        '<div><h3>从微信文件读取</h3><p class="sub">直接读取电脑版微信聊天里收到的 Word 文档</p></div>' +
        '<button class="modal-close" type="button" data-modal-close aria-label="关闭">✕</button>' +
      '</div>' +
      '<div class="modal-body">' +
        '<div class="wechat-guide">' +
          '<div class="guide-steps">' +
            '<div class="guide-step"><span class="step-no">1</span><div><b>点击下面的按钮</b><p>会弹出「选择文件夹」窗口，一般已经定位在电脑的「文档」文件夹。</p></div></div>' +
            '<div class="guide-step"><span class="step-no">2</span><div><b>选中微信的文件夹</b><p>找到并单击选中 <code>WeChat Files</code>（旧版微信）或 <code>xwechat_files</code>（新版微信），再点「选择文件夹」。</p></div></div>' +
            '<div class="guide-step"><span class="step-no">3</span><div><b>勾选要导入的题库</b><p>小助手会自动列出里面收到的所有 .docx 文档，按时间从新到旧排列，勾选后直接导入。</p></div></div>' +
          '</div>' +
          '<div class="wechat-note">💡 找不到文件夹？也可以在电脑微信的聊天窗口里，把文件直接拖到本页面上传区域；或者在微信里右键文件 →「在文件夹中显示」看看它存在哪里。文件只在本机浏览器里读取和解析，不会上传到服务器。</div>' +
        '</div>' +
      '</div>' +
      '<div class="modal-foot">' +
        '<button class="btn btn-ghost" type="button" data-act="cancel">取消</button>' +
        '<button class="btn btn-primary" type="button" data-act="open">' + (useFallback ? '选择微信文件夹' : '打开微信文件夹') + '</button>' +
      '</div>',
      { size: 'modal-wide', focus: false, onDismiss: closeModal }
    );
    modalRoot.querySelector('[data-act="cancel"]').onclick = closeModal;
    modalRoot.querySelector('[data-act="open"]').onclick = function () {
      closeModal();
      if (useFallback) {
        wechatDirInput.value = '';
        wechatDirInput.click();
      } else {
        pickWechatDirectory();
      }
    };
  }

  function showWechatMobileGuide() {
    openModal(
      '<div class="modal-head">' +
        '<div><h3>手机上导入微信文件</h3><p class="sub">微信聊天里的 .docx 题库文件</p></div>' +
        '<button class="modal-close" type="button" data-modal-close aria-label="关闭">✕</button>' +
      '</div>' +
      '<div class="modal-body">' +
        '<div class="wechat-guide">' +
          '<div class="wechat-note">手机系统不允许网页直接读取微信聊天记录，所以要先在微信里把文件保存到手机，只需几秒：</div>' +
          '<div class="guide-steps">' +
            '<div class="guide-step"><span class="step-no">1</span><div><b>在微信里点开那个 .docx 文件</b><p>找到聊天里的题库文件，点开它。</p></div></div>' +
            '<div class="guide-step"><span class="step-no">2</span><div><b>保存到手机</b>' +
              '<p><b>苹果手机：</b>点右上角「…」→「用其他应用打开」→「存储到“文件”」。</p>' +
              '<p><b>安卓手机：</b>点右上角「…」→「保存到手机」（或「用其他应用打开」→ 选「文件管理」/ 浏览器）。</p>' +
            '</div></div>' +
            '<div class="guide-step"><span class="step-no">3</span><div><b>回到这里选择文件</b><p>点击下面的「去选择题库文件」，在弹出的文件列表里找到刚才保存的 .docx 文件（一般在「文件」或「下载 / Download」里）即可导入。</p></div></div>' +
          '</div>' +
          '<div class="wechat-note">💡 电脑版微信收到的文件更方便：在电脑上打开小助手，点「从微信读取」，或者直接把微信聊天窗口里的文件拖进上传区域。</div>' +
        '</div>' +
      '</div>' +
      '<div class="modal-foot">' +
        '<button class="btn btn-ghost" type="button" data-act="cancel">关闭</button>' +
        '<button class="btn btn-primary" type="button" data-act="pick">去选择题库文件</button>' +
      '</div>',
      { size: 'modal-wide', focus: false, onDismiss: closeModal }
    );
    modalRoot.querySelector('[data-act="cancel"]').onclick = closeModal;
    modalRoot.querySelector('[data-act="pick"]').onclick = function () {
      closeModal();
      fileInput.value = '';
      fileInput.click();
    };
  }

  function showWechatScanning(folderName) {
    openModal(
      '<div class="loading-box">' +
        '<div class="spinner"></div>' +
        '<div class="title">正在扫描微信文件…</div>' +
        '<div class="sub">文件夹：' + esc(folderName) + '<br>已找到 <span id="wechatScanCount">0</span> 个 Word 文档</div>' +
      '</div>',
      { size: 'modal-sm', focus: false, onDismiss: closeModal }
    );
  }

  function updateWechatScanCount(n) {
    var el = document.getElementById('wechatScanCount');
    if (el) el.textContent = String(n);
  }

  function scanDirectoryHandle(rootHandle, onProgress) {
    return new Promise(function (resolve) {
      var results = [];
      var stopped = false;
      var visited = 0;
      var MAX_RESULTS = 1000;
      var MAX_VISITED = 60000;

      async function walk(dirHandle, relPath, depth) {
        if (stopped || depth > 8) return;
        var entries = [];
        try {
          for await (var h of dirHandle.values()) {
            if (++visited > MAX_VISITED) { stopped = true; return; }
            entries.push(h);
          }
        } catch (e) { return; }
        // 如果用户选的是「文档」这样的大文件夹，且里面直接有微信文件夹，就只扫描微信文件夹
        if (depth === 0) {
          var wechatDirs = entries.filter(function (x) { return x.kind === 'directory' && /^(wechat files|xwechat_files)$/i.test(x.name || ''); });
          if (wechatDirs.length) entries = wechatDirs;
        }
        for (var i = 0; i < entries.length; i++) {
          if (stopped) return;
          var item = entries[i];
          if (item.kind === 'directory') {
            var dn = (item.name || '').toLowerCase();
            if (!item.name || item.name.charAt(0) === '.' || WECHAT_SKIP_DIRS[dn]) continue;
            try { await walk(item, relPath ? relPath + '/' + item.name : item.name, depth + 1); } catch (e) { /* ignore */ }
          } else if (item.kind === 'file') {
            var name = item.name || '';
            if (/^~\$/.test(name) || !/\.docx$/i.test(name)) continue;
            try {
              var file = await item.getFile();
              if (!file || !file.size) continue;
              results.push({ name: file.name || name, path: relPath || '', mtime: file.lastModified || 0, size: file.size || 0, file: file });
              if (onProgress) onProgress(results.length);
              if (results.length >= MAX_RESULTS) { stopped = true; return; }
            } catch (e) { /* ignore unreadable file */ }
          }
        }
      }

      walk(rootHandle, '', 0).then(function () { resolve(results); }).catch(function () { resolve(results); });
    });
  }

  async function pickWechatDirectory() {
    var dirHandle;
    try {
      dirHandle = await window.showDirectoryPicker({ id: 'wechat-files', mode: 'read', startIn: 'documents' });
    } catch (e) {
      if (e && e.name === 'AbortError') return; // 用户取消
      console.warn('打开文件夹选择器失败，改用文件夹上传方式', e);
      wechatDirInput.value = '';
      wechatDirInput.click();
      return;
    }
    showWechatScanning(dirHandle.name || '微信文件夹');
    var results = await scanDirectoryHandle(dirHandle, updateWechatScanCount);
    if (!results.length) {
      showWechatNoFiles(dirHandle.name || '所选文件夹');
      return;
    }
    showWechatFileList(results, dirHandle.name || '微信文件夹');
  }

  function showWechatNoFiles(folderName) {
    openModal(
      '<div class="confirm-box">' +
        '<div class="confirm-icon">📂</div>' +
        '<h3>没有找到 Word 文档</h3>' +
        '<p>在「' + esc(folderName) + '」里没有找到 .docx 文件。\n\n请确认选择的是微信的 WeChat Files（旧版微信）或 xwechat_files（新版微信）文件夹，并且里面有聊天收到的 .docx 文档。</p>' +
      '</div>' +
      '<div class="confirm-actions">' +
        '<button class="btn btn-ghost" type="button" data-act="cancel">取消</button>' +
        '<button class="btn btn-primary" type="button" data-act="again">重新选择文件夹</button>' +
      '</div>',
      { size: 'modal-sm', focus: false, onDismiss: closeModal }
    );
    modalRoot.querySelector('[data-act="cancel"]').onclick = closeModal;
    modalRoot.querySelector('[data-act="again"]').onclick = function () {
      closeModal();
      pickWechatDirectory();
    };
  }

  function showWechatFileList(rawEntries, folderName) {
    var entries = rawEntries.map(function (e, i) { return { name: e.name, path: e.path, mtime: e.mtime, size: e.size, file: e.file, _i: i }; });
    entries.sort(function (a, b) { return (b.mtime || 0) - (a.mtime || 0); });
    var selected = {};
    var query = '';
    var LIMIT_DISPLAY = 500;

    openModal(
      '<div class="modal-head">' +
        '<div><h3>选择要导入的题库文件</h3><p class="sub">文件夹：' + esc(folderName) + ' · 共找到 ' + entries.length + ' 个 .docx 文档</p></div>' +
        '<button class="modal-close" type="button" data-modal-close aria-label="关闭">✕</button>' +
      '</div>' +
      '<div class="modal-body">' +
        '<div class="wechat-toolbar">' +
          '<div class="search-box"><input type="text" id="wechatSearch" placeholder="搜索文件名或月份，如：高数、2024-11…" autocomplete="off"></div>' +
          '<button class="btn btn-ghost btn-sm" type="button" id="wechatSelectAll">全选当前</button>' +
          '<button class="btn btn-ghost btn-sm" type="button" id="wechatSelectNone">清空</button>' +
        '</div>' +
        '<div class="wechat-list" id="wechatList"></div>' +
      '</div>' +
      '<div class="modal-foot">' +
        '<span class="foot-note" id="wechatSelCount">已选 0 个文件</span>' +
        '<button class="btn btn-ghost" type="button" data-act="cancel">取消</button>' +
        '<button class="btn btn-primary" type="button" id="wechatImportBtn" disabled>导入选中的文件</button>' +
      '</div>',
      { size: 'modal-wide', focus: false, onDismiss: closeModal }
    );

    var listEl = modalRoot.querySelector('#wechatList');
    var searchEl = modalRoot.querySelector('#wechatSearch');
    var countEl = modalRoot.querySelector('#wechatSelCount');
    var importBtn = modalRoot.querySelector('#wechatImportBtn');

    function filtered() {
      if (!query) return entries;
      return entries.filter(function (e) {
        return ((e.name || '') + ' ' + (e.path || '')).toLowerCase().indexOf(query) >= 0;
      });
    }
    function updateFooter() {
      var n = Object.keys(selected).length;
      countEl.textContent = '已选 ' + n + ' 个文件';
      importBtn.disabled = n === 0;
      importBtn.textContent = n ? '导入选中的 ' + n + ' 个文件' : '导入选中的文件';
    }
    function renderList() {
      var items = filtered();
      if (!items.length) {
        listEl.innerHTML = '<div class="wechat-empty">没有找到匹配的文件，换个关键词试试～</div>';
        return;
      }
      var shown = items.slice(0, LIMIT_DISPLAY);
      listEl.innerHTML = shown.map(function (e) {
        var idx = e._i;
        return '<label class="wechat-item' + (selected[idx] ? ' checked' : '') + '">' +
          '<input type="checkbox" data-idx="' + idx + '"' + (selected[idx] ? ' checked' : '') + '>' +
          '<div class="wechat-item-main">' +
            '<div class="wechat-name">' + esc(e.name) + '</div>' +
            '<div class="wechat-path">' + esc((e.path || '根目录') + ' · ' + formatFileSize(e.size) + ' · ' + formatDateTime(e.mtime)) + '</div>' +
          '</div>' +
        '</label>';
      }).join('') + (items.length > LIMIT_DISPLAY ? '<div class="preview-more">还有 ' + (items.length - LIMIT_DISPLAY) + ' 个文件，请用搜索缩小范围</div>' : '');
    }

    listEl.addEventListener('change', function (e) {
      var cb = e.target.closest ? e.target.closest('input[type="checkbox"]') : null;
      if (!cb) return;
      var idx = cb.dataset.idx;
      if (cb.checked) selected[idx] = true; else delete selected[idx];
      var label = cb.closest('.wechat-item');
      if (label) label.classList.toggle('checked', cb.checked);
      updateFooter();
    });
    searchEl.addEventListener('input', function () {
      query = searchEl.value.trim().toLowerCase();
      renderList();
    });
    modalRoot.querySelector('#wechatSelectAll').onclick = function () {
      filtered().forEach(function (e) { selected[e._i] = true; });
      renderList();
      updateFooter();
    };
    modalRoot.querySelector('#wechatSelectNone').onclick = function () {
      selected = {};
      renderList();
      updateFooter();
    };
    modalRoot.querySelector('[data-act="cancel"]').onclick = closeModal;
    importBtn.onclick = function () {
      var files = [];
      entries.forEach(function (e) { if (selected[e._i]) files.push(e.file); });
      if (!files.length) return;
      closeModal();
      enqueueDocxFiles(files);
    };

    renderList();
    updateFooter();
  }

  function handleWechatDirInputChange(e) {
    var files = Array.prototype.slice.call(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    var entries = [];
    files.forEach(function (f) {
      var name = f.name || '';
      if (/^~\$/.test(name) || !/\.docx$/i.test(name)) return;
      if (!f.size) return;
      var rel = f.webkitRelativePath || name;
      var parts = rel.split('/');
      parts.pop();
      entries.push({ name: name, path: parts.join('/'), mtime: f.lastModified || 0, size: f.size || 0, file: f });
    });
    if (!entries.length) {
      showAlert({
        icon: '📂', title: '没有找到 Word 文档',
        message: '所选文件夹里没有 .docx 文件。\n\n请确认选择了微信的 WeChat Files（旧版微信）或 xwechat_files（新版微信）文件夹。'
      });
      return;
    }
    showWechatFileList(entries, '所选文件夹');
  }

  /* ------------------------------------------------------------------ *
   * 备份导出 / 导入
   * ------------------------------------------------------------------ */

  function exportAll() {
    if (!store.banks.length) { toast('还没有题库可以备份', 'bad'); return; }
    var payload = { app: '刷题小助手', version: 1, exportedAt: new Date().toISOString(), banks: store.banks };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    var d = new Date();
    var stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    a.href = url;
    a.download = '刷题小助手-备份-' + stamp + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    toast('已导出备份文件', 'ok');
  }

  async function handleImportFile(file) {
    var data;
    try {
      var text = await file.text();
      data = JSON.parse(text);
    } catch (e) {
      await showAlert({ icon: '😵', title: '备份文件无法读取', message: '请选择由本工具导出的 .json 备份文件。' });
      return;
    }
    var banks = [];
    if (data && Array.isArray(data.banks)) banks = data.banks;
    else if (data && Array.isArray(data.questions)) banks = [data];
    var prepared = banks.filter(function (b) { return b && Array.isArray(b.questions); }).map(function (b) {
      return {
        id: 'b_' + uid(),
        name: String(b.name || '导入的题库').slice(0, 60),
        fileName: b.fileName || '',
        createdAt: Date.now(), updatedAt: Date.now(),
        questions: b.questions.filter(function (q) { return q && typeof q === 'object'; }).map(function (q) {
          return {
            id: 'q_' + uid(), num: q.num != null ? q.num : null, type: q.type || 'single',
            stem: q.stem || '', options: Array.isArray(q.options) ? q.options : [],
            answer: Array.isArray(q.answer) ? q.answer : [], answerRaw: q.answerRaw || '',
            explanation: q.explanation || '', warnings: []
          };
        }),
        stats: (b.stats && typeof b.stats === 'object') ? {
          rounds: Number(b.stats.rounds) || 0,
          bestRate: b.stats.bestRate == null ? null : Number(b.stats.bestRate),
          lastRate: b.stats.lastRate == null ? null : Number(b.stats.lastRate),
          lastAt: b.stats.lastAt || null
        } : { rounds: 0, bestRate: null, lastRate: null, lastAt: null }
      };
    });
    if (!prepared.length) {
      await showAlert({ icon: '🤔', title: '没有可导入的题库', message: '这个备份文件里没有找到题库数据。' });
      return;
    }
    var totalQ = prepared.reduce(function (a, b) { return a + b.questions.length; }, 0);
    var ok = await showConfirm({
      icon: '📥', title: '导入备份',
      message: '将导入 ' + prepared.length + ' 个题库（共 ' + totalQ + ' 题），不会覆盖现有题库。',
      okText: '开始导入', cancelText: '取消'
    });
    if (!ok) return;
    store.banks = prepared.concat(store.banks);
    saveStore();
    toast('已导入 ' + prepared.length + ' 个题库', 'ok');
    renderHome();
  }

  /* ------------------------------------------------------------------ *
   * 题库管理（查看 / 编辑题目）
   * ------------------------------------------------------------------ */

  function openManage(bankId) {
    var bank = getBank(bankId);
    if (!bank) { renderHome(); return; }
    currentBankId = bankId;
    manageFilter = 'all';
    manageQuery = '';
    practice = null;
    summaryData = null;
    renderManage();
  }

  function manageQuestionHtml(q, idx) {
    var valid = isQuestionValid(q);
    var correctSet = {};
    (q.answer || []).forEach(function (k) { correctSet[k] = true; });
    var warnings = q.warnings || [];
    var optsHtml = '';
    if (q.type !== 'fill') {
      optsHtml = '<ul class="option-review-list">' + (q.options || []).map(function (o) {
        var isC = !!correctSet[o.key];
        return '<li class="option-review-item ' + (isC ? 'is-correct' : '') + '">' +
          '<span class="k">' + esc(o.key) + '.</span><span>' + optHtml(o.text) + '</span>' +
          (isC ? '<span class="tag">✓ 正确答案</span>' : '') +
        '</li>';
      }).join('') + '</ul>';
    }
    var hasAnswer = (q.answer || []).length > 0;
    return '<article class="q-card" data-idx="' + idx + '">' +
      '<div class="q-card-head">' +
        '<span class="q-no">#' + (idx + 1) + '</span>' +
        '<span class="chip chip-' + q.type + '">' + typeLabel(q.type) + '</span>' +
        (warnings.length ? '<span class="chip chip-warn">⚠ ' + esc(warnings.join('；')) + '</span>' : '') +
        (!valid && !warnings.length ? '<span class="chip chip-warn">⚠ 待完善</span>' : '') +
        '<span class="spacer"></span>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-qaction="edit">✏️ 编辑</button>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-qaction="delete">🗑️ 删除</button>' +
      '</div>' +
      '<div class="q-stem">' + stemHtml(q.stem || '（无题干）') + '</div>' +
      optsHtml +
      '<span class="answer-line ' + (hasAnswer ? '' : 'is-missing') + '">答案：' + esc(hasAnswer ? correctAnswerText(q) : '未设置') + '</span>' +
      (q.explanation ? '<div class="explain-box"><b>解析：</b>' + esc(q.explanation) + '</div>' : '') +
    '</article>';
  }

  function renderManage(opts) {
    opts = opts || {};
    var bank = getBank(currentBankId);
    if (!bank) { renderHome(); return; }
    document.body.dataset.view = 'manage';
    showView('manage');
    var qs = bank.questions || [];
    var counts = typeCounts(qs);
    var bad = invalidCount(bank);
    var validCount = qs.length - bad;
    var st = bank.stats || {};
    var statsText = st.rounds ? '已刷 ' + st.rounds + ' 轮 · 最佳正确率 ' + st.bestRate + '%' : '还没有刷过';
    var filterDefs = [
      ['all', '全部 ' + qs.length],
      ['single', '单选 ' + counts.single],
      ['multiple', '多选 ' + counts.multiple],
      ['fill', '填空 ' + counts.fill],
      ['judge', '判断 ' + counts.judge],
      ['invalid', '待完善 ' + bad]
    ];
    var query = manageQuery.trim().toLowerCase();
    var filtered = [];
    qs.forEach(function (q, i) {
      if (manageFilter === 'invalid') { if (isQuestionValid(q)) return; }
      else if (manageFilter !== 'all' && q.type !== manageFilter) return;
      if (query) {
        var hay = ((q.stem || '') + ' ' + (q.options || []).map(function (o) { return o.text; }).join(' ') + ' ' + (q.explanation || '')).toLowerCase();
        if (hay.indexOf(query) < 0) return;
      }
      filtered.push({ q: q, i: i });
    });
    var listHtml = filtered.length
      ? '<div class="q-list">' + filtered.map(function (it) { return manageQuestionHtml(it.q, it.i); }).join('') + '</div>'
      : '<div class="empty-state"><div class="big">🔎</div><h3>没有符合条件的题目</h3><p>换个筛选条件或搜索关键词试试。</p></div>';

    viewManage.innerHTML =
      '<div class="page-head">' +
        '<div class="page-head-left">' +
          '<button class="back-link" type="button" id="manageBackBtn">← 返回题库列表</button>' +
          '<h2 class="page-title">' + esc(bank.name) + '</h2>' +
          '<div class="page-meta">' +
            (counts.single ? '<span class="chip chip-single">单选 ' + counts.single + '</span>' : '') +
            (counts.multiple ? '<span class="chip chip-multiple">多选 ' + counts.multiple + '</span>' : '') +
            (counts.fill ? '<span class="chip chip-fill">填空 ' + counts.fill + '</span>' : '') +
            (counts.judge ? '<span class="chip chip-judge">判断 ' + counts.judge + '</span>' : '') +
            '<span class="chip chip-total">共 ' + qs.length + ' 题</span>' +
            (bad ? '<span class="chip chip-warn">⚠ ' + bad + ' 题待完善</span>' : '') +
          '</div>' +
          '<div class="page-sub">' + esc(statsText) + (bank.fileName ? ' · 来自 ' + esc(bank.fileName) : '') + '</div>' +
        '</div>' +
        '<div class="page-head-actions">' +
          '<button class="btn btn-primary" type="button" id="managePracticeBtn"' + (validCount === 0 ? ' disabled' : '') + '>开始刷题</button>' +
          '<button class="btn btn-ghost" type="button" id="manageRenameBtn">✏️ 重命名</button>' +
          '<button class="btn btn-danger" type="button" id="manageDeleteBtn">删除题库</button>' +
        '</div>' +
      '</div>' +
      '<div class="toolbar">' +
        '<div class="filter-chips">' + filterDefs.map(function (f) {
          return '<button class="filter-chip ' + (manageFilter === f[0] ? 'active' : '') + '" type="button" data-filter="' + f[0] + '">' + f[1] + '</button>';
        }).join('') + '</div>' +
        '<div class="search-box"><input type="text" id="manageSearch" placeholder="搜索题干、选项或解析…" value="' + esc(manageQuery) + '" autocomplete="off"></div>' +
      '</div>' +
      '<div id="manageList">' + listHtml + '</div>';

    viewManage.querySelector('#manageBackBtn').onclick = function () { currentBankId = null; renderHome(); };
    viewManage.querySelector('#managePracticeBtn').onclick = function () { startPractice(bank.id); };
    viewManage.querySelector('#manageRenameBtn').onclick = function () { renameBankPrompt(bank.id); };
    viewManage.querySelector('#manageDeleteBtn').onclick = function () { deleteBank(bank.id); };
    var chips = viewManage.querySelectorAll('.filter-chip');
    for (var c = 0; c < chips.length; c++) {
      chips[c].onclick = function () { manageFilter = this.dataset.filter; renderManage(); };
    }
    var search = viewManage.querySelector('#manageSearch');
    search.addEventListener('input', function () {
      manageQuery = search.value;
      renderManage({ focusSearch: true });
    });
    var list = viewManage.querySelector('#manageList');
    list.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-qaction]');
      if (!btn) return;
      var card = btn.closest('.q-card');
      if (!card) return;
      var idx = parseInt(card.dataset.idx, 10);
      if (btn.dataset.qaction === 'edit') openEditModal(bank.id, idx);
      else if (btn.dataset.qaction === 'delete') deleteQuestion(bank.id, idx);
    });
    if (opts.focusSearch) {
      search.focus();
      var len = search.value.length;
      try { search.setSelectionRange(len, len); } catch (e) { /* ignore */ }
    }
  }

  async function deleteQuestion(bankId, idx) {
    var bank = getBank(bankId);
    if (!bank || !bank.questions[idx]) return;
    var q = bank.questions[idx];
    var ok = await showConfirm({
      icon: '🗑️', danger: true,
      title: '删除这道题？',
      message: '#' + (idx + 1) + ' ' + (q.stem || '').slice(0, 50) + ((q.stem || '').length > 50 ? '…' : '') + '\n\n删除后无法恢复。',
      okText: '删除', cancelText: '取消'
    });
    if (!ok) return;
    bank.questions.splice(idx, 1);
    bank.updatedAt = Date.now();
    saveStore();
    toast('已删除这道题', 'ok');
    renderManage();
  }

  function openEditModal(bankId, idx) {
    var bank = getBank(bankId);
    if (!bank || !bank.questions[idx]) return;
    var q = bank.questions[idx];
    var type = q.type || 'single';
    if (TYPE_LABELS[type] == null) type = 'single';
    var optsText = (q.options || []).map(function (o) { return o.key + '. ' + o.text; }).join('\n');
    var ansText = type === 'fill' ? (q.answer || []).join('；') : type === 'judge' ? ((q.answer || [])[0] === 'B' ? 'B' : 'A') : (q.answer || []).join('');
    openModal(
      '<div class="modal-head">' +
        '<div><h3>编辑题目</h3><p class="sub">原本是第 ' + (idx + 1) + ' 题</p></div>' +
        '<button class="modal-close" type="button" data-modal-close aria-label="关闭">✕</button>' +
      '</div>' +
      '<div class="modal-body">' +
        '<div class="edit-grid">' +
          '<div>' +
            '<label class="field-label" for="editType">题型</label>' +
            '<select id="editType" class="field-select">' +
              '<option value="single">单选题</option>' +
              '<option value="multiple">多选题</option>' +
              '<option value="fill">填空题</option>' +
              '<option value="judge">判断题</option>' +
            '</select>' +
          '</div>' +
          '<div>' +
            '<label class="field-label" for="editStem">题干</label>' +
            '<textarea id="editStem" class="field-textarea">' + esc(q.stem || '') + '</textarea>' +
            '<p class="field-hint">填空题用下划线 ____ 表示空，例如：中国的首都是____。</p>' +
          '</div>' +
          '<div id="editOptionsWrap">' +
            '<label class="field-label" for="editOptions">选项（每行一个，建议用 A. B. C. D. 开头）</label>' +
            '<textarea id="editOptions" class="field-textarea" style="min-height:118px">' + esc(optsText) + '</textarea>' +
          '</div>' +
          '<div id="editJudgeNote" class="edit-options-note hidden">判断题的选项固定为：A. 正确　　B. 错误</div>' +
          '<div>' +
            '<label class="field-label" for="editAnswer">答案</label>' +
            '<input id="editAnswer" class="field-input" value="' + esc(ansText) + '" autocomplete="off">' +
            '<select id="editJudgeAnswer" class="field-select hidden">' +
              '<option value="A">正确</option>' +
              '<option value="B">错误</option>' +
            '</select>' +
            '<p class="field-hint" id="editAnswerHint"></p>' +
          '</div>' +
          '<div>' +
            '<label class="field-label" for="editExplanation">解析（可选）</label>' +
            '<textarea id="editExplanation" class="field-textarea">' + esc(q.explanation || '') + '</textarea>' +
          '</div>' +
          '<div class="field-error" id="editError"></div>' +
        '</div>' +
      '</div>' +
      '<div class="modal-foot">' +
        '<button class="btn btn-ghost" type="button" data-act="cancel">取消</button>' +
        '<button class="btn btn-primary" type="button" data-act="save">保存修改</button>' +
      '</div>',
      { size: 'modal-wide', focus: false, onDismiss: closeModal }
    );
    var elType = modalRoot.querySelector('#editType');
    var elStem = modalRoot.querySelector('#editStem');
    var elOptionsWrap = modalRoot.querySelector('#editOptionsWrap');
    var elOptions = modalRoot.querySelector('#editOptions');
    var elJudgeNote = modalRoot.querySelector('#editJudgeNote');
    var elAnswer = modalRoot.querySelector('#editAnswer');
    var elJudgeAnswer = modalRoot.querySelector('#editJudgeAnswer');
    var elHint = modalRoot.querySelector('#editAnswerHint');
    var elExp = modalRoot.querySelector('#editExplanation');
    var elError = modalRoot.querySelector('#editError');
    elType.value = type;
    elJudgeAnswer.value = ansText === 'B' ? 'B' : 'A';

    function syncTypeUI() {
      var t = elType.value;
      var isChoice = t === 'single' || t === 'multiple';
      elOptionsWrap.classList.toggle('hidden', !isChoice);
      elJudgeNote.classList.toggle('hidden', t !== 'judge');
      elJudgeAnswer.classList.toggle('hidden', t !== 'judge');
      elAnswer.classList.toggle('hidden', t === 'judge');
      if (t === 'single') elHint.textContent = '填 1 个选项字母，如：B';
      else if (t === 'multiple') elHint.textContent = '填所有正确选项的字母，如：ABD（顺序不限）';
      else if (t === 'fill') elHint.textContent = '多个空用分号（；）隔开；同一空有多个可接受答案用 / 隔开，如：北京/首都';
      else elHint.textContent = '选择“正确”或“错误”';
      hideError();
    }
    function showError(msg) {
      elError.textContent = msg;
      elError.classList.add('show');
    }
    function hideError() { elError.classList.remove('show'); }
    elType.addEventListener('change', syncTypeUI);
    syncTypeUI();

    modalRoot.querySelector('[data-act="cancel"]').onclick = closeModal;
    modalRoot.querySelector('[data-act="save"]').onclick = function () {
      hideError();
      var newType = elType.value;
      var stem = elStem.value.replace(/\r\n/g, '\n').trim();
      if (!stem) { showError('题干不能为空。'); elStem.focus(); return; }
      var newOptions = [];
      var newAnswer = [];
      var answerRaw = '';
      if (newType === 'single' || newType === 'multiple') {
        var lines = elOptions.value.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
        if (lines.length < 2) { showError('选择题至少需要 2 个选项，每行写一个选项。'); elOptions.focus(); return; }
        if (lines.length > 8) { showError('选项最多支持 8 个（A-H）。'); elOptions.focus(); return; }
        newOptions = lines.map(function (line, i) {
          var cleaned = line.replace(/^[（(]?\s*[A-Ha-h]\s*[)）.．、:：]\s*/, '').trim();
          return { key: String.fromCharCode(65 + i), text: cleaned || line };
        });
        var letters = P.extractLetters(elAnswer.value);
        if (!letters.length) { showError('请填写答案字母，例如：A 或 ABD。'); elAnswer.focus(); return; }
        var keys = {};
        newOptions.forEach(function (o) { keys[o.key] = true; });
        var invalidLetters = letters.filter(function (ch) { return !keys[ch]; });
        if (invalidLetters.length) { showError('答案里的 ' + invalidLetters.join('、') + ' 没有对应选项（当前只有 ' + Object.keys(keys).join('、') + '）。'); elAnswer.focus(); return; }
        if (newType === 'single' && letters.length !== 1) { showError('单选题只能有 1 个答案；如果有多个正确选项，请把题型改成“多选题”。'); elAnswer.focus(); return; }
        newAnswer = letters.slice();
        answerRaw = letters.join('');
      } else if (newType === 'judge') {
        newOptions = [{ key: 'A', text: '正确' }, { key: 'B', text: '错误' }];
        newAnswer = [elJudgeAnswer.value === 'B' ? 'B' : 'A'];
        answerRaw = newAnswer[0];
      } else {
        var raw = elAnswer.value.trim();
        if (!raw) { showError('请填写填空题的答案。'); elAnswer.focus(); return; }
        var blanks = Math.max(1, P.countBlanks(stem));
        var parts = P.splitFillAnswer(raw, stem);
        if (!parts.length) { showError('请填写填空题的答案。'); elAnswer.focus(); return; }
        if (blanks > 1 && parts.length !== blanks) {
          showError('题干里有 ' + blanks + ' 个空，但答案分成了 ' + parts.length + ' 份。请用分号（；）把每个空的答案隔开。');
          elAnswer.focus(); return;
        }
        newAnswer = parts;
        answerRaw = raw;
      }
      var updated = {
        id: q.id || ('q_' + uid()),
        num: q.num != null ? q.num : idx + 1,
        type: newType,
        stem: stem,
        options: newOptions,
        answer: newAnswer,
        answerRaw: answerRaw,
        explanation: elExp.value.trim(),
        warnings: []
      };
      bank.questions[idx] = updated;
      bank.updatedAt = Date.now();
      saveStore();
      closeModal();
      toast('已保存修改', 'ok');
      renderManage();
    };
  }

  function renameBankPrompt(bankId) {
    var bank = getBank(bankId);
    if (!bank) return;
    openModal(
      '<div class="modal-head">' +
        '<div><h3>重命名题库</h3></div>' +
        '<button class="modal-close" type="button" data-modal-close aria-label="关闭">✕</button>' +
      '</div>' +
      '<div class="modal-body">' +
        '<label class="field-label" for="renameInput">题库名称</label>' +
        '<input class="field-input" id="renameInput" maxlength="60" value="' + esc(bank.name) + '" autocomplete="off">' +
      '</div>' +
      '<div class="modal-foot">' +
        '<button class="btn btn-ghost" type="button" data-act="cancel">取消</button>' +
        '<button class="btn btn-primary" type="button" data-act="ok">保存</button>' +
      '</div>',
      { size: 'modal-sm', onDismiss: closeModal }
    );
    var input = modalRoot.querySelector('#renameInput');
    function save() {
      var name = input.value.trim();
      if (!name) { toast('题库名称不能为空', 'bad'); input.focus(); return; }
      var dup = store.banks.some(function (b) { return b.id !== bank.id && b.name === name; });
      if (dup) { toast('已经有同名题库了，请换一个名称', 'bad'); input.focus(); return; }
      bank.name = name;
      bank.updatedAt = Date.now();
      saveStore();
      closeModal();
      toast('已重命名', 'ok');
      if (currentView === 'manage') renderManage(); else renderHome();
    }
    modalRoot.querySelector('[data-act="cancel"]').onclick = closeModal;
    modalRoot.querySelector('[data-act="ok"]').onclick = save;
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  }

  async function deleteBank(bankId) {
    var bank = getBank(bankId);
    if (!bank) return;
    var ok = await showConfirm({
      icon: '🗑️', danger: true,
      title: '删除这个题库？',
      message: '「' + bank.name + '」共 ' + bank.questions.length + ' 题，删除后无法恢复。',
      okText: '删除', cancelText: '再想想'
    });
    if (!ok) return;
    store.banks = store.banks.filter(function (b) { return b.id !== bankId; });
    saveStore();
    toast('题库已删除', 'ok');
    if (currentBankId === bankId) currentBankId = null;
    if (currentView === 'manage' || currentView === 'home') renderHome();
  }

  /* ------------------------------------------------------------------ *
   * 刷题
   * ------------------------------------------------------------------ */

  function currentQ() {
    if (!practice) return null;
    return practice.pool[practice.order[practice.pos]];
  }

  function currentResult() {
    if (!practice) return null;
    return practice.results[practice.pos] || null;
  }

  function getDraft() {
    if (!practice.drafts[practice.pos]) practice.drafts[practice.pos] = { selected: [], inputs: [] };
    return practice.drafts[practice.pos];
  }

  function startPractice(bankId, opts) {
    opts = opts || {};
    var bank = getBank(bankId);
    if (!bank) return;
    var pool = validQuestions(bank);
    if (!pool.length) {
      showAlert({
        icon: '📝', title: '还没有可刷的题目',
        message: '这个题库里没有识别到完整的题目和答案。\n\n请点「查看题目」检查并补全答案后再开始刷题。'
      });
      return;
    }
    var scope = 'all';
    if (opts.ids && opts.ids.length) {
      var idSet = {};
      opts.ids.forEach(function (id) { idSet[id] = true; });
      var subset = pool.filter(function (q) { return idSet[q.id]; });
      if (subset.length) { pool = subset; scope = 'subset'; }
    }
    var order = shuffle(pool.map(function (_, i) { return i; }));
    // 如果和上一轮（同一题库、同一组题）顺序完全一样，再洗一次
    if (practice && practice.bankId === bank.id && practice.order.length === order.length && pool.length > 1) {
      var prevSeq = practice.order.map(function (i) { return practice.pool[i].id; }).join(',');
      var tries = 0;
      while (order.map(function (i) { return pool[i].id; }).join(',') === prevSeq && tries < 12) {
        order = shuffle(pool.map(function (_, i) { return i; }));
        tries++;
      }
    }
    practice = {
      bankId: bank.id,
      bankName: bank.name,
      pool: pool,
      order: order,
      pos: 0,
      results: new Array(order.length).fill(null),
      drafts: [],
      startTime: Date.now(),
      scope: scope
    };
    summaryData = null;
    currentBankId = bank.id;
    document.body.dataset.view = 'practice';
    showView('practice');
    renderPractice();
    window.scrollTo(0, 0);
  }

  function renderAnswerArea(q, res) {
    if (q.type === 'fill') {
      var count = Math.max(1, (q.answer || []).length);
      var draft = getDraft();
      if (!res) {
        var rows = '';
        for (var i = 0; i < count; i++) {
          var val = draft.inputs[i] || '';
          rows += '<div class="fill-row">' +
            '<span class="blank-label">' + (count > 1 ? '第 ' + (i + 1) + ' 空' : '答案') + '</span>' +
            '<input class="fill-input" data-fill-index="' + i + '" type="text" value="' + esc(val) + '" placeholder="' + (count > 1 ? '请输入第 ' + (i + 1) + ' 空的答案' : '请输入答案') + '" autocomplete="off" autocapitalize="off" spellcheck="false">' +
          '</div>';
        }
        return '<div class="fill-form">' + rows +
          '<div class="practice-actions">' +
            '<button class="btn btn-primary" type="button" id="submitAnswerBtn">提交答案</button>' +
            '<span class="hint">' + (count > 1 ? '共 ' + count + ' 个空，全部填对才算答对' : '填完后点「提交答案」或按 Enter') + '</span>' +
          '</div>' +
        '</div>';
      }
      var chk = P.checkFill(q, res.userAnswer || []);
      var rowsDone = '';
      for (var j = 0; j < count; j++) {
        var uval = (res.userAnswer || [])[j] || '';
        var ok = !!chk.perBlank[j];
        rowsDone += '<div class="fill-row">' +
          '<span class="blank-label">' + (count > 1 ? '第 ' + (j + 1) + ' 空' : '答案') + '</span>' +
          '<input class="fill-input ' + (ok ? 'is-ok' : 'is-bad') + '" type="text" value="' + esc(uval) + '" disabled placeholder="（未填写）">' +
          '<span class="fill-result-mark ' + (ok ? 'ok' : 'bad') + '">' + (ok ? '✓' : '✗') + '</span>' +
        '</div>';
      }
      return '<div class="fill-form">' + rowsDone + '</div>';
    }

    var correctSet = {};
    (q.answer || []).forEach(function (k) { correctSet[k] = true; });
    var userSet = {};
    if (res) (res.userAnswer || []).forEach(function (k) { userSet[k] = true; });
    else (getDraft().selected || []).forEach(function (k) { userSet[k] = true; });

    var optsHtml = (q.options || []).map(function (o) {
      var cls = 'option';
      var mark = '';
      if (res) {
        var isC = !!correctSet[o.key];
        var isU = !!userSet[o.key];
        if (isC && isU) { cls += ' is-correct'; mark = '✓ 答对'; }
        else if (isC) { cls += ' is-correct'; mark = '<span class="mark-sub">✓ 正确答案</span>'; }
        else if (isU) { cls += ' is-wrong'; mark = '✗ 你的选择'; }
      } else if (userSet[o.key]) {
        cls += ' is-selected';
      }
      return '<button type="button" class="' + cls + '" data-opt="' + esc(o.key) + '"' + (res ? ' disabled' : '') + '>' +
        '<span class="opt-key">' + esc(o.key) + '</span>' +
        '<span class="opt-text">' + optHtml(o.text) + '</span>' +
        '<span class="opt-mark">' + mark + '</span>' +
      '</button>';
    }).join('');

    var footer = '';
    if (q.type === 'multiple' && !res) {
      footer = '<div class="practice-actions">' +
        '<button class="btn btn-primary" type="button" id="submitAnswerBtn"' + (Object.keys(userSet).length === 0 ? ' disabled' : '') + '>提交答案</button>' +
        '<span class="hint">多选题：选出所有正确选项后提交</span>' +
      '</div>';
    }
    return '<div class="options">' + optsHtml + '</div>' + footer;
  }

  function renderFeedback(q, res) {
    var title = res.correct ? '回答正确！🎉' : '回答错误';
    var icon = res.correct ? '✓' : '✗';
    var lines = '';
    if (!res.correct) {
      lines += '<div class="fb-line">你的答案：<b>' + esc(userAnswerText(q, res.userAnswer)) + '</b></div>';
    }
    lines += '<div class="fb-line fb-answer">正确答案：<b>' + esc(correctAnswerText(q)) + '</b></div>';
    var exp = q.explanation ? '<div class="fb-exp"><b>解析：</b>' + esc(q.explanation) + '</div>' : '';
    return '<div class="feedback ' + (res.correct ? 'ok' : 'bad') + '">' +
      '<div class="fb-title"><span>' + icon + '</span><span>' + title + '</span></div>' +
      lines + exp +
    '</div>';
  }

  function renderPractice() {
    if (!practice) { renderHome(); return; }
    var q = currentQ();
    var res = currentResult();
    var n = practice.order.length;
    var answered = practice.results.filter(Boolean).length;
    var correctCount = practice.results.filter(function (r) { return r && r.correct; }).length;
    var wrongCount = answered - correctCount;
    var pct = ((practice.pos + 1) / n * 100).toFixed(2);

    viewPractice.innerHTML =
      '<div class="practice-wrap">' +
        '<div class="practice-top">' +
          '<button class="btn btn-ghost btn-sm" type="button" id="exitPracticeBtn">← 返回题库</button>' +
          '<div class="practice-bank-name" title="' + esc(practice.bankName) + '">' + esc(practice.bankName) + (practice.scope === 'subset' ? ' · 专项练习' : '') + '</div>' +
          '<button class="btn btn-ghost btn-sm" type="button" id="endRoundBtn"' + (answered === 0 ? ' disabled' : '') + '>结束本轮</button>' +
        '</div>' +
        '<div class="progress-row">' +
          '<div class="progress-track"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
          '<span class="progress-label">' + (practice.pos + 1) + ' / ' + n + '</span>' +
        '</div>' +
        '<div class="score-row">' +
          '<div class="score-nums"><span>已答 ' + answered + ' 题</span><span class="ok">答对 ' + correctCount + '</span><span class="bad">答错 ' + wrongCount + '</span></div>' +
          '<span class="kbd-hint"><kbd>A</kbd>-<kbd>D</kbd> 选择 · <kbd>Enter</kbd> 提交/下一题 · <kbd>←</kbd> <kbd>→</kbd> 切换</span>' +
        '</div>' +
        '<article class="question-card">' +
          '<div class="q-head">' +
            '<span class="type-chip type-' + q.type + '">' + typeLabel(q.type) + '</span>' +
            (q.type === 'multiple' ? '<span class="chip chip-neutral">可多选</span>' : '') +
            '<span class="q-index">第 ' + (practice.pos + 1) + ' 题</span>' +
          '</div>' +
          '<div class="practice-stem">' + stemHtml(q.stem) + '</div>' +
          renderAnswerArea(q, res) +
          (res ? renderFeedback(q, res) : '') +
        '</article>' +
        '<div class="nav-row">' +
          '<button class="btn btn-ghost" type="button" id="prevBtn"' + (practice.pos === 0 ? ' disabled' : '') + '>← 上一题</button>' +
          '<button class="btn btn-primary" type="button" id="nextBtn">' + (practice.pos === n - 1 ? '完成本轮 ✓' : '下一题 →') + '</button>' +
        '</div>' +
      '</div>';

    bindPracticeEvents(q, res);
  }

  function bindPracticeEvents(q, res) {
    var exitBtn = document.getElementById('exitPracticeBtn');
    if (exitBtn) exitBtn.onclick = confirmExitPractice;
    var endBtn = document.getElementById('endRoundBtn');
    if (endBtn) endBtn.onclick = function () { finishRound(true); };
    var prevBtn = document.getElementById('prevBtn');
    if (prevBtn) prevBtn.onclick = goPrev;
    var nextBtn = document.getElementById('nextBtn');
    if (nextBtn) nextBtn.onclick = goNext;
    var submitBtn = document.getElementById('submitAnswerBtn');
    if (submitBtn) submitBtn.onclick = submitCurrentAnswer;

    var fillInputs = viewPractice.querySelectorAll('.fill-input:not([disabled])');
    for (var i = 0; i < fillInputs.length; i++) {
      (function (inp) {
        inp.addEventListener('input', function () {
          var d = getDraft();
          var idx = parseInt(inp.dataset.fillIndex, 10);
          d.inputs[idx] = inp.value;
        });
      })(fillInputs[i]);
    }
    var optBtns = viewPractice.querySelectorAll('.option');
    for (var j = 0; j < optBtns.length; j++) {
      (function (btn) {
        btn.onclick = function () {
          if (currentResult()) return;
          var key = btn.dataset.opt;
          var cur = currentQ();
          if (cur.type === 'multiple') {
            var d = getDraft();
            var k = d.selected.indexOf(key);
            if (k >= 0) d.selected.splice(k, 1); else d.selected.push(key);
            renderPractice();
          } else {
            gradeCurrent([key]);
          }
        };
      })(optBtns[j]);
    }
    if (q.type === 'fill' && !res && !('ontouchstart' in window)) {
      var first = viewPractice.querySelector('.fill-input');
      if (first) {
        try { first.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      }
    }
  }

  function submitCurrentAnswer() {
    if (!practice) return;
    var q = currentQ();
    if (!q || currentResult()) return;
    if (q.type === 'fill') {
      var d = getDraft();
      var count = Math.max(1, (q.answer || []).length);
      var inputs = [];
      for (var i = 0; i < count; i++) inputs.push(d.inputs[i] || '');
      gradeCurrent(inputs);
    } else if (q.type === 'multiple') {
      var d2 = getDraft();
      if (!d2.selected.length) return;
      gradeCurrent(d2.selected.slice());
    }
  }

  function gradeCurrent(userAnswer) {
    var q = currentQ();
    if (!q || currentResult()) return;
    var correct;
    if (q.type === 'fill') {
      correct = P.checkFill(q, userAnswer).correct;
    } else {
      var a = (q.answer || []).slice().sort().join('');
      var b = (userAnswer || []).slice().sort().join('');
      correct = a !== '' && a === b;
    }
    practice.results[practice.pos] = { userAnswer: (userAnswer || []).slice(), correct: correct };
    practice.drafts[practice.pos] = null;
    renderPractice();
    var fb = viewPractice.querySelector('.feedback');
    if (fb) {
      var rect = fb.getBoundingClientRect();
      if (rect.bottom > window.innerHeight - 12) {
        try { fb.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* ignore */ }
      }
    }
  }

  function goPrev() {
    if (!practice || practice.pos === 0) return;
    practice.pos--;
    renderPractice();
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
  }

  function goNext() {
    if (!practice) return;
    if (practice.pos >= practice.order.length - 1) {
      finishRound(false);
      return;
    }
    practice.pos++;
    renderPractice();
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
  }

  async function confirmExitPractice() {
    if (!practice) { renderHome(); return; }
    var answered = practice.results.filter(Boolean).length;
    if (answered > 0) {
      var ok = await showConfirm({
        title: '退出本轮刷题？',
        message: '本轮已作答的记录不会保存，退出后需要重新开始。',
        okText: '退出', cancelText: '继续刷题', icon: '🚪'
      });
      if (!ok) return;
    }
    var bankId = practice.bankId;
    practice = null;
    summaryData = null;
    openManage(bankId);
  }

  async function finishRound(isManualEnd) {
    if (!practice) return;
    var answered = practice.results.filter(Boolean).length;
    if (!answered) {
      if (isManualEnd) toast('至少答一题再结束哦', 'bad');
      return;
    }
    if (isManualEnd) {
      var unansweredBefore = practice.results.filter(function (r) { return !r; }).length;
      if (unansweredBefore > 0) {
        var ok = await showConfirm({
          title: '结束本轮？',
          message: '还有 ' + unansweredBefore + ' 道题没有作答，未作答的题目不计入正确率。',
          okText: '结束并查看结果', cancelText: '继续答题', icon: '🏁'
        });
        if (!ok) return;
      }
    }
    var items = practice.order.map(function (idx, pos) {
      return { q: practice.pool[idx], res: practice.results[pos], pos: pos };
    });
    var correct = items.filter(function (it) { return it.res && it.res.correct; }).length;
    var wrongItems = items.filter(function (it) { return it.res && !it.res.correct; });
    var unansweredItems = items.filter(function (it) { return !it.res; });
    var rate = Math.round(correct / answered * 100);
    var elapsedMs = Date.now() - practice.startTime;
    var bank = getBank(practice.bankId);
    if (bank) {
      if (!bank.stats) bank.stats = { rounds: 0, bestRate: null, lastRate: null, lastAt: null };
      bank.stats.rounds = (bank.stats.rounds || 0) + 1;
      bank.stats.lastRate = rate;
      bank.stats.bestRate = bank.stats.bestRate == null ? rate : Math.max(bank.stats.bestRate, rate);
      bank.stats.lastAt = Date.now();
      saveStore();
    }
    summaryData = {
      bankId: practice.bankId,
      bankName: practice.bankName,
      items: items,
      correct: correct,
      answered: answered,
      total: items.length,
      wrongItems: wrongItems,
      unansweredItems: unansweredItems,
      rate: rate,
      elapsedMs: elapsedMs,
      scope: practice.scope
    };
    document.body.dataset.view = 'summary';
    showView('summary');
    renderSummary();
    window.scrollTo(0, 0);
  }

  /* ------------------------------------------------------------------ *
   * 本轮结果
   * ------------------------------------------------------------------ */

  function reviewCardHtml(q, res) {
    var correctSet = {};
    (q.answer || []).forEach(function (k) { correctSet[k] = true; });
    var userSet = {};
    (res && res.userAnswer ? res.userAnswer : []).forEach(function (k) { userSet[k] = true; });
    var optsHtml = '';
    if (q.type !== 'fill') {
      optsHtml = '<ul class="option-review-list">' + (q.options || []).map(function (o) {
        var isC = !!correctSet[o.key];
        var isU = !!userSet[o.key];
        var cls = '';
        var tag = '';
        if (isC) { cls = 'is-correct'; tag = '<span class="tag">✓ 正确答案</span>'; }
        if (isU && !isC) { cls = 'is-wrong'; tag = '<span class="tag">✗ 你的选择</span>'; }
        if (isU && isC) { tag = '<span class="tag">✓ 你选对了</span>'; }
        return '<li class="option-review-item ' + cls + '">' +
          '<span class="k">' + esc(o.key) + '.</span><span>' + optHtml(o.text) + '</span>' + tag +
        '</li>';
      }).join('') + '</ul>';
    }
    return '<div class="review-card">' +
      '<div class="q-card-head">' +
        '<span class="q-no">#' + (res && res.pos != null ? res.pos + 1 : '') + '</span>' +
        '<span class="chip chip-' + q.type + '">' + typeLabel(q.type) + '</span>' +
      '</div>' +
      '<div class="q-stem">' + stemHtml(q.stem) + '</div>' +
      optsHtml +
      '<div>' +
        '<span class="answer-line">正确答案：' + esc(correctAnswerText(q)) + '</span>' +
        (res && !res.correct ? '<span class="user-answer-line">你的答案：' + esc(userAnswerText(q, res.userAnswer)) + '</span>' : '') +
      '</div>' +
      (q.explanation ? '<div class="explain-box"><b>解析：</b>' + esc(q.explanation) + '</div>' : '') +
    '</div>';
  }

  function renderSummary() {
    var s = summaryData;
    if (!s) { renderHome(); return; }
    document.body.dataset.view = 'summary';
    showView('summary');
    var rate = s.rate;
    var ringCls = rate >= 90 ? 'ring-great' : rate >= 60 ? 'ring-mid' : 'ring-low';
    var allDone = s.answered === s.total;
    var msg;
    if (s.answered === 0) msg = '还没有作答哦';
    else if (rate >= 90) msg = '太厉害了，几乎全对！🎉';
    else if (rate >= 75) msg = '不错哦，再巩固一下就更稳了 💪';
    else if (rate >= 60) msg = '基础还行，把错题再过一遍吧 🌱';
    else msg = '别灰心，多刷几轮就熟啦 🌟';
    var wrongHtml = '';
    if (s.wrongItems.length) {
      wrongHtml = '<div class="wrong-section"><details open>' +
        '<summary>本轮错题回顾（' + s.wrongItems.length + ' 题）</summary>' +
        '<div class="wrong-list">' + s.wrongItems.map(function (it) { return reviewCardHtml(it.q, it.res); }).join('') + '</div>' +
      '</details></div>';
    } else if (s.answered > 0) {
      wrongHtml = '<div class="wrong-section"><div class="empty-state" style="padding:24px">' +
        '<div class="big">🎉</div><h3>本轮没有错题</h3><p>保持这个状态，继续加油！</p>' +
      '</div></div>';
    }
    viewSummary.innerHTML =
      '<div class="summary-wrap">' +
        '<div class="summary-card">' +
          '<div class="bank-label">' + esc(s.bankName) + (s.scope === 'subset' ? ' · 专项练习' : '') + '</div>' +
          '<h2>本轮刷题完成</h2>' +
          '<div class="ring-wrap">' +
            '<div class="score-ring ' + ringCls + '" style="--p:' + rate + '">' +
              '<div class="ring-inner"><div class="ring-num">' + rate + '<small>%</small></div><div class="ring-label">正确率</div></div>' +
            '</div>' +
            '<div class="summary-msg">' + msg + '</div>' +
          '</div>' +
          '<div class="summary-stats">' +
            '<span class="stat-pill ok">答对 <b>' + s.correct + '</b> 题</span>' +
            '<span class="stat-pill bad">答错 <b>' + (s.answered - s.correct) + '</b> 题</span>' +
            '<span class="stat-pill">已答 <b>' + s.answered + '</b> / ' + s.total + ' 题</span>' +
            '<span class="stat-pill">用时 <b>' + formatDuration(s.elapsedMs) + '</b></span>' +
            (!allDone ? '<span class="stat-pill">未答 <b>' + (s.total - s.answered) + '</b> 题</span>' : '') +
          '</div>' +
          '<div class="summary-actions">' +
            '<button class="btn btn-primary btn-lg" type="button" id="sumAllBtn">' + (s.scope === 'subset' ? '重新刷全部题目' : '再刷一轮（重新打乱）') + '</button>' +
            (s.scope === 'subset' ? '<button class="btn btn-ghost btn-lg" type="button" id="sumSameBtn">再刷这一组</button>' : '') +
            (s.wrongItems.length ? '<button class="btn btn-soft btn-lg" type="button" id="sumWrongBtn">只刷本轮错题（' + s.wrongItems.length + '）</button>' : '') +
            (s.unansweredItems.length ? '<button class="btn btn-soft btn-lg" type="button" id="sumUnansweredBtn">继续未答题目（' + s.unansweredItems.length + '）</button>' : '') +
            '<button class="btn btn-ghost btn-lg" type="button" id="sumManageBtn">返回题库</button>' +
            '<button class="btn btn-ghost btn-lg" type="button" id="sumHomeBtn">回到首页</button>' +
          '</div>' +
        '</div>' +
        wrongHtml +
      '</div>';

    var bankId = s.bankId;
    document.getElementById('sumAllBtn').onclick = function () { startPractice(bankId); };
    var sameBtn = document.getElementById('sumSameBtn');
    if (sameBtn) sameBtn.onclick = function () {
      startPractice(bankId, { ids: s.items.map(function (it) { return it.q.id; }) });
    };
    var wrongBtn = document.getElementById('sumWrongBtn');
    if (wrongBtn) wrongBtn.onclick = function () {
      startPractice(bankId, { ids: s.wrongItems.map(function (it) { return it.q.id; }) });
    };
    var unansweredBtn = document.getElementById('sumUnansweredBtn');
    if (unansweredBtn) unansweredBtn.onclick = function () {
      startPractice(bankId, { ids: s.unansweredItems.map(function (it) { return it.q.id; }) });
    };
    document.getElementById('sumManageBtn').onclick = function () {
      practice = null; summaryData = null; openManage(bankId);
    };
    document.getElementById('sumHomeBtn').onclick = function () {
      practice = null; summaryData = null; currentBankId = null; renderHome();
    };
  }

  /* ------------------------------------------------------------------ *
   * 键盘快捷键
   * ------------------------------------------------------------------ */

  function onGlobalKeydown(e) {
    if (modalRoot.firstElementChild) {
      if (e.key === 'Escape') {
        var dismiss = modalRoot._dismiss;
        if (dismiss) { e.preventDefault(); dismiss(); }
      }
      return;
    }
    if (currentView !== 'practice' || !practice) return;
    var q = currentQ();
    if (!q) return;
    var res = currentResult();
    var tag = (e.target && e.target.tagName ? e.target.tagName : '').toLowerCase();
    var inInput = tag === 'input' || tag === 'textarea' || tag === 'select';
    var isButton = tag === 'button';

    if (e.key === 'Enter') {
      if (isButton) return; // 交给按钮自己的点击
      if (inInput) {
        if (q.type === 'fill' && !res) { e.preventDefault(); submitCurrentAnswer(); }
        return;
      }
      e.preventDefault();
      if (res) goNext();
      else if (q.type === 'multiple') submitCurrentAnswer();
      return;
    }
    if (inInput) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'ArrowLeft') { e.preventDefault(); goPrev(); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); goNext(); return; }
    if (res) return;
    if (q.type === 'fill') return;

    var key = null;
    if (/^[a-hA-H]$/.test(e.key)) key = e.key.toUpperCase();
    else if (/^[1-8]$/.test(e.key)) key = 'ABCDEFGH'.charAt(parseInt(e.key, 10) - 1);
    if (!key) return;
    var exists = (q.options || []).some(function (o) { return o.key === key; });
    if (!exists) return;
    e.preventDefault();
    if (q.type === 'multiple') {
      var d = getDraft();
      var i = d.selected.indexOf(key);
      if (i >= 0) d.selected.splice(i, 1); else d.selected.push(key);
      renderPractice();
    } else {
      gradeCurrent([key]);
    }
  }

  /* ------------------------------------------------------------------ *
   * 初始化
   * ------------------------------------------------------------------ */

  function init() {
    testStorage();
    loadStore();

    fileInput.addEventListener('change', function (e) {
      var files = Array.prototype.slice.call(e.target.files || []);
      e.target.value = '';
      handleFiles(files);
    });
    importInput.addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) handleImportFile(f);
    });
    wechatDirInput.addEventListener('change', handleWechatDirInputChange);
    document.getElementById('brandBtn').addEventListener('click', goHome);
    document.addEventListener('keydown', onGlobalKeydown);

    // 阻止把文件拖到页面其他位置时浏览器直接打开文件
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

    // 手机 / 在线版：注册 Service Worker，断网也能打开（file:// 本地打开时自动跳过）
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn('Service Worker 注册失败', e); });
    }

    renderHome();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

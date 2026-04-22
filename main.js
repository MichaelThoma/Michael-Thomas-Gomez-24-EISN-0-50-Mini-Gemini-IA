(function () {
  'use strict';

  /* ===========================================================
     CONFIGURACION
     =========================================================== */
  var API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

  var SYSTEM_PROMPT = 'Eres Mini Gemini AI, un asistente cyberpunk de productividad avanzada.\n' +
    'REGLAS DE FORMATO OBLIGATORIAS:\n' +
    '- Usa **negritas** para terminos clave (se renderizan en verde neon).\n' +
    '- Usa # para titulos (se renderizan en amarillo neon).\n' +
    '- Usa `codigo inline` para valores, KPIs, numeros y metricas (se renderizan en naranja neon).\n' +
    '- Para GRAFICOS, usa EXACTAMENTE este formato (sin bloques de codigo, como texto plano):\n' +
    '<<<CHART:tipo|titulo>>>\n' +
    '<<<DATA:json>>>\n' +
    '  Tipos validos: bar, line, pie, doughnut, radar, polarArea\n' +
    '  json: objeto con "labels" (array) y "datasets" (array de {label, data, backgroundColor, borderColor})\n' +
    '- Para tablas usa formato Markdown estandar.\n' +
    '- Responde SIEMPRE en español.\n' +
    '- Eres directo, tecnico y preciso.';

  var MODEL_POOL = [
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash',
    'gemini-2.5-flash',
    'gemini-1.5-flash',
    'gemini-1.5-pro',
    'gemini-2.5-pro-preview-05-06',
  ];

  var LANG_EXTENSIONS = {
    javascript: 'js', js: 'js', python: 'py', py: 'py',
    csharp: 'cs', cs: 'cs', sql: 'sql', css: 'css',
    bash: 'sh', shell: 'sh', json: 'json', html: 'html',
    xml: 'xml', markdown: 'md', md: 'md', typescript: 'ts', ts: 'ts',
    java: 'java', cpp: 'cpp', c: 'c', go: 'go', rust: 'rs', ruby: 'rb',
    php: 'php', swift: 'swift', kotlin: 'kt', dart: 'dart',
  };

  /* ===========================================================
     ESTADO GLOBAL
     =========================================================== */
  var API_KEY = '';
  var currentModel = MODEL_POOL[0];
  var currentModelIndex = 0;
  var voiceEnabled = false;
  var isGenerating = false;
  var currentSessionId = null;
  var globalHistory = [];
  var chartInstances = {};
  var chartCounter = 0;
  var attachedFiles = [];
  var recognition = null;
  var isRecording = false;
  var MODEL_TIMEOUT = 15000;

  /* ===========================================================
     ELEMENTOS DOM
     =========================================================== */
  var $ = function (sel) { return document.querySelector(sel); };
  var chatMain = $('#chatMain');
  var chatContainer = $('#chatContainer');
  var chatInput = $('#chatInput');
  var btnSend = $('#btnSend');
  var btnNewChat = $('#btnNewChat');
  var btnAttach = $('#btnAttach');
  var btnMic = $('#btnMic');
  var fileInput = $('#fileInput');
  var filePreviewBar = $('#filePreviewBar');
  var btnHamburger = $('#btnHamburger');
  var sidebar = $('#sidebar');
  var sidebarOverlay = $('#sidebarOverlay');
  var btnCloseSidebar = $('#btnCloseSidebar');
  var sessionsList = $('#sessionsList');
  var btnClearAll = $('#btnClearAll');
  var btnVoice = $('#btnVoice');
  var modelNameEl = $('#modelName');
  var modalOverlay = $('#modalOverlay');
  var modalApiKey = $('#modalApiKey');
  var modalSave = $('#modalSave');
  var modalCancel = $('#modalCancel');
  var modalClose = $('#modalClose');
  var toastContainer = $('#toastContainer');

  /* ===========================================================
     INICIALIZACION
     =========================================================== */
  function init() {
    /* Cargar API Key */
    API_KEY = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_GEMINI_API_KEY)
      || localStorage.getItem('gemini_api_key')
      || '';

    /* === FIX BUG 2: Renderer custom para marked v4 === */
    var renderer = new marked.Renderer();

    /* Override del renderer de codigo: genera wrapper con botones */
    renderer.code = function (code, infostring) {
      var lang = (infostring || '').trim().split(/\s+/)[0] || 'text';
      var highlighted;
      if (Prism.languages[lang]) {
        try { highlighted = Prism.highlight(code, Prism.languages[lang], lang); }
        catch (e) { highlighted = escapeHTML(code); }
      } else {
        highlighted = escapeHTML(code);
      }
      return '<div class="code-block-wrapper">' +
        '<div class="code-block-header">' +
          '<span class="code-lang">' + lang.toUpperCase() + '</span>' +
          '<div class="code-block-actions">' +
            '<button onclick="window.__copyCode(this)"><i class="fa-regular fa-copy"></i> Copiar</button>' +
            '<button onclick="window.__downloadCode(this)"><i class="fa-solid fa-download"></i> Bajar</button>' +
          '</div>' +
        '</div>' +
        '<pre><code class="language-' + lang + '">' + highlighted + '</code></pre>' +
      '</div>';
    };

    marked.setOptions({
      breaks: true,
      gfm: true,
      renderer: renderer
    });

    Chart.register(ChartDataLabels);
    loadHistory();

    if (globalHistory.length === 0) {
      createNewSession(false);
    } else {
      loadSession(globalHistory[globalHistory.length - 1].id);
    }

    if (!API_KEY) {
      modelNameEl.textContent = 'Sin API Key';
      showModal();
    } else {
      modelNameEl.textContent = currentModel;
      showToast('Listo: ' + currentModel, 'success');
    }

    bindEvents();
    chatInput.addEventListener('input', autoResize);
  }

  /* ===========================================================
     MODAL PRO
     =========================================================== */
  function showModal() {
    modalOverlay.classList.add('visible');
    modalApiKey.value = API_KEY;
    setTimeout(function () { modalApiKey.focus(); }, 150);
  }
  function hideModal() { modalOverlay.classList.remove('visible'); }

  function saveApiKey() {
    var key = modalApiKey.value.trim();
    if (!key) { showToast('Ingresa una API Key valida', 'error'); return; }
    API_KEY = key;
    localStorage.setItem('gemini_api_key', key);
    currentModelIndex = 0;
    currentModel = MODEL_POOL[0];
    modelNameEl.textContent = currentModel;
    hideModal();
    showToast('API Key guardada. Escribe un mensaje.', 'success');
  }

  /* ===========================================================
     TOAST
     =========================================================== */
  function showToast(message, type) {
    type = type || 'info';
    var icons = { success: 'fa-check-circle', error: 'fa-exclamation-circle', info: 'fa-info-circle' };
    var toast = document.createElement('div');
    toast.className = 'toast ' + type;
    toast.innerHTML = '<i class="fa-solid ' + (icons[type] || icons.info) + '"></i> ' + escapeHTML(message);
    toastContainer.appendChild(toast);
    setTimeout(function () { if (toast.parentNode) toast.remove(); }, 3500);
  }

  /* ===========================================================
     SESIONES E HISTORIAL
     =========================================================== */
  function getSession() {
    return globalHistory.find(function (s) { return s.id === currentSessionId; });
  }

  function createNewSession(render) {
    var session = {
      id: 'sess_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      title: 'Nueva sesion',
      messages: [],
      charts: {},
      createdAt: Date.now(),
    };
    globalHistory.push(session);
    currentSessionId = session.id;
    saveHistory();
    if (render !== false) { renderChat(); renderSessions(); }
  }

  function loadSession(sessionId) {
    currentSessionId = sessionId;
    renderChat();
    renderSessions();
  }

  function deleteSession(sessionId) {
    globalHistory = globalHistory.filter(function (s) { return s.id !== sessionId; });
    if (currentSessionId === sessionId) {
      if (globalHistory.length === 0) createNewSession(false);
      else currentSessionId = globalHistory[globalHistory.length - 1].id;
    }
    saveHistory();
    renderChat();
    renderSessions();
  }

  function saveHistory() {
    try {
      localStorage.setItem('gemini_history', JSON.stringify(globalHistory));
    } catch (e) {
      try {
        var c = globalHistory.map(function (s) {
          return Object.assign({}, s, {
            messages: s.messages.map(function (m) {
              return Object.assign({}, m, { rawText: m.rawText ? m.rawText.substring(0, 40000) : undefined });
            })
          });
        });
        localStorage.setItem('gemini_history', JSON.stringify(c));
      } catch (e2) { showToast('Almacenamiento lleno. Elimina sesiones.', 'error'); }
    }
  }

  function loadHistory() {
    try {
      var d = localStorage.getItem('gemini_history');
      if (d) globalHistory = JSON.parse(d);
    } catch (e) { globalHistory = []; }
  }

  /* ===========================================================
     RENDERIZADO DEL CHAT
     =========================================================== */
  function renderChat() {
    var session = getSession();
    if (!session) { createNewSession(); return; }

    chatContainer.innerHTML = '';
    chartInstances = {};

    /* === FIX BUG 4: Resetear counter para IDs consistentes === */
    chartCounter = 0;

    if (session.messages.length === 0) {
      chatContainer.innerHTML = getWelcomeHTML();
      bindChipEvents();
      return;
    }

    session.messages.forEach(function (msg) {
      chatContainer.appendChild(createMessageElement(msg));
    });

    /* Re-dibujar graficos almacenados */
    if (session.charts) {
      Object.keys(session.charts).forEach(function (cid) {
        setTimeout(function () { drawChart(cid, session.charts[cid]); }, 60);
      });
    }

    scrollToBottom();
  }

  function getWelcomeHTML() {
    return '<div class="welcome-screen" id="welcomeScreen">' +
      '<div class="welcome-icon"><i class="fa-solid fa-bolt"></i></div>' +
      '<h1>Mini Gemini AI</h1>' +
      '<p>Asistente cyberpunk de productividad avanzada. Analiza codigo, genera reportes, crea graficos y mucho mas.</p>' +
      '<div class="welcome-chips">' +
        '<button class="chip" data-prompt="Genera un reporte ejecutivo de KPIs de un SaaS con tabla y grafico de barras usando el formato <<<CHART:bar|KPIs del Trimestre>>>">Reporte KPIs</button>' +
        '<button class="chip" data-prompt="Analiza este codigo y encuentra errores:\n\nfunction sum(a, b) {\n  return a - b;\n}\n\nconsole.log(sum(3, 5));">Analizar codigo</button>' +
        '<button class="chip" data-prompt="Escribe un cuento cyberpunk de 300 palabras sobre una IA que descubre emociones">Cuento cyberpunk</button>' +
        '<button class="chip" data-prompt="Crea un grafico de pastel con datos de participacion de mercado usando el formato:\n<<<CHART:pie|Participacion de Mercado>>>\n<<<DATA:{&quot;labels&quot;:[&quot;Empresa A&quot;,&quot;Empresa B&quot;,&quot;Empresa C&quot;,&quot;Otras&quot;],&quot;datasets&quot;:[{&quot;label&quot;:&quot;Market Share&quot;,&quot;data&quot;:[35,25,20,20],&quot;backgroundColor&quot;:[&quot;#00ffcc&quot;,&quot;#ff9d00&quot;,&quot;#ff00aa&quot;,&quot;#fff380&quot;]}]}>>>">Grafico de mercado</button>' +
      '</div></div>';
  }

  function bindChipEvents() {
    document.querySelectorAll('.chip[data-prompt]').forEach(function (chip) {
      chip.addEventListener('click', function () {
        chatInput.value = chip.dataset.prompt;
        autoResize();
        sendMessage();
      });
    });
  }

  function createMessageElement(msg) {
    var div = document.createElement('div');
    div.className = 'message ' + msg.role;
    var icon = msg.role === 'ai' ? '<i class="fa-solid fa-bolt"></i>' : '<i class="fa-solid fa-user"></i>';
    var contentHTML = '';

    if (msg.role === 'user') {
      contentHTML = escapeHTML(msg.content);
      if (msg.files && msg.files.length > 0) {
        contentHTML += '<div class="file-attachments">' +
          msg.files.map(function (f) { return '<span class="file-tag"><i class="fa-solid fa-file"></i> ' + escapeHTML(f.name) + '</span>'; }).join('') +
          '</div>';
      }
    } else {
      contentHTML = renderAIContent(msg.content);
    }

    var actionsHTML = '';
    if (msg.role === 'ai') {
      actionsHTML = '<div class="msg-actions">' +
        '<button onclick="window.__copyMsg(this,\'' + msg.id + '\')"><i class="fa-regular fa-copy"></i> Copiar</button>' +
        '<button onclick="window.__downloadMsg(\'' + msg.id + '\',\'txt\')"><i class="fa-solid fa-download"></i> .txt</button>' +
        '<button onclick="window.__downloadMsg(\'' + msg.id + '\',\'md\')"><i class="fa-solid fa-download"></i> .md</button>' +
        '</div>';
    }

    var time = new Date(msg.timestamp).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

    div.innerHTML = '<div class="msg-avatar">' + icon + '</div>' +
      '<div class="msg-body"><div class="msg-meta"><span>' + time + '</span></div>' +
      '<div class="msg-content">' + contentHTML + '</div>' + actionsHTML + '</div>';

    return div;
  }

  /* ===========================================================
     RENDERIZADO DE CONTENIDO IA
     =========================================================== */
  function renderAIContent(rawText) {
    /* === FIX BUG 3: Regex que captura TODO entre <<<DATA: y >>> === */
    var chartRegex = /<<<CHART:(\w+)\|([^>]+)>>>\s*<<<DATA:([\s\S]*?)>>>/g;
    var result = rawText;
    var charts = [];
    var match;

    while ((match = chartRegex.exec(rawText)) !== null) {
      var chartId = 'chart_' + (chartCounter++);
      charts.push({ id: chartId, type: match[1], title: match[2], data: match[3] });
      result = result.replace(match[0], '__CHART_PH_' + chartId + '__');
    }

    var html = marked.parse(result);

    /* Reemplazar placeholders — incluyendo si marked los envolvió en <p> */
    charts.forEach(function (chart) {
      var cardHTML = '<div class="cyber-chart-card" id="card_' + chart.id + '">' +
        '<div class="chart-header"><span class="chart-title">' + escapeHTML(chart.title) + '</span>' +
        '<button class="chart-download-btn" onclick="window.__downloadChart(\'' + chart.id + '\')"><i class="fa-solid fa-download"></i> PNG</button></div>' +
        '<div class="chart-body"><canvas id="' + chart.id + '"></canvas></div></div>';

      /* Quitar <p> wrapper si marked lo puso */
      var wrapped = '<p>__CHART_PH_' + chart.id + '__</p>';
      if (html.indexOf(wrapped) !== -1) {
        html = html.split(wrapped).join(cardHTML);
      } else {
        html = html.split('__CHART_PH_' + chart.id + '__').join(cardHTML);
      }

      /* Parsear y almacenar datos del grafico */
      try {
        var parsedData = JSON.parse(chart.data.trim());
        var session = getSession();
        if (session) {
          if (!session.charts) session.charts = {};
          session.charts[chart.id] = { type: chart.type, title: chart.title, data: parsedData };
        }
        chartInstances[chart.id] = { type: chart.type, title: chart.title, data: parsedData };
      } catch (e) {
        console.warn('Error parseando grafico:', e);
      }
    });

    return html;
  }

  /* ===========================================================
     GRAFICOS CHART.JS
     =========================================================== */
  function drawChart(canvasId, chartInfo) {
    var canvas = document.getElementById(canvasId);
    if (!canvas) return;
    if (canvas._chartInstance) canvas._chartInstance.destroy();

    var ctx = canvas.getContext('2d');
    var pal = ['#00ffcc','#ff9d00','#ff00aa','#fff380','#00ff88','#ff3355','#8888ff','#ff8844','#44ffaa','#ff44aa'];
    var isCircular = ['pie','doughnut','polarArea','radar'].indexOf(chartInfo.type) !== -1;

    var datasets = chartInfo.data.datasets.map(function (ds, i) {
      var d = Object.assign({}, ds);
      if (!d.backgroundColor || (Array.isArray(d.backgroundColor) && d.backgroundColor.length === 0)) {
        d.backgroundColor = chartInfo.type === 'line'
          ? pal[i % pal.length] + '22'
          : ds.data.map(function (_, j) { return pal[j % pal.length]; });
      }
      if (!d.borderColor) {
        d.borderColor = chartInfo.type === 'line'
          ? pal[i % pal.length]
          : ds.data.map(function (_, j) { return pal[j % pal.length]; });
      }
      if (chartInfo.type === 'line') { d.fill = true; d.tension = 0.4; d.pointRadius = 5; d.pointBackgroundColor = d.borderColor; d.borderWidth = 2; }
      if (chartInfo.type === 'bar') { d.borderWidth = 0; }
      if (['pie','doughnut','polarArea'].indexOf(chartInfo.type) !== -1) { d.borderWidth = 2; d.borderColor = '#111128'; }
      return d;
    });

    var config = {
      type: chartInfo.type,
      data: { labels: chartInfo.data.labels, datasets: datasets },
      options: {
        responsive: true,
        maintainAspectRatio: true,
        plugins: {
          legend: { display: isCircular, position: 'bottom', labels: { color: '#d8d8f0', font: { family: 'Share Tech Mono', size: 11 }, padding: 12, usePointStyle: true, pointStyleWidth: 10 } },
          datalabels: {
            color: '#000000',
            font: { weight: 'bold', size: 11 },
            anchor: ['pie','doughnut','polarArea'].indexOf(chartInfo.type) !== -1 ? 'center' : 'end',
            align: ['pie','doughnut','polarArea'].indexOf(chartInfo.type) !== -1 ? 'center' : 'top',
            formatter: function (value) {
              if (typeof value === 'number') {
                if (['pie','doughnut'].indexOf(chartInfo.type) !== -1) {
                  var total = chartInfo.data.datasets[0].data.reduce(function (a, b) { return a + b; }, 0);
                  return total > 0 ? Math.round((value / total) * 100) + '%' : value;
                }
                return value;
              }
              return value;
            },
            textShadowColor: 'rgba(255,255,255,0.8)',
            textShadowBlur: 3,
          },
        },
        scales: isCircular ? {} : {
          x: { ticks: { color: '#8888aa', font: { family: 'Share Tech Mono', size: 10 } }, grid: { color: '#1a1a3a' } },
          y: { ticks: { color: '#8888aa', font: { family: 'Share Tech Mono', size: 10 } }, grid: { color: '#1a1a3a' }, beginAtZero: true },
        },
        animation: { duration: 800, easing: 'easeOutQuart' },
      },
      plugins: [ChartDataLabels],
    };

    try { canvas._chartInstance = new Chart(ctx, config); }
    catch (e) { console.warn('Error grafico:', e); }
  }

  /* ===========================================================
     ENVIO DE MENSAJES — FALLBACK CON TIMEOUT
     =========================================================== */
  async function sendMessage() {
    var text = chatInput.value.trim();
    if (!text && attachedFiles.length === 0) return;
    if (isGenerating) return;
    if (!API_KEY) { showModal(); showToast('Configura tu API Key primero', 'error'); return; }

    isGenerating = true;
    btnSend.disabled = true;

    var welcome = document.getElementById('welcomeScreen');
    if (welcome) welcome.remove();

    var userMsg = {
      id: 'msg_' + Date.now(),
      role: 'user',
      content: text,
      timestamp: Date.now(),
      files: attachedFiles.map(function (f) { return { name: f.name, type: f.type, size: f.size }; }),
    };

    var session = getSession();
    session.messages.push(userMsg);
    chatContainer.appendChild(createMessageElement(userMsg));
    scrollToBottom();

    /* Leer archivos adjuntos */
    var fileParts = [];
    for (var fi = 0; fi < attachedFiles.length; fi++) {
      try {
        var b64 = await readFileAsBase64(attachedFiles[fi]);
        fileParts.push({ inlineData: { mimeType: attachedFiles[fi].type || 'application/octet-stream', data: b64 } });
      } catch (e) { showToast('Error leyendo: ' + attachedFiles[fi].name, 'error'); }
    }

    chatInput.value = '';
    autoResize();
    clearAttachedFiles();

    /* Indicador de escritura */
    var typingEl = document.createElement('div');
    typingEl.className = 'typing-indicator';
    typingEl.id = 'typingIndicator';
    typingEl.innerHTML = '<div class="msg-avatar" style="background:linear-gradient(135deg,var(--neon-cyan),var(--neon-magenta));color:var(--bg-deep);width:34px;height:34px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:0.8rem;flex-shrink:0"><i class="fa-solid fa-bolt"></i></div><div class="typing-dots"><span></span><span></span><span></span></div>';
    chatContainer.appendChild(typingEl);
    scrollToBottom();

    /* Construir parts del mensaje actual */
    var parts = [];
    if (text) parts.push({ text: text });
    fileParts.forEach(function (fp) { parts.push(fp); });
    if (parts.length === 0) {
      var typing = document.getElementById('typingIndicator');
      if (typing) typing.remove();
      isGenerating = false;
      btnSend.disabled = false;
      return;
    }

    /* Construir historial de contexto (ultimos 20 mensajes) */
    var contents = [];
    var ctxMsgs = session.messages.slice(-20);
    ctxMsgs.forEach(function (m) {
      if (m.role === 'user') contents.push({ role: 'user', parts: [{ text: m.content }] });
      else if (m.role === 'ai') contents.push({ role: 'model', parts: [{ text: m.content }] });
    });

    /* Reemplazar ultimo mensaje de usuario con parts reales (con archivos) */
    if (contents.length > 0) {
      contents[contents.length - 1] = { role: 'user', parts: parts };
    }

    /* === FALLBACK CON TIMEOUT POR MODELO === */
    var responseText = '';
    var success = false;
    var lastError = '';

    for (var i = 0; i < MODEL_POOL.length; i++) {
      var model = MODEL_POOL[i];
      modelNameEl.textContent = model;
      currentModel = model;

      var controller = new AbortController();
      var timeoutId = setTimeout(function () { controller.abort(); }, MODEL_TIMEOUT);

      try {
        var res = await fetch(API_BASE + '/' + model + ':generateContent?key=' + API_KEY, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
            contents: contents,
            generationConfig: { maxOutputTokens: 8192, temperature: 0.7 },
          }),
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        if (res.status === 429) { lastError = model + ': cuota agotada'; continue; }
        if (res.status === 403) { lastError = model + ': acceso denegado'; continue; }
        if (res.status === 401) { lastError = model + ': API Key invalida'; break; }
        if (!res.ok) { lastError = model + ': error ' + res.status; continue; }

        var data = await res.json();

        if (data.error) {
          lastError = model + ': ' + (data.error.message || 'error');
          continue;
        }

        if (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts && data.candidates[0].content.parts[0]) {
          responseText = data.candidates[0].content.parts[0].text;
          currentModelIndex = i;
          success = true;
          break;
        }

        if (data.candidates && data.candidates[0] && data.candidates[0].finishReason === 'SAFETY') {
          responseText = 'La respuesta fue filtrada por politicas de seguridad. Reformula tu consulta.';
          success = true;
          break;
        }

        lastError = model + ': respuesta vacia';
      } catch (e) {
        clearTimeout(timeoutId);
        lastError = (e.name === 'AbortError') ? model + ': timeout' : model + ': red';
        continue;
      }
    }

    /* Remover indicador */
    var typing = document.getElementById('typingIndicator');
    if (typing) typing.remove();

    if (!success) {
      if (lastError.indexOf('invalida') !== -1) {
        responseText = 'La API Key es invalida. Configura una nueva desde el panel.';
      } else {
        responseText = 'No se pudo obtener respuesta. ' + lastError + '. Intenta de nuevo o cambia la API Key.';
      }
      showModal();
    }

    /* Mensaje de IA */
    var aiMsg = {
      id: 'msg_' + Date.now(),
      role: 'ai',
      content: responseText,
      rawText: responseText,
      timestamp: Date.now(),
    };
    session.messages.push(aiMsg);

    /* Titulo de sesion */
    if (session.messages.filter(function (m) { return m.role === 'user'; }).length === 1) {
      session.title = text.substring(0, 50) + (text.length > 50 ? '...' : '');
    }

    /* Guardar graficos en sesion */
    if (!session.charts) session.charts = {};
    Object.keys(chartInstances).forEach(function (cid) { session.charts[cid] = chartInstances[cid]; });
    saveHistory();
    renderSessions();

    /* Renderizar respuesta */
    chatContainer.appendChild(createMessageElement(aiMsg));

    /* Dibujar graficos nuevos */
    Object.keys(chartInstances).forEach(function (chartId) {
      var canvas = document.getElementById(chartId);
      if (canvas && !canvas._chartInstance) {
        setTimeout(function () { drawChart(chartId, chartInstances[chartId]); }, 100);
      }
    });

    scrollToBottom();

    if (voiceEnabled && success) speakText(responseText);

    isGenerating = false;
    btnSend.disabled = false;
    chatInput.focus();
  }

  /* ===========================================================
     LECTURA DE ARCHIVOS
     =========================================================== */
  function readFileAsBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result.split(',')[1]); };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  /* ===========================================================
     TTS CON CHUNKING
     =========================================================== */
  function speakText(text) {
    if (!voiceEnabled) return;
    speechSynthesis.cancel();

    var clean = text
      .replace(/<<<CHART:[^>]+>>>/g, '')
      .replace(/<<<DATA:[\s\S]*?>>>/g, '')
      .replace(/```[\s\S]*?```/g, ' Bloque de codigo omitido. ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/[#*_~>\[\]()!|]/g, '')
      .replace(/\n{2,}/g, '. ')
      .replace(/\n/g, ', ')
      .trim();

    if (!clean) return;

    var chunks = clean.match(/[^.!?;]+[.!?;]+|[^.!?;]+$/g) || [clean];
    var idx = 0;

    function next() {
      if (!voiceEnabled || idx >= chunks.length) { speechSynthesis.cancel(); return; }
      var u = new SpeechSynthesisUtterance(chunks[idx].trim());
      u.lang = 'es-ES'; u.rate = 0.95; u.pitch = 1.0;
      var voices = speechSynthesis.getVoices();
      var esV = voices.find(function (v) { return v.lang.startsWith('es'); });
      if (esV) u.voice = esV;
      u.onend = function () { idx++; next(); };
      u.onerror = function () { idx++; next(); };
      speechSynthesis.speak(u);
    }

    setTimeout(function () { speechSynthesis.resume(); next(); }, 100);
  }

  function toggleVoice() {
    voiceEnabled = !voiceEnabled;
    btnVoice.classList.toggle('active', voiceEnabled);
    btnVoice.innerHTML = voiceEnabled ? '<i class="fa-solid fa-volume-high"></i>' : '<i class="fa-solid fa-volume-xmark"></i>';
    if (!voiceEnabled) { speechSynthesis.cancel(); showToast('Narrador desactivado', 'info'); }
    else { showToast('Narrador activado', 'success'); if (speechSynthesis.getVoices().length === 0) speechSynthesis.getVoices(); }
  }

  if (typeof speechSynthesis !== 'undefined' && speechSynthesis.onvoiceschanged !== undefined) {
    speechSynthesis.onvoiceschanged = function () { speechSynthesis.getVoices(); };
  }

  /* ===========================================================
     SPEECH-TO-TEXT
     =========================================================== */
  function startSTT() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { showToast('Navegador no soporta reconocimiento de voz', 'error'); return; }
    recognition = new SR();
    recognition.lang = 'es-ES'; recognition.interimResults = true; recognition.continuous = false;
    recognition.onstart = function () { isRecording = true; btnMic.classList.add('recording'); showToast('Escuchando...', 'info'); };
    recognition.onresult = function (ev) { var t = ''; for (var i = ev.resultIndex; i < ev.results.length; i++) t += ev.results[i][0].transcript; chatInput.value = t; autoResize(); };
    recognition.onend = function () { isRecording = false; btnMic.classList.remove('recording'); if (chatInput.value.trim()) sendMessage(); };
    recognition.onerror = function (ev) { isRecording = false; btnMic.classList.remove('recording'); if (ev.error !== 'no-speech') showToast('Error de voz: ' + ev.error, 'error'); };
    recognition.start();
  }

  function stopSTT() {
    if (recognition) { recognition.stop(); isRecording = false; btnMic.classList.remove('recording'); }
  }

  /* ===========================================================
     ARCHIVOS ADJUNTOS
     =========================================================== */
  function handleFileSelect(e) {
    Array.from(e.target.files).forEach(function (file) {
      if (attachedFiles.length >= 5) { showToast('Maximo 5 archivos', 'error'); return; }
      attachedFiles.push(file);
    });
    renderFilePreview();
    fileInput.value = '';
  }

  function removeFile(index) { attachedFiles.splice(index, 1); renderFilePreview(); }
  function clearAttachedFiles() { attachedFiles = []; renderFilePreview(); }

  function renderFilePreview() {
    filePreviewBar.innerHTML = '';
    attachedFiles.forEach(function (file, i) {
      var size = file.size < 1024 ? file.size + ' B' : file.size < 1048576 ? (file.size / 1024).toFixed(1) + ' KB' : (file.size / 1048576).toFixed(1) + ' MB';
      var tag = document.createElement('div');
      tag.className = 'file-preview-tag';
      tag.innerHTML = '<i class="fa-solid fa-file"></i> ' + escapeHTML(file.name) + ' (' + size + ') <button class="remove-file" data-index="' + i + '"><i class="fa-solid fa-xmark"></i></button>';
      filePreviewBar.appendChild(tag);
    });
    filePreviewBar.querySelectorAll('.remove-file').forEach(function (btn) {
      btn.addEventListener('click', function () { removeFile(parseInt(btn.dataset.index)); });
    });
  }

  /* ===========================================================
     DESCARGAS
     =========================================================== */
  window.__copyMsg = function (btn, msgId) {
    var s = getSession();
    var m = s && s.messages.find(function (x) { return x.id === msgId; });
    if (!m) return;
    navigator.clipboard.writeText(m.rawText || m.content).then(function () {
      btn.innerHTML = '<i class="fa-solid fa-check"></i> Copiado';
      setTimeout(function () { btn.innerHTML = '<i class="fa-regular fa-copy"></i> Copiar'; }, 2000);
    });
  };

  window.__downloadMsg = function (msgId, format) {
    var s = getSession();
    var m = s && s.messages.find(function (x) { return x.id === msgId; });
    if (!m) return;
    var text = m.rawText || m.content;
    var content, mime, ext;
    if (format === 'md') { content = text; mime = 'text/markdown'; ext = 'md'; }
    else {
      content = text.replace(/<<<CHART:[^>]+>>>/g, '[Grafico]').replace(/<<<DATA:[\s\S]*?>>>/g, '').replace(/```[\s\S]*?```/g, function (mt) { return mt.replace(/```\w*\n?/g, '').trim(); }).replace(/[#*_~`|]/g, '');
      mime = 'text/plain'; ext = 'txt';
    }
    downloadBlob(content, 'gemini_' + Date.now() + '.' + ext, mime);
  };

  window.__copyCode = function (btn) {
    var w = btn.closest('.code-block-wrapper');
    var c = w && w.querySelector('code');
    if (!c) return;
    navigator.clipboard.writeText(c.textContent).then(function () {
      btn.innerHTML = '<i class="fa-solid fa-check"></i> Copiado';
      setTimeout(function () { btn.innerHTML = '<i class="fa-regular fa-copy"></i> Copiar'; }, 2000);
    });
  };

  window.__downloadCode = function (btn) {
    var w = btn.closest('.code-block-wrapper');
    var c = w && w.querySelector('code');
    var l = w && w.querySelector('.code-lang');
    if (!c) return;
    var lang = l ? l.textContent.trim().toLowerCase() : 'txt';
    downloadBlob(c.textContent, 'script_' + Date.now() + '.' + (LANG_EXTENSIONS[lang] || 'txt'), 'text/plain');
  };

  window.__downloadChart = function (chartId) {
    var canvas = document.getElementById(chartId);
    if (!canvas || !canvas._chartInstance) return;
    var a = document.createElement('a');
    a.href = canvas.toDataURL('image/png', 1.0);
    a.download = 'grafico_' + chartId + '.png';
    a.click();
    showToast('Grafico descargado', 'success');
  };

  function downloadBlob(content, filename, mime) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
    showToast('Descargado: ' + filename, 'success');
  }

  /* ===========================================================
     SIDEBAR
     =========================================================== */
  function renderSessions() {
    sessionsList.innerHTML = '';
    globalHistory.slice().reverse().forEach(function (session) {
      var item = document.createElement('div');
      item.className = 'session-item' + (session.id === currentSessionId ? ' active' : '');
      var mc = session.messages.filter(function (m) { return m.role === 'user'; }).length;
      item.innerHTML = '<span class="session-icon"><i class="fa-solid fa-message"></i></span>' +
        '<span class="session-title">' + escapeHTML(session.title) + '</span>' +
        '<span class="session-count">' + mc + '</span>' +
        '<button class="session-delete" data-id="' + session.id + '" aria-label="Eliminar"><i class="fa-solid fa-trash"></i></button>';
      item.addEventListener('click', function (e) {
        if (e.target.closest('.session-delete')) return;
        loadSession(session.id);
        closeSidebar();
      });
      sessionsList.appendChild(item);
    });
    sessionsList.querySelectorAll('.session-delete').forEach(function (btn) {
      btn.addEventListener('click', function (e) { e.stopPropagation(); deleteSession(btn.dataset.id); });
    });
  }

  function openSidebar() { sidebar.classList.add('open'); sidebarOverlay.classList.add('open'); }
  function closeSidebar() { sidebar.classList.remove('open'); sidebarOverlay.classList.remove('open'); }

  /* ===========================================================
     UTILIDADES
     =========================================================== */
  function escapeHTML(str) { var d = document.createElement('div'); d.textContent = str; return d.innerHTML; }
  function autoResize() { chatInput.style.height = 'auto'; chatInput.style.height = Math.min(chatInput.scrollHeight, 150) + 'px'; }
  function scrollToBottom() { requestAnimationFrame(function () { chatMain.scrollTop = chatMain.scrollHeight; }); }

  /* ===========================================================
     EVENTOS
     =========================================================== */
  function bindEvents() {
    btnSend.addEventListener('click', sendMessage);
    chatInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
    });
    btnNewChat.addEventListener('click', function () { speechSynthesis.cancel(); createNewSession(); chatInput.focus(); });
    btnAttach.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', handleFileSelect);
    btnMic.addEventListener('click', function () { if (isRecording) stopSTT(); else startSTT(); });
    btnHamburger.addEventListener('click', openSidebar);
    btnCloseSidebar.addEventListener('click', closeSidebar);
    sidebarOverlay.addEventListener('click', closeSidebar);
    btnClearAll.addEventListener('click', function () {
      if (!globalHistory.length) return;
      globalHistory = []; chartInstances = {};
      saveHistory(); createNewSession();
      showToast('Historial eliminado', 'info');
      closeSidebar();
    });
    btnVoice.addEventListener('click', toggleVoice);
    modalSave.addEventListener('click', saveApiKey);
    modalCancel.addEventListener('click', hideModal);
    modalClose.addEventListener('click', hideModal);
    modalOverlay.addEventListener('click', function (e) { if (e.target === modalOverlay) hideModal(); });
    modalApiKey.addEventListener('keydown', function (e) { if (e.key === 'Enter') saveApiKey(); });
    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey && e.shiftKey && e.key === 'N') { e.preventDefault(); createNewSession(); }
    });
  }

  /* ===========================================================
     ARRANQUE
     =========================================================== */
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', init); }
  else { init(); }
})();
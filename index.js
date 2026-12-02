/**
 * 剧情弹幕 — TauriTavern / SillyTavern 扩展
 * 纯 ES Module，无构建依赖。
 *
 * 安装：把本文件夹放到 data/extensions/third-party/tt-danmaku/
 * 入口：manifest.json -> index.js + style.css
 */

const SETTINGS_KEY = 'ttd_settings_v1';
const SCRIPT_URL = '../../../../script.js';

const DEFAULT_SETTINGS = {
  enabled: false,
  mode: 'ai',        // ai | local
  trigger: 'batch',  // every | batch | manual
  count: 6,
  speed: 100,        // px / 秒
  opacity: 0.92,
  fontSize: 16,
  cooldown: 20000,   // 自动弹幕冷却，毫秒
};

const SYSTEM_PROMPT =
  '你是一个中文弹幕生成器。只输出弹幕文本，每行一条；' +
  '不要编号、引号、解释、开场白或结尾。';

const LOCAL_POOL = [
  '这剧情我熟，但还是想看',
  '前方高能预警',
  '磕到了磕到了',
  '这波操作我给满分',
  '编剧出来挨夸',
  '气氛突然暧昧了起来',
  '我不理解但我大受震撼',
  '细节，全是细节',
  '这句台词可以截图了',
  '有人注意到{char}的表情吗',
  '我宣布这是名场面',
  '别停，继续',
  '好家伙，直接好家伙',
  '这转折我没想到',
  '空气突然安静',
  '救命，好会',
  '这就是我熬夜的理由',
  '{char}：我太难了',
  '弹幕护体',
  '前排围观',
  '这段我能看十遍',
  '导演，加鸡腿',
  '我就知道会这样',
  '不对劲，十分不对劲',
  '这氛围感拉满了',
  '谁懂啊，家人们',
  '请继续保持',
  '我嘴角压不住了',
  '这俩人绝对有戏',
  '别刀我，求求了',
  '名场面预定',
  '我现在就要看到下一段',
  '这就是我追更的动力',
  '内心戏好多，我喜欢',
  '镜头给到{char}',
  '全体起立',
  '这波不亏',
  '截图了，当壁纸',
  '我宣布我站这边',
  '再靠近一点',
];

let ctx = null;
let settings = { ...DEFAULT_SETTINGS };

let layerEl = null;
let panelEl = null;
let fabEl = null;

let laneHeight = 34;
let laneNext = [];
let active = new Set();

let msgCounter = 0;
let lastRunAt = 0;
let busy = false;
let burstTimer = null;
let burstSeq = 0;
let rectObserver = null;
let rectAttempts = 0;

const fnCache = new Map();

/* ------------------------------- 工具 ------------------------------- */

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function byId(id) {
  return document.getElementById(id);
}

function waitFor(fn, timeout = 15000, interval = 200) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const tick = () => {
      let value = null;
      try {
        value = fn();
      } catch {
        value = null;
      }
      if (value) {
        resolve(value);
        return;
      }
      if (Date.now() - startedAt > timeout) {
        resolve(null);
        return;
      }
      setTimeout(tick, interval);
    };
    tick();
  });
}

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/* ------------------------------ 设置 ------------------------------- */

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return normalizeSettings(raw ? JSON.parse(raw) : {});
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function normalizeSettings(input) {
  const out = { ...DEFAULT_SETTINGS, ...(input || {}) };
  out.enabled = !!out.enabled;
  out.mode = out.mode === 'local' ? 'local' : 'ai';
  out.trigger = ['every', 'batch', 'manual'].includes(out.trigger) ? out.trigger : 'batch';
  out.count = clamp(Math.round(Number(out.count) || 6), 3, 12);
  out.speed = clamp(Math.round(Number(out.speed) || 100), 50, 180);
  out.opacity = clamp(Number(out.opacity) || 0.92, 0.3, 1);
  out.fontSize = clamp(Math.round(Number(out.fontSize) || 16), 12, 26);
  out.cooldown = clamp(Math.round(Number(out.cooldown) || 20000), 5000, 120000);
  return out;
}

function persist() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* localStorage 不可用时忽略 */
  }
  if (layerEl) {
    layerEl.style.opacity = String(settings.opacity);
  }
}

/* --------------------------- 宿主上下文 ---------------------------- */

async function resolveContext() {
  try {
    const context = globalThis.SillyTavern?.getContext?.();
    if (context) {
      return context;
    }
  } catch (error) {
    console.warn('[剧情弹幕] SillyTavern.getContext() 失败：', error);
  }

  try {
    const mod = await import(SCRIPT_URL);
    if (typeof mod.getContext === 'function') {
      return mod.getContext();
    }
  } catch (error) {
    console.warn('[剧情弹幕] 无法加载 script.js：', error);
  }

  return null;
}

async function resolveFunction(name) {
  if (fnCache.has(name)) {
    return fnCache.get(name);
  }

  let fn = null;
  if (ctx && typeof ctx[name] === 'function') {
    fn = ctx[name].bind(ctx);
  }

  if (!fn) {
    try {
      const mod = await import(SCRIPT_URL);
      if (typeof mod[name] === 'function') {
        fn = mod[name];
      }
    } catch {
      /* 上下文里没有，动态导入也失败，走本地模式 */
    }
  }

  fnCache.set(name, fn);
  return fn;
}

/* ------------------------------ UI -------------------------------- */

function mountUI() {
  if (byId('ttd-fab')) {
    return;
  }

  document.body.insertAdjacentHTML(
    'beforeend',
    `
    <button id="ttd-fab" type="button" aria-label="剧情弹幕" aria-pressed="false" title="剧情弹幕">弹</button>
    <div id="ttd-panel" role="dialog" aria-label="剧情弹幕设置">
      <div class="ttd-head">
        <span class="ttd-title">剧情弹幕</span>
        <span class="ttd-status" id="ttd-status">待命</span>
        <button class="ttd-x" id="ttd-close" type="button" aria-label="关闭">×</button>
      </div>

      <label class="ttd-row"><span>启用弹幕</span><input type="checkbox" id="ttd-enabled"></label>

      <label class="ttd-row"><span>弹幕来源</span>
        <select id="ttd-mode">
          <option value="ai">AI 按剧情生成</option>
          <option value="local">本地模板</option>
        </select>
      </label>

      <label class="ttd-row"><span>触发时机</span>
        <select id="ttd-trigger">
          <option value="every">每条 AI 消息</option>
          <option value="batch">每 3 条 AI 消息</option>
          <option value="manual">仅手动</option>
        </select>
      </label>

      <label class="ttd-row"><span>每波条数 <b id="ttd-count-val">6</b></span>
        <input type="range" id="ttd-count" min="3" max="12" step="1">
      </label>

      <label class="ttd-row"><span>速度</span>
        <input type="range" id="ttd-speed" min="50" max="180" step="5">
      </label>

      <label class="ttd-row"><span>透明度</span>
        <input type="range" id="ttd-opacity" min="30" max="100" step="5">
      </label>

      <label class="ttd-row"><span>字号</span>
        <input type="range" id="ttd-font" min="12" max="26" step="1">
      </label>

      <div class="ttd-actions">
        <button id="ttd-burst" type="button">来一波</button>
        <button id="ttd-clear" type="button">清屏</button>
      </div>

      <p class="ttd-hint">AI 模式会额外调用一次当前模型，可能产生费用；生成失败会自动改用本地弹幕。</p>
    </div>
    <div id="ttd-layer" aria-hidden="true"></div>
    `,
  );

  fabEl = byId('ttd-fab');
  panelEl = byId('ttd-panel');
  layerEl = byId('ttd-layer');
}

function bindControls() {
  fabEl.addEventListener('click', () => togglePanel());

  byId('ttd-close').addEventListener('click', () => togglePanel(false));

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      togglePanel(false);
    }
  });

  byId('ttd-enabled').addEventListener('change', (event) => {
    settings.enabled = !!event.target.checked;
    persist();
    applyEnabled(true);
  });

  byId('ttd-mode').addEventListener('change', (event) => {
    settings.mode = event.target.value === 'local' ? 'local' : 'ai';
    persist();
  });

  byId('ttd-trigger').addEventListener('change', (event) => {
    settings.trigger = ['every', 'batch', 'manual'].includes(event.target.value)
      ? event.target.value
      : 'batch';
    msgCounter = 0;
    persist();
  });

  byId('ttd-count').addEventListener('input', (event) => {
    settings.count = clamp(parseInt(event.target.value, 10) || 6, 3, 12);
    byId('ttd-count-val').textContent = String(settings.count);
    persist();
  });

  byId('ttd-speed').addEventListener('input', (event) => {
    settings.speed = clamp(parseInt(event.target.value, 10) || 100, 50, 180);
    persist();
  });

  byId('ttd-opacity').addEventListener('input', (event) => {
    settings.opacity = clamp((parseInt(event.target.value, 10) || 92) / 100, 0.3, 1);
    persist();
  });

  byId('ttd-font').addEventListener('input', (event) => {
    settings.fontSize = clamp(parseInt(event.target.value, 10) || 16, 12, 26);
    persist();
    syncLayerRect(true);
  });

  byId('ttd-burst').addEventListener('click', () => runBurst(true));

  byId('ttd-clear').addEventListener('click', () => {
    clearAll();
    setStatus('已清屏');
  });
}

function applySettingsToUI() {
  byId('ttd-enabled').checked = settings.enabled;
  byId('ttd-mode').value = settings.mode;
  byId('ttd-trigger').value = settings.trigger;
  byId('ttd-count').value = settings.count;
  byId('ttd-count-val').textContent = String(settings.count);
  byId('ttd-speed').value = settings.speed;
  byId('ttd-opacity').value = Math.round(settings.opacity * 100);
  byId('ttd-font').value = settings.fontSize;
}

function togglePanel(force) {
  if (!panelEl) {
    return;
  }
  const open = typeof force === 'boolean' ? force : !panelEl.classList.contains('open');
  panelEl.classList.toggle('open', open);
  fabEl?.setAttribute('aria-expanded', String(open));
}

function setStatus(text) {
  const node = byId('ttd-status');
  if (node) {
    node.textContent = text;
  }
}

function applyEnabled(announce) {
  if (!layerEl) {
    return;
  }

  layerEl.style.display = settings.enabled ? 'block' : 'none';
  layerEl.style.opacity = String(settings.opacity);
  fabEl?.classList.toggle('on', settings.enabled);
  fabEl?.setAttribute('aria-pressed', String(settings.enabled));

  if (!settings.enabled) {
    clearAll();
    return;
  }

  syncLayerRect(true);

  if (announce) {
    showBurst(['弹幕已开启', '来一波试试']);
  }
}

/* ---------------------------- 弹幕层 ------------------------------ */

function syncLayerRect(force = false) {
  if (!layerEl) {
    return false;
  }

  const chat = byId('chat');
  if (!chat) {
    return false;
  }

  const rect = chat.getBoundingClientRect();
  if (rect.width < 80 || rect.height < 80) {
    return false;
  }

  layerEl.style.left = `${Math.round(rect.left)}px`;
  layerEl.style.top = `${Math.round(rect.top)}px`;
  layerEl.style.width = `${Math.round(rect.width)}px`;
  layerEl.style.height = `${Math.round(rect.height)}px`;

  const nextLaneHeight = Math.max(26, Math.round(settings.fontSize * 2.1));
  const nextLaneCount = Math.max(3, Math.floor((rect.height * 0.82) / nextLaneHeight));

  if (force || nextLaneHeight !== laneHeight || nextLaneCount !== laneNext.length) {
    laneHeight = nextLaneHeight;
    laneNext = new Array(nextLaneCount).fill(0);
  }

  return true;
}

function spawn(text) {
  if (!settings.enabled || !layerEl) {
    return;
  }
  if (!syncLayerRect()) {
    return;
  }

  const clean = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);

  if (!clean) {
    return;
  }

  if (active.size >= 48) {
    const oldest = active.values().next().value;
    if (oldest) {
      removeEntry(oldest);
    }
  }

  const node = document.createElement('div');
  node.className = 'ttd-item';
  node.textContent = clean;
  node.style.fontSize = `${settings.fontSize}px`;
  node.style.top = '0px';
  node.style.transform = 'translateX(0px)';
  node.style.visibility = 'hidden';
  layerEl.appendChild(node);

  const width = node.offsetWidth;
  const viewWidth = layerEl.clientWidth;
  const now = performance.now();

  let lane = 0;
  let earliest = Infinity;
  for (let i = 0; i < laneNext.length; i++) {
    if (laneNext[i] < earliest) {
      earliest = laneNext[i];
      lane = i;
    }
  }

  const start = Math.max(now, earliest);
  if (start - now > 8000) {
    node.remove();
    setTimeout(() => spawn(clean), 3000);
    return;
  }

  const speed = Math.max(30, settings.speed);

  node.style.visibility = '';
  node.style.top = `${Math.round(lane * laneHeight + 6)}px`;
  node.style.transform = `translateX(${viewWidth}px)`;

  const duration = Math.max(2200, ((viewWidth + width) / speed) * 1000);
  laneNext[lane] = start + ((width + 36) / speed) * 1000;

  const anim = node.animate(
    [
      { transform: `translateX(${viewWidth}px)` },
      { transform: `translateX(${-width - 12}px)` },
    ],
    {
      duration,
      delay: Math.max(0, start - now),
      easing: 'linear',
      fill: 'backwards',
    },
  );

  const entry = { node, anim };
  active.add(entry);

  anim.onfinish = () => {
    node.remove();
    active.delete(entry);
  };
}

function removeEntry(entry) {
  try {
    entry.anim.cancel();
  } catch {
    /* 动画可能已结束 */
  }
  entry.node.remove();
  active.delete(entry);
}

function clearAll() {
  burstSeq += 1;
  for (const entry of [...active]) {
    removeEntry(entry);
  }
  active.clear();
  laneNext = laneNext.map(() => 0);
}

function showBurst(texts) {
  const seq = ++burstSeq;
  texts.forEach((text, index) => {
    const delay = index * (420 + Math.random() * 380);
    setTimeout(() => {
      if (seq !== burstSeq || !settings.enabled) {
        return;
      }
      spawn(text);
    }, delay);
  });
}

/* --------------------------- 内容生成 ------------------------------ */

function getChatMessages() {
  return Array.isArray(ctx?.chat) ? ctx.chat.filter((m) => m && !m.is_system) : [];
}

function getLastMessage() {
  const messages = getChatMessages();
  return messages.length ? messages[messages.length - 1] : null;
}

function pickCharacterName() {
  const messages = getChatMessages();
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message.is_user && message.name) {
      return String(message.name).slice(0, 12);
    }
  }
  return String(ctx?.name2 || 'TA').slice(0, 12);
}

function buildExcerpt() {
  const messages = getChatMessages().slice(-6);
  if (!messages.length) {
    return '';
  }

  const lines = messages.map((message) => {
    const name =
      message.name ||
      (message.is_user ? ctx?.name1 || '用户' : ctx?.name2 || '角色');
    const text = String(message.mes || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 320);
    return `${name}：${text}`;
  });

  return lines.join('\n').slice(-2400);
}

function buildPrompt(count, excerpt) {
  return [
    `阅读下面的角色扮演剧情，写 ${count} 条观众会发的弹幕。`,
    '要求：',
    '1. 每条 6~24 个汉字，口语化，有情绪：吐槽、磕到了、惊呼、玩梗、站队都可以；',
    '2. 必须结合片段里的具体人物、动作、台词或气氛，不要写通用废话；',
    '3. 不要复述原文，不要替角色说话；',
    '4. 一行一条，不要编号和引号。',
    '',
    '【剧情片段】',
    excerpt,
  ].join('\n');
}

function parseLines(raw, max) {
  if (!raw) {
    return [];
  }

  const text = String(raw).trim();
  let parts = text.split(/\r?\n/);
  if (parts.length <= 1) {
    parts = text.split(/[。！？!?；;]+/);
  }

  const seen = new Set();
  const out = [];

  for (const part of parts) {
    let line = part
      .replace(/^\s*(?:[-*•·]|\d+\s*[.、)]|[（(]\s*\d+\s*[)）])\s*/, '')
      .replace(/\*\*/g, '')
      .replace(/^[「“"'《【\[]+/, '')
      .replace(/[」”"'》】\]]+$/, '')
      .trim();

    if (line.length < 3 || line.length > 34) {
      continue;
    }

    if (/^(弹幕|观众|输出|好的|当然)[:：]/.test(line)) {
      line = line.replace(/^[^:：]{1,6}[:：]\s*/, '').trim();
    }

    if (line.length < 3 || seen.has(line)) {
      continue;
    }

    seen.add(line);
    out.push(line);

    if (out.length >= max) {
      break;
    }
  }

  return out;
}

function localComments(count) {
  const pool = [...LOCAL_POOL];
  const lastText = String(getLastMessage()?.mes || '');

  if (/[?？]/.test(lastText)) {
    pool.push('等等，什么情况', '我也想问');
  }
  if (/笑|哈哈|草/.test(lastText)) {
    pool.push('哈哈哈哈绷不住了');
  }
  if (/亲|吻|抱|贴|搂/.test(lastText)) {
    pool.push('啊啊啊啊啊', '磕到了磕到了');
  }
  if (/哭|泪|难过|心疼/.test(lastText)) {
    pool.push('别哭，我心疼');
  }
  if (/死|血|杀|危险/.test(lastText)) {
    pool.push('别啊——', '编剧你没有心');
  }
  if (/[!！]/.test(lastText)) {
    pool.push('好家伙');
  }

  shuffle(pool);
  const name = pickCharacterName();

  return pool
    .slice(0, count)
    .map((line) => line.split('{char}').join(name));
}

async function callModel(prompt, count) {
  const responseLength = Math.max(240, count * 48);

  const generateRaw = await resolveFunction('generateRaw');
  if (generateRaw) {
    try {
      const result = await generateRaw({
        prompt,
        systemPrompt: SYSTEM_PROMPT,
        responseLength,
      });
      if (typeof result === 'string' && result.trim()) {
        return result.trim();
      }
    } catch (error) {
      console.warn('[剧情弹幕] generateRaw 调用失败：', error);
    }
  }

  const generateQuietPrompt = await resolveFunction('generateQuietPrompt');
  if (generateQuietPrompt) {
    try {
      const result = await generateQuietPrompt({
        quietPrompt: `${SYSTEM_PROMPT}\n\n${prompt}`,
        quietName: '弹幕',
        responseLength,
      });
      if (typeof result === 'string' && result.trim()) {
        return result.trim();
      }
    } catch (error) {
      console.warn('[剧情弹幕] generateQuietPrompt 对象参数失败，尝试旧签名：', error);
      try {
        const result = await generateQuietPrompt(prompt, '弹幕');
        if (typeof result === 'string' && result.trim()) {
          return result.trim();
        }
      } catch (fallbackError) {
        console.warn('[剧情弹幕] generateQuietPrompt 调用失败：', fallbackError);
      }
    }
  }

  return '';
}

async function runBurst(manual) {
  if (!settings.enabled) {
    setStatus('先打开启用开关');
    return;
  }
  if (busy) {
    return;
  }

  const now = Date.now();
  if (!manual && now - lastRunAt < settings.cooldown) {
    return;
  }

  busy = true;
  lastRunAt = now;

  try {
    const excerpt = buildExcerpt();
    let texts = [];

    if (settings.mode === 'ai' && excerpt) {
      setStatus('AI 正在生成弹幕…');
      const raw = await callModel(buildPrompt(settings.count, excerpt), settings.count);
      texts = parseLines(raw, settings.count);

      if (texts.length < Math.min(2, settings.count)) {
        setStatus('AI 未返回可用弹幕，已切本地模板');
        texts = localComments(settings.count);
      } else {
        setStatus(`本波 ${texts.length} 条`);
      }
    } else {
      texts = localComments(settings.count);
      setStatus(`本波 ${texts.length} 条`);
    }

    if (settings.enabled && texts.length) {
      showBurst(texts);
    }
  } catch (error) {
    console.error('[剧情弹幕] 生成失败：', error);
    setStatus('生成失败，已用本地模板');
    if (settings.enabled) {
      showBurst(localComments(settings.count));
    }
  } finally {
    busy = false;
  }
}

/* ----------------------------- 事件 ------------------------------- */

function onMessageReceived() {
  if (!settings.enabled) {
    return;
  }

  msgCounter += 1;

  if (settings.trigger === 'manual') {
    return;
  }
  if (settings.trigger === 'batch' && msgCounter % 3 !== 0) {
    return;
  }
  if (Date.now() - lastRunAt < settings.cooldown) {
    return;
  }

  clearTimeout(burstTimer);
  burstTimer = setTimeout(() => {
    if (settings.enabled) {
      runBurst(false);
    }
  }, 1500);
}

function onChatChanged() {
  clearTimeout(burstTimer);
  clearAll();
  msgCounter = 0;
  lastRunAt = 0;
  setStatus('待命');
}

function wireEvents() {
  const eventSource = ctx?.eventSource;
  const eventTypes = ctx?.eventTypes || ctx?.event_types || {};

  if (!eventSource || typeof eventSource.on !== 'function') {
    console.warn('[剧情弹幕] 未找到 eventSource，自动弹幕不可用');
    return;
  }

  eventSource.on(eventTypes.MESSAGE_RECEIVED || 'message_received', onMessageReceived);
  eventSource.on(eventTypes.CHAT_CHANGED || 'chat_changed', onChatChanged);
}

function startRectSync() {
  const attach = () => {
    const chat = byId('chat');
    if (!chat) {
      rectAttempts += 1;
      if (rectAttempts < 30) {
        setTimeout(attach, 1200);
      }
      return;
    }

    syncLayerRect(true);

    if (!rectObserver && 'ResizeObserver' in window) {
      rectObserver = new ResizeObserver(() => syncLayerRect(false));
      rectObserver.observe(chat);
    }
  };

  attach();

  window.addEventListener('resize', () => syncLayerRect(false));
  globalThis.visualViewport?.addEventListener('resize', () => syncLayerRect(false));
}

/* ----------------------------- 启动 ------------------------------- */

(async function main() {
  const body = await waitFor(() => document.body);
  if (!body) {
    return;
  }

  ctx = await resolveContext();
  settings = loadSettings();

  mountUI();
  bindControls();
  applySettingsToUI();
  applyEnabled(false);
  setStatus(ctx ? '待命' : '未连接聊天，仅本地弹幕可用');

  if (ctx) {
    wireEvents();
  }

  startRectSync();
})();

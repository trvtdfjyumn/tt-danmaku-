/**
 * 剧情弹幕 v0.4 — TauriTavern / SillyTavern 扩展
 * 纯 ES Module，无构建依赖。
 *
 * 安装：data/default-user/extensions/tt-danmaku/
 * 入口：manifest.json -> index.js + style.css
 */

const SETTINGS_KEY = 'ttd_settings_v3';
const LEGACY_KEY = 'ttd_settings_v2';
const SCRIPT_URL = '../../../../script.js';

const DEFAULT_PROMPT = `你是直播间的弹幕观众。阅读下面的剧情片段，写 {count} 条观众会发的弹幕。
要求：
1. 每条 6~24 个汉字，口语化，有情绪：吐槽、磕到了、惊呼、玩梗、站队都可以；
2. 必须结合片段里的具体人物、动作、台词或气氛，不要写通用废话；
3. 不要复述原文，不要替角色说话；
4. 一行一条，不要编号和引号。

【剧情片段】
{story}`;

const DEFAULT_SETTINGS = {
  enabled: false,
  mode: 'ai',            // ai | local
  trigger: 'story',      // story | batch | manual
  loop: true,
  clearOnAdvance: true,  // 新剧情时清掉旧弹幕
  count: 8,
  giftRatio: 30,
  area: 45,
  speed: 100,
  opacity: 0.92,
  fontSize: 16,
  cooldown: 20000,
  gap: 3,
  customPrompt: DEFAULT_PROMPT,
};

const SYSTEM_PROMPT =
  '你是一个中文弹幕生成器。只输出弹幕文本，每行一条；' +
  '不要编号、引号、解释、开场白或结尾。';

const COLORS = [
  '#ffffff', '#ffd166', '#8be9fd', '#a3f7bf',
  '#ffb3d9', '#ff9f7f', '#c4b5fd', '#f7f4a0',
];

const NAME_POOL = [
  '柠檬汽水', '半夜追更', '不想上班', '橘子味的风', '阿茶',
  '路过的猫', '小满', '枫叶', '星野', '一只鹅',
  '熬夜冠军', '咕咕咕', '小狗不许动', '云朵', '月亮邮差',
  '奶盖', '西瓜冰', '夜航班', '匿名观众', '路人甲',
];

const GIFTS = [
  { icon: '💗', name: '小心心', price: 1 },
  { icon: '🌶️', name: '辣条', price: 5 },
  { icon: '🍭', name: '棒棒糖', price: 10 },
  { icon: '🌷', name: '小花花', price: 20 },
  { icon: '🧋', name: '奶茶', price: 50 },
  { icon: '🍰', name: '蛋糕', price: 100 },
  { icon: '🚀', name: '火箭', price: 500 },
  { icon: '🏰', name: '城堡', price: 1000 },
  { icon: '🎡', name: '嘉年华', price: 3000 },
];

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

const MAX_ACTIVE = 70;
const MAX_WAIT_MS = 12000;
const MAX_RETRY = 3;

let ctx = null;
let settings = { ...DEFAULT_SETTINGS };

let layerEl = null;
let panelEl = null;
let fabEl = null;

let laneHeight = 32;
let laneCount = 6;
let areaTop = 0;
let laneNext = [];

let active = new Set();
let pendingCount = 0;
let gen = 0;

let lastBatch = [];
let cycleSeq = 0;
let cycleTimers = [];
let cyclePoll = null;

let msgCounter = 0;
let lastRunAt = 0;
let busy = false;
let queuedRun = null;
let pendingTimer = null;
let promptSaveTimer = null;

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

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

/* ------------------------------ 设置 ------------------------------- */

function loadSettings() {
  let raw = null;
  try {
    raw = localStorage.getItem(SETTINGS_KEY) || localStorage.getItem(LEGACY_KEY);
  } catch {
    raw = null;
  }

  if (!raw) {
    return { ...DEFAULT_SETTINGS };
  }

  try {
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function normalizeSettings(input) {
  const out = { ...DEFAULT_SETTINGS, ...(input || {}) };
  out.enabled = !!out.enabled;
  out.loop = !!out.loop;
  out.clearOnAdvance = !!out.clearOnAdvance;
  out.mode = out.mode === 'local' ? 'local' : 'ai';

  if (!['story', 'batch', 'manual'].includes(out.trigger)) {
    out.trigger = out.trigger === 'every' ? 'story' : 'batch';
  }

  out.count = clamp(Math.round(Number(out.count) || 8), 1, 50);
  out.giftRatio = clamp(Math.round(Number(out.giftRatio) || 0), 0, 100);
  out.area = clamp(Math.round(Number(out.area) || 45), 20, 75);
  out.speed = clamp(Math.round(Number(out.speed) || 100), 50, 180);
  out.opacity = clamp(Number(out.opacity) || 0.92, 0.3, 1);
  out.fontSize = clamp(Math.round(Number(out.fontSize) || 16), 12, 26);
  out.cooldown = clamp(Math.round(Number(out.cooldown) || 20000), 5000, 120000);
  out.gap = clamp(Math.round(Number(out.gap) || 3), 1, 30);
  out.customPrompt =
    typeof out.customPrompt === 'string' && out.customPrompt.trim()
      ? out.customPrompt.slice(0, 4000)
      : DEFAULT_PROMPT;

  return out;
}

function persist() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* 忽略 */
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
      /* 走本地模式 */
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
          <option value="story">剧情推进时自动</option>
          <option value="batch">每 3 条 AI 消息</option>
          <option value="manual">仅手动</option>
        </select>
      </label>

      <label class="ttd-row"><span>新剧情清屏</span><input type="checkbox" id="ttd-clear-advance"></label>

      <label class="ttd-row"><span>循环飘动</span><input type="checkbox" id="ttd-loop"></label>

      <label class="ttd-row"><span>循环间隔 <b id="ttd-gap-val">3s</b></span>
        <input type="range" id="ttd-gap" min="1" max="30" step="1">
      </label>

      <label class="ttd-row"><span>每波条数</span>
        <input type="number" id="ttd-count" min="1" max="50" step="1" inputmode="numeric">
      </label>

      <label class="ttd-row"><span>礼物比例 <b id="ttd-gift-val">30%</b></span>
        <input type="range" id="ttd-gift" min="0" max="100" step="5">
      </label>

      <label class="ttd-row"><span>下方占比 <b id="ttd-area-val">45%</b></span>
        <input type="range" id="ttd-area" min="20" max="75" step="5">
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

      <div class="ttd-prompt-head">
        <span>提示词</span>
        <button id="ttd-prompt-reset" type="button">恢复默认</button>
      </div>
      <textarea id="ttd-prompt" class="ttd-textarea" rows="6" spellcheck="false"
        placeholder="用 {count} 表示条数、{story} 表示剧情片段、{char} 表示角色名"></textarea>
      <p class="ttd-hint">可用占位符：{count} 条数、{story} 剧情片段、{char} 角色名。没写 {story} 会自动把片段附在末尾。</p>

      <div class="ttd-actions">
        <button id="ttd-burst" type="button">来一波</button>
        <button id="ttd-clear" type="button">清屏</button>
      </div>

      <p class="ttd-hint">「新剧情清屏」只作用于剧情推进和每 3 条自动触发；手动按「来一波」会叠加在现有弹幕上。循环飘动重复播放上一批内容，不会重复调用模型。</p>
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

  byId('ttd-clear-advance').addEventListener('change', (event) => {
    settings.clearOnAdvance = !!event.target.checked;
    persist();
  });

  byId('ttd-loop').addEventListener('change', (event) => {
    settings.loop = !!event.target.checked;
    persist();
    if (!settings.enabled) {
      return;
    }
    if (!settings.loop) {
      stopCycle();
    } else if (lastBatch.length) {
      playBatch(lastBatch);
    }
  });

  byId('ttd-mode').addEventListener('change', (event) => {
    settings.mode = event.target.value === 'local' ? 'local' : 'ai';
    persist();
  });

  byId('ttd-trigger').addEventListener('change', (event) => {
    settings.trigger = ['story', 'batch', 'manual'].includes(event.target.value)
      ? event.target.value
      : 'story';
    msgCounter = 0;
    persist();
  });

  byId('ttd-gap').addEventListener('input', (event) => {
    settings.gap = clamp(parseInt(event.target.value, 10) || 3, 1, 30);
    byId('ttd-gap-val').textContent = `${settings.gap}s`;
    persist();
  });

  byId('ttd-count').addEventListener('change', (event) => {
    settings.count = clamp(parseInt(event.target.value, 10) || 1, 1, 50);
    event.target.value = String(settings.count);
    persist();
  });

  byId('ttd-gift').addEventListener('input', (event) => {
    settings.giftRatio = clamp(parseInt(event.target.value, 10) || 0, 0, 100);
    byId('ttd-gift-val').textContent = `${settings.giftRatio}%`;
    persist();
  });

  byId('ttd-area').addEventListener('input', (event) => {
    settings.area = clamp(parseInt(event.target.value, 10) || 45, 20, 75);
    byId('ttd-area-val').textContent = `${settings.area}%`;
    persist();
    syncLayerRect(true);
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

  const promptEl = byId('ttd-prompt');
  promptEl.addEventListener('input', () => {
    settings.customPrompt = promptEl.value.slice(0, 4000);
    clearTimeout(promptSaveTimer);
    promptSaveTimer = setTimeout(persist, 400);
  });

  byId('ttd-prompt-reset').addEventListener('click', () => {
    settings.customPrompt = DEFAULT_PROMPT;
    byId('ttd-prompt').value = DEFAULT_PROMPT;
    persist();
    setStatus('提示词已恢复默认');
  });

  byId('ttd-burst').addEventListener('click', () => runBurst(true));

  byId('ttd-clear').addEventListener('click', () => {
    clearAll();
    setStatus('已清屏');
  });
}

function applySettingsToUI() {
  byId('ttd-enabled').checked = settings.enabled;
  byId('ttd-clear-advance').checked = settings.clearOnAdvance;
  byId('ttd-loop').checked = settings.loop;
  byId('ttd-mode').value = settings.mode;
  byId('ttd-trigger').value = settings.trigger;
  byId('ttd-gap').value = settings.gap;
  byId('ttd-gap-val').textContent = `${settings.gap}s`;
  byId('ttd-count').value = String(settings.count);
  byId('ttd-gift').value = settings.giftRatio;
  byId('ttd-gift-val').textContent = `${settings.giftRatio}%`;
  byId('ttd-area').value = settings.area;
  byId('ttd-area-val').textContent = `${settings.area}%`;
  byId('ttd-speed').value = settings.speed;
  byId('ttd-opacity').value = Math.round(settings.opacity * 100);
  byId('ttd-font').value = settings.fontSize;
  byId('ttd-prompt').value = settings.customPrompt;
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
    if (settings.loop && lastBatch.length) {
      playBatch(lastBatch);
    } else {
      quickBurst(['弹幕已开启', '来一波试试']);
    }
  }
}

/* ---------------------------- 弹幕层 ------------------------------ */

function syncLayerRect(force = false) {
  if (!layerEl) {
    return false;
  }

  const chat = byId('chat') || byId('chat_container');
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

  const share = clamp(settings.area, 20, 75) / 100;
  const nextAreaTop = Math.round(rect.height * (1 - share));
  const nextLaneHeight = Math.max(24, Math.round(settings.fontSize * 1.85));
  const nextLaneCount = Math.max(
    2,
    Math.floor((rect.height - nextAreaTop - 6) / nextLaneHeight),
  );

  if (force || laneNext.length !== nextLaneCount) {
    laneNext = new Array(nextLaneCount).fill(0);
  }

  laneHeight = nextLaneHeight;
  laneCount = nextLaneCount;
  areaTop = nextAreaTop;

  return true;
}

function giftTier(gift) {
  if (gift.price >= 1000) {
    return 5;
  }
  if (gift.price >= 500) {
    return 4;
  }
  if (gift.price >= 100) {
    return 3;
  }
  if (gift.price >= 20) {
    return 2;
  }
  return 1;
}

function pickGift() {
  const weights = GIFTS.map((gift) => 1 / Math.pow(gift.price, 0.35));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let roll = Math.random() * total;
  for (let i = 0; i < GIFTS.length; i++) {
    roll -= weights[i];
    if (roll <= 0) {
      return GIFTS[i];
    }
  }
  return GIFTS[0];
}

function buildGiftItem() {
  const gift = pickGift();
  const qty = gift.price <= 20 ? 1 + Math.floor(Math.random() * 9) : 1;
  return {
    kind: 'gift',
    gift,
    qty,
    user: pick(NAME_POOL),
  };
}

function evictOldest() {
  const oldest = active.values().next().value;
  if (oldest) {
    removeEntry(oldest);
  }
}

function spawn(item, attempt = 0, myGen = gen) {
  if (!settings.enabled || !layerEl) {
    return;
  }
  if (myGen !== gen) {
    return;
  }
  if (!syncLayerRect()) {
    return;
  }

  if (layerEl.clientWidth < 40 || layerEl.clientHeight < 40) {
    return;
  }

  if (active.size >= MAX_ACTIVE) {
    evictOldest();
  }

  const isGift = item.kind === 'gift';
  const node = document.createElement('div');
  node.className = 'ttd-item';

  let size;
  if (isGift) {
    node.classList.add('ttd-gift', `g${giftTier(item.gift)}`);
    size = settings.fontSize * (1.05 + Math.random() * 0.3);
  } else {
    node.style.color = pick(COLORS);
    size = settings.fontSize * (0.85 + Math.random() * 0.45);
  }
  node.style.fontSize = `${Math.round(size)}px`;

  if (isGift) {
    const icon = document.createElement('span');
    icon.className = 'ttd-gicon';
    icon.textContent = item.gift.icon;

    const user = document.createElement('span');
    user.className = 'ttd-user';
    user.textContent = item.user;

    const label = document.createElement('span');
    label.textContent = ` 送出 ${item.gift.name}×${item.qty || 1}`;

    node.append(icon, user, label);
  } else {
    node.textContent = String(item.text || '').slice(0, 60);
  }

  node.style.top = '0px';
  node.style.transform = 'translateX(0px)';
  node.style.visibility = 'hidden';
  layerEl.appendChild(node);

  const width = node.offsetWidth;
  const viewWidth = layerEl.clientWidth;

  if (!width || !viewWidth) {
    node.remove();
    return;
  }

  const now = performance.now();

  let lane = 0;
  let earliest = Infinity;
  for (let i = 0; i < laneNext.length; i++) {
    if (laneNext[i] < earliest) {
      earliest = laneNext[i];
      lane = i;
    }
  }

  const start = Math.max(now, laneNext[lane] || 0);

  if (start - now > MAX_WAIT_MS) {
    node.remove();
    if (attempt < MAX_RETRY) {
      pendingCount += 1;
      setTimeout(() => {
        pendingCount -= 1;
        if (settings.enabled && myGen === gen) {
          spawn(item, attempt + 1, myGen);
        }
      }, 2500 + attempt * 1500);
    }
    return;
  }

  const speed = Math.max(30, settings.speed);
  const duration = Math.max(2200, ((viewWidth + width) / speed) * 1000);

  node.style.visibility = '';
  node.style.top = `${Math.round(areaTop + (laneCount - 1 - lane) * laneHeight + 2)}px`;
  node.style.transform = `translateX(${viewWidth}px)`;

  laneNext[lane] = start + ((width + 40) / speed) * 1000;

  const anim = node.animate(
    [
      { transform: `translateX(${viewWidth}px)` },
      { transform: `translateX(${-width - 14}px)` },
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
    /* 已结束 */
  }
  entry.node.remove();
  active.delete(entry);
}

/* 只清掉屏上正在飘的弹幕，不改动批次和循环 */
function clearFlying() {
  gen += 1;
  for (const entry of [...active]) {
    removeEntry(entry);
  }
  active.clear();
  pendingCount = 0;
  laneNext = laneNext.map(() => 0);
}

function stopCycle() {
  cycleSeq += 1;
  for (const timer of cycleTimers) {
    clearTimeout(timer);
  }
  cycleTimers = [];
  if (cyclePoll !== null) {
    clearInterval(cyclePoll);
    cyclePoll = null;
  }
}

function clearAll() {
  clearTimeout(pendingTimer);
  stopCycle();
  clearFlying();
}

function waitUntilIdle(seq) {
  if (cyclePoll !== null) {
    clearInterval(cyclePoll);
  }

  cyclePoll = setInterval(() => {
    if (seq !== cycleSeq || !settings.enabled) {
      clearInterval(cyclePoll);
      cyclePoll = null;
      return;
    }
    if (!settings.loop) {
      clearInterval(cyclePoll);
      cyclePoll = null;
      return;
    }
    if (active.size > 0 || pendingCount > 0) {
      return;
    }

    clearInterval(cyclePoll);
    cyclePoll = null;

    cycleTimers.push(
      setTimeout(() => {
        if (seq === cycleSeq && settings.loop && settings.enabled && lastBatch.length) {
          playBatch(lastBatch);
        }
      }, settings.gap * 1000),
    );
  }, 500);
}

function playBatch(items) {
  lastBatch = items;
  gen += 1;
  const seq = ++cycleSeq;

  for (const timer of cycleTimers) {
    clearTimeout(timer);
  }
  cycleTimers = [];

  if (cyclePoll !== null) {
    clearInterval(cyclePoll);
    cyclePoll = null;
  }

  const stagger = clamp(700 - items.length * 8, 220, 700);
  let lastDelay = 0;

  items.forEach((item, index) => {
    const delay = index * stagger + Math.random() * 120;
    lastDelay = Math.max(lastDelay, delay);
    cycleTimers.push(
      setTimeout(() => {
        if (seq === cycleSeq) {
          spawn(item, 0, gen);
        }
      }, delay),
    );
  });

  cycleTimers.push(
    setTimeout(() => {
      if (seq === cycleSeq) {
        waitUntilIdle(seq);
      }
    }, lastDelay + 500),
  );
}

function quickBurst(texts) {
  const seq = ++cycleSeq;
  gen += 1;
  texts.forEach((text, index) => {
    cycleTimers.push(
      setTimeout(() => {
        if (seq === cycleSeq && settings.enabled) {
          spawn({ kind: 'text', text }, 0, gen);
        }
      }, index * 520 + Math.random() * 200),
    );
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
  const template = (settings.customPrompt || '').trim() || DEFAULT_PROMPT;
  const hasStory = /\{story\}/.test(template);

  let text = template
    .replace(/\{count\}/g, () => String(count))
    .replace(/\{char\}/g, () => pickCharacterName());

  if (hasStory) {
    text = text.replace(/\{story\}/g, () => excerpt);
  } else if (excerpt) {
    text += `\n\n【剧情片段】\n${excerpt}`;
  }

  return text;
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

    if (line.length < 3 || line.length > 40) {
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
  const out = [];

  for (let i = 0; i < count; i++) {
    const base = pool[i % pool.length];
    out.push(base.split('{char}').join(name));
  }

  return out;
}

async function callModel(prompt, count) {
  const responseLength = Math.max(320, count * 56);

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

function composeBatch(texts) {
  const items = texts.map((text) => ({ kind: 'text', text }));
  const ratio = settings.giftRatio;

  if (ratio > 0 && items.length) {
    const giftCount = Math.min(
      items.length,
      Math.max(1, Math.round((items.length * ratio) / 100)),
    );

    const indices = shuffle(items.map((_, index) => index)).slice(0, giftCount);

    for (const index of indices) {
      items[index] = buildGiftItem();
    }
  }

  return shuffle(items);
}

async function runBurst(manual) {
  if (!settings.enabled) {
    if (manual) {
      setStatus('先打开启用开关');
    }
    return;
  }

  if (busy) {
    queuedRun = manual;
    return;
  }

  const now = Date.now();
  const minGap = manual
    ? 0
    : settings.trigger === 'story'
      ? 2500
      : settings.cooldown;

  if (now - lastRunAt < minGap) {
    return;
  }

  busy = true;
  lastRunAt = now;

  try {
    const excerpt = buildExcerpt();
    let texts = [];
    let note = '';

    if (settings.mode === 'ai' && excerpt) {
      setStatus('AI 正在生成弹幕…');
      const raw = await callModel(buildPrompt(settings.count, excerpt), settings.count);
      texts = parseLines(raw, settings.count);

      if (texts.length < Math.min(2, settings.count)) {
        texts = localComments(settings.count);
        note = 'AI 无输出，已用本地模板';
      }
    } else {
      texts = localComments(settings.count);
      note = '本地模板';
    }

    const items = composeBatch(texts);
    setStatus(`${note ? note + ' · ' : ''}${items.length} 条`);

    if (settings.enabled && items.length) {
      if (!manual && settings.clearOnAdvance) {
        clearFlying();
        stopCycle();
      }
      playBatch(items);
    }
  } catch (error) {
    console.error('[剧情弹幕] 生成失败：', error);
    setStatus('生成失败，已用本地模板');
    if (settings.enabled) {
      if (!manual && settings.clearOnAdvance) {
        clearFlying();
        stopCycle();
      }
      playBatch(composeBatch(localComments(settings.count)));
    }
  } finally {
    busy = false;
    if (queuedRun !== null) {
      const rerunManual = queuedRun;
      queuedRun = null;
      setTimeout(() => {
        if (settings.enabled) {
          runBurst(rerunManual);
        }
      }, 600);
    }
  }
}

/* ----------------------------- 事件 ------------------------------- */

function scheduleRun(delay) {
  clearTimeout(pendingTimer);
  pendingTimer = setTimeout(() => {
    if (settings.enabled) {
      runBurst(false);
    }
  }, delay);
}

function onMessageReceived(messageId) {
  if (!settings.enabled) {
    return;
  }

  if (
    typeof messageId === 'number' &&
    Array.isArray(ctx?.chat) &&
    ctx.chat[messageId]?.is_user
  ) {
    return;
  }

  msgCounter += 1;

  if (settings.trigger === 'manual') {
    return;
  }
  if (settings.trigger === 'batch' && msgCounter % 3 !== 0) {
    return;
  }

  const guard = settings.trigger === 'story' ? 2500 : settings.cooldown;
  if (Date.now() - lastRunAt < guard) {
    return;
  }

  scheduleRun(settings.trigger === 'story' ? 900 : 1500);
}

function onChatChanged() {
  clearTimeout(pendingTimer);
  clearAll();
  lastBatch = [];
  msgCounter = 0;
  lastRunAt = 0;
  queuedRun = null;
  setStatus('待命');
}

function wireEvents() {
  const eventSource = ctx?.eventSource;
  const eventTypes = ctx?.eventTypes || ctx?.event_types || {};

  if (!eventSource || typeof eventSource.on !== 'function') {
    console.warn('[剧情弹幕] 未找到 eventSource，自动弹幕不可用');
    return;
  }

  const onMessage = eventTypes.MESSAGE_RECEIVED || 'message_received';
  const onChat = eventTypes.CHAT_CHANGED || 'chat_changed';

  eventSource.on(onMessage, onMessageReceived);
  eventSource.on(onChat, onChatChanged);
}

function startRectSync() {
  const attach = () => {
    const chat = byId('chat') || byId('chat_container');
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

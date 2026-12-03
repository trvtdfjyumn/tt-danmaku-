/**
 * 剧情弹幕 v0.6 — TauriTavern / SillyTavern 扩展
 * 纯 ES Module，无构建依赖。
 *
 * 安装：data/default-user/extensions/tt-danmaku/
 * 入口：manifest.json -> index.js + style.css
 */

const SETTINGS_KEY = 'ttd_settings_v3';
const LEGACY_KEY = 'ttd_settings_v2';
const SCRIPT_URL = '../../../../script.js';
const EXT_KEY = 'ttd_danmaku_inject';
const DS_TIMEOUT = 60000;

const DEFAULT_PROMPT = `你是直播间的弹幕观众。阅读下面的剧情片段，写 {count} 条观众会发的弹幕。
要求：
1. 每条 6~24 个汉字，口语化，有情绪：吐槽、磕到了、惊呼、玩梗、站队都可以；
2. 必须结合片段里的具体人物、动作、台词或气氛，不要写通用废话；
3. 不要复述原文，不要替角色说话；
4. 一行一条，不要编号和引号。

【剧情片段】
{story}`;

const DEFAULT_INJECT = `【直播间弹幕】
{danmaku}

以上是观众刚发来的弹幕。角色能看见它们，可以瞥一眼、吐槽、被影响情绪或顺势互动，但不要逐条回应，也不要提到"系统""提示词"，保持原本的说话方式和世界观。`;

const DEFAULT_SETTINGS = {
  enabled: false,
  mode: 'ai',            // ai | local
  apiMode: 'host',       // host | deepseek
  dsKey: '',
  dsModel: 'deepseek-flash',
  dsThink: false,
  dsBase: 'https://api.deepseek.com',
  dsTemp: 1.2,
  trigger: 'story',      // story | batch | manual
  loop: true,
  clearOnAdvance: true,
  allowCharSee: false,
  injectCount: 6,
  injectDepth: 2,
  injectTemplate: DEFAULT_INJECT,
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
const MAX_RECENT = 20;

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

let recentDanmaku = [];
let injectionSuspended = false;
let eventInjectionBound = false;

let msgCounter = 0;
let lastRunAt = 0;
let busy = false;
let queuedRun = null;
let pendingTimer = null;
let saveTimers = {};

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

function debounceSave(key, fn, delay = 400) {
  clearTimeout(saveTimers[key]);
  saveTimers[key] = setTimeout(fn, delay);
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
  out.allowCharSee = !!out.allowCharSee;
  out.mode = out.mode === 'local' ? 'local' : 'ai';
  out.apiMode = out.apiMode === 'deepseek' ? 'deepseek' : 'host';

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
  out.injectCount = clamp(Math.round(Number(out.injectCount) || 6), 1, 20);
  out.injectDepth = clamp(Math.round(Number(out.injectDepth) || 0), 0, 10);
  out.dsTemp = clamp(Number(out.dsTemp) || 1.2, 0, 2);

  out.dsKey = typeof out.dsKey === 'string' ? out.dsKey.slice(0, 200) : '';
  out.dsModel =
    typeof out.dsModel === 'string' && out.dsModel.trim()
      ? out.dsModel.trim().slice(0, 80)
      : 'deepseek-flash';

  out.dsThink = !!out.dsThink;
  out.dsBase =
    typeof out.dsBase === 'string' && out.dsBase.trim()
      ? out.dsBase.trim().slice(0, 200)
      : 'https://api.deepseek.com';

  out.customPrompt =
    typeof out.customPrompt === 'string' && out.customPrompt.trim()
      ? out.customPrompt.slice(0, 4000)
      : DEFAULT_PROMPT;

  out.injectTemplate =
    typeof out.injectTemplate === 'string' && out.injectTemplate.trim()
      ? out.injectTemplate.slice(0, 2000)
      : DEFAULT_INJECT;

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

/* ------------------------- 角色可见弹幕 ---------------------------- */

function buildInjectText() {
  if (!settings.allowCharSee || !recentDanmaku.length) {
    return '';
  }

  const list = recentDanmaku.slice(-settings.injectCount);
  const lines = list.map((text) => `- ${text}`).join('\n');
  const template = (settings.injectTemplate || '').trim() || DEFAULT_INJECT;

  return template.replace(/\{danmaku\}/g, () => lines);
}

function injectPosition() {
  const types = ctx?.extension_prompt_types;
  return typeof types?.IN_CHAT === 'number' ? types.IN_CHAT : 1;
}

function injectRole() {
  const roles = ctx?.extension_prompt_roles;
  return typeof roles?.SYSTEM === 'number' ? roles.SYSTEM : 0;
}

async function setExtensionInjection(text) {
  const fn = await resolveFunction('setExtensionPrompt');
  if (typeof fn !== 'function') {
    return false;
  }

  try {
    fn(EXT_KEY, text, injectPosition(), settings.injectDepth, false, injectRole());
    return true;
  } catch (error) {
    console.warn('[剧情弹幕] setExtensionPrompt 失败：', error);
    return false;
  }
}

async function applyInjection() {
  if (injectionSuspended) {
    return;
  }
  await setExtensionInjection(buildInjectText());
}

async function withInjectionSuspended(fn) {
  const wasActive = settings.allowCharSee && recentDanmaku.length > 0;
  if (wasActive) {
    await setExtensionInjection('');
  }

  injectionSuspended = true;
  try {
    return await fn();
  } finally {
    injectionSuspended = false;
    if (wasActive) {
      await applyInjection();
    }
  }
}

function injectIntoChatArray(chat) {
  if (!Array.isArray(chat)) {
    return;
  }

  const text = buildInjectText();
  if (!text) {
    return;
  }

  const depth = clamp(settings.injectDepth, 0, 10);
  const index = Math.max(0, chat.length - depth);
  chat.splice(index, 0, { role: 'system', content: text });
}

function onGenerateAfterData(data) {
  if (injectionSuspended || !settings.allowCharSee || !recentDanmaku.length) {
    return;
  }

  const generateData = data?.generate_data;
  if (!generateData) {
    return;
  }

  if (Array.isArray(generateData.messages)) {
    return;
  }

  const text = buildInjectText();
  if (text && typeof generateData.prompt === 'string') {
    generateData.prompt += `\n\n${text}`;
  }
}

function onChatCompletionPromptReady(data) {
  if (injectionSuspended || !settings.allowCharSee || !recentDanmaku.length) {
    return;
  }

  const chat = Array.isArray(data) ? data : data?.chat;
  injectIntoChatArray(chat);
}

/* --------------------------- DeepSeek API -------------------------- */

function resolveEndpoint(base) {
  const trimmed = String(base || '').trim().replace(/\/+$/, '');
  const fallback = 'https://api.deepseek.com';
  const root = trimmed || fallback;
  return /\/chat\/completions$/i.test(root)
    ? root
    : `${root}/chat/completions`;
}

function describeHttpError(status, data) {
  const detail =
    data?.error?.message ||
    data?.message ||
    (typeof data === 'string' ? data : '');

  const base =
    status === 400
      ? '请求格式错误'
      : status === 401
        ? 'Key 无效'
        : status === 402
          ? '余额不足'
          : status === 403
            ? '无权限'
            : status === 404
              ? '接口地址不对'
              : status === 422
                ? '参数被拒'
                : status === 429
                  ? '请求过快'
                  : status >= 500
                    ? '服务端错误'
                    : `HTTP ${status}`;

  return detail ? `${base}(${detail})` : base;
}

function shortError(text, max = 40) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

async function callDeepSeek(prompt, count, override) {
  const key = String(override?.key ?? settings.dsKey ?? '').trim();
  if (!key) {
    return { ok: false, message: '未填 API Key' };
  }

  const model = String(override?.model ?? settings.dsModel ?? '').trim() || 'deepseek-flash';
  const url = resolveEndpoint(override?.base ?? settings.dsBase);

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), DS_TIMEOUT)
    : null;

  const payload = {
    model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ],
    max_tokens: Math.max(256, Math.round(count * 90)),
    stream: false,
  };

  /* 只在主动开启时才带 thinking，避免第三方中转站不认这个字段直接 400 */
  if (settings.dsThink) {
    payload.thinking = { type: 'enabled' };
  } else {
    payload.temperature = clamp(Number(settings.dsTemp) || 1.2, 0, 2);
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined,
    });

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      return { ok: false, message: describeHttpError(response.status, data) };
    }

    const text = data?.choices?.[0]?.message?.content;
    if (typeof text === 'string' && text.trim()) {
      return { ok: true, text: text.trim() };
    }

    const finish = data?.choices?.[0]?.finish_reason;
    return {
      ok: false,
      message: finish === 'length' ? '输出被截断，试试减少条数' : '返回内容为空',
    };
  } catch (error) {
    if (error?.name === 'AbortError') {
      return { ok: false, message: '请求超时' };
    }
    console.warn('[剧情弹幕] DeepSeek 请求失败：', error);
    return { ok: false, message: '网络或跨域被拦' };
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

async function testDeepSeek() {
  setStatus('正在测试…');

  const result = await callDeepSeek('只回复一个词：ok', 1);

  if (result.ok) {
    setStatus(`连接成功 · ${shortError(result.text, 12)}`);
    return;
  }

  setStatus(`失败 · ${shortError(result.message, 40)}`);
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

      <label class="ttd-row"><span>生成接口</span>
        <select id="ttd-apimode">
          <option value="host">当前聊天模型</option>
          <option value="deepseek">DeepSeek API</option>
        </select>
      </label>

      <div id="ttd-dsblock">
        <label class="ttd-row"><span>API Key</span>
          <input type="password" id="ttd-dskey" class="ttd-input" autocomplete="off" spellcheck="false" placeholder="sk-...">
        </label>

        <label class="ttd-row"><span>模型</span>
          <input type="text" id="ttd-dsmodel" class="ttd-input" list="ttd-dsmodels" spellcheck="false" placeholder="deepseek-flash">
        </label>
        <datalist id="ttd-dsmodels">
          <option value="deepseek-flash"></option>
          <option value="deepseek-v4-pro"></option>
          <option value="deepseek-chat"></option>
          <option value="deepseek-reasoner"></option>
        </datalist>

        <label class="ttd-row"><span>接口地址</span>
          <input type="text" id="ttd-dsbase" class="ttd-input" spellcheck="false" placeholder="https://api.deepseek.com">
        </label>

        <label class="ttd-row"><span>温度 <b id="ttd-dstemp-val">1.2</b></span>
          <input type="range" id="ttd-dstemp" min="0" max="2" step="0.1">
        </label>

        <label class="ttd-row"><span>思考模式</span><input type="checkbox" id="ttd-dsthink"></label>

        <div class="ttd-actions ttd-actions-tight">
          <button id="ttd-dstest" type="button">测试连接</button>
        </div>
        <p class="ttd-hint">Key 只保存在本机设置里，只会发往上面填的接口地址。官方接口现在用 deepseek-flash / deepseek-v4-pro；第三方中转站请按它支持的模型名填，很多中转站仍然只认 deepseek-chat / deepseek-reasoner。模型名可以手填。思考模式下温度不生效。DeepSeek 失败时会自动改用当前聊天模型，再不行才用本地模板。</p>
      </div>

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

      <label class="ttd-row"><span>角色可见弹幕</span><input type="checkbox" id="ttd-char-see"></label>

      <label class="ttd-row"><span>可见条数</span>
        <input type="number" id="ttd-inject-count" min="1" max="20" step="1" inputmode="numeric">
      </label>

      <label class="ttd-row"><span>注入深度</span>
        <input type="number" id="ttd-inject-depth" min="0" max="10" step="1" inputmode="numeric">
      </label>

      <div class="ttd-prompt-head">
        <span>注入说明</span>
        <button id="ttd-inject-reset" type="button">恢复默认</button>
      </div>
      <textarea id="ttd-inject-template" class="ttd-textarea" rows="4" spellcheck="false"
        placeholder="用 {danmaku} 表示弹幕列表"></textarea>
      <p class="ttd-hint">开启后，最近一波弹幕会随下一次生成一起发给模型，角色能看见并作出反应。注入深度 0 追加在对话最末尾，1 紧贴最新一条消息之前，数字越大插得越靠前、对当前回复的影响越弱。这会额外消耗一点 token。</p>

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

function syncApiBlock() {
  const block = byId('ttd-dsblock');
  if (block) {
    block.style.display = settings.apiMode === 'deepseek' ? 'block' : 'none';
  }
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

  byId('ttd-apimode').addEventListener('change', (event) => {
    settings.apiMode = event.target.value === 'deepseek' ? 'deepseek' : 'host';
    persist();
    syncApiBlock();
    setStatus(settings.apiMode === 'deepseek' ? '已切到 DeepSeek' : '已切到聊天模型');
  });

  byId('ttd-dskey').addEventListener('input', (event) => {
    settings.dsKey = event.target.value.slice(0, 200);
    debounceSave('key', persist);
  });

  byId('ttd-dsmodel').addEventListener('change', (event) => {
    settings.dsModel = event.target.value.trim() || 'deepseek-chat';
    event.target.value = settings.dsModel;
    persist();
  });

  byId('ttd-dsbase').addEventListener('change', (event) => {
    settings.dsBase = event.target.value.trim() || 'https://api.deepseek.com';
    event.target.value = settings.dsBase;
    persist();
  });

  byId('ttd-dstemp').addEventListener('input', (event) => {
    settings.dsTemp = clamp(Number(event.target.value) || 1.2, 0, 2);
    byId('ttd-dstemp-val').textContent = settings.dsTemp.toFixed(1);
    persist();
  });

  byId('ttd-dsthink').addEventListener('change', (event) => {
    settings.dsThink = !!event.target.checked;
    persist();
    setStatus(settings.dsThink ? '思考模式已开，会慢一些' : '思考模式已关');
  });

  byId('ttd-dstest').addEventListener('click', () => {
    testDeepSeek();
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
    debounceSave('prompt', persist);
  });

  byId('ttd-prompt-reset').addEventListener('click', () => {
    settings.customPrompt = DEFAULT_PROMPT;
    byId('ttd-prompt').value = DEFAULT_PROMPT;
    persist();
    setStatus('提示词已恢复默认');
  });

  byId('ttd-char-see').addEventListener('change', (event) => {
    settings.allowCharSee = !!event.target.checked;
    persist();
    applyInjection();
    setStatus(settings.allowCharSee ? '角色可见已开启' : '角色可见已关闭');
  });

  byId('ttd-inject-count').addEventListener('change', (event) => {
    settings.injectCount = clamp(parseInt(event.target.value, 10) || 6, 1, 20);
    event.target.value = String(settings.injectCount);
    persist();
    applyInjection();
  });

  byId('ttd-inject-depth').addEventListener('change', (event) => {
    settings.injectDepth = clamp(parseInt(event.target.value, 10) || 0, 0, 10);
    event.target.value = String(settings.injectDepth);
    persist();
    applyInjection();
  });

  const injectEl = byId('ttd-inject-template');
  injectEl.addEventListener('input', () => {
    settings.injectTemplate = injectEl.value.slice(0, 2000);
    debounceSave('inject', () => {
      persist();
      applyInjection();
    });
  });

  byId('ttd-inject-reset').addEventListener('click', () => {
    settings.injectTemplate = DEFAULT_INJECT;
    byId('ttd-inject-template').value = DEFAULT_INJECT;
    persist();
    applyInjection();
    setStatus('注入说明已恢复默认');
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
  byId('ttd-apimode').value = settings.apiMode;
  byId('ttd-dskey').value = settings.dsKey;
  byId('ttd-dsmodel').value = settings.dsModel;
  byId('ttd-dsbase').value = settings.dsBase;
  byId('ttd-dstemp').value = settings.dsTemp;
  byId('ttd-dstemp-val').textContent = Number(settings.dsTemp).toFixed(1);
  byId('ttd-dsthink').checked = settings.dsThink;
  byId('ttd-clear-advance').checked = settings.clearOnAdvance;
  byId('ttd-loop').checked = settings.loop;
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
  byId('ttd-char-see').checked = settings.allowCharSee;
  byId('ttd-inject-count').value = String(settings.injectCount);
  byId('ttd-inject-depth').value = String(settings.injectDepth);
  byId('ttd-inject-template').value = settings.injectTemplate;
  syncApiBlock();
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

async function callHostModel(prompt, count) {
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

async function generateDanmaku(prompt, count) {
  if (settings.apiMode === 'deepseek') {
    const remote = await callDeepSeek(prompt, count);
    if (remote.ok) {
      return { text: remote.text, note: 'DeepSeek' };
    }

    const host = await callHostModel(prompt, count);
    if (host) {
      return { text: host, note: `DeepSeek ${remote.message} · 用聊天模型` };
    }

    return { text: '', note: shortError(`DeepSeek ${remote.message}`, 34) };
  }

  const host = await callHostModel(prompt, count);
  return { text: host, note: host ? '聊天模型' : '' };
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

function rememberBatch(items) {
  recentDanmaku = items
    .map((item) =>
      item.kind === 'gift'
        ? `${item.user} 送出 ${item.gift.name}×${item.qty || 1}`
        : String(item.text || ''),
    )
    .filter(Boolean)
    .slice(-MAX_RECENT);

  applyInjection();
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
      setStatus(settings.apiMode === 'deepseek' ? 'DeepSeek 生成中…' : '生成中…');
      const result = await withInjectionSuspended(() =>
        generateDanmaku(buildPrompt(settings.count, excerpt), settings.count),
      );
      texts = parseLines(result.text, settings.count);
      note = result.note;

      if (texts.length < Math.min(2, settings.count)) {
        texts = localComments(settings.count);
        note = note ? `${note} · 本地模板` : 'AI 无输出，已用本地模板';
      }
    } else {
      texts = localComments(settings.count);
      note = '本地模板';
    }

    const items = composeBatch(texts);
    setStatus(`${note ? note + ' · ' : ''}${items.length} 条`);

    if (settings.enabled && items.length) {
      rememberBatch(items);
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
      const items = composeBatch(localComments(settings.count));
      rememberBatch(items);
      if (!manual && settings.clearOnAdvance) {
        clearFlying();
        stopCycle();
      }
      playBatch(items);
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
  recentDanmaku = [];
  msgCounter = 0;
  lastRunAt = 0;
  queuedRun = null;
  applyInjection();
  setStatus('待命');
}

function bindEventInjection(eventSource, eventTypes) {
  if (eventInjectionBound) {
    return;
  }
  eventInjectionBound = true;

  eventSource.on(
    eventTypes.GENERATE_AFTER_DATA || 'generate_after_data',
    onGenerateAfterData,
  );
  eventSource.on(
    eventTypes.CHAT_COMPLETION_PROMPT_READY || 'chat_completion_prompt_ready',
    onChatCompletionPromptReady,
  );

  console.info('[剧情弹幕] 未找到 setExtensionPrompt，改用生成事件注入');
}

function wireEvents() {
  const eventSource = ctx?.eventSource;
  const eventTypes = ctx?.eventTypes || ctx?.event_types || {};

  if (!eventSource || typeof eventSource.on !== 'function') {
    console.warn('[剧情弹幕] 未找到 eventSource，自动弹幕不可用');
    return;
  }

  eventSource.on(
    eventTypes.MESSAGE_RECEIVED || 'message_received',
    onMessageReceived,
  );
  eventSource.on(eventTypes.CHAT_CHANGED || 'chat_changed', onChatChanged);

  resolveFunction('setExtensionPrompt').then((fn) => {
    if (typeof fn !== 'function') {
      bindEventInjection(eventSource, eventTypes);
    }
  });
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
    applyInjection();
  }

  startRectSync();
})();

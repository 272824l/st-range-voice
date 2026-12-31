(() => {
  'use strict';

  const EXT_ID = 'st-range-voice';
  const DB_NAME = 'st_range_voice_cache_v3';
  const DB_STORE = 'audio_blobs';
  const DEFAULT_TTS_URL = 'https://audio.latent.moe';
  const RESERVED_VOICE_NAMES = new Set(['auto', 'random_ja', 'random_zh']);
  const SPEED_PRESETS = [0.85, 1.0, 1.15, 1.3, 1.5];
  const PLAYER_SCALE_PRESETS = [0.85, 1.0, 1.15];
  const PREFETCH_AHEAD = 6; // 最多超前当前播放位预取 6 句，兼顾流畅与省流量/内存
  const MAX_TTS_SEGMENT_CHARS = 260;
  const LLM_PACK_MAX_CHARS = 2000; // 2000 字一打包，兼顾省请求次数、防超长截断与首句速度
  const LLM_PLAN_CACHE = new Map();
  const LLM_PLAN_CACHE_MAX = 60;

  function llmPlanCacheGet(key) {
    if (!LLM_PLAN_CACHE.has(key)) return null;
    const val = LLM_PLAN_CACHE.get(key);
    LLM_PLAN_CACHE.delete(key);
    LLM_PLAN_CACHE.set(key, val);
    return val;
  }

  function llmPlanCacheSet(key, val) {
    if (LLM_PLAN_CACHE.has(key)) LLM_PLAN_CACHE.delete(key);
    LLM_PLAN_CACHE.set(key, val);
    while (LLM_PLAN_CACHE.size > LLM_PLAN_CACHE_MAX) {
      const oldest = LLM_PLAN_CACHE.keys().next().value;
      LLM_PLAN_CACHE.delete(oldest);
    }
  }

  // 内置 16 个 Latent Audio 公开已发布音色（11 纯日配 + 5 纯中配）
  const BUILTIN_VOICES = [
    // 纯日配（11 个）
    { name: '花火_日配', voice_id: '0223837b-166d-48c2-a10f-0b0e58c2c518', lang: 'ja', desc: '戏谑挑衅、坏笑捉弄（上田丽奈风格）' },
    { name: '芙宁娜_日配', voice_id: '03362cb5-7e51-4fea-91d7-18522e12da50', lang: 'ja', desc: '华丽清亮、戏剧化傲娇（水濑祈风格）' },
    { name: '流萤_日配', voice_id: '72d99301-a14f-4a34-ac2c-198a2b77317a', lang: 'ja', desc: '清透温柔、轻柔坚韧（楠木灯风格）' },
    { name: '银狼_日配', voice_id: '5683e4f7-4734-4857-bd8f-29d8fd6d8a55', lang: 'ja', desc: '懒散酷拽、漫不经心（阿澄佳奈风格）' },
    { name: '胡桃_日配', voice_id: '4471f2d9-e272-4803-9a78-2d33925741be', lang: 'ja', desc: '灵动搞怪、古灵精怪（高桥李依风格）' },
    { name: '纳西妲_日配', voice_id: '0aa4e2ac-2184-44c5-a69c-61893da0477f', lang: 'ja', desc: '空灵轻柔、治愈耳语（田村由香里风格）' },
    { name: '黑塔_日配', voice_id: '3195a2af-4ed3-4f5f-8bad-b735873a2aa7', lang: 'ja', desc: '高傲毒舌、冷淡嫌弃（山崎遥风格）' },
    { name: '符玄_日配', voice_id: 'f7472b73-cb31-4e2f-87aa-0bcc7af134c2', lang: 'ja', desc: '清脆微娇、嘴硬说教（伊藤美来风格）' },
    { name: '伊莉雅_日配', voice_id: '2fb03c7e-fa5d-46f9-8da2-e9f4e854d7c3', lang: 'ja', desc: '清甜幼态、腹黑粘人（门胁舞以风格）' },
    { name: '浅黄睦月_日配', voice_id: 'bfb83597-6a96-4e5d-a918-992561b16d48', lang: 'ja', desc: '嚣张俏皮、恶作剧少女（大久保瑠美风格）' },
    { name: '圣园未花_日配', voice_id: 'a72ae000-c820-42e0-9cba-6b78b4563e4e', lang: 'ja', desc: '软甜细腻、深情依恋（东山奈央风格）' },
    // 纯中配（5 个，推荐中文旁白或中文直读）
    { name: '纳西妲_中配', voice_id: 'e02b6655-f5df-4c73-8050-02e877c4bf81', lang: 'zh', desc: '温柔空灵、柔和克制的治愈旁白音' },
    { name: '芙宁娜_中配', voice_id: '426d3d12-4fa6-49ca-9ef5-9730441aeb88', lang: 'zh', desc: '优雅傲娇、带舞台张力的大小姐音' },
    { name: '花火_中配', voice_id: 'a774f8db-d9c3-4595-8811-5df67fab3373', lang: 'zh', desc: '俏皮戏谑、灵动带坏笑感的少女音' },
    { name: '银狼_中配', voice_id: '9bcf246b-9b68-4f74-825c-b2ab2f40349b', lang: 'zh', desc: '懒散酷拽、冷静随性的少女音' },
    { name: '胡桃_中配', voice_id: 'bc79b4e6-f9fc-46c4-8a01-e60dcf104fa9', lang: 'zh', desc: '古灵精怪、活泼灵动的少女音' },
  ];

  const DEFAULT_SETTINGS = {
    enabled: true, // 是否显示消息栏耳机图标（默认开启）
    showFloatBall: true, // 是否显示可拖动悬浮球（默认开启）
    floatBallPos: { x: null, y: null }, // 悬浮球记忆位置
    // TTS 引擎（默认 Latent Audio，兼容任意 OpenAI /v1/audio/speech）
    ttsBaseUrl: DEFAULT_TTS_URL,
    ttsApiKey: '',
    ttsModel: 'tts-1',
    ttsConcurrency: 3, // Latent Audio 单 Key 官方上限 4，推荐 3
    playbackRate: 1.0, // 播放语速（0.70 ~ 1.60，实时变速保音高）
    playerLayout: { x: null, y: null, width: null, scale: 1.0, collapsed: false },
    enableInstructions: true, // 自动根据剧情生成英文声演/呼吸/情绪指导（Latent Audio / gpt-4o-mini-tts 原生支持）
    // 可选副 LLM（用于选区中日双语分轨与自动挑声；原文直读模式可留空）
    llmApiUrl: '',
    llmApiKey: '',
    llmModel: '',
    // 默认选区与朗读偏好
    defaultTrackMode: 'dialogue_only', // 'dialogue_only' | 'bilingual' | 'raw_direct'
    defaultSelectMode: 'paragraph',    // 'paragraph' | 'sentence' | 'dialogue' | 'word'
    dialogueQuoteStyle: 'standard_and_corner', // 'standard_only' | 'standard_and_corner' | 'corner_only' | 'custom'
    customDialogueQuotes: '',
    voiceStylePreset: 'auto',          // 'auto' | 'normal' | 'breathy' | 'intense'
    defaultDialogueVoice: 'random_ja', // 'random_ja' | 'auto' | 'random_zh' | 具体音色名
    defaultNarrationVoice: '纳西妲_中配',
    // 随机洗牌轮换状态（按 voice_id 去重避撞，成功后提交）
    lastDialogueVoice: '',
    lastDialogueVoiceId: '',
    voiceShuffleBagJa: [],
    voiceShuffleBagZh: [],
    // 音色库
    userVoices: [],
    useBuiltinVoices: true,
    // 音频缓存与自动清理策略
    maxCacheItems: 150,
    maxCacheMB: 30,
    autoCleanDeleted: true,
    autoCleanHidden: true,
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeLang(raw) {
    const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
    if (!s) return 'ja';
    if (s === 'zh' || s.startsWith('zh-') || s === 'chinese' || s === 'cmn' || s === 'cn') return 'zh';
    if (s === 'ja' || s.startsWith('ja-') || s === 'jp' || s === 'japanese') return 'ja';
    if (s === 'en' || s.startsWith('en-') || s === 'english') return 'en';
    return s.split('-')[0] || 'ja';
  }

  function clampPlaybackRate(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 1.0;
    return Math.round(Math.max(0.7, Math.min(1.6, n)) * 100) / 100;
  }

  function formatSpeedLabel(rate) {
    const r = clampPlaybackRate(rate);
    return `${Number(r.toFixed(2))}x`;
  }

  // 轻量确定性字符串指纹（FNV-1a 32-bit + 长度），maxLen=0 时计算完整字符串指纹
  function computeTextFingerprint(text, maxLen = 160) {
    let norm = String(text || '')
      .replace(/<(think|thinking|thought|status|system)[\s\S]*?<\/\1>/gi, '')
      .replace(/\s+/g, '');
    if (maxLen > 0) norm = norm.slice(0, maxLen);
    if (!norm) return '';
    let h = 0x811c9dc5;
    for (let i = 0; i < norm.length; i++) {
      h ^= norm.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return `${(h >>> 0).toString(36)}_${norm.length}`;
  }

  function getSTContext() {
    try {
      return window.SillyTavern?.getContext?.() || null;
    } catch (_) {
      return null;
    }
  }

  function notify(type, msg) {
    const safeMsg = String(msg ?? '');
    try {
      if (window.toastr && typeof window.toastr[type] === 'function') {
        window.toastr[type](safeMsg, '选段语音', { escapeHtml: true });
        return;
      }
    } catch (_) {}
    console.log(`[st-range-voice][${type}]`, safeMsg);
  }

  function getSettings() {
    const ctx = getSTContext();
    const root = ctx?.extensionSettings || window.extension_settings || {};
    if (!root[EXT_ID] || typeof root[EXT_ID] !== 'object') {
      root[EXT_ID] = { ...DEFAULT_SETTINGS, voiceShuffleBagJa: [], voiceShuffleBagZh: [], userVoices: [] };
    } else {
      const cfg = root[EXT_ID];
      // 兼容旧版 v1.x 字段自动迁移
      if (!cfg.ttsApiKey && cfg.latentApiKey) cfg.ttsApiKey = cfg.latentApiKey;
      if (!cfg.ttsBaseUrl && cfg.latentBaseUrl) cfg.ttsBaseUrl = cfg.latentBaseUrl;
      if (!cfg.ttsModel && cfg.latentModel) cfg.ttsModel = cfg.latentModel;
      if (!cfg.ttsConcurrency && cfg.latentConcurrency) cfg.ttsConcurrency = cfg.latentConcurrency;
      if (cfg.playbackRate === undefined && cfg.speed !== undefined) cfg.playbackRate = clampPlaybackRate(cfg.speed);
      for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
        if (cfg[k] === undefined) cfg[k] = Array.isArray(v) ? [...v] : v;
      }
      cfg.playbackRate = clampPlaybackRate(cfg.playbackRate);
    }
    return root[EXT_ID];
  }

  function saveSettings() {
    try {
      const ctx = getSTContext();
      if (typeof ctx?.saveSettingsDebounced === 'function') {
        ctx.saveSettingsDebounced();
        return;
      }
      if (typeof window.saveSettingsDebounced === 'function') {
        window.saveSettingsDebounced();
      }
    } catch (_) {}
  }

  function getAllVoices() {
    const cfg = getSettings();
    const map = new Map();
    if (cfg.useBuiltinVoices !== false) {
      for (const v of BUILTIN_VOICES) {
        map.set(v.name, { ...v, lang: normalizeLang(v.lang), builtin: true });
      }
    }
    if (Array.isArray(cfg.userVoices)) {
      for (const v of cfg.userVoices) {
        const name = String(v?.name || '').trim();
        const vid = String(v?.voice_id || v?.id || '').trim();
        if (!name || !vid || RESERVED_VOICE_NAMES.has(name.toLowerCase())) continue;
        map.set(name, {
          name,
          voice_id: vid,
          lang: normalizeLang(v.lang || v.language || 'ja'),
          desc: String(v.desc || v.description || '').trim(),
          builtin: false,
        });
      }
    }
    return Array.from(map.values());
  }

  function getCurrentChatId() {
    try {
      const ctx = getSTContext();
      if (typeof ctx?.getCurrentChatId === 'function') {
        const id = ctx.getCurrentChatId();
        if (id) return String(id);
      }
      if (ctx?.chatId) return String(ctx.chatId);
      if (ctx?.characterId !== undefined && ctx?.characters?.[ctx.characterId]?.chat) {
        return String(ctx.characters[ctx.characterId].chat);
      }
    } catch (_) {}
    return '';
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
      const t = setTimeout(() => {
        cleanup();
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(t);
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const cleanup = () => {
        try { signal?.removeEventListener('abort', onAbort); } catch (_) {}
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  // ===== IndexedDB LRU 缓存（按 chatId + 消息内容指纹稳定归属，单事务原子淘汰与清理） =====
  let dbPromise = null;
  function openCacheDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(DB_STORE)) {
            const store = db.createObjectStore(DB_STORE, { keyPath: 'key' });
            store.createIndex('ts', 'ts', { unique: false });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onclose = () => { dbPromise = null; };
          db.onversionchange = () => {
            try { db.close(); } catch (_) {}
            dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          dbPromise = null;
          reject(req.error);
        };
        req.onblocked = () => {
          dbPromise = null;
          reject(new Error('IndexedDB blocked'));
        };
      } catch (err) {
        dbPromise = null;
        reject(err);
      }
    });
    return dbPromise;
  }

  function finishTx(tx, onDone, onFail) {
    tx.oncomplete = onDone;
    tx.onerror = () => onFail(tx.error || new Error('IndexedDB transaction error'));
    tx.onabort = () => onFail(tx.error || new Error('IndexedDB transaction aborted'));
  }

  async function cacheGet(key) {
    try {
      const db = await openCacheDB();
      return await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        const store = tx.objectStore(DB_STORE);
        let resultBlob = null;
        const req = store.get(key);
        req.onsuccess = () => {
          const rec = req.result;
          if (rec && rec.blob) {
            rec.ts = Date.now();
            resultBlob = rec.blob;
            try { store.put(rec); } catch (_) {}
          }
        };
        finishTx(tx, () => resolve(resultBlob), () => resolve(resultBlob));
      });
    } catch (_) {
      return null;
    }
  }

  async function cachePut(key, blob, meta = {}) {
    try {
      const cfg = getSettings();
      const maxItems = Math.max(10, parseInt(cfg.maxCacheItems, 10) || 150);
      const maxBytes = Math.max(5, parseFloat(cfg.maxCacheMB) || 30) * 1024 * 1024;
      const blobSize = blob?.size || 0;
      // 单条音频本身超过缓存上限时跳过持久入库，避免清空全部旧缓存后仍然超限
      if (blobSize <= 0 || blobSize > maxBytes) return false;

      const db = await openCacheDB();
      const ok = await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        const store = tx.objectStore(DB_STORE);
        store.put({
          key,
          blob,
          size: blobSize,
          ts: Date.now(),
          chatId: meta.chatId || getCurrentChatId() || 'default_chat',
          mesFp: meta.mesFp || '',
          voice: meta.voice || '',
          preview: String(meta.preview || '').slice(0, 32),
        });
        const idx = store.index('ts');
        const allReq = idx.getAll();
        allReq.onsuccess = () => {
          const items = allReq.result || [];
          let totalBytes = items.reduce((acc, it) => acc + (it.size || it.blob?.size || 0), 0);
          let count = items.length;
          for (const it of items) {
            if (count <= maxItems && totalBytes <= maxBytes) break;
            if (it.key === key) continue;
            store.delete(it.key);
            count -= 1;
            totalBytes -= (it.size || it.blob?.size || 0);
          }
        };
        finishTx(tx, () => resolve(true), () => resolve(false));
      });
      if (ok) refreshAllCacheStatsUI();
      return ok;
    } catch (_) {
      return false;
    }
  }

  async function cacheListMeta() {
    try {
      const db = await openCacheDB();
      return await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readonly');
        const store = tx.objectStore(DB_STORE);
        const list = [];
        const curReq = store.openCursor();
        curReq.onsuccess = () => {
          const cursor = curReq.result;
          if (cursor) {
            const r = cursor.value;
            list.push({
              key: r.key,
              size: r.size || r.blob?.size || 0,
              ts: r.ts || 0,
              chatId: r.chatId || '未归类',
              mesFp: r.mesFp || '',
              voice: r.voice || '',
              preview: r.preview || '',
            });
            cursor.continue();
          }
        };
        finishTx(tx, () => {
          list.sort((a, b) => b.ts - a.ts);
          resolve(list);
        }, () => resolve([]));
      });
    } catch (_) {
      return [];
    }
  }

  async function cacheDeleteKeys(keys) {
    if (!Array.isArray(keys) || !keys.length) return { ok: true, count: 0 };
    try {
      const db = await openCacheDB();
      const ok = await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        const store = tx.objectStore(DB_STORE);
        for (const k of keys) store.delete(k);
        finishTx(tx, () => resolve(true), () => resolve(false));
      });
      if (ok) refreshAllCacheStatsUI();
      return { ok, count: ok ? keys.length : 0 };
    } catch (_) {
      return { ok: false, count: 0 };
    }
  }

  async function cacheClear() {
    try {
      const db = await openCacheDB();
      const ok = await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).clear();
        finishTx(tx, () => resolve(true), () => resolve(false));
      });
      if (ok) refreshAllCacheStatsUI();
      return ok;
    } catch (_) {
      return false;
    }
  }

  // 安全自动/手动清理当前对话中已删除或已隐藏(is_system)楼层的旧音频
  // 严格基于 ctx.chat 已加载快照 + 内容指纹 mesFp，且在单次 readwrite 事务中原子判断删除
  async function cleanupChatAudio({ cleanDeleted = true, cleanHidden = true, silent = true } = {}) {
    if (!cleanDeleted && !cleanHidden) return { ok: true, deleted: 0, freedBytes: 0 };
    const chatId = getCurrentChatId();
    const ctx = getSTContext();
    const chatArr = Array.isArray(ctx?.chat) ? ctx.chat : null;
    // 聊天未加载完成或 chatArr 暂为空时，拒绝执行自动清理以防误删有效音频
    if (!chatId || !chatArr || chatArr.length === 0) {
      if (!silent) notify('info', '当前对话尚未就绪或为空，跳过清理');
      return { ok: true, deleted: 0, freedBytes: 0 };
    }

    const allExistingFps = new Set();
    const hiddenFps = new Set();
    for (const m of chatArr) {
      if (!m || typeof m.mes !== 'string') continue;
      const fp = computeTextFingerprint(m.mes);
      if (!fp) continue;
      allExistingFps.add(fp);
      if (m.is_system) hiddenFps.add(fp);
    }
    if (allExistingFps.size === 0) return { ok: true, deleted: 0, freedBytes: 0 };

    try {
      const db = await openCacheDB();
      // 再次核对聊天未在等待期间切换
      if (getCurrentChatId() !== chatId) return { ok: true, deleted: 0, freedBytes: 0 };

      let deleted = 0;
      let freedBytes = 0;
      const ok = await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        const store = tx.objectStore(DB_STORE);
        const curReq = store.openCursor();
        curReq.onsuccess = () => {
          const cursor = curReq.result;
          if (!cursor) return;
          const rec = cursor.value;
          if (rec && rec.chatId === chatId && rec.mesFp) {
            const isDeleted = cleanDeleted && !allExistingFps.has(rec.mesFp);
            const isHidden = cleanHidden && hiddenFps.has(rec.mesFp);
            if (isDeleted || isHidden) {
              freedBytes += (rec.size || rec.blob?.size || 0);
              deleted += 1;
              cursor.delete();
            }
          }
          cursor.continue();
        };
        finishTx(tx, () => resolve(true), () => resolve(false));
      });

      if (!ok) {
        if (!silent) notify('error', '清理缓存时数据库写入失败');
        return { ok: false, deleted: 0, freedBytes: 0 };
      }
      if (deleted > 0) {
        refreshAllCacheStatsUI();
        if (!silent) notify('success', `已清理 ${deleted} 条旧/隐藏楼层音频，释放 ${formatBytes(freedBytes)}`);
      } else if (!silent) {
        notify('info', '当前对话没有可清理的已隐藏或已删除楼层音频');
      }
      return { ok: true, deleted, freedBytes };
    } catch (_) {
      if (!silent) notify('error', '清理缓存失败');
      return { ok: false, deleted: 0, freedBytes: 0 };
    }
  }

  let autoCleanTimer = null;
  function scheduleAutoCleanup() {
    const cfg = getSettings();
    if (!cfg.autoCleanDeleted && !cfg.autoCleanHidden) return;
    if (autoCleanTimer) clearTimeout(autoCleanTimer);
    autoCleanTimer = setTimeout(() => {
      autoCleanTimer = null;
      cleanupChatAudio({
        cleanDeleted: !!cfg.autoCleanDeleted,
        cleanHidden: !!cfg.autoCleanHidden,
        silent: true,
      });
    }, 1000);
  }

  // ===== Latent Audio / OpenAI 兼容 TTS 合成与音色同步 =====
  function buildSpeechEndpoint(baseUrl) {
    const clean = String(baseUrl || DEFAULT_TTS_URL).trim().replace(/\/+$/, '');
    if (clean.endsWith('/v1/audio/speech') || clean.endsWith('/audio/speech')) return clean;
    if (clean.endsWith('/v1')) return `${clean}/audio/speech`;
    return `${clean}/v1/audio/speech`;
  }

  function buildVoicesEndpoint(baseUrl) {
    const clean = String(baseUrl || DEFAULT_TTS_URL).trim().replace(/\/+$/, '');
    const root = clean.replace(/\/v1\/audio\/speech$/, '').replace(/\/v1$/, '');
    return `${root}/v1/voices`;
  }

  async function syncLatentVoices(silent = false) {
    const cfg = getSettings();
    const apiKey = String(cfg.ttsApiKey || '').trim();
    if (!apiKey) {
      if (!silent) notify('warning', '请先填写 TTS API Token');
      return [];
    }
    try {
      const resp = await fetch(buildVoicesEndpoint(cfg.ttsBaseUrl), {
        method: 'GET',
        headers: { 'Authorization': `Bearer ${apiKey}` },
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      const rawList = Array.isArray(json?.data) ? json.data : (Array.isArray(json) ? json : []);
      const published = rawList
        .filter((v) => v && v.id && v.published !== false && v.status !== 'draft')
        .map((v) => {
          let name = String(v.name || v.slug || v.id.slice(0, 8)).trim();
          if (RESERVED_VOICE_NAMES.has(name.toLowerCase())) name = `voice_${name}`;
          return {
            name,
            voice_id: String(v.id).trim(),
            lang: normalizeLang(v.language || 'ja'),
            desc: String(v.description || (v.subject_name ? `${v.subject_name} (${v.language || 'ja'})` : '')).trim(),
          };
        });
      if (published.length > 0) {
        const merged = new Map();
        for (const old of (cfg.userVoices || [])) {
          if (old?.name && old?.voice_id) merged.set(old.name, old);
        }
        for (const nv of published) {
          merged.set(nv.name, nv);
        }
        cfg.userVoices = Array.from(merged.values());
        saveSettings();
        if (!silent) notify('success', `已同步 ${published.length} 个已发布音色（当前总计 ${getAllVoices().length} 个可用）`);
      } else if (!silent) {
        notify('info', '你的账号下暂无额外自建已发布音色（可直接使用内置的 16 个公开音色）');
      }
      return published;
    } catch (err) {
      if (!silent) notify('error', `同步音色失败: ${err?.message || err}`);
      return [];
    }
  }

  const TTS_STAGE_TAG_RE = /\[(?:whisper(?:ing)?|sigh(?:ing)?|laugh(?:ing)?|giggle|cry(?:ing)?|sob(?:bing)?|pant(?:ing)?|gasp(?:ing)?|moan(?:ing)?|breath(?:y|less)?|soft|loud|angry|sad|happy|calm|pause|chuckle|snicker|cough|yawn|hum|trembl(?:e|ing)|excited|nervous|shy|teasing|slow|fast|quiet|语气|轻笑|叹气|低语|喘息|哭腔|停顿|气声)[^\]]{0,16}\]/gi;

  function sanitizeTtsText(text, isRawDirect = false) {
    let s = String(text || '').replace(/[¦\u200b\u200c\u200d\ufeff]/g, '');
    if (!isRawDirect) {
      s = s
        .replace(TTS_STAGE_TAG_RE, '')
        .replace(/^\s*(?:ふふっ?|くすっ?)[…\.。、\s]+/, '');
    }
    return s.replace(/\s{2,}/g, ' ').trim();
  }

  function resolveVoiceInstructions(text, segType, preset, lang, llmInst = '') {
    if (segType === 'narration') {
      return String(llmInst || '').trim() || 'Calm, warm, gentle storytelling narration with steady natural pacing.';
    }
    const isJa = normalizeLang(lang) === 'ja';
    const roleTag = isJa ? 'Japanese anime girl voice' : 'young female voice';
    if (preset === 'intense') {
      return isJa
        ? 'Extremely breathy, trembling, breathless gasping Japanese anime girl voice with heavy soft panting between phrases, trembling emotional cries and whimpering, high expressive dynamics.'
        : 'Extremely breathy, trembling, breathless gasping young female voice with heavy panting between phrases, emotional trembling cries and soft whimpering, high intimacy and expressive pitch rises.';
    }
    if (preset === 'breathy') {
      return `Soft, close-mic breathy ${roleTag}, gentle warm whispers, delicate sighs and tender intimate emotional delivery.`;
    }
    if (preset === 'normal') {
      return `Clear, natural, expressive conversational ${roleTag} with smooth lively pacing.`;
    }
    const cleanLlm = String(llmInst || '').trim();
    if (cleanLlm) return cleanLlm;
    const t = String(text || '');
    const ellipsisCnt = (t.match(/…{1,}|\.{3,}/g) || []).length;
    const hasCnBreath = /(哈啊|嗯啊|唔嗯|呜嗯)/.test(t);
    const hasJaBreath = /(?:^|[\s、。…「『（(！!])(?:はぁっ?|んっ|あっ|んぅっ?)(?:[っぁぅぉ…、。！!]|$)/.test(t);
    const hasSoftCues = /(轻声|耳边|悄悄|低语|嘘|ささや|ふぅ|〜|~)/.test(t);
    if (hasCnBreath || (hasJaBreath && (ellipsisCnt >= 1 || /[！!~〜]/.test(t))) || (ellipsisCnt >= 2 && /[！!~〜]/.test(t))) {
      return isJa
        ? 'Extremely breathy, trembling, breathless gasping Japanese anime girl voice with heavy soft panting between phrases, trembling emotional cries and whimpering, high expressive dynamics.'
        : 'Extremely breathy, trembling, breathless gasping young female voice with heavy panting between phrases, emotional trembling cries and soft whimpering, high intimacy and expressive pitch rises.';
    }
    if (hasSoftCues || ellipsisCnt >= 2) {
      return `Soft, close-mic breathy ${roleTag}, gentle intimate tone with subtle sighs and expressive emotional pacing.`;
    }
    return `Expressive, vivid, emotionally engaged ${roleTag} with natural dynamic pitch and breath.`;
  }

  function shapeIntensePacing(text, preset) {
    let s = String(text || '').trim();
    if (preset !== 'intense' || !s) return s;
    s = s.replace(/[！!]+/g, '……').replace(/…{3,}/g, '……');
    return s;
  }

  function parseCustomQuotePairs(raw) {
    const src = String(raw || '').trim();
    if (!src) return [];
    const pairs = [];
    const seen = new Set();
    const addPair = (o, c) => {
      if (!o || !c) return;
      const k = `${o}\u0000${c}`;
      if (!seen.has(k)) {
        seen.add(k);
        pairs.push([o, c]);
      }
    };
    const knownPairs = [
      ['「', '」'], ['『', '』'], ['“', '”'], ['‘', '’'], ['【', '】'], ['《', '》'],
      ['〈', '〉'], ['〔', '〕'], ['«', '»'], ['<<', '>>'], ['"', '"'], ["'", "'"],
      ['（', '）'], ['(', ')'], ['[', ']'],
    ];
    for (const [o, c] of knownPairs) {
      if (src.includes(o) && src.includes(c)) addPair(o, c);
    }
    const tokens = src.split(/[\s,，、/]+/).filter(Boolean);
    for (const tok of tokens) {
      const m = tok.match(/^([^\s\.…]{1,2})(?:\.{2,3}|…+)([^\s\.…]{1,2})$/);
      if (m) { addPair(m[1], m[2]); continue; }
      if (tok.length === 2) addPair(tok[0], tok[1]);
    }
    return pairs;
  }

  function getActiveQuotePairs(quoteStyle = 'standard_and_corner', customQuotes = '') {
    if (quoteStyle === 'standard_only') return [['“', '”'], ['"', '"']];
    if (quoteStyle === 'corner_only') return [['「', '」'], ['『', '』']];
    if (quoteStyle === 'custom') {
      const parsed = parseCustomQuotePairs(customQuotes);
      if (parsed.length) return parsed;
    }
    return [['「', '」'], ['『', '』'], ['“', '”'], ['"', '"']];
  }

  function scanQuotedSpans(text, pairs, initialOpenPair = null) {
    const s = String(text || '');
    const spans = [];
    if (!s || !Array.isArray(pairs) || !pairs.length) {
      return { spans: s ? [{ start: 0, end: s.length - 1, isDlg: false, text: s }] : [], endOpenPair: initialOpenPair };
    }
    const sortedPairs = [...pairs].sort((a, b) => b[0].length - a[0].length);
    const matchOpenAt = (pos) => sortedPairs.find(([o]) => s.startsWith(o, pos)) || null;
    const matchCloseAt = (pos) => sortedPairs.find(([, c]) => s.startsWith(c, pos)) || null;

    let openPair = initialOpenPair;
    let segStart = 0;
    let i = 0;
    while (i < s.length) {
      if (openPair) {
        const closeTok = openPair[1];
        if (s.startsWith(closeTok, i)) {
          const endIdx = i + closeTok.length - 1;
          spans.push({ start: segStart, end: endIdx, isDlg: true, text: s.slice(segStart, endIdx + 1) });
          i = endIdx + 1;
          segStart = i;
          openPair = null;
          continue;
        }
        i += 1;
      } else {
        const hitOpen = matchOpenAt(i);
        if (hitOpen) {
          if (i > segStart) {
            spans.push({ start: segStart, end: i - 1, isDlg: false, text: s.slice(segStart, i) });
          }
          openPair = hitOpen;
          segStart = i;
          i += hitOpen[0].length;
          continue;
        }
        const hitClose = matchCloseAt(i);
        if (hitClose && hitClose[0] !== hitClose[1] && segStart === 0 && spans.length === 0) {
          const endIdx = i + hitClose[1].length - 1;
          spans.push({ start: 0, end: endIdx, isDlg: true, text: s.slice(0, endIdx + 1) });
          i = endIdx + 1;
          segStart = i;
          continue;
        }
        i += 1;
      }
    }
    if (segStart < s.length) {
      spans.push({ start: segStart, end: s.length - 1, isDlg: Boolean(openPair), text: s.slice(segStart) });
    }
    return { spans, endOpenPair: openPair };
  }

  function stripOuterQuotes(text, pairs) {
    let s = String(text || '').trim();
    for (const [o, c] of pairs) {
      if (s.startsWith(o)) s = s.slice(o.length).trim();
      if (s.endsWith(c)) s = s.slice(0, -c.length).trim();
    }
    return s;
  }

  function isEntirelyQuotedDialogue(text, pairs) {
    const s = String(text || '').trim();
    if (!s || !pairs.length) return false;
    for (const [o, c] of pairs) {
      if (s.startsWith(o) && s.endsWith(c) && s.length > o.length + c.length) {
        const inner = s.slice(o.length, -c.length);
        if (!inner.includes(c)) return true;
      }
    }
    for (const [o, c] of pairs) {
      if (s.startsWith(o) && !s.slice(o.length).includes(c)) return true;
      if (o !== c && s.endsWith(c) && !s.slice(0, -c.length).includes(o)) return true;
    }
    return false;
  }

  function hasDialogueQuotes(text, pairs, initialOpenPair = null) {
    if (initialOpenPair) return true;
    const { spans } = scanQuotedSpans(text, pairs, null);
    return spans.some((sp) => sp.isDlg && stripOuterQuotes(sp.text, pairs).length > 0);
  }

  function localSplitByQuotes(text, pairs, trackMode, narrVoiceObj, dlgVoiceObj, preset, insideQuoteHint = false, initialOpenPair = null) {
    const src = String(text || '').trim();
    if (!src) return [];
    if (insideQuoteHint) {
      const cleaned = stripOuterQuotes(src, pairs);
      return splitSentences(cleaned).map((piece) => ({
        type: 'dialogue',
        voice: dlgVoiceObj.name,
        voiceId: dlgVoiceObj.voice_id,
        text: shapeIntensePacing(piece, preset),
        src: piece,
        instructions: resolveVoiceInstructions(piece, 'dialogue', preset, dlgVoiceObj.lang, ''),
      }));
    }
    const { spans } = scanQuotedSpans(src, pairs, initialOpenPair);
    const hasAnyDlg = spans.some((p) => p.isDlg && stripOuterQuotes(p.text, pairs).length > 0);
    const out = [];
    for (const p of spans) {
      const rawPiece = p.text.trim();
      if (!rawPiece) continue;
      if (trackMode === 'dialogue_only' && hasAnyDlg && !p.isDlg) continue;
      const useDlg = p.isDlg || (trackMode === 'dialogue_only' && !hasAnyDlg);
      const voiceObj = useDlg ? dlgVoiceObj : narrVoiceObj;
      const segType = useDlg ? 'dialogue' : 'narration';
      const cleaned = useDlg ? stripOuterQuotes(rawPiece, pairs) : rawPiece;
      if (!cleaned) continue;
      for (const piece of splitSentences(cleaned)) {
        out.push({
          type: segType,
          voice: voiceObj.name,
          voiceId: voiceObj.voice_id,
          text: useDlg ? shapeIntensePacing(piece, preset) : piece,
          src: piece,
          instructions: resolveVoiceInstructions(piece, segType, preset, voiceObj.lang, ''),
        });
      }
    }
    return out;
  }

  function makeFatalError(msg) {
    const err = new Error(msg);
    err.fatal = true;
    return err;
  }

  function buildSegmentCacheKey(endpoint, model, voiceId, cleanText, chatId, mesFp, instructions = '') {
    const scope = `${chatId || 'default_chat'}|${mesFp || 'nofp'}`;
    const instTag = instructions ? computeTextFingerprint(instructions, 0) : 'plain';
    return `tts|${scope}|${endpoint}|${model}|${voiceId}|${instTag}|${cleanText}`;
  }

  async function synthesizeSegment(text, voiceId, cfg, signal, cacheMeta = {}, { isRawDirect = false, instructions = '' } = {}) {
    const cleanText = sanitizeTtsText(text, isRawDirect);
    if (!cleanText) return { blob: null, cacheKey: '' };
    const apiKey = String(cfg.ttsApiKey || '').trim();
    const model = String(cfg.ttsModel || 'tts-1').trim() || 'tts-1';
    if (!apiKey) throw makeFatalError('未填写 TTS API Token（请点抽屉右上角“设置”填写）');
    if (!voiceId) throw makeFatalError('当前没有可用音色，请在设置中启用内置音色或手动添加');

    const instStr = cfg.enableInstructions !== false ? String(instructions || '').trim().slice(0, 260) : '';
    const endpoint = buildSpeechEndpoint(cfg.ttsBaseUrl);
    const cacheKey = buildSegmentCacheKey(endpoint, model, voiceId, cleanText, cacheMeta.chatId, cacheMeta.mesFp, instStr);
    const hit = await cacheGet(cacheKey);
    if (hit) return { blob: hit, cacheKey };

    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 35000);
      const onOuterAbort = () => controller.abort();
      signal?.addEventListener('abort', onOuterAbort, { once: true });
      try {
        const reqBody = {
          model,
          voice: voiceId,
          input: cleanText,
          response_format: 'mp3',
        };
        if (instStr) reqBody.instructions = instStr;
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(reqBody),
          signal: controller.signal,
        });
        if (resp.ok) {
          const ct = String(resp.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('application/json') || ct.includes('text/')) {
            const errBody = await resp.text().catch(() => '');
            throw makeFatalError(`接口返回非音频响应(${ct.split(';')[0]}): ${errBody.slice(0, 90)}`);
          }
          const blob = await resp.blob();
          if (blob.size < 256) throw new Error('返回音频体积异常过小');
          await cachePut(cacheKey, blob, cacheMeta);
          return { blob, cacheKey };
        }
        const errText = await resp.text().catch(() => '');
        if (resp.status === 429) {
          lastErr = new Error('HTTP 429 并发满，自动重试');
          await sleep(1400 + attempt * 900, signal);
          continue;
        }
        // 永久客户端错误快速失败，不再无效重试
        if (resp.status === 400 || resp.status === 401 || resp.status === 403 || resp.status === 404 || resp.status === 422) {
          throw makeFatalError(`HTTP ${resp.status}: ${errText.slice(0, 100)}`);
        }
        lastErr = new Error(`HTTP ${resp.status}: ${errText.slice(0, 100)}`);
        await sleep(900 + attempt * 500, signal);
      } catch (err) {
        if (signal?.aborted) throw err;
        if (err?.fatal) throw err;
        lastErr = err?.name === 'AbortError' ? new Error('TTS 请求超时(35s)') : err;
        if (attempt < 2) await sleep(800, signal);
      } finally {
        clearTimeout(timeoutId);
        signal?.removeEventListener('abort', onOuterAbort);
      }
    }
    throw lastErr || new Error('语音合成失败');
  }

  // ===== 文本清洗与切分（支持中英文标点与长句软上限拆段） =====
  function extractCleanMessageText(mesEl) {
    if (!mesEl) return '';
    const mesTextEl = mesEl.querySelector('.mes_text');
    if (!mesTextEl) return '';
    const clone = mesTextEl.cloneNode(true);
    clone.querySelectorAll('details, pre, code, script, style, .mes_reasoning, .reasoning_block, .srv-ignore').forEach((n) => n.remove());
    let text = clone.innerText || clone.textContent || '';
    text = text
      .replace(/<(think|thinking|thought|status|system)[\s\S]*?<\/\1>/gi, '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return text;
  }

  function resolveMessageFingerprint(mesEl, fallbackText) {
    try {
      const mid = Number(mesEl?.getAttribute('mesid'));
      const ctx = getSTContext();
      if (Number.isFinite(mid) && Array.isArray(ctx?.chat) && typeof ctx.chat[mid]?.mes === 'string') {
        const fp = computeTextFingerprint(ctx.chat[mid].mes);
        if (fp) return fp;
      }
    } catch (_) {}
    return computeTextFingerprint(fallbackText);
  }

  function splitParagraphs(text) {
    return String(text || '').split(/\n+/).map((s) => s.trim()).filter(Boolean);
  }

  function splitLongChunk(text, maxLen = MAX_TTS_SEGMENT_CHARS) {
    const s = String(text || '').trim();
    if (s.length <= maxLen) return s ? [s] : [];
    const out = [];
    let rest = s;
    while (rest.length > maxLen) {
      let cut = -1;
      // 优先在逗号/分号/顿号/空格处折断
      for (let i = maxLen; i >= Math.floor(maxLen * 0.55); i--) {
        if (/[，,、；;：:\s]/.test(rest[i])) {
          cut = i + 1;
          break;
        }
      }
      if (cut === -1) cut = maxLen;
      const head = rest.slice(0, cut).trim();
      if (head) out.push(head);
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
    return out;
  }

  function splitSentences(text) {
    const out = [];
    for (const para of splitParagraphs(text)) {
      // 切分中文句末标点与英文句号/问号/叹号（避开小数如 1.5）
      const parts = [];
      let buf = '';
      for (let i = 0; i < para.length; i++) {
        const ch = para[i];
        buf += ch;
        const next = para[i + 1] || '';
        const prev = i > 0 ? para[i - 1] : '';
        const isCnEnd = /[。！？!?…]/.test(ch);
        const isEnDot = ch === '.' && !(/\d/.test(prev) && /\d/.test(next)) && (next === '' || /\s|["”’')\]]/.test(next));
        if (isCnEnd || isEnDot) {
          // 吞并紧跟的连续句末标点及闭合引号
          while (i + 1 < para.length && /[。！？!?…\."”」』】）)'\]]/.test(para[i + 1])) {
            buf += para[++i];
          }
          const t = buf.trim();
          if (t) parts.push(t);
          buf = '';
        }
      }
      if (buf.trim()) parts.push(buf.trim());
      for (const p of (parts.length ? parts : [para])) {
        out.push(...splitLongChunk(p));
      }
    }
    return out;
  }

  function extractDialogueItems(text, quotePairs) {
    const pairs = Array.isArray(quotePairs) && quotePairs.length
      ? quotePairs
      : getActiveQuotePairs('standard_and_corner', '');
    const out = [];
    const paras = splitParagraphs(text);
    let carryOpen = null;
    for (let pIdx = 0; pIdx < paras.length; pIdx++) {
      const { spans, endOpenPair } = scanQuotedSpans(paras[pIdx], pairs, carryOpen);
      carryOpen = endOpenPair;
      for (const sp of spans) {
        if (!sp.isDlg) continue;
        const cleaned = stripOuterQuotes(sp.text, pairs);
        if (!cleaned) continue;
        out.push({
          raw: sp.text.trim(),
          text: cleaned,
          paraIdx: pIdx + 1,
        });
      }
    }
    return out;
  }

  function buildWordChunks(text) {
    const joined = splitParagraphs(text).join('\n');
    const chunks = [];
    const re = /\n|[A-Za-z0-9_]+|[^\u4e00-\u9fff\u3040-\u30ffA-Za-z0-9_\n]+|[\u4e00-\u9fff\u3040-\u30ff]{1,2}/g;
    let m;
    while ((m = re.exec(joined)) !== null) {
      chunks.push({ text: m[0], start: m.index, end: m.index + m[0].length - 1, isBreak: m[0] === '\n' });
    }
    return { joined, chunks };
  }

  // ===== 洗牌轮换预选（按 voice_id 避重，支持延迟提交避免失败消耗） =====
  function planShuffledVoice(pool, bagKey, cfg) {
    if (!Array.isArray(pool) || !pool.length) return null;
    const byId = new Map();
    for (const v of pool) {
      if (!byId.has(v.voice_id)) byId.set(v.voice_id, v);
    }
    const uniquePool = Array.from(byId.values());
    const validIds = new Set(uniquePool.map((v) => v.voice_id));

    // 兼容旧版存 name 的袋子，自动映射到 voice_id
    const nameToId = new Map(pool.map((v) => [v.name, v.voice_id]));
    let bag = Array.isArray(cfg[bagKey])
      ? cfg[bagKey]
          .map((item) => (validIds.has(item) ? item : nameToId.get(item)))
          .filter((id) => id && validIds.has(id))
      : [];
    // 去重并纳入新添加的音色
    const bagSet = new Set();
    bag = bag.filter((id) => {
      if (bagSet.has(id)) return false;
      bagSet.add(id);
      return true;
    });

    if (!bag.length) {
      bag = uniquePool.map((v) => v.voice_id);
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
    }

    // 无论袋子是新洗还是剩余，只要池子超过 1 个，队首都避开上一次实际播放的 voice_id
    const lastId = cfg.lastDialogueVoiceId || '';
    if (uniquePool.length > 1 && lastId && bag[0] === lastId) {
      const otherIdx = bag.findIndex((id, idx) => idx > 0 && id !== lastId);
      if (otherIdx > 0) {
        [bag[0], bag[otherIdx]] = [bag[otherIdx], bag[0]];
      } else {
        // 袋中只剩最后 1 个且恰好等于刚播过的，重洗一轮并避开 lastId
        bag = uniquePool.map((v) => v.voice_id);
        for (let i = bag.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [bag[i], bag[j]] = [bag[j], bag[i]];
        }
        if (bag[0] === lastId) {
          const swapIdx = 1 + Math.floor(Math.random() * (bag.length - 1));
          [bag[0], bag[swapIdx]] = [bag[swapIdx], bag[0]];
        }
      }
    }

    const pickedId = bag[0];
    const nextBag = bag.slice(1);
    const voice = byId.get(pickedId) || uniquePool[0];
    return {
      voice,
      commit: () => {
        const c = getSettings();
        c[bagKey] = nextBag;
        c.lastDialogueVoice = voice.name;
        c.lastDialogueVoiceId = voice.voice_id;
        saveSettings();
      },
    };
  }

  function chunkTextForLLM(text, maxBlockChars = LLM_PACK_MAX_CHARS, quotePairs = null) {
    const rawParas = splitParagraphs(text);
    const units = [];
    for (const p of rawParas) {
      if (p.length <= maxBlockChars) units.push(p);
      else units.push(...splitLongChunk(p, maxBlockChars));
    }
    const rawBlocks = [];
    let cur = '';
    for (const u of units) {
      if (cur && cur.length + u.length + 1 > maxBlockChars) {
        rawBlocks.push(cur);
        cur = u;
      } else {
        cur = cur ? `${cur}\n${u}` : u;
      }
    }
    if (cur) rawBlocks.push(cur);
    const list = rawBlocks.length ? rawBlocks : [String(text || '')];
    let carryOpen = null;
    return list.map((blk) => {
      const openPair = carryOpen;
      if (quotePairs && quotePairs.length) {
        carryOpen = scanQuotedSpans(blk, quotePairs, openPair).endOpenPair;
      }
      return { text: blk, openPair };
    });
  }

  // ===== 副 LLM 轻量 JSON 分轨（支持长文自动分块 + 45s 超时 + 语言自适应 + 延迟提交洗牌） =====
  async function splitAndTranslateWithLLM(selectedText, opts, cfg, signal) {
    const voices = getAllVoices();
    if (!voices.length) {
      throw makeFatalError('当前没有可用音色，请在设置中启用内置音色或添加自定义音色');
    }
    const jaVoices = voices.filter((v) => v.lang === 'ja');
    const zhVoices = voices.filter((v) => v.lang === 'zh');
    const narrPool = zhVoices.length ? zhVoices : voices;
    const narrVoiceObj = narrPool.find((v) => v.name === opts.narrationVoice)
      || narrPool.find((v) => v.name === cfg.defaultNarrationVoice)
      || narrPool[0];
    const dlgChoice = opts.dialogueVoice || 'random_ja';

    // 先校验直读以外模式是否已填副 LLM，避免失败前就做无效操作
    const isRawDirect = opts.trackMode === 'raw_direct';
    const llmUrl = String(cfg.llmApiUrl || '').trim().replace(/\/+$/, '');
    const llmKey = String(cfg.llmApiKey || '').trim();
    const llmModel = String(cfg.llmModel || '').trim();
    if (!isRawDirect && (!llmUrl || !llmKey || !llmModel)) {
      throw makeFatalError('请先在“设置”中填写副 LLM 地址/Key/模型（或切换为“原文直读”跳过副 LLM）');
    }

    // 预规划目标对白音色（不立即写入 cfg，等真正就绪后再提交）
    let planned = null;
    let fixedVoiceObj = null;
    let pickModeLabel = '';

    if (dlgChoice === 'random_ja') {
      const pool = jaVoices.length ? jaVoices : voices;
      planned = planShuffledVoice(pool, 'voiceShuffleBagJa', cfg);
      fixedVoiceObj = planned.voice;
      pickModeLabel = '随机轮换';
    } else if (dlgChoice === 'random_zh') {
      const pool = zhVoices.length ? zhVoices : voices;
      planned = planShuffledVoice(pool, 'voiceShuffleBagZh', cfg);
      fixedVoiceObj = planned.voice;
      pickModeLabel = '随机轮换';
    } else if (dlgChoice === 'auto') {
      if (!isRawDirect && !jaVoices.length) {
        throw makeFatalError('“按气氛挑日配”需要至少 1 个日语(ja)音色，请在设置中开启内置音色或改选随机中配');
      }
      pickModeLabel = '按气氛选声';
    } else {
      fixedVoiceObj = voices.find((v) => v.name === dlgChoice) || null;
      if (!fixedVoiceObj) throw makeFatalError(`找不到指定音色：${dlgChoice}`);
      planned = {
        voice: fixedVoiceObj,
        commit: () => {
          const c = getSettings();
          c.lastDialogueVoice = fixedVoiceObj.name;
          c.lastDialogueVoiceId = fixedVoiceObj.voice_id;
          saveSettings();
        },
      };
    }

    const stylePreset = opts.voiceStylePreset || cfg.voiceStylePreset || 'auto';

    if (isRawDirect) {
      let targetObj = fixedVoiceObj;
      let commitFn = planned?.commit || (() => {});
      if (!targetObj) {
        const hasKana = /[\u3040-\u30ff]/.test(selectedText);
        const pool = hasKana ? (jaVoices.length ? jaVoices : voices) : (zhVoices.length ? zhVoices : voices);
        const bagKey = hasKana ? 'voiceShuffleBagJa' : 'voiceShuffleBagZh';
        const p = planShuffledVoice(pool, bagKey, cfg);
        targetObj = p.voice;
        commitFn = p.commit;
        pickModeLabel = '自动轮换';
      }
      const chunks = splitSentences(selectedText);
      if (!chunks.length) throw makeFatalError('选中范围内没有可朗读的文本');
      return {
        chosenVoice: targetObj.name,
        chosenVoiceObj: targetObj,
        pickModeLabel,
        isRawDirect: true,
        commitVoiceState: commitFn,
        segments: chunks.map((c) => {
          const shaped = shapeIntensePacing(c, stylePreset);
          return {
            type: 'raw',
            voice: targetObj.name,
            voiceId: targetObj.voice_id,
            text: shaped,
            src: c,
            instructions: resolveVoiceInstructions(c, 'raw', stylePreset, targetObj.lang, ''),
          };
        }),
      };
    }

    // 决定最终对白语言：fixedVoiceObj 用其规范语言，auto 用 ja
    const targetLang = fixedVoiceObj ? fixedVoiceObj.lang : 'ja';
    const jaNames = new Set(jaVoices.map((v) => v.name));
    const jaListDesc = jaVoices.map((v) => `- ${v.name}：${v.desc || '日配少女音'}`).join('\n');

    const quoteStyle = cfg.dialogueQuoteStyle || 'standard_and_corner';
    const customQuotes = String(cfg.customDialogueQuotes || '').trim();
    const quotePairs = getActiveQuotePairs(quoteStyle, customQuotes);
    // 仅对白模式下，先在前端预提纯出引号对白并合并成紧凑单包，大幅减少副 LLM token 与请求次数
    let llmInputText = selectedText;
    let effectiveInsideQuote = Boolean(opts.insideQuoteHint);
    if (opts.trackMode === 'dialogue_only' && !effectiveInsideQuote && quotePairs.length) {
      const { spans } = scanQuotedSpans(selectedText, quotePairs, null);
      const dlgPieces = spans
        .filter((sp) => sp.isDlg && stripOuterQuotes(sp.text, quotePairs).length > 0)
        .map((sp) => sp.text.trim())
        .filter(Boolean);
      if (dlgPieces.length) {
        llmInputText = dlgPieces.join('\n');
        effectiveInsideQuote = true;
      }
    }
    const quoteRuleMap = {
      standard_only: '对话格式判定：将中文双引号“...”或英文双引号"..."（含截断的半边引号）包裹的人物发言，以及明显的第一人称口语/呼喊台词均判定为 dialogue；直角引号「...」/『...』若非明显人物发言则按旁白（narration）处理。',
      standard_and_corner: '对话格式判定：将中文双引号“...”/英文双引号"..."以及日式直角引号「...」/『...』包裹的人物发言（含截断的半边引号），以及明显的第一人称口语/呼喊台词，全部判定为 type="dialogue"，切勿误标为 narration！',
      corner_only: '对话格式判定：将日式直角引号「...」或『...』包裹的内容（含截断的半边引号）以及明显人物发言判定为 dialogue，其余叙述内容作为 narration。',
      custom: `对话格式判定：将 ${customQuotes || '“...” 与 「...」/『...』'} 包裹的内容判定为 dialogue，其余叙述内容作为 narration。`,
    };
    const quoteRule = (effectiveInsideQuote
      ? '【重要】用户选中的片段全部来自人物对话引号内部，请将其中所有人物说话内容全部判定为 type="dialogue"（绝不可误标为 narration）。'
      : '') + (quoteRuleMap[quoteStyle] || quoteRuleMap.standard_and_corner);

    const buildSysPrompt = (lockedVoiceName, carryQuoteHint = false) => {
      let modeRule;
      let dialogueLangRule;
      if (targetLang === 'zh') {
        modeRule = opts.trackMode === 'dialogue_only'
          ? '仅提取选中文本中的角色对话台词（保持自然中文口语，不要翻译），跳过纯旁白与环境描写。若选中范围全是心理/动作描写没有对话台词，则把核心句子转为角色第一人称中文独白输出。'
          : '按原文顺序完整拆分选中文本：旁白/动作/环境描写设为 type="narration"（保留中文原文）；角色对话台词设为 type="dialogue"（保持自然中文口语，不要翻译）。';
        dialogueLangRule = '4. dialogue 的 text 必须是自然中文口语，保留口癖、省略号……与语气词。严禁输出方括号标签（如 [whisper]）。';
      } else if (targetLang === 'en') {
        modeRule = opts.trackMode === 'dialogue_only'
          ? '仅提取选中文本中的角色对话台词并意译为自然口语英文，跳过纯旁白与环境描写。若选中范围无对话台词，则将核心句子转为角色第一人称英文独白输出。'
          : '按原文顺序完整拆分选中文本：旁白/动作/环境描写设为 type="narration"（保留中文原文）；角色对话台词设为 type="dialogue"（意译为自然口语英文）。';
        dialogueLangRule = '4. dialogue 的 text 必须是自然口语英文，严禁输出任何方括号标签（如 [whisper]）。';
      } else {
        modeRule = opts.trackMode === 'dialogue_only'
          ? '仅提取选中文本中的角色对话台词并意译为地道口语日语，跳过纯旁白与环境描写。若选中范围全是心理/动作描写没有对话台词，则把核心句子转为角色第一人称日语独白输出。'
          : '按原文顺序完整拆分选中文本：旁白/动作/环境描写设为 type="narration"（保留中文原文，不要翻译）；角色对话台词设为 type="dialogue"（意译为自然口语化的地道日语）。';
        dialogueLangRule = '4. dialogue 的 text 必须是自然口语日语，保留口癖、省略号……与自然语气词。严禁输出任何方括号标签（如 [whisper]），且不要把孤立的“ふふっ……”放在整句最开头。';
      }

      const lastVoiceHint = cfg.lastDialogueVoice && jaNames.has(cfg.lastDialogueVoice) && jaVoices.length > 1
        ? `（注意：上一轮刚用过 "${cfg.lastDialogueVoice}"，若本段有其他同样贴合气氛的音色，请优先更换以保持新鲜感）`
        : '';
      const voiceRule = lockedVoiceName
        ? `所有 dialogue 的 voice 必须固定为 "${lockedVoiceName}"。`
        : `从以下日配声源池中，根据本段主基调挑选最贴合的 1 个贯穿整段（严禁同段中途换人）${lastVoiceHint}：\n${jaListDesc}`;

      const intenseScriptRule = stylePreset === 'intense'
        ? (targetLang === 'ja'
          ? '\n7. 【高张力台本节奏】将长句拆改为 4~8 字短碎口语，句首保留自然换气铺垫，句间高频用“……”留出呼吸空白，句尾多用软拖长元音，尽量少用硬感叹号“！”以免声线紧绷发硬。'
          : '\n7. 【高张力台本节奏】去掉冗长书面定语，将长句拆改为 4~8 字短碎口语，句首保留自然换气铺垫，句间高频用“……”留出呼吸空白，尽量少用硬感叹号“！”以免声线紧绷发硬。')
        : (stylePreset === 'auto'
          ? '\n7. 【动态台本节奏】日常剧情保持自然流畅；若遇到强烈情绪起伏或急促换气台词，自动改用 4~8 字短碎口语并以“……”留出呼吸停顿、减少硬感叹号。'
          : '');
      const carryNote = carryQuoteHint ? '【承接上文】本段开头延续上一块的未闭合人物对话，直到遇到闭合引号为止都属于 type="dialogue"。' : '';

      return `你是多语有声剧分轨器。严格只输出合法 JSON，不要输出任何解释或 markdown 标记。
规则：
1. ${modeRule}
2. ${carryNote}${quoteRule}
3. ${voiceRule}
${dialogueLangRule}
5. 为每条 segment 附加一个具体声学动作英文指导字段 instructions（15~32个英文词），严禁只写笼统词（如 happy/excited），必须写出具体的发声质感、呼吸频率、停顿、气声、颤音、哽咽、轻笑或喘息细节（例如高情绪片段写 "extremely breathy, trembling, breathless gasping voice with heavy soft panting between phrases, emotional trembling cries and soft whimpering, expressive pitch rises"；旁白写温和沉稳的叙事指导）。
6. 每条 segment 的 text 请尽量保持单句精炼（不超过 120 字），完整保留原文中的呼吸叹词与省略号停顿节奏，输出严格遵守 JSON 结构：
{"voice":"选中的对白音色名","segments":[{"type":"narration或dialogue","text":"实际发给TTS的文本","src":"对应中文原句","instructions":"short English voice acting & breathing cue"}]}${intenseScriptRule}`;
    };

    const chatUrl = llmUrl.endsWith('/chat/completions') ? llmUrl : `${llmUrl}/chat/completions`;
    const callLLMBlock = async (blockText, lockedVoiceName, extraHint = '', carryQuoteHint = false) => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 65000);
      const onOuterAbort = () => controller.abort();
      signal?.addEventListener('abort', onOuterAbort, { once: true });
      try {
        const resp = await fetch(chatUrl, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${llmKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: llmModel,
            messages: [
              { role: 'system', content: buildSysPrompt(lockedVoiceName, carryQuoteHint) },
              { role: 'user', content: `请处理以下选中片段：\n\n${blockText}${extraHint}` },
            ],
            temperature: 0.6,
            max_tokens: 6500,
            stream: false,
          }),
          signal: controller.signal,
        });
        if (!resp.ok) {
          const body = await resp.text().catch(() => '');
          const err = new Error(`副 LLM HTTP ${resp.status}: ${body.slice(0, 120)}`);
          err.httpStatus = resp.status;
          if (resp.status === 429) {
            err.noRetry = true;
            err.shortReason = 'HTTP 429 额度/频率已达上限';
          } else if (resp.status === 401) {
            err.noRetry = true;
            err.shortReason = 'HTTP 401 API Key 无效';
          } else if (resp.status === 402) {
            err.noRetry = true;
            err.shortReason = 'HTTP 402 余额不足';
          } else if (resp.status === 403) {
            err.noRetry = true;
            err.shortReason = 'HTTP 403 无权限/被拦截';
          } else if (resp.status === 404) {
            err.noRetry = true;
            err.shortReason = 'HTTP 404 模型或接口地址不存在';
          }
          throw err;
        }
        const data = await resp.json();
        const choice = data?.choices?.[0];
        if (choice?.finish_reason === 'length') {
          const err = new Error('副 LLM 输出超长被截断，请适当缩小选区范围');
          err.shortReason = '输出超长截断';
          throw err;
        }
        return choice?.message?.content || '';
      } catch (err) {
        if (signal?.aborted) throw err;
        if (err?.name === 'AbortError') {
          const te = new Error('副 LLM 请求超时(65s)');
          te.shortReason = '请求超时(65s)';
          throw te;
        }
        throw err;
      } finally {
        clearTimeout(timeoutId);
        signal?.removeEventListener('abort', onOuterAbort);
      }
    };

    const parseJsonRobust = (raw) => {
      let s = String(raw || '')
        .replace(/<think[\s\S]*?<\/think>/gi, '')
        .replace(/```json/gi, '')
        .replace(/```/g, '')
        .trim();
      let obj = null;
      try {
        obj = JSON.parse(s);
      } catch (_) {
        const firstArr = s.indexOf('[');
        const lastArr = s.lastIndexOf(']');
        const firstObj = s.indexOf('{');
        const lastObj = s.lastIndexOf('}');
        if (firstArr !== -1 && lastArr > firstArr && (firstObj === -1 || firstArr < firstObj)) {
          obj = JSON.parse(s.slice(firstArr, lastArr + 1));
        } else if (firstObj !== -1 && lastObj > firstObj) {
          obj = JSON.parse(s.slice(firstObj, lastObj + 1));
        } else {
          throw new Error('副 LLM 未返回有效 JSON');
        }
      }
      if (Array.isArray(obj)) {
        obj = { voice: '', segments: obj };
      } else if (obj && typeof obj === 'object') {
        const segList = obj.segments || obj.items || obj.lines || obj.list || obj.data?.segments;
        if (Array.isArray(segList)) {
          obj = { voice: obj.voice || obj.speaker || '', segments: segList };
        } else if (typeof obj.text === 'string' && obj.text.trim()) {
          obj = { voice: obj.voice || obj.speaker || '', segments: [obj] };
        }
      }
      if (!obj || !Array.isArray(obj.segments)) throw new Error('副 LLM 返回格式缺少 segments');
      obj.segments = obj.segments.filter((item) => item && typeof item === 'object' && String(item.text || '').trim());
      return obj;
    };

    const blocks = chunkTextForLLM(llmInputText, LLM_PACK_MAX_CHARS, quotePairs);
    let lockedName = fixedVoiceObj ? fixedVoiceObj.name : '';
    let finalVoiceObj = fixedVoiceObj;
    let commitFn = planned?.commit || (() => {});
    let usedOfficialDialogueVoice = false;
    let localFallbackVoice = null;
    let localFallbackNotified = false;
    let hardLlmFailErr = null;
    const segments = [];

    for (let bi = 0; bi < blocks.length; bi++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const blk = blocks[bi];
      const blockHasDlg = effectiveInsideQuote || hasDialogueQuotes(blk.text, quotePairs, blk.openPair);
      const allowEmptyOk = opts.trackMode === 'dialogue_only' && blocks.length > 1 && !blockHasDlg;
      const planCacheKey = [
        llmModel,
        opts.trackMode,
        stylePreset,
        targetLang,
        quoteStyle,
        customQuotes,
        lockedName || 'auto',
        effectiveInsideQuote ? 'iq1' : 'iq0',
        computeTextFingerprint(blk.text, 0),
      ].join('|');

      let parsed = llmPlanCacheGet(planCacheKey);
      let lastParseErr = hardLlmFailErr;
      if (!parsed && !hardLlmFailErr) {
        try {
          parsed = parseJsonRobust(await callLLMBlock(blk.text, lockedName, '', Boolean(blk.openPair)));
          if (!parsed.segments.length && !allowEmptyOk) {
            throw new Error('segments 为空');
          }
          if (parsed.segments.length) llmPlanCacheSet(planCacheKey, parsed);
        } catch (e1) {
          if (signal?.aborted) throw e1;
          lastParseErr = e1;
          if (e1?.noRetry) {
            // 401/402/403/404/429 等硬错误不再二次重试，避免继续烧额度
            hardLlmFailErr = e1;
            parsed = null;
          } else {
            try {
              parsed = parseJsonRobust(await callLLMBlock(
                blk.text,
                lockedName,
                '\n\n注意：只输出纯 JSON 对象，且 segments 数组绝不能为空（即使没有引号对话，也必须把文本按原意拆为至少 1 条 narration 或 dialogue 输出）！',
                Boolean(blk.openPair)
              ));
              if (parsed.segments.length) llmPlanCacheSet(planCacheKey, parsed);
            } catch (e2) {
              if (signal?.aborted) throw e2;
              lastParseErr = e2;
              if (e2?.noRetry) hardLlmFailErr = e2;
              parsed = null;
            }
          }
        }
      }

      if (!parsed || !parsed.segments.length) {
        if (allowEmptyOk && parsed && Array.isArray(parsed.segments)) continue;
        const blockHasKana = /[\u3040-\u30ff]/.test(blk.text);
        if (!localFallbackVoice) {
          const baseVoice = finalVoiceObj || narrVoiceObj;
          if (!blockHasKana && baseVoice?.lang === 'ja' && zhVoices.length) {
            localFallbackVoice = zhVoices.find((v) => v.name.split('_')[0] === baseVoice.name.split('_')[0]) || zhVoices[0];
          } else if (finalVoiceObj) {
            localFallbackVoice = finalVoiceObj;
          } else {
            const fbPool = blockHasKana ? (jaVoices.length ? jaVoices : voices) : (zhVoices.length ? zhVoices : voices);
            localFallbackVoice = fbPool[0] || narrVoiceObj;
          }
        }
        const localSegs = localSplitByQuotes(
          blk.text,
          quotePairs,
          opts.trackMode,
          narrVoiceObj,
          localFallbackVoice,
          stylePreset,
          effectiveInsideQuote,
          blk.openPair
        );
        if (localSegs.length) {
          segments.push(...localSegs);
          if (!localFallbackNotified) {
            localFallbackNotified = true;
            const failReason = lastParseErr?.shortReason || (lastParseErr?.message ? String(lastParseErr.message).slice(0, 48) : '未返回有效分轨');
            notify('warning', `副 LLM 失败（${failReason}），已降级本地原声朗读`);
          }
          continue;
        }
        if (lastParseErr && !segments.length && bi === blocks.length - 1) throw lastParseErr;
        continue;
      }

      if (!finalVoiceObj) {
        const pickedByLLM = jaVoices.find((v) => v.name === parsed.voice);
        if (pickedByLLM) {
          finalVoiceObj = pickedByLLM;
          commitFn = () => {
            const c = getSettings();
            c.lastDialogueVoice = pickedByLLM.name;
            c.lastDialogueVoiceId = pickedByLLM.voice_id;
            saveSettings();
          };
        } else {
          const fallbackPlan = planShuffledVoice(jaVoices, 'voiceShuffleBagJa', cfg);
          finalVoiceObj = fallbackPlan.voice;
          commitFn = fallbackPlan.commit;
        }
        lockedName = finalVoiceObj.name;
      }

      for (const seg of parsed.segments) {
        const rawType = String(seg?.type || '').trim().toLowerCase();
        let text = String(seg?.text || '').trim();
        if (!text) continue;
        const srcText = String(seg?.src || text).trim();
        const forceDlg = effectiveInsideQuote
          || isEntirelyQuotedDialogue(srcText, quotePairs)
          || isEntirelyQuotedDialogue(text, quotePairs);
        const isNarr = !forceDlg && (rawType === 'narration' || rawType === 'narrator' || rawType === '旁白');
        if (opts.trackMode === 'dialogue_only' && isNarr) continue;
        if (!isNarr) text = sanitizeTtsText(text, false);
        if (!text) continue;
        const voiceObj = isNarr ? narrVoiceObj : finalVoiceObj;
        const segType = isNarr ? 'narration' : 'dialogue';
        if (!isNarr) usedOfficialDialogueVoice = true;
        const segInstructions = resolveVoiceInstructions(srcText || text, segType, stylePreset, voiceObj.lang, seg?.instructions || '').slice(0, 260);
        for (const subText of splitLongChunk(text)) {
          segments.push({
            type: segType,
            voice: voiceObj.name,
            voiceId: voiceObj.voice_id,
            text: isNarr ? subText : shapeIntensePacing(subText, stylePreset),
            src: srcText,
            instructions: segInstructions,
          });
        }
      }
    }

    const displayVoiceObj = usedOfficialDialogueVoice ? finalVoiceObj : (localFallbackVoice || finalVoiceObj || narrVoiceObj);
    const safeCommitFn = usedOfficialDialogueVoice ? commitFn : (() => {});
    if (!segments.length) throw new Error('选中范围内未提取到可朗读的台词（可换“中文旁白+日语对白”或“原文直读”重试）');
    return {
      chosenVoice: displayVoiceObj.name,
      chosenVoiceObj: displayVoiceObj,
      pickModeLabel,
      isRawDirect: false,
      commitVoiceState: safeCommitFn,
      segments,
    };
  }

  // ===== 单例音频播放器（手势解锁 + 实时变速保音高 + 有限窗口预取） =====
  const sharedAudio = new Audio();
  sharedAudio.preload = 'auto';
  const SILENT_WAV_DATA_URL = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

  function applyPlaybackRate(rate) {
    const r = clampPlaybackRate(rate);
    try {
      sharedAudio.defaultPlaybackRate = r;
      sharedAudio.playbackRate = r;
      if ('preservesPitch' in sharedAudio) sharedAudio.preservesPitch = true;
      if ('webkitPreservesPitch' in sharedAudio) sharedAudio.webkitPreservesPitch = true;
      if ('mozPreservesPitch' in sharedAudio) sharedAudio.mozPreservesPitch = true;
    } catch (_) {}
    document.querySelectorAll('.srv-speed-btn').forEach((b) => {
      b.textContent = formatSpeedLabel(r);
    });
    return r;
  }

  function unlockAudioGesture() {
    try {
      sharedAudio.src = SILENT_WAV_DATA_URL;
      const p = sharedAudio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => { sharedAudio.pause(); sharedAudio.currentTime = 0; }).catch(() => {});
      }
    } catch (_) {}
  }

  let activeSession = null;

  function destroyActiveSession() {
    if (!activeSession) return;
    activeSession.aborted = true;
    try { activeSession.abortController.abort(); } catch (_) {}
    try {
      sharedAudio.pause();
      sharedAudio.onended = null;
      sharedAudio.onerror = null;
      sharedAudio.removeAttribute('src');
      sharedAudio.load();
    } catch (_) {}
    for (const url of activeSession.blobUrls) {
      try { URL.revokeObjectURL(url); } catch (_) {}
    }
    try { activeSession.cleanupPlayerListeners?.(); } catch (_) {}
    activeSession.playerEl?.remove();
    activeSession = null;
  }

  function normalizePlayerLayout(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const scaleNum = Number(src.scale);
    const scale = Number.isFinite(scaleNum) ? Math.max(0.75, Math.min(1.35, Math.round(scaleNum * 100) / 100)) : 1.0;
    const widthNum = Number(src.width);
    const width = (src.width !== null && src.width !== undefined && Number.isFinite(widthNum) && widthNum >= 240)
      ? Math.round(widthNum)
      : null;
    const xNum = Number(src.x);
    const yNum = Number(src.y);
    const hasPos = src.x !== null && src.x !== undefined && src.y !== null && src.y !== undefined
      && Number.isFinite(xNum) && Number.isFinite(yNum);
    return {
      x: hasPos ? Math.round(xNum) : null,
      y: hasPos ? Math.round(yNum) : null,
      width,
      scale,
      collapsed: Boolean(src.collapsed),
    };
  }

  function savePlayerLayout(layout) {
    const c = getSettings();
    c.playerLayout = normalizePlayerLayout(layout);
    saveSettings();
    return c.playerLayout;
  }

  function clampPlayerPosition(el, layout) {
    if (!el || !el.isConnected) return;
    const vw = window.innerWidth || document.documentElement.clientWidth || 390;
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const margin = 8;
    const maxW = Math.max(248, vw - margin * 2);
    if (!layout.collapsed && layout.width) {
      const clampedW = Math.max(248, Math.min(maxW, layout.width));
      el.style.width = `${clampedW}px`;
      layout.width = clampedW;
    } else if (!layout.collapsed) {
      el.style.width = '';
    }
    const rect = el.getBoundingClientRect();
    if (layout.x !== null && layout.y !== null) {
      const maxX = Math.max(margin, vw - rect.width - margin);
      const maxY = Math.max(margin, vh - rect.height - margin);
      const nx = Math.round(Math.max(margin, Math.min(maxX, layout.x)));
      const ny = Math.round(Math.max(margin, Math.min(maxY, layout.y)));
      layout.x = nx;
      layout.y = ny;
      el.classList.add('srv-positioned');
      el.style.left = `${nx}px`;
      el.style.top = `${ny}px`;
    } else {
      el.classList.remove('srv-positioned');
      el.style.left = '';
      el.style.top = '';
    }
  }

  function applyPlayerLayout(el, layout) {
    if (!el) return;
    const norm = normalizePlayerLayout(layout);
    el.style.setProperty('--srv-scale', String(norm.scale));
    el.classList.toggle('srv-collapsed', norm.collapsed);
    const zoomBtn = el.querySelector('button[data-act="zoom"]');
    if (zoomBtn) zoomBtn.textContent = `${Math.round(norm.scale * 100)}%`;
    const collapseBtn = el.querySelector('button[data-act="collapse"]');
    if (collapseBtn) {
      collapseBtn.textContent = norm.collapsed ? '▴' : '▾';
      collapseBtn.title = norm.collapsed ? '展开播放栏' : '收起播放栏';
    }
    clampPlayerPosition(el, norm);
    return norm;
  }

  function attachPlayerDragAndResize(el, session) {
    const cfg = getSettings();
    let layout = applyPlayerLayout(el, cfg.playerLayout);

    const topBar = el.querySelector('.srv-player-top');
    const resizeHandle = el.querySelector('.srv-player-resize');
    const gripEl = el.querySelector('.srv-drag-grip');

    let dragState = null;
    let resizeState = null;
    let lastGripTapAt = 0;

    const resetLayout = () => {
      layout = savePlayerLayout({ x: null, y: null, width: null, scale: 1.0, collapsed: false });
      layout = applyPlayerLayout(el, layout);
      notify('info', '悬浮播放栏已复位默认位置和大小');
    };

    gripEl?.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      resetLayout();
    });

    topBar?.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      const now = Date.now();
      if (e.target.closest('.srv-drag-grip') && now - lastGripTapAt < 320) {
        lastGripTapAt = 0;
        e.preventDefault();
        resetLayout();
        return;
      }
      if (e.target.closest('.srv-drag-grip')) lastGripTapAt = now;

      const rect = el.getBoundingClientRect();
      dragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origLeft: rect.left,
        origTop: rect.top,
        moved: false,
      };
      try { topBar.setPointerCapture(e.pointerId); } catch (_) {}
      el.classList.add('srv-dragging');
      e.preventDefault();
    });

    topBar?.addEventListener('pointermove', (e) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      if (!dragState.moved && Math.hypot(dx, dy) < 4) return;
      dragState.moved = true;
      layout.x = dragState.origLeft + dx;
      layout.y = dragState.origTop + dy;
      clampPlayerPosition(el, layout);
    });

    const endDrag = (e) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      const wasMoved = dragState.moved;
      dragState = null;
      el.classList.remove('srv-dragging');
      try { topBar.releasePointerCapture(e.pointerId); } catch (_) {}
      if (wasMoved) {
        clampPlayerPosition(el, layout);
        layout = savePlayerLayout(layout);
      }
    };
    topBar?.addEventListener('pointerup', endDrag);
    topBar?.addEventListener('pointercancel', endDrag);

    resizeHandle?.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      const rect = el.getBoundingClientRect();
      resizeState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origWidth: rect.width,
        origScale: layout.scale,
        origLeft: rect.left,
        origTop: rect.top,
      };
      if (layout.x === null || layout.y === null) {
        layout.x = rect.left;
        layout.y = rect.top;
        clampPlayerPosition(el, layout);
      }
      try { resizeHandle.setPointerCapture(e.pointerId); } catch (_) {}
      el.classList.add('srv-resizing');
      e.preventDefault();
      e.stopPropagation();
    });

    resizeHandle?.addEventListener('pointermove', (e) => {
      if (!resizeState || e.pointerId !== resizeState.pointerId) return;
      const vw = window.innerWidth || document.documentElement.clientWidth || 390;
      const dx = e.clientX - resizeState.startX;
      const dy = e.clientY - resizeState.startY;
      const maxW = Math.min(760, Math.max(248, vw - 16));
      const nextW = Math.round(Math.max(248, Math.min(maxW, resizeState.origWidth + dx)));
      const scaleDelta = (dx / 420) * 0.45 + (dy / 160) * 0.55;
      const nextScale = Math.max(0.75, Math.min(1.35, Math.round((resizeState.origScale + scaleDelta) * 100) / 100));
      layout.width = nextW;
      layout.scale = nextScale;
      applyPlayerLayout(el, layout);
    });

    const endResize = (e) => {
      if (!resizeState || e.pointerId !== resizeState.pointerId) return;
      resizeState = null;
      el.classList.remove('srv-resizing');
      try { resizeHandle.releasePointerCapture(e.pointerId); } catch (_) {}
      clampPlayerPosition(el, layout);
      layout = savePlayerLayout(layout);
    };
    resizeHandle?.addEventListener('pointerup', endResize);
    resizeHandle?.addEventListener('pointercancel', endResize);

    const onWindowResize = () => {
      clampPlayerPosition(el, layout);
    };
    window.addEventListener('resize', onWindowResize);
    session.cleanupPlayerListeners = () => {
      window.removeEventListener('resize', onWindowResize);
    };
    session.getPlayerLayout = () => layout;
    session.setPlayerLayout = (patch) => {
      layout = savePlayerLayout({ ...layout, ...patch });
      layout = applyPlayerLayout(el, layout);
      return layout;
    };
  }

  function createPlayerUI(session) {
    const cfg = getSettings();
    const speedText = formatSpeedLabel(cfg.playbackRate);
    const initLayout = normalizePlayerLayout(cfg.playerLayout);
    const el = document.createElement('div');
    el.className = 'srv-player';
    el.innerHTML = `
      <div class="srv-player-top" title="按住此处可拖动播放栏位置，双击左侧抓手复位">
        <span class="srv-drag-grip" title="拖动位置 / 双击复位">⠿</span>
        <div class="srv-player-meta">选段语音 · 准备中...</div>
        <div class="srv-player-status">0/0</div>
        <div class="srv-player-tools">
          <button type="button" class="srv-tool-btn" data-act="zoom" title="点击切换播放栏大小 (85% / 100% / 115%)">${Math.round(initLayout.scale * 100)}%</button>
          <button type="button" class="srv-tool-btn" data-act="collapse" title="收起或展开播放栏">${initLayout.collapsed ? '▴' : '▾'}</button>
        </div>
      </div>
      <div class="srv-player-text">正在处理选中文本...</div>
      <div class="srv-player-controls">
        <button type="button" class="srv-ctrl-btn" data-act="prev">上一句</button>
        <button type="button" class="srv-ctrl-btn primary" data-act="toggle">暂停</button>
        <button type="button" class="srv-ctrl-btn" data-act="next">下一句</button>
        <button type="button" class="srv-ctrl-btn" data-act="replay">重播</button>
        <button type="button" class="srv-ctrl-btn srv-speed-btn" data-act="speed" title="点击切换语速">${escapeHtml(speedText)}</button>
        <button type="button" class="srv-ctrl-btn" data-act="close" style="margin-left:auto;">关闭</button>
      </div>
      <div class="srv-player-resize" title="拖动右下角自由缩放播放栏大小"></div>
    `;
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'close') {
        destroyActiveSession();
      } else if (act === 'zoom') {
        const cur = session.getPlayerLayout ? session.getPlayerLayout().scale : 1.0;
        const nextScale = PLAYER_SCALE_PRESETS.find((v) => v > cur + 0.02) ?? PLAYER_SCALE_PRESETS[0];
        const vw = window.innerWidth || document.documentElement.clientWidth || 390;
        const nextWidth = Math.round(Math.min(vw - 16, Math.max(260, 480 * nextScale)));
        session.setPlayerLayout?.({ scale: nextScale, width: nextWidth, collapsed: false });
      } else if (act === 'collapse') {
        const curCollapsed = session.getPlayerLayout ? session.getPlayerLayout().collapsed : false;
        session.setPlayerLayout?.({ collapsed: !curCollapsed });
      } else if (act === 'speed') {
        const c = getSettings();
        const cur = clampPlaybackRate(c.playbackRate);
        const nextPreset = SPEED_PRESETS.find((v) => v > cur + 0.01) ?? SPEED_PRESETS[0];
        c.playbackRate = applyPlaybackRate(nextPreset);
        saveSettings();
        notify('info', `播放语速：${formatSpeedLabel(c.playbackRate)}`);
      } else if (act === 'toggle') {
        if (session.finished) {
          session.finished = false;
          session.desiredPlaying = true;
          playIndex(session, 0, { manual: true });
        } else if (session.needGestureResume) {
          session.needGestureResume = false;
          session.desiredPlaying = true;
          playIndex(session, session.currentIndex, { manual: true });
        } else if (session.desiredPlaying) {
          session.desiredPlaying = false;
          try { sharedAudio.pause(); } catch (_) {}
          updatePlayerUI(session, null, `已暂停 ${session.currentIndex + 1}/${session.segments.length}`, null);
        } else {
          session.desiredPlaying = true;
          if (session.audioUrls[session.currentIndex] && sharedAudio.src === session.audioUrls[session.currentIndex]) {
            applyPlaybackRate(getSettings().playbackRate);
            sharedAudio.play()
              .then(() => updatePlayerUI(session, null, `播放中 ${session.currentIndex + 1}/${session.segments.length}`, null))
              .catch((err) => {
                if (err?.name === 'NotAllowedError') {
                  session.needGestureResume = true;
                  updatePlayerUI(session, null, '点击下方按钮继续播放', null);
                } else {
                  playIndex(session, session.currentIndex, { manual: true });
                }
              });
          } else {
            playIndex(session, session.currentIndex, { manual: true });
          }
        }
      } else if (act === 'prev') {
        if (session.currentIndex > 0) {
          session.desiredPlaying = true;
          playIndex(session, session.currentIndex - 1, { manual: true });
        }
      } else if (act === 'next') {
        if (session.currentIndex + 1 < session.segments.length) {
          session.desiredPlaying = true;
          playIndex(session, session.currentIndex + 1, { manual: true });
        }
      } else if (act === 'replay') {
        session.desiredPlaying = true;
        if (session.failedFlags[session.currentIndex]) {
          retrySingleIndex(session, session.currentIndex);
        } else {
          playIndex(session, session.currentIndex, { manual: true });
        }
      }
    });
    document.body.appendChild(el);
    session.playerEl = el;
    attachPlayerDragAndResize(el, session);
    return el;
  }

  function updatePlayerUI(session, meta, status, mainText, subText = '') {
    if (!session.playerEl) return;
    if (meta !== null) session.playerEl.querySelector('.srv-player-meta').textContent = meta;
    if (status !== null) session.playerEl.querySelector('.srv-player-status').textContent = status;
    if (mainText !== null) {
      const box = session.playerEl.querySelector('.srv-player-text');
      box.textContent = mainText;
      if (subText && subText !== mainText) {
        const sub = document.createElement('div');
        sub.className = 'srv-player-sub';
        sub.textContent = subText;
        box.appendChild(sub);
      }
    }
    const toggleBtn = session.playerEl.querySelector('button[data-act="toggle"]');
    if (toggleBtn) {
      if (session.finished) toggleBtn.textContent = '重听';
      else if (session.needGestureResume) toggleBtn.textContent = '点击继续播放';
      else toggleBtn.textContent = session.desiredPlaying ? '暂停' : '继续';
    }
    const replayBtn = session.playerEl.querySelector('button[data-act="replay"]');
    if (replayBtn) {
      replayBtn.textContent = session.failedFlags[session.currentIndex] ? '重试本句' : '重播';
    }
  }

  function commitVoiceOnce(session) {
    if (session.voiceCommitted || session.aborted || activeSession !== session) return;
    session.voiceCommitted = true;
    try { session.commitVoiceState?.(); } catch (_) {}
  }

  async function playIndex(session, idx, { manual = false } = {}) {
    if (session.aborted) return;
    const mySeq = ++session.playSeq;
    session.finished = false;
    session.needGestureResume = false;

    // 切句第一时间停掉上一句音频，避免等新句期间旧声继续播
    try {
      sharedAudio.pause();
      sharedAudio.onended = null;
      sharedAudio.onerror = null;
    } catch (_) {}

    if (idx < 0 || idx >= session.segments.length) {
      session.finished = true;
      session.desiredPlaying = false;
      updatePlayerUI(session, null, '播放完毕', null);
      return;
    }

    session.currentIndex = idx;
    session.pumpWorkers?.(); // 推进滑动预取窗口

    const seg = session.segments[idx];
    const readyCount = session.audioUrls.filter(Boolean).length;
    updatePlayerUI(
      session,
      `${seg.voice} (${seg.type === 'narration' ? '旁白' : (seg.type === 'raw' ? '直读' : '对白')})`,
      `第 ${idx + 1}/${session.segments.length} 句 · 已就绪 ${readyCount}`,
      seg.src || seg.text,
      seg.type === 'dialogue' ? seg.text : ''
    );

    while (!session.audioUrls[idx] && !session.failedFlags[idx] && !session.aborted && session.playSeq === mySeq) {
      await sleep(120, session.abortController.signal).catch(() => {});
    }
    if (session.aborted || session.playSeq !== mySeq) return;

    if (session.failedFlags[idx] || !session.audioUrls[idx]) {
      const reason = session.failedReasons[idx] || '合成失败';
      if (!manual && idx + 1 < session.segments.length) {
        playIndex(session, idx + 1, { manual: false });
      } else {
        if (!manual && idx + 1 >= session.segments.length) session.finished = true;
        updatePlayerUI(session, null, `失败: ${reason}`, null);
      }
      return;
    }

    // 首次成功进入可播阶段时才提交随机洗牌轮换，失败/中途取消不浪费洗牌袋
    commitVoiceOnce(session);

    // 若用户在等待加载期间按下了暂停，则就绪后不再自动偷播
    if (!session.desiredPlaying) {
      sharedAudio.src = session.audioUrls[idx];
      applyPlaybackRate(getSettings().playbackRate);
      updatePlayerUI(session, null, `已就绪(暂停) ${idx + 1}/${session.segments.length}`, null);
      return;
    }

    const handleMediaError = async () => {
      if (session.aborted || session.playSeq !== mySeq || session.currentIndex !== idx) return;
      session.failedFlags[idx] = true;
      session.failedReasons[idx] = '音频解码失败，请点重试';
      const oldUrl = session.audioUrls[idx];
      session.audioUrls[idx] = null;
      if (oldUrl) {
        try { URL.revokeObjectURL(oldUrl); } catch (_) {}
      }
      if (session.cacheKeys[idx]) {
        await cacheDeleteKeys([session.cacheKeys[idx]]);
      }
      if (!manual && idx + 1 < session.segments.length) {
        playIndex(session, idx + 1, { manual: false });
      } else {
        if (idx + 1 >= session.segments.length) session.finished = true;
        updatePlayerUI(session, null, `失败: ${session.failedReasons[idx]}`, null);
      }
    };

    sharedAudio.onended = () => {
      if (!session.aborted && session.playSeq === mySeq && session.currentIndex === idx) {
        if (idx + 1 < session.segments.length) playIndex(session, idx + 1, { manual: false });
        else {
          session.finished = true;
          session.desiredPlaying = false;
          updatePlayerUI(session, null, '播放完毕', null);
        }
      }
    };
    sharedAudio.onerror = () => { handleMediaError(); };

    sharedAudio.src = session.audioUrls[idx];
    applyPlaybackRate(getSettings().playbackRate);
    try {
      await sharedAudio.play();
      if (session.aborted || session.playSeq !== mySeq) return;
      session.needGestureResume = false;
      updatePlayerUI(session, null, `播放中 ${idx + 1}/${session.segments.length}`, null);
    } catch (err) {
      if (session.aborted || session.playSeq !== mySeq) return;
      if (err?.name === 'AbortError') return;
      if (err?.name === 'NotAllowedError') {
        session.needGestureResume = true;
        updatePlayerUI(session, null, '点击下方按钮继续播放', null);
      } else {
        await handleMediaError();
      }
    }
  }

  async function retrySingleIndex(session, idx) {
    if (session.aborted || !session.segments[idx]) return;
    const snapPlaySeq = session.playSeq;
    const myRetrySeq = ++session.retrySeq;
    const cfg = getSettings();
    const seg = session.segments[idx];
    const vid = seg.voiceId || session.voiceMap.get(seg.voice) || session.fallbackId;
    session.failedFlags[idx] = false;
    session.failedReasons[idx] = '';
    if (session.cacheKeys[idx]) {
      await cacheDeleteKeys([session.cacheKeys[idx]]);
    }
    updatePlayerUI(session, null, `正在重试第 ${idx + 1} 句...`, null);
    try {
      const res = await synthesizeSegment(seg.text, vid, cfg, session.abortController.signal, {
        chatId: session.chatId,
        mesFp: session.mesFp,
        voice: seg.voice,
        preview: seg.src || seg.text,
      }, { isRawDirect: session.isRawDirect, instructions: seg.instructions || '' });
      if (session.aborted || myRetrySeq !== session.retrySeq) return;
      const url = URL.createObjectURL(res.blob);
      session.blobUrls.push(url);
      session.audioUrls[idx] = url;
      session.cacheKeys[idx] = res.cacheKey;
      // 仅当用户仍停留在该句且未手动切走时才自动播放，绝不抢回焦点
      if (session.currentIndex === idx && session.playSeq === snapPlaySeq) {
        playIndex(session, idx, { manual: true });
      }
    } catch (err) {
      if (session.aborted || myRetrySeq !== session.retrySeq) return;
      session.failedFlags[idx] = true;
      session.failedReasons[idx] = err?.message || String(err);
      if (session.currentIndex === idx && session.playSeq === snapPlaySeq) {
        updatePlayerUI(session, null, `失败: ${session.failedReasons[idx]}`, null);
      }
    }
  }

  async function startRangeVoiceSession(selectedText, opts) {
    const cfg = getSettings();
    if (!String(cfg.ttsApiKey || '').trim()) {
      notify('error', '请先点击选段弹窗右上角“设置”，填入 TTS API Token');
      return false;
    }

    destroyActiveSession();
    unlockAudioGesture();

    const session = {
      aborted: false,
      abortController: new AbortController(),
      segments: [],
      audioUrls: [],
      cacheKeys: [],
      failedFlags: [],
      failedReasons: [],
      blobUrls: [],
      voiceMap: null,
      fallbackId: '',
      isRawDirect: opts.trackMode === 'raw_direct',
      chatId: opts.chatId || getCurrentChatId() || 'default_chat',
      mesFp: opts.mesFp || '',
      currentIndex: 0,
      playSeq: 0,
      retrySeq: 0,
      desiredPlaying: true,
      finished: false,
      needGestureResume: false,
      voiceCommitted: false,
      commitVoiceState: null,
      pumpWorkers: null,
      playerEl: null,
    };
    activeSession = session;
    createPlayerUI(session);

    try {
      const {
        chosenVoice,
        pickModeLabel,
        isRawDirect,
        commitVoiceState,
        segments,
      } = await splitAndTranslateWithLLM(selectedText, opts, cfg, session.abortController.signal);
      if (session.aborted) return true;

      session.segments = segments;
      session.isRawDirect = isRawDirect;
      session.commitVoiceState = commitVoiceState;
      session.audioUrls = new Array(segments.length).fill(null);
      session.cacheKeys = new Array(segments.length).fill('');
      session.failedFlags = new Array(segments.length).fill(false);
      session.failedReasons = new Array(segments.length).fill('');

      const voices = getAllVoices();
      const voiceMap = new Map(voices.map((v) => [v.name, v.voice_id]));
      const fallbackId = voiceMap.get(chosenVoice) || voices[0]?.voice_id;
      session.voiceMap = voiceMap;
      session.fallbackId = fallbackId;

      const concurrency = Math.max(1, Math.min(4, parseInt(cfg.ttsConcurrency, 10) || 3));
      const modeTag = pickModeLabel ? ` · ${pickModeLabel}` : '';
      updatePlayerUI(
        session,
        `${chosenVoice}${modeTag} · ${concurrency}路并发`,
        `合成中 0/${segments.length}`,
        segments[0].src || segments[0].text,
        segments[0].type === 'dialogue' ? segments[0].text : ''
      );

      let startedPlayback = false;
      let doneCount = 0;
      const queuedFlags = new Array(segments.length).fill(false);
      let activeWorkers = 0;

      const runOne = async (idx) => {
        if (session.aborted) return;
        const seg = segments[idx];
        const vid = seg.voiceId || voiceMap.get(seg.voice) || fallbackId;
        try {
          const res = await synthesizeSegment(seg.text, vid, cfg, session.abortController.signal, {
            chatId: session.chatId,
            mesFp: session.mesFp,
            voice: seg.voice,
            preview: seg.src || seg.text,
          }, { isRawDirect: session.isRawDirect, instructions: seg.instructions || '' });
          if (session.aborted) return;
          if (!res?.blob) throw new Error('空音频');
          const url = URL.createObjectURL(res.blob);
          session.blobUrls.push(url);
          session.audioUrls[idx] = url;
          session.cacheKeys[idx] = res.cacheKey;
        } catch (err) {
          if (session.aborted) return;
          console.error('[st-range-voice] synth failed idx=', idx, err);
          session.failedFlags[idx] = true;
          session.failedReasons[idx] = err?.message || String(err);
        }
        doneCount += 1;
        if (!startedPlayback && idx === 0) {
          startedPlayback = true;
          playIndex(session, 0, { manual: false });
        } else if (!session.finished) {
          updatePlayerUI(session, null, `第 ${session.currentIndex + 1}/${segments.length} 句 · 已就绪 ${doneCount}/${segments.length}`, null);
        }
      };

      const pickNextIdxInWindow = () => {
        const start = Math.max(0, session.currentIndex);
        const end = Math.min(segments.length - 1, start + PREFETCH_AHEAD);
        for (let i = start; i <= end; i++) {
          if (!queuedFlags[i] && !session.audioUrls[i] && !session.failedFlags[i]) return i;
        }
        return -1;
      };

      const pumpWorkers = () => {
        if (session.aborted) return;
        while (activeWorkers < concurrency) {
          const nextIdx = pickNextIdxInWindow();
          if (nextIdx === -1) break;
          queuedFlags[nextIdx] = true;
          activeWorkers += 1;
          runOne(nextIdx).finally(() => {
            activeWorkers -= 1;
            if (!session.aborted) pumpWorkers();
          });
        }
      };
      session.pumpWorkers = pumpWorkers;
      pumpWorkers();
      return true;
    } catch (err) {
      if (!session.aborted) {
        notify('error', `选段语音失败: ${err?.message || err}`);
        destroyActiveSession();
      }
      return false;
    }
  }

  // ===== 缓存统计 UI 刷新 =====
  async function refreshAllCacheStatsUI() {
    const items = await cacheListMeta();
    const curChat = getCurrentChatId() || 'default_chat';
    const totalBytes = items.reduce((s, it) => s + it.size, 0);
    const curItems = items.filter((it) => it.chatId === curChat);
    const curBytes = curItems.reduce((s, it) => s + it.size, 0);
    const summaryText = `总缓存：${items.length} 条 · ${formatBytes(totalBytes)}（当前对话 ${curItems.length} 条 · ${formatBytes(curBytes)}）`;

    document.querySelectorAll('.srv-cache-stats-label').forEach((el) => {
      el.textContent = summaryText;
    });

    document.querySelectorAll('.srv-cache-chat-list').forEach((listEl) => {
      if (listEl.style.display === 'none') return;
      listEl.innerHTML = '';
      if (!items.length) {
        listEl.textContent = '暂无缓存音频';
        return;
      }
      const groups = new Map();
      for (const it of items) {
        if (!groups.has(it.chatId)) groups.set(it.chatId, []);
        groups.get(it.chatId).push(it);
      }
      for (const [cid, arr] of groups.entries()) {
        const gBytes = arr.reduce((s, x) => s + x.size, 0);
        const row = document.createElement('div');
        row.className = 'srv-list-item';
        const info = document.createElement('div');
        info.className = 'srv-list-item-info';
        const label = cid === curChat ? `[当前对话] ${cid}` : cid;
        info.textContent = `${label} · ${arr.length}条 (${formatBytes(gBytes)})`;
        info.title = `${label}\n最近：${arr[0]?.preview || ''}`;
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'srv-mini-btn danger';
        delBtn.textContent = '删此对话';
        delBtn.addEventListener('click', async () => {
          const res = await cacheDeleteKeys(arr.map((x) => x.key));
          if (res.ok) notify('success', `已删除该对话 ${res.count} 条音频（释放 ${formatBytes(gBytes)}）`);
          else notify('error', '删除对话缓存失败');
        });
        row.appendChild(info);
        row.appendChild(delBtn);
        listEl.appendChild(row);
      }
    });
  }

  // ===== 简洁内嵌设置视图（专注 TTS 配置 + 可选副 LLM + 缓存清理） =====
  function buildConfigView(container, onSettingsChanged = null) {
    const cfg = getSettings();
    container.innerHTML = `
      <div class="srv-config-scroll">
        <div class="srv-card">
          <div class="srv-card-title">
            <span>TTS 语音引擎（Latent Audio / OpenAI 兼容）</span>
            <span class="srv-voice-count-badge" style="font-size:11.5px;opacity:0.8;"></span>
          </div>
          <div class="srv-field">
            <label>TTS 接口地址（默认 Latent Audio，兼容任意 /v1/audio/speech）</label>
            <input type="text" data-k="ttsBaseUrl" placeholder="https://audio.latent.moe">
          </div>
          <div class="srv-field">
            <label>TTS API Key / Token</label>
            <input type="password" data-k="ttsApiKey" placeholder="lat_tk_...">
          </div>
          <div class="srv-grid-2">
            <div class="srv-field">
              <label>模型名</label>
              <input type="text" data-k="ttsModel" placeholder="tts-1">
            </div>
            <div class="srv-field">
              <label>并发数（Latent 上限 4，推荐 3）</label>
              <input type="number" data-k="ttsConcurrency" min="1" max="4" step="1">
            </div>
          </div>
          <div class="srv-field">
            <label style="display:flex;justify-content:space-between;align-items:center;">
              <span>播放语速（实时变速、不重调接口）</span>
              <span class="srv-speed-val" style="color:#93c5fd;font-weight:600;"></span>
            </label>
            <input type="range" data-k="playbackRate" min="0.7" max="1.6" step="0.05" style="width:100%;accent-color:#3b82f6;">
          </div>
          <label class="srv-check-row">
            <input type="checkbox" data-k="enableInstructions"> 启用声演情绪与呼吸指导（instructions，增强气声/颤音/哭腔表现力）
          </label>
          <label class="srv-check-row">
            <input type="checkbox" data-k="useBuiltinVoices"> 启用内置 16 个公开精选音色（11 日配 + 5 中配）
          </label>
          <div class="srv-row-btns">
            <button type="button" class="srv-mini-btn primary" data-act="sync-voices">一键同步我的 Latent 音色</button>
            <button type="button" class="srv-mini-btn" data-act="toggle-voices">管理 / 手动添加音色</button>
          </div>
          <div class="srv-voice-mgr" style="display:none;">
            <div class="srv-grid-2" style="margin-bottom:6px;">
              <input type="text" class="srv-add-vname" placeholder="音色名称，如：神里绫华_日配" style="padding:6px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.16);background:rgba(0,0,0,0.34);color:#fff;font-size:12px;">
              <select class="srv-add-vlang" style="padding:6px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.16);background:#1f232e;color:#fff;font-size:12px;">
                <option value="ja">日语 (ja)</option>
                <option value="zh">中文 (zh)</option>
                <option value="en">英语 (en)</option>
              </select>
            </div>
            <div style="display:flex;gap:6px;margin-bottom:6px;">
              <input type="text" class="srv-add-vid" placeholder="粘贴 voice_id（UUID 或 slug）" style="flex:1;padding:6px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.16);background:rgba(0,0,0,0.34);color:#fff;font-size:12px;">
              <button type="button" class="srv-mini-btn primary" data-act="add-voice">添加</button>
            </div>
            <div class="srv-sub-list srv-voice-list"></div>
          </div>
        </div>

        <div class="srv-card">
          <div class="srv-card-title"><span>可选副 LLM（仅“日语对白 / 双语分轨”需要，原文直读可留空）</span></div>
          <div class="srv-field">
            <label>副 LLM API 地址（OpenAI 兼容，如 https://api.openai.com/v1）</label>
            <input type="text" data-k="llmApiUrl" placeholder="https://.../v1">
          </div>
          <div class="srv-field">
            <label>副 LLM API Key</label>
            <input type="password" data-k="llmApiKey" placeholder="sk-...">
          </div>
          <div class="srv-field">
            <label>副 LLM 模型名（推荐轻量快模型）</label>
            <div style="display:flex;gap:6px;">
              <input type="text" data-k="llmModel" placeholder="输入模型名或点右侧拉取" style="flex:1;">
              <button type="button" class="srv-mini-btn" data-act="fetch-models">拉取模型</button>
            </div>
            <select class="srv-model-picker" style="display:none;margin-top:4px;"></select>
          </div>
          <div class="srv-field">
            <label>对话引号识别格式（控制哪些符号包裹的句子按对白拆轨）</label>
            <select data-k="dialogueQuoteStyle">
              <option value="standard_and_corner">双引号 + 直角引号（“...” / "..." / 「...」 / 『...』）</option>
              <option value="standard_only">仅常规双引号（“...” / "..."，避免把「系统提示」误读为对白）</option>
              <option value="corner_only">仅日式直角引号（「...」 / 『...』）</option>
              <option value="custom">自定义对话包裹符号（下方填写）</option>
            </select>
          </div>
          <div class="srv-field srv-custom-quote-wrap" style="display:none;">
            <label>自定义对话包裹符号</label>
            <input type="text" data-k="customDialogueQuotes" placeholder="例如：「...」 『...』 【...】">
          </div>
        </div>

        <div class="srv-card">
          <div class="srv-card-title"><span>入口与显示（防插件冲突）</span></div>
          <label class="srv-check-row">
            <input type="checkbox" data-k="enabled"> 显示消息栏耳机图标
          </label>
          <label class="srv-check-row">
            <input type="checkbox" data-k="showFloatBall"> 显示可拖动悬浮球（点击朗读当前/最新 AI 楼层）
          </label>
          <div style="font-size:11.5px;opacity:0.75;line-height:1.45;">
            左下角魔棒菜单「选段配音」默认常驻，若消息栏耳机图标与其他插件冲突，可关闭耳机图标改用悬浮球或魔棒唤出。
          </div>
          <div class="srv-row-btns">
            <button type="button" class="srv-mini-btn" data-act="reset-fab-pos">重置悬浮球位置</button>
          </div>
        </div>

        <div class="srv-card">
          <div class="srv-card-title"><span>音频缓存与自动清理</span></div>
          <div class="srv-cache-stats-label" style="font-size:12px;color:#93c5fd;">正在统计...</div>
          <label class="srv-check-row">
            <input type="checkbox" data-k="autoCleanDeleted"> 删除对话/楼层后自动清理旧音频
          </label>
          <label class="srv-check-row">
            <input type="checkbox" data-k="autoCleanHidden"> 总结隐藏上文（is_system）后自动清理旧音频
          </label>
          <div class="srv-field">
            <label>缓存体积上限（MB，超出自动淘汰最旧音频）</label>
            <input type="number" data-k="maxCacheMB" min="5" max="500" step="5">
          </div>
          <div class="srv-row-btns">
            <button type="button" class="srv-mini-btn" data-act="clean-hidden">清理已隐藏/已删楼层</button>
            <button type="button" class="srv-mini-btn" data-act="clean-chat">删当前对话音频</button>
            <button type="button" class="srv-mini-btn" data-act="clean-old">删3天前旧音频</button>
            <button type="button" class="srv-mini-btn" data-act="toggle-cache-list">按对话管理</button>
            <button type="button" class="srv-mini-btn danger" data-act="clear-all">一键清空全部</button>
          </div>
          <div class="srv-sub-list srv-cache-chat-list" style="display:none;"></div>
        </div>

        <div class="srv-row-btns">
          <button type="button" class="srv-primary-btn" data-act="save-config">保存全部配置</button>
        </div>
      </div>
    `;

    const setVal = (k, val) => {
      const el = container.querySelector(`[data-k="${k}"]`);
      if (!el) return;
      if (el.type === 'checkbox') el.checked = Boolean(val);
      else el.value = val ?? '';
    };
    const getVal = (k) => {
      const el = container.querySelector(`[data-k="${k}"]`);
      if (!el) return undefined;
      return el.type === 'checkbox' ? el.checked : el.value.trim();
    };

    setVal('enabled', cfg.enabled !== false);
    setVal('showFloatBall', cfg.showFloatBall !== false);
    setVal('ttsBaseUrl', cfg.ttsBaseUrl || DEFAULT_TTS_URL);
    setVal('ttsApiKey', cfg.ttsApiKey || '');
    setVal('ttsModel', cfg.ttsModel || 'tts-1');
    setVal('ttsConcurrency', String(cfg.ttsConcurrency || 3));
    setVal('playbackRate', String(clampPlaybackRate(cfg.playbackRate)));
    setVal('enableInstructions', cfg.enableInstructions !== false);
    setVal('useBuiltinVoices', cfg.useBuiltinVoices !== false);
    setVal('llmApiUrl', cfg.llmApiUrl || '');
    setVal('llmApiKey', cfg.llmApiKey || '');
    setVal('llmModel', cfg.llmModel || '');
    setVal('dialogueQuoteStyle', cfg.dialogueQuoteStyle || 'standard_and_corner');
    setVal('customDialogueQuotes', cfg.customDialogueQuotes || '');
    setVal('autoCleanDeleted', cfg.autoCleanDeleted !== false);
    setVal('autoCleanHidden', cfg.autoCleanHidden !== false);
    setVal('maxCacheMB', String(cfg.maxCacheMB || 30));

    const quoteSel = container.querySelector('[data-k="dialogueQuoteStyle"]');
    const customQuoteWrap = container.querySelector('.srv-custom-quote-wrap');
    const syncQuoteVisibility = () => {
      if (customQuoteWrap) customQuoteWrap.style.display = quoteSel?.value === 'custom' ? '' : 'none';
    };
    syncQuoteVisibility();
    quoteSel?.addEventListener('change', syncQuoteVisibility);

    const speedInput = container.querySelector('[data-k="playbackRate"]');
    const speedValEl = container.querySelector('.srv-speed-val');
    const syncSpeedText = (r) => {
      if (speedValEl) speedValEl.textContent = formatSpeedLabel(r);
    };
    syncSpeedText(cfg.playbackRate);
    speedInput?.addEventListener('input', () => {
      const r = applyPlaybackRate(speedInput.value);
      syncSpeedText(r);
      const c = getSettings();
      c.playbackRate = r;
      saveSettings();
    });

    const renderVoiceList = () => {
      const all = getAllVoices();
      const badge = container.querySelector('.srv-voice-count-badge');
      if (badge) badge.textContent = `共 ${all.length} 个可用音色`;
      const listEl = container.querySelector('.srv-voice-list');
      if (!listEl) return;
      listEl.innerHTML = '';
      for (const v of all) {
        const row = document.createElement('div');
        row.className = 'srv-list-item';
        const info = document.createElement('div');
        info.className = 'srv-list-item-info';
        info.textContent = `[${v.lang}] ${v.name} (${v.voice_id.slice(0, 8)}...)`;
        info.title = `${v.name}\nID: ${v.voice_id}\n${v.desc || ''}`;
        row.appendChild(info);
        if (!v.builtin) {
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'srv-mini-btn danger';
          del.textContent = '移除';
          del.addEventListener('click', () => {
            const c = getSettings();
            c.userVoices = (c.userVoices || []).filter((x) => x.name !== v.name);
            saveSettings();
            renderVoiceList();
            onSettingsChanged?.();
          });
          row.appendChild(del);
        } else {
          const tag = document.createElement('span');
          tag.style.cssText = 'font-size:11px;opacity:0.6;flex-shrink:0;';
          tag.textContent = '内置';
          row.appendChild(tag);
        }
        listEl.appendChild(row);
      }
    };

    const persistFromForm = (silent = false) => {
      const c = getSettings();
      c.ttsBaseUrl = getVal('ttsBaseUrl') || DEFAULT_TTS_URL;
      c.ttsApiKey = getVal('ttsApiKey') || '';
      c.ttsModel = getVal('ttsModel') || 'tts-1';
      c.ttsConcurrency = Math.max(1, Math.min(4, parseInt(getVal('ttsConcurrency'), 10) || 3));
      c.playbackRate = applyPlaybackRate(getVal('playbackRate'));
      c.enableInstructions = Boolean(getVal('enableInstructions'));
      c.useBuiltinVoices = Boolean(getVal('useBuiltinVoices'));
      c.llmApiUrl = getVal('llmApiUrl') || '';
      c.llmApiKey = getVal('llmApiKey') || '';
      c.llmModel = getVal('llmModel') || '';
      c.dialogueQuoteStyle = getVal('dialogueQuoteStyle') || 'standard_and_corner';
      c.customDialogueQuotes = getVal('customDialogueQuotes') || '';
      c.autoCleanDeleted = Boolean(getVal('autoCleanDeleted'));
      c.autoCleanHidden = Boolean(getVal('autoCleanHidden'));
      c.maxCacheMB = Math.max(5, Math.min(500, parseFloat(getVal('maxCacheMB')) || 30));
      saveSettings();
      renderVoiceList();
      onSettingsChanged?.();
      if (!silent) notify('success', '配置已保存');
    };

    container.querySelector('[data-k="enabled"]')?.addEventListener('change', (e) => {
      const c = getSettings();
      c.enabled = Boolean(e.target.checked);
      saveSettings();
      syncEntryVisibility();
    });
    container.querySelector('[data-k="showFloatBall"]')?.addEventListener('change', (e) => {
      const c = getSettings();
      c.showFloatBall = Boolean(e.target.checked);
      saveSettings();
      syncEntryVisibility();
    });

    renderVoiceList();
    refreshAllCacheStatsUI();

    container.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'save-config') {
        persistFromForm(false);
      } else if (act === 'reset-fab-pos') {
        const c = getSettings();
        c.floatBallPos = { x: null, y: null };
        c.showFloatBall = true;
        saveSettings();
        setVal('showFloatBall', true);
        syncEntryVisibility();
        notify('info', '已重置悬浮球到默认位置');
      } else if (act === 'sync-voices') {
        persistFromForm(true);
        await syncLatentVoices(false);
        renderVoiceList();
        onSettingsChanged?.();
      } else if (act === 'toggle-voices') {
        const mgr = container.querySelector('.srv-voice-mgr');
        if (mgr) mgr.style.display = mgr.style.display === 'none' ? 'block' : 'none';
      } else if (act === 'add-voice') {
        const name = container.querySelector('.srv-add-vname')?.value.trim();
        const vid = container.querySelector('.srv-add-vid')?.value.trim();
        const lang = normalizeLang(container.querySelector('.srv-add-vlang')?.value || 'ja');
        if (!name || !vid) {
          notify('warning', '请填写音色名称和 voice_id');
          return;
        }
        if (RESERVED_VOICE_NAMES.has(name.toLowerCase())) {
          notify('warning', `“${name}”为系统保留名称，请换一个名字`);
          return;
        }
        const c = getSettings();
        c.userVoices = (c.userVoices || []).filter((x) => x.name !== name);
        c.userVoices.push({ name, voice_id: vid, lang, desc: '自定义添加音色' });
        // 新加入音色时清空对应洗牌袋，使其下一轮即可参与抽取
        if (lang === 'ja') c.voiceShuffleBagJa = [];
        if (lang === 'zh') c.voiceShuffleBagZh = [];
        saveSettings();
        container.querySelector('.srv-add-vname').value = '';
        container.querySelector('.srv-add-vid').value = '';
        renderVoiceList();
        onSettingsChanged?.();
        notify('success', `已添加音色：${name}`);
      } else if (act === 'fetch-models') {
        persistFromForm(true);
        const c = getSettings();
        const u = String(c.llmApiUrl || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
        if (!u || !c.llmApiKey) {
          notify('warning', '请先填写副 LLM 地址和 API Key');
          return;
        }
        btn.textContent = '拉取中...';
        try {
          const resp = await fetch(`${u}/models`, { headers: { 'Authorization': `Bearer ${c.llmApiKey}` } });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const data = await resp.json();
          const list = (data?.data || []).map((m) => m.id).filter(Boolean).sort();
          if (!list.length) throw new Error('模型列表为空');
          const sel = container.querySelector('.srv-model-picker');
          sel.innerHTML = '<option value="">-- 选择一个拉取到的模型 --</option>' + list.map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(id)}</option>`).join('');
          sel.style.display = 'block';
          sel.onchange = () => {
            if (sel.value) {
              setVal('llmModel', sel.value);
              persistFromForm(true);
            }
          };
          notify('success', `成功拉取 ${list.length} 个模型，请在下方下拉框点选`);
        } catch (err) {
          notify('error', `拉取模型失败: ${err?.message || err}`);
        } finally {
          btn.textContent = '拉取模型';
        }
      } else if (act === 'clean-hidden') {
        await cleanupChatAudio({ cleanDeleted: true, cleanHidden: true, silent: false });
      } else if (act === 'clean-chat') {
        const curChat = getCurrentChatId() || 'default_chat';
        const items = (await cacheListMeta()).filter((it) => it.chatId === curChat);
        if (!items.length) return notify('info', '当前对话暂无缓存音频');
        const bytes = items.reduce((s, x) => s + x.size, 0);
        const res = await cacheDeleteKeys(items.map((x) => x.key));
        if (res.ok) notify('success', `已删除当前对话 ${res.count} 条音频（释放 ${formatBytes(bytes)}）`);
        else notify('error', '删除失败');
      } else if (act === 'clean-old') {
        const cutoff = Date.now() - 3 * 24 * 3600 * 1000;
        const items = (await cacheListMeta()).filter((it) => it.ts > 0 && it.ts < cutoff);
        if (!items.length) return notify('info', '没有早于 3 天的旧音频');
        const bytes = items.reduce((s, x) => s + x.size, 0);
        const res = await cacheDeleteKeys(items.map((x) => x.key));
        if (res.ok) notify('success', `已删除 ${res.count} 条 3 天前旧音频（释放 ${formatBytes(bytes)}）`);
        else notify('error', '删除失败');
      } else if (act === 'toggle-cache-list') {
        const listEl = container.querySelector('.srv-cache-chat-list');
        if (!listEl) return;
        const show = listEl.style.display === 'none';
        listEl.style.display = show ? 'flex' : 'none';
        if (show) await refreshAllCacheStatsUI();
      } else if (act === 'clear-all') {
        const items = await cacheListMeta();
        const bytes = items.reduce((s, x) => s + x.size, 0);
        const ok = await cacheClear();
        if (ok) notify('success', `已清空全部 ${items.length} 条音频缓存（释放 ${formatBytes(bytes)}）`);
        else notify('error', '清空缓存失败');
      }
    });
  }

  function closeAllOverlays() {
    document.querySelectorAll('.srv-overlay').forEach((n) => {
      if (typeof n._srvClose === 'function') n._srvClose();
      else n.remove();
    });
  }

  function bindOverlayDismiss(overlay) {
    const prevFocus = document.activeElement;
    const openedAt = Date.now();
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      try { prevFocus?.focus?.(); } catch (_) {}
    };
    overlay._srvClose = close;
    const onKey = (e) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest('.srv-close-btn')) {
        close();
        return;
      }
      // 防止手机端触摸点透导致弹窗刚打开就被同一记 click 判定为点遮罩立即关闭
      if (e.target === overlay && Date.now() - openedAt >= 260) {
        close();
      }
    });
    return close;
  }

  // ===== 独立设置弹窗（从侧边栏快捷进入） =====
  function openStandaloneSettingsModal() {
    try {
      closeAllOverlays();
      const overlay = document.createElement('div');
      overlay.className = 'srv-overlay';
      overlay.innerHTML = `
        <div class="srv-drawer" role="dialog" aria-modal="true" aria-label="选段语音设置">
          <div class="srv-header">
            <div class="srv-title"><i class="fa-solid fa-sliders"></i> 选段语音 · 设置</div>
            <button type="button" class="srv-close-btn" title="关闭">×</button>
          </div>
          <div class="srv-view srv-cfg-host"></div>
        </div>
      `;
      buildConfigView(overlay.querySelector('.srv-cfg-host'));
      bindOverlayDismiss(overlay);
      document.body.appendChild(overlay);
    } catch (err) {
      console.error('[st-range-voice] openStandaloneSettingsModal failed:', err);
      notify('error', `打开设置弹窗失败：${err?.message || err}（可改用扩展栏内的“原地展开设置”）`);
    }
  }

  // ===== 手机端独立选区抽屉（内嵌设置切换） =====
  function openRangeDrawer(mesEl) {
    try {
      const rawText = extractCleanMessageText(mesEl);
      if (!rawText) {
        notify('warning', '该条消息没有可朗读的文本');
        return;
      }
      closeAllOverlays();
    // 打开抽屉瞬间即锁定所属对话与内容指纹，防异步切换错归属
    const capturedChatId = getCurrentChatId() || 'default_chat';
    const capturedMesFp = resolveMessageFingerprint(mesEl, rawText);
    const cfg = getSettings();
    const state = {
      view: 'select',
      selectMode: cfg.defaultSelectMode || 'paragraph',
      trackMode: cfg.defaultTrackMode || 'dialogue_only',
      voiceStylePreset: cfg.voiceStylePreset || 'auto',
      dialogueVoice: cfg.defaultDialogueVoice || 'random_ja',
      narrationVoice: cfg.defaultNarrationVoice || '纳西妲_中配',
      items: [],
      wordData: buildWordChunks(rawText),
      // 多选状态：选段/选句用 Set 自由跳选；精准选词支持叠加多块区间
      selectedSet: new Set(),
      chunkUndoStack: [],
      wordRanges: [],
      wordAnchor: null,
      activeRangeIdx: -1,
      wordUndoStack: [],
    };

    const overlay = document.createElement('div');
    overlay.className = 'srv-overlay';
    overlay.innerHTML = `
      <div class="srv-drawer" role="dialog" aria-modal="true" aria-label="选定范围语音合成">
        <div class="srv-header">
          <div class="srv-title"><i class="fa-solid fa-headphones"></i> 选定范围配音</div>
          <div class="srv-header-actions">
            <button type="button" class="srv-icon-btn srv-toggle-cfg-btn"><i class="fa-solid fa-gear"></i> 设置</button>
            <button type="button" class="srv-close-btn" title="关闭">×</button>
          </div>
        </div>
        <div class="srv-view srv-select-view">
          <div class="srv-toolbar">
            <div class="srv-seg-group" data-group="selectMode">
              <button type="button" class="srv-seg-btn" data-val="paragraph">选段</button>
              <button type="button" class="srv-seg-btn" data-val="sentence">选句</button>
              <button type="button" class="srv-seg-btn" data-val="dialogue">选对白</button>
              <button type="button" class="srv-seg-btn" data-val="word">精准选词</button>
            </div>
            <button type="button" class="srv-mini-btn" data-quick="undo">撤销</button>
            <button type="button" class="srv-mini-btn" data-quick="last3">最后3段</button>
            <button type="button" class="srv-mini-btn" data-quick="all">全选</button>
            <button type="button" class="srv-mini-btn" data-quick="clear">清空</button>
          </div>
          <div class="srv-hint-bar">
            <span class="srv-hint-text">支持多选：直接点选要朗读的内容（滑屏不误触）</span>
            <span class="srv-count-text">未选中</span>
          </div>
          <div class="srv-body"></div>
          <div class="srv-nudge-bar" style="display:none;">
            <div class="srv-nudge-group">
              <span>当前块起点:</span>
              <button type="button" class="srv-mini-btn" data-nudge="start:-5">-5</button>
              <button type="button" class="srv-mini-btn" data-nudge="start:-1">-1</button>
              <button type="button" class="srv-mini-btn" data-nudge="start:1">+1</button>
              <button type="button" class="srv-mini-btn" data-nudge="start:5">+5</button>
            </div>
            <div class="srv-nudge-group">
              <span>终点:</span>
              <button type="button" class="srv-mini-btn" data-nudge="end:-5">-5</button>
              <button type="button" class="srv-mini-btn" data-nudge="end:-1">-1</button>
              <button type="button" class="srv-mini-btn" data-nudge="end:1">+1</button>
              <button type="button" class="srv-mini-btn" data-nudge="end:5">+5</button>
            </div>
          </div>
          <div class="srv-footer">
            <div class="srv-options-row">
              <select class="srv-select" data-opt="trackMode" title="分轨模式">
                <option value="dialogue_only">仅日语对白（最快）</option>
                <option value="bilingual">中文旁白 + 日语对白</option>
                <option value="raw_direct">跳过翻译 · 原文直读</option>
              </select>
              <select class="srv-select" data-opt="voiceStylePreset" title="声演情绪强度">
                <option value="auto">声演：自动感应</option>
                <option value="intense">声演：高能喘息/颤音</option>
                <option value="breathy">声演：贴耳气声/轻柔</option>
                <option value="normal">声演：自然日常</option>
              </select>
              <select class="srv-select" data-opt="dialogueVoice" title="对白/直读音色"></select>
              <select class="srv-select" data-opt="narrationVoice" title="中文旁白音色"></select>
            </div>
            <div class="srv-action-row">
              <button type="button" class="srv-primary-btn" disabled>请先点选文本范围</button>
            </div>
          </div>
        </div>
        <div class="srv-view srv-config-view" style="display:none;"></div>
      </div>
    `;

    const closeDrawer = bindOverlayDismiss(overlay);
    const selectView = overlay.querySelector('.srv-select-view');
    const configView = overlay.querySelector('.srv-config-view');
    const toggleCfgBtn = overlay.querySelector('.srv-toggle-cfg-btn');
    const bodyEl = overlay.querySelector('.srv-body');
    const nudgeBar = overlay.querySelector('.srv-nudge-bar');
    const hintText = overlay.querySelector('.srv-hint-text');
    const countText = overlay.querySelector('.srv-count-text');
    const goBtn = overlay.querySelector('.srv-primary-btn');
    const trackSel = overlay.querySelector('select[data-opt="trackMode"]');
    const styleSel = overlay.querySelector('select[data-opt="voiceStylePreset"]');
    const dlgSel = overlay.querySelector('select[data-opt="dialogueVoice"]');
    const narrSel = overlay.querySelector('select[data-opt="narrationVoice"]');

    trackSel.value = state.trackMode;
    if (styleSel) styleSel.value = state.voiceStylePreset;

    function populateVoiceSelects() {
      const voices = getAllVoices();
      const jaVoices = voices.filter((v) => v.lang === 'ja');
      const zhVoices = voices.filter((v) => v.lang === 'zh');
      const otherVoices = voices.filter((v) => v.lang !== 'ja' && v.lang !== 'zh');
      const autoLabel = state.trackMode === 'raw_direct'
        ? '对白：按文本语种随机轮换'
        : '对白：按气氛自动挑日配（避重）';
      dlgSel.innerHTML = [
        '<option value="random_ja">对白：每轮随机日配（不重样）</option>',
        `<option value="auto">${autoLabel}</option>`,
        '<option value="random_zh">对白：每轮随机中配（不重样）</option>',
        ...jaVoices.map((v) => `<option value="${escapeHtml(v.name)}">日配：${escapeHtml(v.name)}</option>`),
        ...zhVoices.map((v) => `<option value="${escapeHtml(v.name)}">中配：${escapeHtml(v.name)}</option>`),
        ...otherVoices.map((v) => `<option value="${escapeHtml(v.name)}">其他：${escapeHtml(v.name)}</option>`),
      ].join('');
      if (Array.from(dlgSel.options).some((o) => o.value === state.dialogueVoice)) dlgSel.value = state.dialogueVoice;
      else { dlgSel.value = 'random_ja'; state.dialogueVoice = 'random_ja'; }

      const narrPool = zhVoices.length ? zhVoices : voices;
      narrSel.innerHTML = narrPool.map((v) => `<option value="${escapeHtml(v.name)}">旁白：${escapeHtml(v.name)}</option>`).join('');
      if (Array.from(narrSel.options).some((o) => o.value === state.narrationVoice)) narrSel.value = state.narrationVoice;
      else if (narrPool[0]) { narrSel.value = narrPool[0].name; state.narrationVoice = narrPool[0].name; }
      narrSel.style.display = state.trackMode === 'bilingual' ? '' : 'none';
    }
    populateVoiceSelects();

    let configBuilt = false;
    toggleCfgBtn.addEventListener('click', () => {
      if (state.view === 'select') {
        state.view = 'config';
        selectView.style.display = 'none';
        configView.style.display = 'flex';
        toggleCfgBtn.classList.add('active');
        toggleCfgBtn.innerHTML = '<i class="fa-solid fa-arrow-left"></i> 返回选段';
        if (!configBuilt) {
          configBuilt = true;
          buildConfigView(configView, () => populateVoiceSelects());
        } else {
          refreshAllCacheStatsUI();
        }
      } else {
        state.view = 'select';
        configView.style.display = 'none';
        selectView.style.display = 'flex';
        toggleCfgBtn.classList.remove('active');
        toggleCfgBtn.innerHTML = '<i class="fa-solid fa-gear"></i> 设置';
        populateVoiceSelects();
        if (state.selectMode === 'dialogue') renderList();
      }
    });

    function mergeWordRanges(ranges) {
      const sorted = ranges
        .filter((r) => r && Number.isFinite(r.start) && Number.isFinite(r.end))
        .map((r) => ({ start: Math.min(r.start, r.end), end: Math.max(r.start, r.end) }))
        .sort((a, b) => a.start - b.start || a.end - b.end);
      const merged = [];
      for (const r of sorted) {
        const last = merged[merged.length - 1];
        if (last && r.start <= last.end + 1) {
          last.end = Math.max(last.end, r.end);
        } else {
          merged.push({ ...r });
        }
      }
      return merged;
    }

    function getEffectiveWordRanges() {
      const list = [...state.wordRanges];
      if (state.wordAnchor) list.push({ ...state.wordAnchor });
      return mergeWordRanges(list);
    }

    function getSelectedText() {
      if (state.selectMode === 'word') {
        const ranges = getEffectiveWordRanges();
        if (!ranges.length) return '';
        return ranges
          .map((r) => state.wordData.joined.slice(r.start, r.end + 1).trim())
          .filter(Boolean)
          .join('\n')
          .trim();
      }
      if (!state.selectedSet.size) return '';
      const idxs = Array.from(state.selectedSet).sort((a, b) => a - b);
      return idxs
        .map((i) => {
          const it = state.items[i];
          return typeof it === 'string' ? it : (it?.raw || it?.text || '');
        })
        .filter(Boolean)
        .join('\n')
        .trim();
    }

    function updateSelectionVisuals() {
      if (state.selectMode === 'word') {
        const ranges = getEffectiveWordRanges();
        bodyEl.querySelectorAll('.srv-tok').forEach((n) => {
          const s = Number(n.dataset.start);
          const e = Number(n.dataset.end);
          let inRange = false;
          let isStart = false;
          let isEnd = false;
          for (const r of ranges) {
            if (e >= r.start && s <= r.end) {
              inRange = true;
              if (s <= r.start && e >= r.start) isStart = true;
              if (s <= r.end && e >= r.end) isEnd = true;
              break;
            }
          }
          n.classList.toggle('in-range', inRange);
          n.classList.toggle('is-start', isStart);
          n.classList.toggle('is-end', isEnd);
        });
      } else {
        bodyEl.querySelectorAll('.srv-chunk').forEach((n) => {
          const i = Number(n.dataset.idx);
          const active = state.selectedSet.has(i);
          n.classList.toggle('in-range', active);
          n.classList.toggle('is-edge', active);
        });
      }

      const txt = getSelectedText();
      if (txt) {
        if (state.selectMode === 'word') {
          const blockCnt = getEffectiveWordRanges().length;
          countText.textContent = `已选 ${blockCnt} 块 · ${txt.length} 字`;
          hintText.textContent = state.wordAnchor
            ? '已选起点：再点一处封口此块（保留前块），或直接生成'
            : '可继续点选叠加下一块，点已选块可取消该块';
          goBtn.textContent = `生成并播放选中范围（${blockCnt} 块 · ${txt.length} 字）`;
        } else {
          const unitLabel = state.selectMode === 'dialogue' ? '条对白' : (state.selectMode === 'sentence' ? '句' : '段');
          const cnt = state.selectedSet.size;
          countText.textContent = `已选 ${cnt} ${unitLabel} · ${txt.length} 字`;
          hintText.textContent = state.selectMode === 'dialogue'
            ? `已自动提取 ${state.items.length} 条对白：点按勾选或取消任意对白`
            : `多选模式：点击继续增选或取消任意${unitLabel}`;
          goBtn.textContent = `生成并播放选中范围（${cnt} ${unitLabel} · ${txt.length} 字）`;
        }
        goBtn.disabled = false;
      } else {
        countText.textContent = state.selectMode === 'dialogue' ? `共 ${state.items.length} 条对白` : '未选中';
        hintText.textContent = state.selectMode === 'word'
          ? '点起点再点终点圈出 1 块，可连续叠加多块（滑屏不误触）'
          : (state.selectMode === 'dialogue'
            ? (state.items.length ? '已自动提取引号内对白：点按勾选要朗读的对白（滑屏不误触）' : '未识别到引号对白，可在设置中调整引号规则或切换选段/选句')
            : `点击任意${state.selectMode === 'sentence' ? '句子' : '段落'}自由多选（滑屏不误触）`);
        goBtn.disabled = true;
        goBtn.textContent = state.selectMode === 'dialogue' ? '请先勾选要朗读的对白' : '请先点选文本范围';
      }
    }

    function renderList() {
      overlay.querySelectorAll('[data-group="selectMode"] .srv-seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.val === state.selectMode);
      });
      nudgeBar.style.display = state.selectMode === 'word' ? 'flex' : 'none';
      const last3Btn = overlay.querySelector('button[data-quick="last3"]');
      if (last3Btn) {
        last3Btn.textContent = state.selectMode === 'dialogue'
          ? '最后3条'
          : (state.selectMode === 'sentence' ? '最后3句' : '最后3段');
      }
      bodyEl.innerHTML = '';
      state.selectedSet.clear();
      state.chunkUndoStack = [];
      state.wordRanges = [];
      state.wordAnchor = null;
      state.activeRangeIdx = -1;
      state.wordUndoStack = [];

      if (state.selectMode === 'word') {
        const wrap = document.createElement('div');
        wrap.className = 'srv-word-flow';
        const frag = document.createDocumentFragment();
        for (const ch of state.wordData.chunks) {
          if (ch.isBreak) {
            const br = document.createElement('span');
            br.className = 'srv-tok-br';
            frag.appendChild(br);
            continue;
          }
          const sp = document.createElement('span');
          sp.className = 'srv-tok';
          sp.dataset.start = String(ch.start);
          sp.dataset.end = String(ch.end);
          sp.textContent = ch.text;
          frag.appendChild(sp);
        }
        wrap.appendChild(frag);
        bodyEl.appendChild(wrap);
      } else if (state.selectMode === 'dialogue') {
        const latestCfg = getSettings();
        const pairs = getActiveQuotePairs(
          latestCfg.dialogueQuoteStyle || 'standard_and_corner',
          latestCfg.customDialogueQuotes || ''
        );
        state.items = extractDialogueItems(rawText, pairs);
        if (!state.items.length) {
          const empty = document.createElement('div');
          empty.className = 'srv-empty-tip';
          empty.innerHTML = `
            <div>当前消息未检测到引号对白（支持 “”、""、「」、『』 及自定义符号）。</div>
            <div class="srv-empty-actions">
              <button type="button" class="srv-mini-btn primary" data-empty-act="to-sentence">切到选句</button>
              <button type="button" class="srv-mini-btn" data-empty-act="open-cfg">调整引号设置</button>
            </div>
          `;
          bodyEl.appendChild(empty);
        } else {
          const frag = document.createDocumentFragment();
          state.items.forEach((item, idx) => {
            const div = document.createElement('div');
            div.className = 'srv-chunk srv-chunk-dialogue';
            div.dataset.idx = String(idx);
            const check = document.createElement('span');
            check.className = 'srv-dlg-check';
            check.setAttribute('aria-hidden', 'true');
            const badge = document.createElement('span');
            badge.className = 'srv-chunk-idx';
            badge.textContent = `#${idx + 1}`;
            const paraTag = document.createElement('span');
            paraTag.className = 'srv-chunk-para';
            paraTag.textContent = `第${item.paraIdx}段`;
            const textSpan = document.createElement('span');
            textSpan.className = 'srv-dlg-text';
            textSpan.textContent = item.text;
            div.appendChild(check);
            div.appendChild(badge);
            div.appendChild(paraTag);
            div.appendChild(textSpan);
            frag.appendChild(div);
          });
          bodyEl.appendChild(frag);
        }
      } else {
        state.items = state.selectMode === 'sentence' ? splitSentences(rawText) : splitParagraphs(rawText);
        const frag = document.createDocumentFragment();
        state.items.forEach((item, idx) => {
          const div = document.createElement('div');
          div.className = 'srv-chunk';
          div.dataset.idx = String(idx);
          const badge = document.createElement('span');
          badge.className = 'srv-chunk-idx';
          badge.textContent = String(idx + 1);
          div.appendChild(badge);
          div.appendChild(document.createTextNode(item));
          frag.appendChild(div);
        });
        bodyEl.appendChild(frag);
      }
      updateSelectionVisuals();
    }

    function pushWordUndo() {
      state.wordUndoStack.push({
        ranges: state.wordRanges.map((r) => ({ ...r })),
        activeRangeIdx: state.activeRangeIdx,
      });
      if (state.wordUndoStack.length > 30) state.wordUndoStack.shift();
    }

    let pointerStartX = 0;
    let pointerStartY = 0;
    bodyEl.addEventListener('pointerdown', (e) => { pointerStartX = e.clientX; pointerStartY = e.clientY; });
    bodyEl.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - pointerStartX, e.clientY - pointerStartY) > 10) return;
      const target = e.target.closest(state.selectMode === 'word' ? '.srv-tok' : '.srv-chunk');
      if (!target) return;
      if (state.selectMode === 'word') {
        const s = Number(target.dataset.start);
        const en = Number(target.dataset.end);
        if (!Number.isFinite(s) || !Number.isFinite(en)) return;
        if (!state.wordAnchor) {
          // 若点在已选好的某块内，直接取消该块；否则开启新的一块选区（保留前面所有选区）
          const hitIdx = state.wordRanges.findIndex((r) => en >= r.start && s <= r.end);
          if (hitIdx !== -1) {
            pushWordUndo();
            state.wordRanges.splice(hitIdx, 1);
            state.activeRangeIdx = state.wordRanges.length - 1;
          } else {
            state.wordAnchor = { start: s, end: en };
          }
        } else {
          pushWordUndo();
          const newBlock = {
            start: Math.min(state.wordAnchor.start, s),
            end: Math.max(state.wordAnchor.end, en),
          };
          state.wordRanges = mergeWordRanges([...state.wordRanges, newBlock]);
          state.activeRangeIdx = state.wordRanges.findIndex((r) => r.start <= newBlock.start && r.end >= newBlock.end);
          state.wordAnchor = null;
        }
      } else {
        const idx = Number(target.dataset.idx);
        if (!Number.isFinite(idx)) return;
        state.chunkUndoStack.push(new Set(state.selectedSet));
        if (state.chunkUndoStack.length > 30) state.chunkUndoStack.shift();
        if (state.selectedSet.has(idx)) state.selectedSet.delete(idx);
        else state.selectedSet.add(idx);
      }
      updateSelectionVisuals();
    });

    overlay.addEventListener('click', (e) => {
      if (state.view !== 'select') return;
      const modeBtn = e.target.closest('[data-group="selectMode"] .srv-seg-btn');
      if (modeBtn) {
        state.selectMode = modeBtn.dataset.val;
        cfg.defaultSelectMode = state.selectMode;
        saveSettings();
        renderList();
        return;
      }
      const emptyActBtn = e.target.closest('button[data-empty-act]');
      if (emptyActBtn) {
        const act = emptyActBtn.dataset.emptyAct;
        if (act === 'to-sentence') {
          state.selectMode = 'sentence';
          cfg.defaultSelectMode = 'sentence';
          saveSettings();
          renderList();
        } else if (act === 'open-cfg') {
          toggleCfgBtn.click();
        }
        return;
      }
      const quickBtn = e.target.closest('button[data-quick]');
      if (quickBtn) {
        const act = quickBtn.dataset.quick;
        const maxLen = state.selectMode === 'word' ? state.wordData.joined.length : state.items.length;
        if (!maxLen) return;
        if (act === 'undo') {
          if (state.selectMode === 'word') {
            if (state.wordAnchor) {
              state.wordAnchor = null;
            } else if (state.wordUndoStack.length) {
              const prev = state.wordUndoStack.pop();
              state.wordRanges = prev.ranges;
              state.activeRangeIdx = prev.activeRangeIdx;
            }
          } else if (state.chunkUndoStack.length) {
            state.selectedSet = state.chunkUndoStack.pop();
          }
        } else if (act === 'all') {
          if (state.selectMode === 'word') {
            pushWordUndo();
            state.wordAnchor = null;
            state.wordRanges = [{ start: 0, end: maxLen - 1 }];
            state.activeRangeIdx = 0;
          } else {
            state.chunkUndoStack.push(new Set(state.selectedSet));
            state.selectedSet = new Set(Array.from({ length: maxLen }, (_, i) => i));
          }
        } else if (act === 'clear') {
          if (state.selectMode === 'word') {
            if (state.wordRanges.length || state.wordAnchor) pushWordUndo();
            state.wordAnchor = null;
            state.wordRanges = [];
            state.activeRangeIdx = -1;
          } else {
            if (state.selectedSet.size) state.chunkUndoStack.push(new Set(state.selectedSet));
            state.selectedSet.clear();
          }
        } else if (act === 'last3') {
          if (state.selectMode === 'word') {
            pushWordUndo();
            state.wordAnchor = null;
            const block = { start: Math.max(0, maxLen - 180), end: maxLen - 1 };
            state.wordRanges = mergeWordRanges([...state.wordRanges, block]);
            state.activeRangeIdx = state.wordRanges.length - 1;
          } else {
            state.chunkUndoStack.push(new Set(state.selectedSet));
            for (let i = Math.max(0, maxLen - 3); i < maxLen; i++) state.selectedSet.add(i);
          }
          bodyEl.scrollTop = bodyEl.scrollHeight;
        }
        updateSelectionVisuals();
        return;
      }
      const nudgeBtn = e.target.closest('button[data-nudge]');
      if (nudgeBtn && state.selectMode === 'word') {
        const [which, deltaStr] = nudgeBtn.dataset.nudge.split(':');
        const delta = Number(deltaStr) || 0;
        const maxIdx = state.wordData.joined.length - 1;
        if (maxIdx < 0) return;
        // 优先微调正在点的起点块；否则微调最近一块已选区间；若全空则新建一块
        if (state.wordAnchor) {
          let a = state.wordAnchor.start;
          let b = state.wordAnchor.end;
          if (which === 'start') a = Math.max(0, Math.min(b, a + delta));
          if (which === 'end') b = Math.max(a, Math.min(maxIdx, b + delta));
          state.wordAnchor = { start: a, end: b };
        } else {
          pushWordUndo();
          if (!state.wordRanges.length) {
            state.wordRanges = [{ start: 0, end: Math.min(maxIdx, 40) }];
            state.activeRangeIdx = 0;
          }
          const idx = (state.activeRangeIdx >= 0 && state.activeRangeIdx < state.wordRanges.length)
            ? state.activeRangeIdx
            : state.wordRanges.length - 1;
          const targetRange = state.wordRanges[idx];
          let a = targetRange.start;
          let b = targetRange.end;
          if (which === 'start') a = Math.max(0, Math.min(b, a + delta));
          if (which === 'end') b = Math.max(a, Math.min(maxIdx, b + delta));
          const updated = { start: a, end: b };
          state.wordRanges[idx] = updated;
          state.wordRanges = mergeWordRanges(state.wordRanges);
          state.activeRangeIdx = state.wordRanges.findIndex((r) => r.start <= updated.start && r.end >= updated.end);
        }
        updateSelectionVisuals();
      }
    });

    trackSel.addEventListener('change', () => {
      state.trackMode = trackSel.value;
      cfg.defaultTrackMode = state.trackMode;
      saveSettings();
      populateVoiceSelects();
    });
    styleSel?.addEventListener('change', () => {
      state.voiceStylePreset = styleSel.value;
      cfg.voiceStylePreset = state.voiceStylePreset;
      saveSettings();
    });
    dlgSel.addEventListener('change', () => {
      state.dialogueVoice = dlgSel.value;
      cfg.defaultDialogueVoice = state.dialogueVoice;
      saveSettings();
    });
    narrSel.addEventListener('change', () => {
      state.narrationVoice = narrSel.value;
      cfg.defaultNarrationVoice = state.narrationVoice;
      saveSettings();
    });

    function detectInsideQuotesSelection() {
      if (state.selectMode === 'dialogue') return state.selectedSet.size > 0;
      if (state.selectMode !== 'word') return false;
      const ranges = getEffectiveWordRanges();
      if (!ranges.length) return false;
      const full = state.wordData.joined || '';
      const latestCfg = getSettings();
      const pairs = getActiveQuotePairs(latestCfg.dialogueQuoteStyle || 'standard_and_corner', latestCfg.customDialogueQuotes || '');
      const { spans } = scanQuotedSpans(full, pairs, null);
      const dlgSpans = spans.filter((sp) => sp.isDlg);
      if (!dlgSpans.length) return false;
      return ranges.every((r) => dlgSpans.some((sp) => sp.start <= r.start && r.end <= sp.end));
    }

    goBtn.addEventListener('click', async () => {
      const selected = getSelectedText();
      if (!selected) return;
      const insideQuoteHint = detectInsideQuotesSelection();
      closeDrawer();
      await startRangeVoiceSession(selected, {
        trackMode: state.trackMode,
        voiceStylePreset: state.voiceStylePreset,
        dialogueVoice: state.dialogueVoice,
        narrationVoice: state.narrationVoice,
        insideQuoteHint,
        chatId: capturedChatId,
        mesFp: capturedMesFp,
      });
    });

    renderList();
    document.body.appendChild(overlay);
    } catch (err) {
      console.error('[st-range-voice] openRangeDrawer failed:', err);
      notify('error', `打开选段抽屉失败：${err?.message || err}`);
    }
  }

  // ===== 快捷入口（悬浮球 & 左下角魔棒）：定位当前可视或最新 AI 楼层 =====
  function pickTargetMessageForQuickOpen() {
    const nodes = Array.from(document.querySelectorAll('#chat .mes'));
    if (!nodes.length) return null;
    const chatRect = document.getElementById('chat')?.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const topBound = Math.max(0, chatRect ? chatRect.top : 0) + 32;
    const bottomBound = Math.min(vh, chatRect ? chatRect.bottom : vh) - 32;
    let fallback = null;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const mes = nodes[i];
      if (mes.getAttribute('is_user') === 'true') continue;
      if (mes.getAttribute('is_system') === 'true') continue;
      const rect = mes.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const inView = rect.bottom > topBound && rect.top < bottomBound;
      if (inView) {
        if (extractCleanMessageText(mes)) return mes;
      } else if (!fallback && extractCleanMessageText(mes)) {
        fallback = mes;
      }
    }
    return fallback;
  }

  function openRangeDrawerForLatest() {
    const target = pickTargetMessageForQuickOpen();
    if (!target) {
      notify('warning', '当前对话暂无可朗读的 AI 消息');
      return;
    }
    openRangeDrawer(target);
  }

  // ===== 可拖动悬浮球 =====
  let floatBallResizeBound = false;
  function clampFloatBallPosition(el, x, y) {
    const margin = 8;
    const vw = window.innerWidth || document.documentElement.clientWidth || 360;
    const vh = window.innerHeight || document.documentElement.clientHeight || 640;
    const w = el.offsetWidth || 44;
    const h = el.offsetHeight || 44;
    return {
      x: Math.max(margin, Math.min(vw - w - margin, Math.round(x))),
      y: Math.max(margin, Math.min(vh - h - margin, Math.round(y))),
    };
  }

  function applyFloatBallPosition(el) {
    const cfg = getSettings();
    const pos = cfg.floatBallPos;
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      const clamped = clampFloatBallPosition(el, pos.x, pos.y);
      el.style.left = `${clamped.x}px`;
      el.style.top = `${clamped.y}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    } else {
      el.style.left = '';
      el.style.top = '';
      el.style.right = '14px';
      el.style.bottom = '136px';
    }
  }

  function syncFloatBall() {
    const cfg = getSettings();
    const existing = document.getElementById('srv-float-ball');
    if (cfg.showFloatBall === false) {
      if (existing) existing.remove();
      return;
    }
    if (existing) {
      applyFloatBallPosition(existing);
      return;
    }
    const fab = document.createElement('button');
    fab.id = 'srv-float-ball';
    fab.type = 'button';
    fab.className = 'srv-fab';
    fab.title = '选段配音（点击朗读当前/最新楼层，可拖动）';
    fab.setAttribute('aria-label', '选段配音悬浮球');
    fab.innerHTML = '<i class="fa-solid fa-headphones"></i>';

    let dragging = false;
    let moved = false;
    let activePid = null;
    let startX = 0;
    let startY = 0;
    let originX = 0;
    let originY = 0;
    let lastPos = null;
    let suppressClickUntil = 0;

    fab.addEventListener('pointerdown', (e) => {
      if (e.isPrimary === false) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (dragging) return;
      dragging = true;
      moved = false;
      activePid = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      const rect = fab.getBoundingClientRect();
      originX = rect.left;
      originY = rect.top;
      lastPos = clampFloatBallPosition(fab, originX, originY);
      try { fab.setPointerCapture(e.pointerId); } catch (_) {}
    });

    fab.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== activePid) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > 8) {
        moved = true;
        fab.classList.add('srv-fab-dragging');
      }
      if (!moved) return;
      const next = clampFloatBallPosition(fab, originX + dx, originY + dy);
      lastPos = next;
      fab.style.left = `${next.x}px`;
      fab.style.top = `${next.y}px`;
      fab.style.right = 'auto';
      fab.style.bottom = 'auto';
    });

    const resetDragState = (revert) => {
      dragging = false;
      activePid = null;
      fab.classList.remove('srv-fab-dragging');
      if (revert) applyFloatBallPosition(fab);
    };

    const finishDrag = (e) => {
      if (!dragging || e.pointerId !== activePid) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const wasDragged = moved || Math.hypot(dx, dy) > 8;
      if (wasDragged) {
        lastPos = clampFloatBallPosition(fab, originX + dx, originY + dy);
      }
      try { fab.releasePointerCapture(e.pointerId); } catch (_) {}
      resetDragState(false);
      if (wasDragged && lastPos) {
        suppressClickUntil = Date.now() + 400;
        const c = getSettings();
        c.floatBallPos = lastPos;
        saveSettings();
        applyFloatBallPosition(fab);
      }
    };
    fab.addEventListener('pointerup', finishDrag);
    fab.addEventListener('pointercancel', (e) => {
      if (!dragging || e.pointerId !== activePid) return;
      resetDragState(true);
    });
    fab.addEventListener('lostpointercapture', () => {
      if (dragging) resetDragState(true);
    });
    fab.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (Date.now() < suppressClickUntil) return;
      openRangeDrawerForLatest();
    });

    document.body.appendChild(fab);
    applyFloatBallPosition(fab);

    if (!floatBallResizeBound) {
      floatBallResizeBound = true;
      window.addEventListener('resize', () => {
        const el = document.getElementById('srv-float-ball');
        if (el) applyFloatBallPosition(el);
      });
    }
  }

  // ===== 左下角魔棒扩展菜单入口（默认开启，兜底防冲突） =====
  function mountWandMenuItem() {
    const menu = document.getElementById('extensionsMenu');
    if (!menu || document.getElementById('srv-wand-menu-item')) return;
    const item = document.createElement('button');
    item.id = 'srv-wand-menu-item';
    item.type = 'button';
    item.className = 'list-group-item flex-container flexGap5 interactable';
    item.title = '打开选段配音（朗读当前/最新 AI 楼层）';
    item.innerHTML = '<i class="fa-solid fa-headphones extensionsMenuExtensionButton"></i><span>选段配音</span>';
    item.addEventListener('click', () => {
      setTimeout(() => openRangeDrawerForLatest(), 30);
    });
    menu.appendChild(item);
  }

  function syncEntryVisibility() {
    const c = getSettings();
    const showMsg = c.enabled !== false;
    const showFab = c.showFloatBall !== false;
    if (showMsg) injectMessageButtons();
    else document.querySelectorAll('.srv-msg-btn').forEach((n) => n.remove());
    syncFloatBall();
    mountWandMenuItem();
    const extEnabled = document.getElementById('srv-ext-enabled');
    if (extEnabled) extEnabled.checked = showMsg;
    const extFab = document.getElementById('srv-ext-fab');
    if (extFab) extFab.checked = showFab;
    document.querySelectorAll('.srv-config-scroll [data-k="enabled"]').forEach((el) => {
      if (el.type === 'checkbox') el.checked = showMsg;
    });
    document.querySelectorAll('.srv-config-scroll [data-k="showFloatBall"]').forEach((el) => {
      if (el.type === 'checkbox') el.checked = showFab;
    });
  }

  // ===== 注入消息操作栏按钮 =====
  function injectMessageButtons() {
    const cfg = getSettings();
    if (cfg.enabled === false) return;
    document.querySelectorAll('#chat .mes').forEach((mes) => {
      if (mes.getAttribute('is_user') === 'true') return;
      const bar = mes.querySelector('.mes_buttons');
      if (!bar || bar.querySelector('.srv-msg-btn')) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'srv-msg-btn';
      btn.title = '选定范围配音 (Range Voice)';
      btn.innerHTML = '<i class="fa-solid fa-headphones"></i>';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openRangeDrawer(mes);
      });
      bar.insertBefore(btn, bar.firstChild);
    });
  }

  // ===== 酒馆扩展侧边栏精简入口（兼容原生 SillyTavern 手机端折叠兜底 + 原地展开设置） =====
  function mountSettingsPanel() {
    const container = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!container || document.getElementById('srv-settings-drawer')) return;
    const cfg = getSettings();
    const wrapper = document.createElement('div');
    wrapper.id = 'srv-settings-drawer';
    wrapper.className = 'inline-drawer';
    wrapper.innerHTML = `
      <div class="inline-drawer-toggle inline-drawer-header">
        <b>选段语音 (Range Voice)</b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content">
        <div class="srv-ext-box">
          <label class="srv-check-row">
            <input type="checkbox" id="srv-ext-enabled" ${cfg.enabled !== false ? 'checked' : ''}> 显示消息栏耳机图标
          </label>
          <label class="srv-check-row">
            <input type="checkbox" id="srv-ext-fab" ${cfg.showFloatBall !== false ? 'checked' : ''}> 显示可拖动悬浮球
          </label>
          <div class="srv-cache-stats-label" style="font-size:12px;color:#93c5fd;">正在统计音频缓存...</div>
          <div class="srv-row-btns">
            <button type="button" class="menu_button" id="srv-ext-open-cfg">打开语音设置（弹窗）</button>
            <button type="button" class="menu_button" id="srv-ext-inline-cfg">原地展开设置（防弹窗拦截）</button>
            <button type="button" class="menu_button" id="srv-ext-clear-all">一键清空全部音频</button>
          </div>
          <div class="srv-inline-cfg-host" style="display:none;margin-top:8px;"></div>
        </div>
      </div>
    `;
    container.appendChild(wrapper);
    refreshAllCacheStatsUI();

    // 兜底：部分原生酒馆手机端/主题不会接管动态追加的 inline-drawer 折叠事件
    const drawerHeader = wrapper.querySelector('.inline-drawer-toggle');
    const drawerContent = wrapper.querySelector('.inline-drawer-content');
    const drawerIcon = wrapper.querySelector('.inline-drawer-icon');
    drawerHeader?.addEventListener('click', () => {
      if (!drawerContent) return;
      const beforeDisplay = getComputedStyle(drawerContent).display;
      setTimeout(() => {
        const afterDisplay = getComputedStyle(drawerContent).display;
        if (afterDisplay === beforeDisplay) {
          const open = afterDisplay === 'none';
          drawerContent.style.display = open ? 'block' : 'none';
          if (drawerIcon) {
            drawerIcon.classList.toggle('down', !open);
            drawerIcon.classList.toggle('up', open);
          }
        }
      }, 60);
    });

    wrapper.querySelector('#srv-ext-enabled').addEventListener('change', (e) => {
      const c = getSettings();
      c.enabled = e.target.checked;
      saveSettings();
      syncEntryVisibility();
    });
    wrapper.querySelector('#srv-ext-fab')?.addEventListener('change', (e) => {
      const c = getSettings();
      c.showFloatBall = e.target.checked;
      saveSettings();
      syncEntryVisibility();
    });
    wrapper.querySelector('#srv-ext-open-cfg').addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openStandaloneSettingsModal();
    });
    const inlineHost = wrapper.querySelector('.srv-inline-cfg-host');
    let inlineBuilt = false;
    wrapper.querySelector('#srv-ext-inline-cfg').addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!inlineHost) return;
      const show = inlineHost.style.display === 'none';
      inlineHost.style.display = show ? 'block' : 'none';
      e.currentTarget.textContent = show ? '收起原地设置' : '原地展开设置（防弹窗拦截）';
      if (show && !inlineBuilt) {
        inlineBuilt = true;
        buildConfigView(inlineHost);
      } else if (show) {
        refreshAllCacheStatsUI();
      }
    });
    wrapper.querySelector('#srv-ext-clear-all').addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const items = await cacheListMeta();
      const bytes = items.reduce((s, x) => s + x.size, 0);
      const ok = await cacheClear();
      if (ok) notify('success', `已清空全部 ${items.length} 条音频缓存（释放 ${formatBytes(bytes)}）`);
      else notify('error', '清空缓存失败');
    });
  }

  // ===== 启动初始化 =====
  function bootstrap() {
    const cfg = getSettings();
    applyPlaybackRate(cfg.playbackRate);
    mountSettingsPanel();
    syncEntryVisibility();

    const chatEl = document.getElementById('chat');
    if (chatEl) {
      const obs = new MutationObserver((mutations) => {
        injectMessageButtons();
        if (mutations.some((m) => m.type === 'attributes' || (m.removedNodes && m.removedNodes.length > 0))) {
          scheduleAutoCleanup();
        }
      });
      obs.observe(chatEl, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['is_system', 'class'],
      });
    }
    const ctx = getSTContext();
    if (ctx?.eventSource && ctx?.eventTypes) {
      const et = ctx.eventTypes;
      for (const ev of [et.APP_READY, et.CHAT_CHANGED, et.MESSAGE_RENDERED, et.CHARACTER_MESSAGE_RENDERED]) {
        if (ev) {
          ctx.eventSource.on(ev, () => setTimeout(() => {
            mountSettingsPanel();
            syncEntryVisibility();
            refreshAllCacheStatsUI();
          }, 150));
        }
      }
      for (const ev of [et.MESSAGE_DELETED, et.MESSAGE_UPDATED, et.MESSAGE_EDITED, et.MESSAGE_SWIPED]) {
        if (ev) ctx.eventSource.on(ev, () => scheduleAutoCleanup());
      }
    }
    document.getElementById('extensions-settings-button')?.addEventListener('click', () => {
      setTimeout(() => { mountSettingsPanel(); refreshAllCacheStatsUI(); }, 120);
    });
    document.getElementById('extensionsMenuButton')?.addEventListener('click', () => {
      setTimeout(() => mountWandMenuItem(), 40);
    });
    setTimeout(() => { mountSettingsPanel(); syncEntryVisibility(); refreshAllCacheStatsUI(); }, 1500);
    console.log('[st-range-voice] loaded v2.2.7');
  }

  function waitForReady(tries = 0) {
    if (document.getElementById('chat') && (window.SillyTavern?.getContext || tries > 30)) {
      bootstrap();
    } else if (tries <= 60) {
      setTimeout(() => waitForReady(tries + 1), 300);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => waitForReady(0));
  } else {
    waitForReady(0);
  }
})();

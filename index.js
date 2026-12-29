(() => {
  'use strict';

  const EXT_ID = 'st-range-voice';
  const DB_NAME = 'st_range_voice_cache_v3';
  const DB_STORE = 'audio_blobs';
  const DEFAULT_TTS_URL = 'https://audio.latent.moe';
  const RESERVED_VOICE_NAMES = new Set(['auto', 'random_ja', 'random_zh']);
  const SPEED_PRESETS = [0.85, 1.0, 1.15, 1.3, 1.5];
  const PREFETCH_AHEAD = 6; // 最多超前当前播放位预取 6 句，兼顾流畅与省流量/内存
  const MAX_TTS_SEGMENT_CHARS = 260;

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
    enabled: true,
    // TTS 引擎（默认 Latent Audio，兼容任意 OpenAI /v1/audio/speech）
    ttsBaseUrl: DEFAULT_TTS_URL,
    ttsApiKey: '',
    ttsModel: 'tts-1',
    ttsConcurrency: 3, // Latent Audio 单 Key 官方上限 4，推荐 3
    playbackRate: 1.0, // 播放语速（0.70 ~ 1.60，实时变速保音高）
    enableInstructions: true, // 自动根据剧情生成英文声演/呼吸/情绪指导（Latent Audio / gpt-4o-mini-tts 原生支持）
    // 可选副 LLM（用于选区中日双语分轨与自动挑声；原文直读模式可留空）
    llmApiUrl: '',
    llmApiKey: '',
    llmModel: '',
    // 默认选区与朗读偏好
    defaultTrackMode: 'dialogue_only', // 'dialogue_only' | 'bilingual' | 'raw_direct'
    defaultSelectMode: 'paragraph',    // 'paragraph' | 'sentence' | 'word'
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

  // 轻量确定性字符串指纹（FNV-1a 32-bit + 长度），用于稳定绑定消息内容而非易变楼层下标
  function computeTextFingerprint(text) {
    const norm = String(text || '')
      .replace(/<(think|thinking|thought|status|system)[\s\S]*?<\/\1>/gi, '')
      .replace(/\s+/g, '')
      .slice(0, 160);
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

  function sanitizeTtsText(text, isRawDirect = false) {
    let s = String(text || '');
    if (!isRawDirect) {
      s = s
        .replace(/\[[^\]]{1,24}\]/g, '')
        .replace(/^\s*(?:ふふっ?|くすっ?|はぁっ?|んっ?)[…\.。、\s]+/, '');
    }
    return s.replace(/\s{2,}/g, ' ').trim();
  }

  function makeFatalError(msg) {
    const err = new Error(msg);
    err.fatal = true;
    return err;
  }

  function buildSegmentCacheKey(endpoint, model, voiceId, cleanText, chatId, mesFp, instructions = '') {
    const scope = `${chatId || 'default_chat'}|${mesFp || 'nofp'}`;
    const instTag = instructions ? computeTextFingerprint(instructions) : 'plain';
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

  function chunkTextForLLM(text, maxBlockChars = 1100) {
    const paras = splitParagraphs(text);
    const blocks = [];
    let cur = '';
    for (const p of paras) {
      if (cur && cur.length + p.length + 1 > maxBlockChars) {
        blocks.push(cur);
        cur = p;
      } else {
        cur = cur ? `${cur}\n${p}` : p;
      }
    }
    if (cur) blocks.push(cur);
    return blocks.length ? blocks : [text];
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
        segments: chunks.map((c) => ({ type: 'raw', voice: targetObj.name, voiceId: targetObj.voice_id, text: c, src: c })),
      };
    }

    // 决定最终对白语言：fixedVoiceObj 用其规范语言，auto 用 ja
    const targetLang = fixedVoiceObj ? fixedVoiceObj.lang : 'ja';
    const jaNames = new Set(jaVoices.map((v) => v.name));
    const jaListDesc = jaVoices.map((v) => `- ${v.name}：${v.desc || '日配少女音'}`).join('\n');

    const buildSysPrompt = (lockedVoiceName) => {
      let modeRule;
      let dialogueLangRule;
      if (targetLang === 'zh') {
        modeRule = opts.trackMode === 'dialogue_only'
          ? '仅提取选中文本中的角色对话台词（保持自然中文口语，不要翻译），跳过纯旁白与环境描写。若选中范围全是心理/动作描写没有引号台词，则把核心句子转为角色第一人称中文独白输出。'
          : '按原文顺序完整拆分选中文本：旁白/动作/环境描写设为 type="narration"（保留中文原文）；角色对话台词设为 type="dialogue"（保持自然中文口语，不要翻译）。';
        dialogueLangRule = '3. dialogue 的 text 必须是自然中文口语，保留口癖、省略号……与语气词。严禁输出方括号标签（如 [whisper]）。';
      } else if (targetLang === 'en') {
        modeRule = opts.trackMode === 'dialogue_only'
          ? '仅提取选中文本中的角色对话台词并意译为自然口语英文，跳过纯旁白与环境描写。若选中范围无引号台词，则将核心句子转为角色第一人称英文独白输出。'
          : '按原文顺序完整拆分选中文本：旁白/动作/环境描写设为 type="narration"（保留中文原文）；角色对话台词设为 type="dialogue"（意译为自然口语英文）。';
        dialogueLangRule = '3. dialogue 的 text 必须是自然口语英文，严禁输出任何方括号标签（如 [whisper]）。';
      } else {
        modeRule = opts.trackMode === 'dialogue_only'
          ? '仅提取选中文本中的角色对话台词并意译为地道口语日语，跳过纯旁白与环境描写。若选中范围全是心理/动作描写没有引号台词，则把核心句子转为角色第一人称日语独白输出。'
          : '按原文顺序完整拆分选中文本：旁白/动作/环境描写设为 type="narration"（保留中文原文，不要翻译）；角色对话台词设为 type="dialogue"（意译为自然口语化的地道日语）。';
        dialogueLangRule = '3. dialogue 的 text 必须是自然口语日语，保留口癖、省略号……与自然语气词。严禁输出任何方括号标签（如 [whisper]），且不要把孤立的“ふふっ……”放在整句最开头。';
      }

      const lastVoiceHint = cfg.lastDialogueVoice && jaNames.has(cfg.lastDialogueVoice) && jaVoices.length > 1
        ? `（注意：上一轮刚用过 "${cfg.lastDialogueVoice}"，若本段有其他同样贴合气氛的音色，请优先更换以保持新鲜感）`
        : '';
      const voiceRule = lockedVoiceName
        ? `所有 dialogue 的 voice 必须固定为 "${lockedVoiceName}"。`
        : `从以下日配声源池中，根据本段主基调挑选最贴合的 1 个贯穿整段（严禁同段中途换人）${lastVoiceHint}：\n${jaListDesc}`;

      return `你是多语有声剧分轨器。严格只输出合法 JSON，不要输出任何解释或 markdown 标记。
规则：
1. ${modeRule}
2. ${voiceRule}
${dialogueLangRule}
4. 为每条 segment 附加一个简短英文声演指导字段 instructions（10~25个英文词），准确刻画该句的情绪、语速、气声、颤抖、呼吸/喘息、轻笑或哭腔等表演细节（旁白用沉稳柔和的叙事指导，对白按剧情张力如实放大表现力）。
5. 每条 segment 的 text 请尽量保持单句精炼（不超过 120 字），输出严格遵守 JSON 结构：
{"voice":"选中的对白音色名","segments":[{"type":"narration或dialogue","text":"实际发给TTS的文本","src":"对应中文原句","instructions":"short English voice acting & breathing cue"}]}`;
    };

    const chatUrl = llmUrl.endsWith('/chat/completions') ? llmUrl : `${llmUrl}/chat/completions`;
    const callLLMBlock = async (blockText, lockedVoiceName, extraHint = '') => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 45000);
      const onOuterAbort = () => controller.abort();
      signal?.addEventListener('abort', onOuterAbort, { once: true });
      try {
        const resp = await fetch(chatUrl, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${llmKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: llmModel,
            messages: [
              { role: 'system', content: buildSysPrompt(lockedVoiceName) },
              { role: 'user', content: `请处理以下选中片段：\n\n${blockText}${extraHint}` },
            ],
            temperature: 0.6,
            max_tokens: 3200,
            stream: false,
          }),
          signal: controller.signal,
        });
        if (!resp.ok) {
          const body = await resp.text().catch(() => '');
          throw new Error(`副 LLM HTTP ${resp.status}: ${body.slice(0, 120)}`);
        }
        const data = await resp.json();
        const choice = data?.choices?.[0];
        if (choice?.finish_reason === 'length') {
          throw new Error('副 LLM 输出超长被截断，请适当缩小选区范围');
        }
        return choice?.message?.content || '';
      } catch (err) {
        if (signal?.aborted) throw err;
        if (err?.name === 'AbortError') throw new Error('副 LLM 请求超时(45s)');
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
      const firstBrace = s.indexOf('{');
      const lastBrace = s.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) s = s.slice(firstBrace, lastBrace + 1);
      const obj = JSON.parse(s);
      if (!obj || !Array.isArray(obj.segments) || obj.segments.length === 0) throw new Error('segments 为空');
      return obj;
    };

    const blocks = chunkTextForLLM(selectedText, 1100);
    let lockedName = fixedVoiceObj ? fixedVoiceObj.name : '';
    let finalVoiceObj = fixedVoiceObj;
    let commitFn = planned?.commit || (() => {});
    const segments = [];

    for (let bi = 0; bi < blocks.length; bi++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      let parsed;
      try {
        parsed = parseJsonRobust(await callLLMBlock(blocks[bi], lockedName));
      } catch (e1) {
        if (signal?.aborted) throw e1;
        parsed = parseJsonRobust(await callLLMBlock(blocks[bi], lockedName, '\n\n注意：只输出纯 JSON 对象，不要附加任何说明文字！'));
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
        const isNarr = seg?.type === 'narration';
        if (opts.trackMode === 'dialogue_only' && isNarr) continue;
        let text = String(seg?.text || '').trim();
        if (!text) continue;
        if (!isNarr) text = sanitizeTtsText(text, false);
        if (!text) continue;
        const srcText = String(seg?.src || text).trim();
        const segInstructions = String(seg?.instructions || '').trim().slice(0, 260);
        const voiceObj = isNarr ? narrVoiceObj : finalVoiceObj;
        for (const subText of splitLongChunk(text)) {
          segments.push({
            type: isNarr ? 'narration' : 'dialogue',
            voice: voiceObj.name,
            voiceId: voiceObj.voice_id,
            text: subText,
            src: srcText,
            instructions: segInstructions,
          });
        }
      }
    }

    if (!segments.length) throw new Error('选中范围内未提取到可朗读的台词');
    return {
      chosenVoice: finalVoiceObj.name,
      chosenVoiceObj: finalVoiceObj,
      pickModeLabel,
      isRawDirect: false,
      commitVoiceState: commitFn,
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
    activeSession.playerEl?.remove();
    activeSession = null;
  }

  function createPlayerUI(session) {
    const cfg = getSettings();
    const speedText = formatSpeedLabel(cfg.playbackRate);
    const el = document.createElement('div');
    el.className = 'srv-player';
    el.innerHTML = `
      <div class="srv-player-top">
        <div class="srv-player-meta">选段语音 · 准备中...</div>
        <div class="srv-player-status">0/0</div>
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
    `;
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'close') {
        destroyActiveSession();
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
    setVal('autoCleanDeleted', cfg.autoCleanDeleted !== false);
    setVal('autoCleanHidden', cfg.autoCleanHidden !== false);
    setVal('maxCacheMB', String(cfg.maxCacheMB || 30));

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
      c.autoCleanDeleted = Boolean(getVal('autoCleanDeleted'));
      c.autoCleanHidden = Boolean(getVal('autoCleanHidden'));
      c.maxCacheMB = Math.max(5, Math.min(500, parseFloat(getVal('maxCacheMB')) || 30));
      saveSettings();
      renderVoiceList();
      onSettingsChanged?.();
      if (!silent) notify('success', '配置已保存');
    };

    renderVoiceList();
    refreshAllCacheStatsUI();

    container.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'save-config') {
        persistFromForm(false);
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

  function bindOverlayDismiss(overlay) {
    const prevFocus = document.activeElement;
    const close = () => {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      try { prevFocus?.focus?.(); } catch (_) {}
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('.srv-close-btn')) close();
    });
    return close;
  }

  // ===== 独立设置弹窗（从侧边栏快捷进入） =====
  function openStandaloneSettingsModal() {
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
  }

  // ===== 手机端独立选区抽屉（内嵌设置切换） =====
  function openRangeDrawer(mesEl) {
    const rawText = extractCleanMessageText(mesEl);
    if (!rawText) {
      notify('warning', '该条消息没有可朗读的文本');
      return;
    }
    // 打开抽屉瞬间即锁定所属对话与内容指纹，防异步切换错归属
    const capturedChatId = getCurrentChatId() || 'default_chat';
    const capturedMesFp = resolveMessageFingerprint(mesEl, rawText);
    const cfg = getSettings();
    const state = {
      view: 'select',
      selectMode: cfg.defaultSelectMode || 'paragraph',
      trackMode: cfg.defaultTrackMode || 'dialogue_only',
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
    const dlgSel = overlay.querySelector('select[data-opt="dialogueVoice"]');
    const narrSel = overlay.querySelector('select[data-opt="narrationVoice"]');

    trackSel.value = state.trackMode;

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
        .map((i) => state.items[i])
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
          const unitLabel = state.selectMode === 'sentence' ? '句' : '段';
          const cnt = state.selectedSet.size;
          countText.textContent = `已选 ${cnt} ${unitLabel} · ${txt.length} 字`;
          hintText.textContent = `多选模式：点击继续增选或取消任意${unitLabel}`;
          goBtn.textContent = `生成并播放选中范围（${cnt} ${unitLabel} · ${txt.length} 字）`;
        }
        goBtn.disabled = false;
      } else {
        countText.textContent = '未选中';
        hintText.textContent = state.selectMode === 'word'
          ? '点起点再点终点圈出 1 块，可连续叠加多块（滑屏不误触）'
          : `点击任意${state.selectMode === 'sentence' ? '句子' : '段落'}自由多选（滑屏不误触）`;
        goBtn.disabled = true;
        goBtn.textContent = '请先点选文本范围';
      }
    }

    function renderList() {
      overlay.querySelectorAll('[data-group="selectMode"] .srv-seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.val === state.selectMode);
      });
      nudgeBar.style.display = state.selectMode === 'word' ? 'flex' : 'none';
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

    goBtn.addEventListener('click', async () => {
      const selected = getSelectedText();
      if (!selected) return;
      closeDrawer();
      await startRangeVoiceSession(selected, {
        trackMode: state.trackMode,
        dialogueVoice: state.dialogueVoice,
        narrationVoice: state.narrationVoice,
        chatId: capturedChatId,
        mesFp: capturedMesFp,
      });
    });

    renderList();
    document.body.appendChild(overlay);
  }

  // ===== 注入消息操作栏按钮 =====
  function injectMessageButtons() {
    const cfg = getSettings();
    if (!cfg.enabled) return;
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

  // ===== 酒馆扩展侧边栏精简入口 =====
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
            <input type="checkbox" id="srv-ext-enabled" ${cfg.enabled ? 'checked' : ''}> 启用消息栏选段配音按钮
          </label>
          <div class="srv-cache-stats-label" style="font-size:12px;color:#93c5fd;">正在统计音频缓存...</div>
          <div class="srv-row-btns">
            <button type="button" class="menu_button" id="srv-ext-open-cfg">打开语音设置（引擎 / 语速 / 音色 / 清理）</button>
            <button type="button" class="menu_button" id="srv-ext-clear-all">一键清空全部音频</button>
          </div>
        </div>
      </div>
    `;
    container.appendChild(wrapper);
    refreshAllCacheStatsUI();

    wrapper.querySelector('#srv-ext-enabled').addEventListener('change', (e) => {
      const c = getSettings();
      c.enabled = e.target.checked;
      saveSettings();
      if (c.enabled) injectMessageButtons();
      else document.querySelectorAll('.srv-msg-btn').forEach((n) => n.remove());
    });
    wrapper.querySelector('#srv-ext-open-cfg').addEventListener('click', openStandaloneSettingsModal);
    wrapper.querySelector('#srv-ext-clear-all').addEventListener('click', async () => {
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
    injectMessageButtons();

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
            injectMessageButtons();
            refreshAllCacheStatsUI();
          }, 150));
        }
      }
      for (const ev of [et.MESSAGE_DELETED, et.MESSAGE_UPDATED, et.MESSAGE_EDITED, et.MESSAGE_SWIPED]) {
        if (ev) ctx.eventSource.on(ev, () => scheduleAutoCleanup());
      }
    }
    setTimeout(() => { mountSettingsPanel(); refreshAllCacheStatsUI(); }, 1500);
    console.log('[st-range-voice] loaded v2.2.1');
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

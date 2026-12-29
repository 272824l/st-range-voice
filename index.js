(() => {
  'use strict';

  const EXT_ID = 'st-range-voice';
  const DB_NAME = 'st_range_voice_cache_v2';
  const DB_STORE = 'audio_blobs';
  const DEFAULT_TTS_URL = 'https://audio.latent.moe';

  // 内置 16 个 Latent Audio 公开已发布音色（11 纯日配 + 5 纯中配，填上自己的 Latent Token 即可开箱即用）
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
    { name: '浅黄睦月_日配', voice_id: '2384734b-12df-4b82-8af5-05a0c062a559', lang: 'ja', desc: '嚣张俏皮、恶作剧少女（大久保瑠美风格）' },
    { name: '圣园未花_日配', voice_id: 'a72ae000-c820-42e0-9cba-6b78b4563e4e', lang: 'ja', desc: '软甜细腻、深情依恋（东山奈央风格）' },
    // 纯中配（5 个，推荐中文旁白或中文直读）
    { name: '纳西妲_中配', voice_id: 'e02b6655-f5df-4c73-8050-02e877c4bf81', lang: 'zh', desc: '温柔空灵、柔和克制的治愈旁白音' },
    { name: '芙宁娜_中配', voice_id: '426d3d12-4fa6-49ca-9ef5-9730441aeb88', lang: 'zh', desc: '优雅傲娇、带舞台张力的大小姐音' },
    { name: '花火_中配', voice_id: 'a774f8db-d9c3-4595-8811-5df67fab3373', lang: 'zh', desc: '俏皮戏谑、灵动带坏笑感的少女音' },
    { name: '银狼_中配', voice_id: '9bcf246b-9b68-4f74-825c-b2ab2f40349b', lang: 'zh', desc: '懒散酷拽、冷静随性的少女音' },
    { name: '胡桃_中配', voice_id: 'c5e5c67d-b14a-4b1b-93c7-bcf40a909460', lang: 'zh', desc: '古灵精怪、活泼灵动的少女音' },
  ];

  const DEFAULT_SETTINGS = {
    enabled: true,
    // TTS 引擎（默认 Latent Audio，兼容任意 OpenAI /v1/audio/speech）
    ttsBaseUrl: DEFAULT_TTS_URL,
    ttsApiKey: '',
    ttsModel: 'tts-1',
    ttsConcurrency: 3, // Latent Audio 单 Key 官方上限 4，推荐 3
    // 副 LLM（用于选区中日双语分轨与自动挑声；原文直读模式可不填）
    llmApiUrl: '',
    llmApiKey: '',
    llmModel: '',
    // 默认选区与朗读偏好
    defaultTrackMode: 'dialogue_only', // 'dialogue_only' | 'bilingual' | 'raw_direct'
    defaultSelectMode: 'paragraph',    // 'paragraph' | 'sentence' | 'word'
    defaultDialogueVoice: 'auto',      // 'auto' 或具体音色名
    defaultNarrationVoice: '纳西妲_中配',
    // 音色库（用户自定义/同步的额外音色，会自动与内置 16 个公开音色合并）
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

  function getSTContext() {
    try {
      return window.SillyTavern?.getContext?.() || null;
    } catch (_) {
      return null;
    }
  }

  function notify(type, msg) {
    try {
      if (window.toastr && typeof window.toastr[type] === 'function') {
        window.toastr[type](msg, '选段语音');
        return;
      }
    } catch (_) {}
    console.log(`[st-range-voice][${type}]`, msg);
  }

  function getSettings() {
    const ctx = getSTContext();
    const root = ctx?.extensionSettings || window.extension_settings || {};
    if (!root[EXT_ID] || typeof root[EXT_ID] !== 'object') {
      root[EXT_ID] = { ...DEFAULT_SETTINGS };
    } else {
      const cfg = root[EXT_ID];
      // 兼容旧版 v1.x 字段自动迁移
      if (!cfg.ttsApiKey && cfg.latentApiKey) cfg.ttsApiKey = cfg.latentApiKey;
      if (!cfg.ttsBaseUrl && cfg.latentBaseUrl) cfg.ttsBaseUrl = cfg.latentBaseUrl;
      if (!cfg.ttsModel && cfg.latentModel) cfg.ttsModel = cfg.latentModel;
      if (!cfg.ttsConcurrency && cfg.latentConcurrency) cfg.ttsConcurrency = cfg.latentConcurrency;
      for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
        if (cfg[k] === undefined) cfg[k] = Array.isArray(v) ? [...v] : v;
      }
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
        map.set(v.name, { ...v, builtin: true });
      }
    }
    if (Array.isArray(cfg.userVoices)) {
      for (const v of cfg.userVoices) {
        if (!v?.name || !(v.voice_id || v.id)) continue;
        map.set(v.name, {
          name: String(v.name).trim(),
          voice_id: String(v.voice_id || v.id).trim(),
          lang: v.lang || v.language || 'ja',
          desc: v.desc || v.description || '',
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
    return 'default_chat';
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

  // ===== IndexedDB LRU 缓存（对话/楼层元数据 + 体积/条数双上限） =====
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
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      } catch (err) {
        reject(err);
      }
    });
    return dbPromise;
  }

  async function cacheGet(key, metaPatch = null) {
    try {
      const db = await openCacheDB();
      return await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        const store = tx.objectStore(DB_STORE);
        const req = store.get(key);
        req.onsuccess = () => {
          const rec = req.result;
          if (rec && rec.blob) {
            rec.ts = Date.now();
            if (metaPatch) {
              if (metaPatch.chatId) rec.chatId = metaPatch.chatId;
              if (Number.isFinite(metaPatch.mesId)) rec.mesId = metaPatch.mesId;
            }
            try { store.put(rec); } catch (_) {}
            resolve(rec.blob);
          } else {
            resolve(null);
          }
        };
        req.onerror = () => resolve(null);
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
      const db = await openCacheDB();
      await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        const store = tx.objectStore(DB_STORE);
        store.put({
          key,
          blob,
          size: blob?.size || 0,
          ts: Date.now(),
          chatId: meta.chatId || getCurrentChatId(),
          mesId: Number.isFinite(meta.mesId) ? meta.mesId : -1,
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
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      refreshAllCacheStatsUI();
    } catch (_) {}
  }

  async function cacheListMeta() {
    try {
      const db = await openCacheDB();
      return await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readonly');
        const store = tx.objectStore(DB_STORE);
        const req = store.getAll();
        req.onsuccess = () => {
          const list = (req.result || []).map((r) => ({
            key: r.key,
            size: r.size || r.blob?.size || 0,
            ts: r.ts || 0,
            chatId: r.chatId || '未归类',
            mesId: Number.isFinite(r.mesId) ? r.mesId : -1,
            voice: r.voice || '',
            preview: r.preview || '',
          }));
          list.sort((a, b) => b.ts - a.ts);
          resolve(list);
        };
        req.onerror = () => resolve([]);
      });
    } catch (_) {
      return [];
    }
  }

  async function cacheDeleteKeys(keys) {
    if (!Array.isArray(keys) || !keys.length) return 0;
    try {
      const db = await openCacheDB();
      await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        const store = tx.objectStore(DB_STORE);
        for (const k of keys) store.delete(k);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      refreshAllCacheStatsUI();
      return keys.length;
    } catch (_) {
      return 0;
    }
  }

  async function cacheClear() {
    try {
      const db = await openCacheDB();
      await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      refreshAllCacheStatsUI();
    } catch (_) {}
  }

  async function cleanupChatAudio({ cleanDeleted = true, cleanHidden = true, silent = true } = {}) {
    const chatId = getCurrentChatId();
    if (!chatId) return { deleted: 0, freedBytes: 0 };
    const ctx = getSTContext();
    const chatArr = Array.isArray(ctx?.chat) ? ctx.chat : null;
    const domNodes = document.querySelectorAll('#chat .mes');
    const hiddenDomIds = new Set();
    let maxDomId = -1;
    domNodes.forEach((el) => {
      const mid = Number(el.getAttribute('mesid'));
      if (!Number.isFinite(mid)) return;
      if (mid > maxDomId) maxDomId = mid;
      if (el.getAttribute('is_system') === 'true' || el.classList.contains('is_system')) {
        hiddenDomIds.add(mid);
      }
    });

    const totalLen = chatArr ? chatArr.length : (maxDomId >= 0 ? maxDomId + 1 : -1);
    const items = await cacheListMeta();
    const toDelete = [];
    let freedBytes = 0;

    for (const it of items) {
      if (it.chatId !== chatId) continue;
      if (it.mesId < 0) continue;
      const isDeleted = cleanDeleted && totalLen >= 0 && it.mesId >= totalLen;
      const isHiddenByChat = cleanHidden && chatArr && chatArr[it.mesId] && Boolean(chatArr[it.mesId].is_system);
      const isHiddenByDom = cleanHidden && hiddenDomIds.has(it.mesId);
      if (isDeleted || isHiddenByChat || isHiddenByDom) {
        toDelete.push(it.key);
        freedBytes += it.size;
      }
    }

    if (toDelete.length) {
      await cacheDeleteKeys(toDelete);
      if (!silent) {
        notify('success', `已清理 ${toDelete.length} 条旧/隐藏楼层音频，释放 ${formatBytes(freedBytes)}`);
      }
    } else if (!silent) {
      notify('info', '当前对话没有可清理的已隐藏或已删除楼层音频');
    }
    return { deleted: toDelete.length, freedBytes };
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
    }, 800);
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
        .map((v) => ({
          name: v.name || v.slug || v.id.slice(0, 8),
          voice_id: v.id,
          lang: v.language || 'ja',
          desc: v.description || (v.subject_name ? `${v.subject_name} (${v.language || 'ja'})` : ''),
        }));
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

  function sanitizeTtsText(text) {
    return String(text || '')
      .replace(/\[[^\]]{1,24}\]/g, '')
      .replace(/^\s*(?:ふふっ?|くすっ?|はぁっ?|んっ?)[…\.。、\s]+/, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  async function synthesizeSegment(text, voiceId, cfg, signal, cacheMeta = {}) {
    const cleanText = sanitizeTtsText(text);
    if (!cleanText) return null;
    const apiKey = String(cfg.ttsApiKey || '').trim();
    const model = String(cfg.ttsModel || 'tts-1').trim() || 'tts-1';
    if (!apiKey) throw new Error('未填写 TTS API Token（请点抽屉右上角“设置”填写）');

    const endpoint = buildSpeechEndpoint(cfg.ttsBaseUrl);
    const cacheKey = `tts|${endpoint}|${model}|${voiceId}|${cleanText}`;
    const hit = await cacheGet(cacheKey, cacheMeta);
    if (hit) return hit;

    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 35000);
      const onOuterAbort = () => controller.abort();
      signal?.addEventListener('abort', onOuterAbort, { once: true });
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            voice: voiceId,
            input: cleanText,
            response_format: 'mp3',
          }),
          signal: controller.signal,
        });
        if (resp.ok) {
          const blob = await resp.blob();
          if (blob.size < 256) throw new Error('返回音频体积异常过小');
          await cachePut(cacheKey, blob, cacheMeta);
          return blob;
        }
        const errText = await resp.text().catch(() => '');
        if (resp.status === 429) {
          lastErr = new Error('HTTP 429 并发满，自动重试');
          await sleep(1400 + attempt * 800, signal);
          continue;
        }
        if (resp.status === 401 || resp.status === 404) {
          throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 100)}`);
        }
        lastErr = new Error(`HTTP ${resp.status}: ${errText.slice(0, 100)}`);
        await sleep(900, signal);
      } catch (err) {
        if (signal?.aborted) throw err;
        lastErr = err?.name === 'AbortError' ? new Error('TTS 请求超时(35s)') : err;
        await sleep(800, signal);
      } finally {
        clearTimeout(timeoutId);
        signal?.removeEventListener('abort', onOuterAbort);
      }
    }
    throw lastErr || new Error('语音合成失败');
  }

  // ===== 文本清洗与切分（冻结快照，防选区抖动） =====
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

  function splitParagraphs(text) {
    return text.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  }

  function splitSentences(text) {
    const out = [];
    for (const para of splitParagraphs(text)) {
      const parts = para.match(/[^。！？!?\n…]+[。！？!?…]*(?:[”」』】）)]+)?/g);
      if (parts && parts.length) {
        for (const p of parts) {
          const t = p.trim();
          if (t) out.push(t);
        }
      } else {
        out.push(para);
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

  // ===== 副 LLM 轻量 JSON 双语分轨 =====
  async function splitAndTranslateWithLLM(selectedText, opts, cfg, signal) {
    const voices = getAllVoices();
    const jaVoices = voices.filter((v) => v.lang === 'ja');
    const zhVoices = voices.filter((v) => v.lang !== 'ja');
    const activeJa = jaVoices.length ? jaVoices : voices;
    const activeZh = zhVoices.length ? zhVoices : voices;
    const jaNames = new Set(activeJa.map((v) => v.name));
    const fixedDlg = opts.dialogueVoice && opts.dialogueVoice !== 'auto' ? opts.dialogueVoice : null;
    const narrVoice = opts.narrationVoice || cfg.defaultNarrationVoice || activeZh[0]?.name || voices[0]?.name;

    if (opts.trackMode === 'raw_direct') {
      const targetVoice = fixedDlg || narrVoice || voices[0]?.name;
      const chunks = splitSentences(selectedText);
      return {
        chosenVoice: targetVoice,
        segments: chunks.map((c) => ({ type: 'raw', voice: targetVoice, text: c, src: c })),
      };
    }

    const llmUrl = String(cfg.llmApiUrl || '').trim().replace(/\/+$/, '');
    const llmKey = String(cfg.llmApiKey || '').trim();
    const llmModel = String(cfg.llmModel || '').trim();
    if (!llmUrl || !llmKey || !llmModel) {
      throw new Error('请先在“设置”中填写副 LLM 地址/Key/模型（或切换为“原文直读”模式跳过副 LLM）');
    }

    const jaListDesc = activeJa.map((v) => `- ${v.name}：${v.desc || '日配少女音'}`).join('\n');
    const modeRule =
      opts.trackMode === 'dialogue_only'
        ? '仅提取选中文本中的角色对话台词，跳过纯旁白与环境描写。若选中范围全是心理/动作描写没有引号台词，则把核心句子转为角色第一人称日语独白输出。'
        : '按原文顺序完整拆分选中文本：旁白/动作/环境描写设为 type="narration"（保留中文原文，不要翻译）；角色对话台词设为 type="dialogue"（意译为自然口语化的地道日语）。';

    const voiceRule = fixedDlg || activeJa.length === 1
      ? `所有 dialogue 的 voice 必须固定为 "${fixedDlg || activeJa[0].name}"。`
      : `从以下日配声源池中，根据本段主基调挑选最贴合的 1 个贯穿整段（严禁同段中途换人）：\n${jaListDesc}`;

    const sysPrompt = `你是中日双语有声剧分轨器。严格只输出合法 JSON，不要输出任何解释或 markdown 标记。
规则：
1. ${modeRule}
2. ${voiceRule}
3. dialogue 的 text 必须是自然口语日语，保留口癖、省略号……与自然语气词。严禁输出任何方括号标签（如 [whisper]），且不要把孤立的“ふふっ……”放在整句最开头。
4. 输出严格遵守以下 JSON 结构：
{"voice":"选中的日配音色名","segments":[{"type":"narration或dialogue","text":"实际发给TTS的文本（旁白中文/对白日语）","src":"对应中文原句"}]}`;

    const chatUrl = llmUrl.endsWith('/chat/completions') ? llmUrl : `${llmUrl}/chat/completions`;
    const callOnce = async (extraHint = '') => {
      const resp = await fetch(chatUrl, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${llmKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: llmModel,
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: `请处理以下选中片段：\n\n${selectedText}${extraHint}` },
          ],
          temperature: 0.6,
          max_tokens: 2400,
          stream: false,
        }),
        signal,
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new Error(`副 LLM HTTP ${resp.status}: ${body.slice(0, 120)}`);
      }
      const data = await resp.json();
      return data?.choices?.[0]?.message?.content || '';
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

    let parsed;
    try {
      parsed = parseJsonRobust(await callOnce());
    } catch (e1) {
      if (signal?.aborted) throw e1;
      parsed = parseJsonRobust(await callOnce('\n\n注意：只输出纯 JSON 对象，不要附加任何说明文字！'));
    }

    const chosenJa = fixedDlg || (jaNames.has(parsed.voice) ? parsed.voice : activeJa[0]?.name || '芙宁娜_日配');
    const validNarr = activeZh.some((v) => v.name === narrVoice) ? narrVoice : (activeZh[0]?.name || chosenJa);

    const segments = [];
    for (const seg of parsed.segments) {
      const isNarr = seg?.type === 'narration';
      if (opts.trackMode === 'dialogue_only' && isNarr) continue;
      let text = String(seg?.text || '').trim();
      if (!text) continue;
      if (!isNarr) text = sanitizeTtsText(text);
      if (!text) continue;
      segments.push({
        type: isNarr ? 'narration' : 'dialogue',
        voice: isNarr ? validNarr : chosenJa,
        text,
        src: String(seg?.src || text).trim(),
      });
    }
    if (!segments.length) throw new Error('选中范围内未提取到可朗读的台词');
    return { chosenVoice: chosenJa, segments };
  }

  // ===== 单例音频播放器（手势解锁 + 段级边下边播） =====
  const sharedAudio = new Audio();
  sharedAudio.preload = 'auto';
  const SILENT_WAV_DATA_URL = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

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
    } catch (_) {}
    for (const url of activeSession.blobUrls) {
      try { URL.revokeObjectURL(url); } catch (_) {}
    }
    activeSession.playerEl?.remove();
    activeSession = null;
  }

  function createPlayerUI(session) {
    const el = document.createElement('div');
    el.className = 'srv-player';
    el.innerHTML = `
      <div class="srv-player-top">
        <div class="srv-player-meta">选段语音 · 准备中...</div>
        <div class="srv-player-status">0/0</div>
      </div>
      <div class="srv-player-text">正在拆轨处理选中文本...</div>
      <div class="srv-player-controls">
        <button type="button" class="srv-ctrl-btn" data-act="prev">上一句</button>
        <button type="button" class="srv-ctrl-btn primary" data-act="toggle">暂停</button>
        <button type="button" class="srv-ctrl-btn" data-act="next">下一句</button>
        <button type="button" class="srv-ctrl-btn" data-act="replay">重播</button>
        <button type="button" class="srv-ctrl-btn" data-act="close" style="margin-left:auto;">关闭</button>
      </div>
    `;
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'close') {
        destroyActiveSession();
      } else if (act === 'toggle') {
        if (session.finished) {
          session.finished = false;
          playIndex(session, 0);
        } else if (session.needGestureResume) {
          session.needGestureResume = false;
          playIndex(session, session.currentIndex);
        } else if (sharedAudio.paused) {
          sharedAudio.play()
            .then(() => { btn.textContent = '暂停'; })
            .catch(() => { session.needGestureResume = true; btn.textContent = '点击继续播放'; });
        } else {
          sharedAudio.pause();
          btn.textContent = '继续';
        }
      } else if (act === 'prev') {
        if (session.currentIndex > 0) playIndex(session, session.currentIndex - 1);
      } else if (act === 'next') {
        if (session.currentIndex + 1 < session.segments.length) playIndex(session, session.currentIndex + 1);
      } else if (act === 'replay') {
        if (session.failedFlags[session.currentIndex]) {
          retrySingleIndex(session, session.currentIndex);
        } else {
          playIndex(session, session.currentIndex);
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
      else toggleBtn.textContent = session.needGestureResume ? '点击继续播放' : (sharedAudio.paused ? '继续' : '暂停');
    }
  }

  async function playIndex(session, idx) {
    if (session.aborted) return;
    const mySeq = ++session.playSeq;
    session.finished = false;
    if (idx < 0 || idx >= session.segments.length) {
      session.finished = true;
      updatePlayerUI(session, null, '播放完毕', null);
      return;
    }
    session.currentIndex = idx;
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
      await sleep(150, session.abortController.signal).catch(() => {});
    }
    if (session.aborted || session.playSeq !== mySeq) return;
    if (session.failedFlags[idx] || !session.audioUrls[idx]) {
      const reason = session.failedReasons[idx] || '合成失败';
      if (idx + 1 < session.segments.length) {
        playIndex(session, idx + 1);
      } else {
        session.finished = true;
        updatePlayerUI(session, null, `失败: ${reason}`, null);
      }
      return;
    }

    sharedAudio.onended = () => {
      if (!session.aborted && session.playSeq === mySeq && session.currentIndex === idx) {
        if (idx + 1 < session.segments.length) playIndex(session, idx + 1);
        else { session.finished = true; updatePlayerUI(session, null, '播放完毕', null); }
      }
    };
    sharedAudio.onerror = () => {
      if (!session.aborted && session.playSeq === mySeq && session.currentIndex === idx && idx + 1 < session.segments.length) {
        playIndex(session, idx + 1);
      }
    };

    sharedAudio.src = session.audioUrls[idx];
    try {
      await sharedAudio.play();
      if (session.aborted || session.playSeq !== mySeq) return;
      session.needGestureResume = false;
      updatePlayerUI(session, null, `播放中 ${idx + 1}/${session.segments.length}`, null);
    } catch (_) {
      if (session.aborted || session.playSeq !== mySeq) return;
      session.needGestureResume = true;
      updatePlayerUI(session, null, '点击下方按钮继续播放', null);
    }
  }

  async function retrySingleIndex(session, idx) {
    if (session.aborted || !session.segments[idx]) return;
    const cfg = getSettings();
    const seg = session.segments[idx];
    const vid = session.voiceMap.get(seg.voice) || session.fallbackId;
    session.failedFlags[idx] = false;
    session.failedReasons[idx] = '';
    updatePlayerUI(session, null, `正在重试第 ${idx + 1} 句...`, null);
    try {
      const blob = await synthesizeSegment(seg.text, vid, cfg, session.abortController.signal, {
        chatId: session.chatId,
        mesId: session.mesId,
        voice: seg.voice,
        preview: seg.src || seg.text,
      });
      if (session.aborted) return;
      const url = URL.createObjectURL(blob);
      session.blobUrls.push(url);
      session.audioUrls[idx] = url;
      playIndex(session, idx);
    } catch (err) {
      if (session.aborted) return;
      session.failedFlags[idx] = true;
      session.failedReasons[idx] = err?.message || String(err);
      updatePlayerUI(session, null, `失败: ${session.failedReasons[idx]}`, null);
    }
  }

  async function startRangeVoiceSession(selectedText, opts) {
    const cfg = getSettings();
    if (!String(cfg.ttsApiKey || '').trim()) {
      notify('error', '请先点击选段弹窗右上角“设置”，填入 Latent Audio Token');
      return false;
    }

    destroyActiveSession();
    unlockAudioGesture();

    const session = {
      aborted: false,
      abortController: new AbortController(),
      segments: [],
      audioUrls: [],
      failedFlags: [],
      failedReasons: [],
      blobUrls: [],
      voiceMap: null,
      fallbackId: '',
      chatId: opts.chatId || getCurrentChatId(),
      mesId: Number.isFinite(opts.mesId) ? opts.mesId : -1,
      currentIndex: 0,
      playSeq: 0,
      finished: false,
      needGestureResume: false,
      playerEl: null,
    };
    activeSession = session;
    createPlayerUI(session);

    try {
      const { chosenVoice, segments } = await splitAndTranslateWithLLM(selectedText, opts, cfg, session.abortController.signal);
      if (session.aborted) return true;

      session.segments = segments;
      session.audioUrls = new Array(segments.length).fill(null);
      session.failedFlags = new Array(segments.length).fill(false);
      session.failedReasons = new Array(segments.length).fill('');

      const voices = getAllVoices();
      const voiceMap = new Map(voices.map((v) => [v.name, v.voice_id]));
      const fallbackId = voiceMap.get(chosenVoice) || voices[0]?.voice_id;
      session.voiceMap = voiceMap;
      session.fallbackId = fallbackId;

      const concurrency = Math.max(1, Math.min(4, parseInt(cfg.ttsConcurrency, 10) || 3));
      updatePlayerUI(
        session,
        `${chosenVoice} · ${concurrency}路并发`,
        `合成中 0/${segments.length}`,
        segments[0].src || segments[0].text,
        segments[0].type === 'dialogue' ? segments[0].text : ''
      );

      let startedPlayback = false;
      let doneCount = 0;

      const worker = async (idx) => {
        if (session.aborted) return;
        const seg = segments[idx];
        const vid = voiceMap.get(seg.voice) || fallbackId;
        try {
          const blob = await synthesizeSegment(seg.text, vid, cfg, session.abortController.signal, {
            chatId: session.chatId,
            mesId: session.mesId,
            voice: seg.voice,
            preview: seg.src || seg.text,
          });
          if (session.aborted) return;
          const url = URL.createObjectURL(blob);
          session.blobUrls.push(url);
          session.audioUrls[idx] = url;
        } catch (err) {
          if (session.aborted) return;
          console.error('[st-range-voice] synth failed idx=', idx, err);
          session.failedFlags[idx] = true;
          session.failedReasons[idx] = err?.message || String(err);
        }
        doneCount += 1;
        if (!startedPlayback && idx === 0) {
          startedPlayback = true;
          playIndex(session, 0);
        } else {
          updatePlayerUI(session, null, `第 ${session.currentIndex + 1}/${segments.length} 句 · 已就绪 ${doneCount}/${segments.length}`, null);
        }
      };

      let nextIdx = 0;
      const runners = Array.from({ length: Math.min(concurrency, segments.length) }, async () => {
        while (!session.aborted && nextIdx < segments.length) {
          const myIdx = nextIdx++;
          await worker(myIdx);
        }
      });
      await Promise.all(runners);
      if (!session.aborted && !startedPlayback) playIndex(session, 0);
      return true;
    } catch (err) {
      if (!session.aborted) {
        notify('error', `选段语音失败: ${err?.message || err}`);
        destroyActiveSession();
      }
      return false;
    }
  }

  // ===== 缓存统计 UI 刷新（兼容侧边栏 + 抽屉内嵌设置页） =====
  async function refreshAllCacheStatsUI() {
    const items = await cacheListMeta();
    const curChat = getCurrentChatId();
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
          const n = await cacheDeleteKeys(arr.map((x) => x.key));
          notify('success', `已删除该对话 ${n} 条音频（释放 ${formatBytes(gBytes)}）`);
        });
        row.appendChild(info);
        row.appendChild(delBtn);
        listEl.appendChild(row);
      }
    });
  }

  // ===== 可复用内嵌设置视图构建器（抽屉内 & 独立设置弹窗共用） =====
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
            <label>TTS 接口地址（默认 Latent Audio，也兼容任意 /v1/audio/speech）</label>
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
          <div class="srv-card-title"><span>副 LLM 模型（选区中日双语分轨与自动挑声）</span></div>
          <div class="srv-field">
            <label>副 LLM API 地址（OpenAI 兼容，例如 https://api.openai.com/v1）</label>
            <input type="text" data-k="llmApiUrl" placeholder="https://.../v1">
          </div>
          <div class="srv-field">
            <label>副 LLM API Key</label>
            <input type="password" data-k="llmApiKey" placeholder="sk-...">
          </div>
          <div class="srv-field">
            <label>副 LLM 模型名（如 deepseek-chat / gemini-2.5-flash 等轻量快模型）</label>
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
            <input type="checkbox" data-k="autoCleanDeleted"> 删除对话/楼层后自动删除对应旧音频
          </label>
          <label class="srv-check-row">
            <input type="checkbox" data-k="autoCleanHidden"> 总结对话隐藏上文（is_system）后自动删除旧音频
          </label>
          <div class="srv-field">
            <label>缓存体积上限（MB，超出自动淘汰最旧音频）</label>
            <input type="number" data-k="maxCacheMB" min="5" max="500" step="5">
          </div>
          <div class="srv-row-btns">
            <button type="button" class="srv-mini-btn" data-act="clean-hidden">清理已隐藏/已删楼层</button>
            <button type="button" class="srv-mini-btn" data-act="clean-chat">删当前对话音频</button>
            <button type="button" class="srv-mini-btn" data-act="clean-old">删3天前旧音频</button>
            <button type="button" class="srv-mini-btn" data-act="toggle-cache-list">按对话管理删除</button>
            <button type="button" class="srv-mini-btn danger" data-act="clear-all">一键清空全部音频</button>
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
    setVal('useBuiltinVoices', cfg.useBuiltinVoices !== false);
    setVal('llmApiUrl', cfg.llmApiUrl || '');
    setVal('llmApiKey', cfg.llmApiKey || '');
    setVal('llmModel', cfg.llmModel || '');
    setVal('autoCleanDeleted', cfg.autoCleanDeleted !== false);
    setVal('autoCleanHidden', cfg.autoCleanHidden !== false);
    setVal('maxCacheMB', String(cfg.maxCacheMB || 30));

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
        const lang = container.querySelector('.srv-add-vlang')?.value || 'ja';
        if (!name || !vid) {
          notify('warning', '请填写音色名称和 voice_id');
          return;
        }
        const c = getSettings();
        c.userVoices = (c.userVoices || []).filter((x) => x.name !== name);
        c.userVoices.push({ name, voice_id: vid, lang, desc: '自定义添加音色' });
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
        const curChat = getCurrentChatId();
        const items = (await cacheListMeta()).filter((it) => it.chatId === curChat);
        if (!items.length) return notify('info', '当前对话暂无缓存音频');
        const bytes = items.reduce((s, x) => s + x.size, 0);
        await cacheDeleteKeys(items.map((x) => x.key));
        notify('success', `已删除当前对话 ${items.length} 条音频（释放 ${formatBytes(bytes)}）`);
      } else if (act === 'clean-old') {
        const cutoff = Date.now() - 3 * 24 * 3600 * 1000;
        const items = (await cacheListMeta()).filter((it) => it.ts > 0 && it.ts < cutoff);
        if (!items.length) return notify('info', '没有早于 3 天的旧音频');
        const bytes = items.reduce((s, x) => s + x.size, 0);
        await cacheDeleteKeys(items.map((x) => x.key));
        notify('success', `已删除 ${items.length} 条 3 天前旧音频（释放 ${formatBytes(bytes)}）`);
      } else if (act === 'toggle-cache-list') {
        const listEl = container.querySelector('.srv-cache-chat-list');
        if (!listEl) return;
        const show = listEl.style.display === 'none';
        listEl.style.display = show ? 'flex' : 'none';
        if (show) await refreshAllCacheStatsUI();
      } else if (act === 'clear-all') {
        const items = await cacheListMeta();
        const bytes = items.reduce((s, x) => s + x.size, 0);
        await cacheClear();
        notify('success', `已清空全部 ${items.length} 条音频缓存（释放 ${formatBytes(bytes)}）`);
      }
    });
  }

  // ===== 独立设置弹窗（从侧边栏快捷进入） =====
  function openStandaloneSettingsModal() {
    const overlay = document.createElement('div');
    overlay.className = 'srv-overlay';
    overlay.innerHTML = `
      <div class="srv-drawer" role="dialog" aria-label="选段语音设置">
        <div class="srv-header">
          <div class="srv-title"><i class="fa-solid fa-sliders"></i> 选段语音 · 设置中心</div>
          <button type="button" class="srv-close-btn" title="关闭">×</button>
        </div>
        <div class="srv-view srv-cfg-host"></div>
      </div>
    `;
    buildConfigView(overlay.querySelector('.srv-cfg-host'));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('.srv-close-btn')) overlay.remove();
    });
    document.body.appendChild(overlay);
  }

  // ===== 手机端独立选区抽屉（内嵌设置切换） =====
  function openRangeDrawer(mesEl) {
    const rawText = extractCleanMessageText(mesEl);
    if (!rawText) {
      notify('warning', '该条消息没有可朗读的文本');
      return;
    }
    const cfg = getSettings();
    const state = {
      view: 'select', // 'select' | 'config'
      selectMode: cfg.defaultSelectMode || 'paragraph',
      trackMode: cfg.defaultTrackMode || 'dialogue_only',
      dialogueVoice: cfg.defaultDialogueVoice || 'auto',
      narrationVoice: cfg.defaultNarrationVoice || '纳西妲_中配',
      items: [],
      wordData: buildWordChunks(rawText),
      startIdx: -1,
      endIdx: -1,
      pickStep: 0,
    };

    const overlay = document.createElement('div');
    overlay.className = 'srv-overlay';
    overlay.innerHTML = `
      <div class="srv-drawer" role="dialog" aria-label="选定范围语音合成">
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
            <button type="button" class="srv-mini-btn" data-quick="last3">最后3段</button>
            <button type="button" class="srv-mini-btn" data-quick="all">全选</button>
            <button type="button" class="srv-mini-btn" data-quick="clear">清空</button>
          </div>
          <div class="srv-hint-bar">
            <span class="srv-hint-text">点一下选起点，再点一下选终点（滑屏不误触）</span>
            <span class="srv-count-text">未选中</span>
          </div>
          <div class="srv-body"></div>
          <div class="srv-nudge-bar" style="display:none;">
            <div class="srv-nudge-group">
              <span>起点:</span>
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
      const zhVoices = voices.filter((v) => v.lang !== 'ja');
      dlgSel.innerHTML = [
        '<option value="auto">对白：自动按气氛切声</option>',
        ...jaVoices.map((v) => `<option value="${escapeHtml(v.name)}">日配：${escapeHtml(v.name)}</option>`),
        ...zhVoices.map((v) => `<option value="${escapeHtml(v.name)}">中配：${escapeHtml(v.name)}</option>`),
      ].join('');
      if (Array.from(dlgSel.options).some((o) => o.value === state.dialogueVoice)) dlgSel.value = state.dialogueVoice;
      else { dlgSel.value = 'auto'; state.dialogueVoice = 'auto'; }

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

    function getSelectedText() {
      if (state.startIdx < 0 || state.endIdx < 0) return '';
      const a = Math.min(state.startIdx, state.endIdx);
      const b = Math.max(state.startIdx, state.endIdx);
      if (state.selectMode === 'word') return state.wordData.joined.slice(a, b + 1).trim();
      return state.items.slice(a, b + 1).join('\n').trim();
    }

    function updateSelectionVisuals() {
      const hasRange = state.startIdx >= 0 && state.endIdx >= 0;
      const a = hasRange ? Math.min(state.startIdx, state.endIdx) : -1;
      const b = hasRange ? Math.max(state.startIdx, state.endIdx) : -1;

      if (state.selectMode === 'word') {
        bodyEl.querySelectorAll('.srv-tok').forEach((n) => {
          const s = Number(n.dataset.start);
          const e = Number(n.dataset.end);
          n.classList.toggle('in-range', hasRange && e >= a && s <= b);
          n.classList.toggle('is-start', hasRange && s <= a && e >= a);
          n.classList.toggle('is-end', hasRange && s <= b && e >= b);
        });
      } else {
        bodyEl.querySelectorAll('.srv-chunk').forEach((n) => {
          const i = Number(n.dataset.idx);
          n.classList.toggle('in-range', hasRange && i >= a && i <= b);
          n.classList.toggle('is-edge', hasRange && (i === a || i === b));
        });
      }

      const txt = getSelectedText();
      if (txt) {
        const unitLabel = state.selectMode === 'sentence' ? '句' : '段';
        countText.textContent = state.selectMode === 'word' ? `已选 ${txt.length} 字` : `已选 ${b - a + 1} ${unitLabel} · ${txt.length} 字`;
        hintText.textContent = state.pickStep === 1 ? '已选起点：再点另一处确定终点，或直接点击生成' : '范围已就绪，点击下方开始生成语音';
        goBtn.disabled = false;
        goBtn.textContent = `生成并播放选中范围（${txt.length} 字）`;
      } else {
        countText.textContent = '未选中';
        hintText.textContent = '点一下选起点，再点一下选终点（滑屏不误触）';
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
      state.startIdx = -1;
      state.endIdx = -1;
      state.pickStep = 0;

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
        if (state.pickStep === 0) { state.startIdx = s; state.endIdx = en; state.pickStep = 1; }
        else { if (en < state.startIdx) state.startIdx = s; else state.endIdx = en; state.pickStep = 0; }
      } else {
        const idx = Number(target.dataset.idx);
        if (!Number.isFinite(idx)) return;
        if (state.pickStep === 0) { state.startIdx = idx; state.endIdx = idx; state.pickStep = 1; }
        else { state.endIdx = idx; state.pickStep = 0; }
      }
      updateSelectionVisuals();
    });

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('.srv-close-btn')) { overlay.remove(); return; }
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
        if (act === 'all') { state.startIdx = 0; state.endIdx = maxLen - 1; state.pickStep = 0; }
        else if (act === 'clear') { state.startIdx = -1; state.endIdx = -1; state.pickStep = 0; }
        else if (act === 'last3') {
          state.startIdx = state.selectMode === 'word' ? Math.max(0, maxLen - 180) : Math.max(0, maxLen - 3);
          state.endIdx = maxLen - 1;
          state.pickStep = 0;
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
        if (state.startIdx < 0) { state.startIdx = 0; state.endIdx = Math.min(maxIdx, 40); }
        let a = Math.min(state.startIdx, state.endIdx);
        let b = Math.max(state.startIdx, state.endIdx);
        if (which === 'start') a = Math.max(0, Math.min(b, a + delta));
        if (which === 'end') b = Math.max(a, Math.min(maxIdx, b + delta));
        state.startIdx = a; state.endIdx = b; state.pickStep = 0;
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
      const mesIdAttr = Number(mesEl.getAttribute('mesid'));
      overlay.remove();
      await startRangeVoiceSession(selected, {
        trackMode: state.trackMode,
        dialogueVoice: state.dialogueVoice,
        narrationVoice: state.narrationVoice,
        chatId: getCurrentChatId(),
        mesId: Number.isFinite(mesIdAttr) ? mesIdAttr : -1,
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
        <b>选段双语语音 (Range Voice)</b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content">
        <div class="srv-ext-box">
          <label class="srv-check-row">
            <input type="checkbox" id="srv-ext-enabled" ${cfg.enabled ? 'checked' : ''}> 启用消息栏选段配音按钮
          </label>
          <div class="srv-cache-stats-label" style="font-size:12px;color:#93c5fd;">正在统计音频缓存...</div>
          <div class="srv-row-btns">
            <button type="button" class="menu_button" id="srv-ext-open-cfg">打开完整设置中心（TTS / 副 LLM / 音色 / 清理）</button>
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
      await cacheClear();
      notify('success', `已清空全部 ${items.length} 条音频缓存（释放 ${formatBytes(bytes)}）`);
    });
  }

  // ===== 启动初始化 =====
  function bootstrap() {
    getSettings();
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
      for (const ev of [et.MESSAGE_DELETED, et.MESSAGE_UPDATED, et.MESSAGE_EDITED, et.MESSAGE_SWIPED, et.CHAT_CHANGED]) {
        if (ev) ctx.eventSource.on(ev, () => scheduleAutoCleanup());
      }
    }
    setTimeout(() => { mountSettingsPanel(); refreshAllCacheStatsUI(); }, 1500);
    console.log('[st-range-voice] loaded v2.0.0');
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

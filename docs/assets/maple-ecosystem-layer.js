/*!
 * Maple Ecosystem Layer (v1.1) — 全子站 / 插件面板共用的生态层脚本
 *
 * 1. 右下角无感偶发轻提示（赞助商 / 作品矩阵 / 求 Star，两级轮盘抽选，低概率 0.18/0.10 + 延迟 +
 *    30 分钟冷却 + 每日 2 次上限 + 去重；插件面板不弹轻提示）
 * 2. 社区引导弹框（公众号 + 微信群双二维码 + 底部推荐位，浏览 30s 或滚动 400px 且停留 ≥8s 触发；
 *    站点 7 天 / 项目本体 15 天长周期冷却，关闭即生效完整冷却，跨子站共享冷却；
 *    announcementVersion 变更仅用于高亮「更新摘要」，不再突破冷却；点弹框外空白 / ESC / × 均可关闭；
 *    插件面板保留弹框但不弹轻提示）
 * 3. 子站「主站推荐 / Master Hub」菜单补齐 AI导航 / Prompt提示词库 / GitHub排行榜，并为菜单项补一行小字描述
 * 4. 子站底部生态互流入口（游戏盒子 → 工作流生态 + 求 Star；作品站 → 工作流生态 / 提示词库 / 作品矩阵）
 * 5. 外链安全护栏（方案 B）：同步启发式判定（危险协议 / userinfo 伪装 / 内网地址直接拦截），
 *    其余外链零网络延迟直接放行；确认后经主站 /go?u= 中间页跳转
 *
 * 与主站 src/lib/ecosystem-config.ts 保持同一套参数语义与同一套两级轮盘算法；
 * 跨子站共享 cookie 域 .hongmaple.top。
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__MAPLE_ECO_LAYER__) return;
  window.__MAPLE_ECO_LAYER__ = true;

  var SCRIPT_BASE = (function () {
    try {
      var cur = document.currentScript;
      if (cur && cur.src) return cur.src.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
    } catch (_) {}
    return '';
  })();
  var SCRIPT_SITE = (function () {
    try {
      var cur = document.currentScript;
      return (cur && cur.getAttribute && cur.getAttribute('data-site')) || '';
    } catch (_) { return ''; }
  })();

  var MASTER_ORIGIN = (function () {
    try {
      if (window.MapleDataClient && typeof window.MapleDataClient.getActiveMasterOrigin === 'function') {
        return String(window.MapleDataClient.getActiveMasterOrigin()).replace(/\/+$/, '');
      }
      if (window.MapleDataClient && window.MapleDataClient.MASTER_ORIGIN) {
        return String(window.MapleDataClient.MASTER_ORIGIN).replace(/\/+$/, '');
      }
    } catch (_) {}
    return 'https://scale-os.hongmaple.top';
  })();

  var CFG = {
    modal: {
      dwellMs: 30000,
      scrollThresholdPx: 400,
      minDwellForScrollMs: 8000,
      siteCooldownDays: 7,
      productCooldownDays: 15,
      cookieDomain: '.hongmaple.top',
      announcementVersion: '2027.01.01',
      announcementTitle: '推荐系统与体验优化更新',
      announcementSummary: '全站推荐位改为「赞助伙伴 → 作品矩阵 → 求 Star」均衡展示；弹框改为低频触达，所有关闭操作均生效完整冷却期，点击弹框外部空白处即可关闭。',
      announcementUrl: MASTER_ORIGIN + '/works',
    },
    toast: {
      probabilityDesktop: 0.18,
      probabilityNarrow: 0.1,
      narrowMaxWidth: 900,
      delayMinMs: 8000,
      delayMaxMs: 16000,
      autoCloseMs: 3500,
      cooldownMs: 30 * 60 * 1000,
      dailyMax: 2,
      manualCloseSilenceMs: 24 * 60 * 60 * 1000,
      recentHistorySize: 6,
      cookieDomain: '.hongmaple.top',
    },
    quota: { sponsor: 0.45, work: 0.35, star: 0.2 },
    saturation: { sponsor: 2, work: 3, star: 2 },
    tierFactor: { platinum: 1.6, gold: 1.1, partner: 0.9 },
    exposureWindow: 8,
    linkGuard: {
      goPath: '/go?u=',
    },
  };
  CFG.weights = CFG.quota;

  var KEYS = {
    modalCooldownLocal: 'scaleos_eco_modal_cooldown_until_v1',
    modalCooldownCookie: 'scaleos_eco_modal_cd',
    modalAnnouncementSeen: 'scaleos_eco_modal_announcement_seen_v1',
    modalShownSession: 'scaleos_eco_modal_shown_session_v1',
    toastLastLocal: 'scaleos_eco_toast_last_shown_at_v1',
    toastLastCookie: 'scaleos_eco_toast_last',
    toastDayLocal: 'scaleos_eco_toast_day_count_v1',
    toastDayCookie: 'scaleos_eco_toast_day',
    toastRecentLocal: 'scaleos_eco_toast_recent_ids_v1',
    toastRecentCookie: 'scaleos_eco_toast_recent',
    toastSilenceLocal: 'scaleos_eco_toast_silence_until_v1',
    toastSilenceCookie: 'scaleos_eco_toast_silence',
    toastShownSession: 'scaleos_eco_toast_shown_session_v1',
    exposureLogLocal: 'scaleos_eco_recent_shows_v1',
  };

  var NAV_ITEMS = [
    { id: 'ai-news', label: 'AI 资讯', labelEn: 'AI News', desc: '精选快讯·热点Top10·重置监控·Token羊毛', descEn: 'AI daily brief · Codex reset monitor · free token perks', path: '/ai-news' },
    { id: 'blog', label: '博客', labelEn: 'Blog', desc: '鸿枫原创工程文章与技术复盘', descEn: 'Engineering field notes & original articles', path: '/blog' },
    { id: 'software', label: '软件推荐', labelEn: 'Software', desc: '精选 AI 效率工具与开源软件清单', descEn: 'Curated AI productivity tools & software picks', path: '/software' },
    { id: 'ai-tools', label: 'AI导航', labelEn: 'AI Tools', desc: '精选AI工具导航', descEn: 'Curated AI tools directory', path: '/ai-tools' },
    { id: 'prompts', label: 'Prompt提示词库', labelEn: 'Prompt Library', desc: '编程·去AI 味·学习·生图·视频高标准模板...', descEn: 'High-standard prompt templates for coding, writing, image & video', path: '/prompts' },
    { id: 'github-rank', label: 'GitHub排行榜', labelEn: 'GitHub Rank', desc: '日/周/月飙升榜与 AI新星开源项目推荐', descEn: 'Daily / weekly / monthly trending & AI rising-star repos', path: '/github-rank' },
  ];

  /* ---------------------------------------------------------------- utils */

  function isEn() {
    try {
      return (document.documentElement.getAttribute('lang') || '').toLowerCase().indexOf('en') === 0;
    } catch (_) {
      return false;
    }
  }

  function safeGet(storage, key) {
    try {
      return (storage === 'session' ? window.sessionStorage : window.localStorage).getItem(key);
    } catch (_) {
      return null;
    }
  }

  function safeSet(storage, key, value) {
    try {
      (storage === 'session' ? window.sessionStorage : window.localStorage).setItem(key, value);
    } catch (_) {}
  }

  function readCookie(name) {
    try {
      var m = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/[.$?*|{}()\[\]\\\/+^]/g, '\\$&') + '=([^;]*)'));
      return m ? decodeURIComponent(m[1]) : null;
    } catch (_) {
      return null;
    }
  }

  function cookieDomainAttr(domain) {
    try {
      var host = location.hostname || '';
      if (domain && (host === 'hongmaple.top' || /\.hongmaple\.top$/i.test(host))) return '; Domain=' + domain;
    } catch (_) {}
    return '';
  }

  function writeCookie(name, value, maxAgeSeconds, domain) {
    try {
      document.cookie = name + '=' + encodeURIComponent(String(value)) + '; Max-Age=' + maxAgeSeconds + '; Path=/; SameSite=Lax' + cookieDomainAttr(domain);
    } catch (_) {}
  }

  function readSharedNumber(localKey, cookieKey) {
    var vals = [];
    var c = readCookie(cookieKey);
    var l = safeGet('local', localKey);
    if (c != null && c !== '' && isFinite(Number(c))) vals.push(Number(c));
    if (l != null && l !== '' && isFinite(Number(l))) vals.push(Number(l));
    return vals.length ? Math.max.apply(null, vals) : 0;
  }

  function writeSharedNumber(localKey, cookieKey, value, maxAgeSeconds, domain) {
    safeSet('local', localKey, String(value));
    writeCookie(cookieKey, String(value), maxAgeSeconds, domain);
  }

  function shanghaiDateKey(at) {
    var d = at instanceof Date ? at : (at != null ? new Date(at) : new Date());
    if (isNaN(d.getTime())) d = new Date();
    try {
      var parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(d);
      var y = '', m = '', day = '';
      for (var i = 0; i < parts.length; i++) {
        if (parts[i].type === 'year') y = parts[i].value;
        else if (parts[i].type === 'month') m = parts[i].value;
        else if (parts[i].type === 'day') day = parts[i].value;
      }
      if (y && m && day) return y + '-' + m + '-' + day;
    } catch (_) {}
    var utc8 = new Date(d.getTime() + 8 * 3600 * 1000);
    var mo = utc8.getUTCMonth() + 1;
    var da = utc8.getUTCDate();
    return utc8.getUTCFullYear() + '-' + (mo < 10 ? '0' : '') + mo + '-' + (da < 10 ? '0' : '') + da;
  }

  function todayKey() {
    return shanghaiDateKey();
  }

  /* -------------------------------------- cross-site skin & host color mode */

  var DEFAULT_SKIN_BOOT = {
    site: 'Asia/Shanghai',
    solar: [
      { id: 'memorial', p: 100, i: 'solemn', on: ['12-13', '12-13'] },
      { id: 'newyear', p: 70, i: 'subtle', pre: '12-31', on: ['01-01', '01-03'] },
      { id: 'labor-day', p: 60, i: 'subtle', pre: '04-30', on: ['05-01', '05-05'] },
      { id: 'national-day', p: 50, i: 'subtle', pre: '09-30', on: ['10-01', '10-07'] },
    ],
    lunar: [
      { id: 'spring-festival', p: 90, i: 'subtle', pre: '2026-02-16', from: '2026-02-17', to: '2026-03-03' },
      { id: 'dragon-boat', p: 75, i: 'subtle', pre: '2026-06-18', from: '2026-06-19', to: '2026-06-19' },
      { id: 'mid-autumn', p: 80, i: 'subtle', pre: '2026-09-24', from: '2026-09-25', to: '2026-09-25' },
      { id: 'spring-festival', p: 90, i: 'subtle', pre: '2027-02-05', from: '2027-02-06', to: '2027-02-20' },
      { id: 'dragon-boat', p: 75, i: 'subtle', pre: '2027-06-08', from: '2027-06-09', to: '2027-06-09' },
      { id: 'mid-autumn', p: 80, i: 'subtle', pre: '2027-09-14', from: '2027-09-15', to: '2027-09-15' },
      { id: 'spring-festival', p: 90, i: 'subtle', pre: '2028-01-25', from: '2028-01-26', to: '2028-02-09' },
      { id: 'dragon-boat', p: 75, i: 'subtle', pre: '2028-05-27', from: '2028-05-28', to: '2028-05-28' },
      { id: 'mid-autumn', p: 80, i: 'subtle', pre: '2028-10-02', from: '2028-10-03', to: '2028-10-03' },
      { id: 'spring-festival', p: 90, i: 'subtle', pre: '2029-02-12', from: '2029-02-13', to: '2029-02-27' },
      { id: 'dragon-boat', p: 75, i: 'subtle', pre: '2029-06-15', from: '2029-06-16', to: '2029-06-16' },
      { id: 'mid-autumn', p: 80, i: 'subtle', pre: '2029-09-21', from: '2029-09-22', to: '2029-09-22' },
      { id: 'spring-festival', p: 90, i: 'subtle', pre: '2030-02-02', from: '2030-02-03', to: '2030-02-17' },
      { id: 'dragon-boat', p: 75, i: 'subtle', pre: '2030-06-04', from: '2030-06-05', to: '2030-06-05' },
      { id: 'mid-autumn', p: 80, i: 'subtle', pre: '2030-09-11', from: '2030-09-12', to: '2030-09-12' },
    ],
  };

  var KNOWN_SKIN_IDS = {
    default: 1, newyear: 1, 'spring-festival': 1, 'labor-day': 1,
    'dragon-boat': 1, 'mid-autumn': 1, 'national-day': 1, memorial: 1,
  };

  var skinState = {
    skin: 'default',
    intensity: 'subtle',
    phase: 'none',
    dateKey: '',
    hostOwned: false,
    killSwitch: { autoDisabled: false, disabledSkins: [] },
  };
  var hostThemeObserverInstalled = false;

  function fnv1aHex(input) {
    var hash = 0x811c9dc5;
    for (var i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    var hex = hash.toString(16);
    while (hex.length < 8) hex = '0' + hex;
    return hex;
  }

  function verifyKillSwitch(payload) {
    if (!payload || typeof payload !== 'object') return null;
    if (payload.version !== 1) return null;
    if (typeof payload.autoDisabled !== 'boolean') return null;
    if (typeof payload.updatedAt !== 'string' || !isFinite(Date.parse(payload.updatedAt))) return null;
    if (!Array.isArray(payload.disabledSkins)) return null;
    if (typeof payload.checksum !== 'string' || !/^[0-9a-f]{8}$/.test(payload.checksum)) return null;
    var disabled = [];
    for (var i = 0; i < payload.disabledSkins.length; i++) {
      var sid = payload.disabledSkins[i];
      if (typeof sid !== 'string' || !KNOWN_SKIN_IDS[sid] || sid === 'default') return null;
      disabled.push(sid);
    }
    var canonical = 'v1|' + payload.updatedAt + '|' + (payload.autoDisabled ? '1' : '0') + '|' + disabled.slice().sort().join(',');
    if (fnv1aHex(canonical) !== payload.checksum) return null;
    return { autoDisabled: payload.autoDisabled, disabledSkins: disabled };
  }

  function getActiveSkinBootTable() {
    try {
      var fb = window.__MAPLE_PORTAL_FALLBACK__;
      if (fb && fb.themeSkins && fb.themeSkins.bootTable && Array.isArray(fb.themeSkins.bootTable.solar)) {
        return fb.themeSkins.bootTable;
      }
    } catch (_) {}
    return DEFAULT_SKIN_BOOT;
  }

  function readSkinOverride() {
    try {
      var attr = document.documentElement.getAttribute('data-mpe-skin-override');
      if (attr && KNOWN_SKIN_IDS[attr]) return attr;
    } catch (_) {}
    try {
      var m = (location.search || '').match(/[?&](?:preview_skin|mpe_skin)=([a-z0-9-]+)/i);
      if (m && KNOWN_SKIN_IDS[m[1]]) return m[1];
    } catch (_) {}
    return null;
  }

  function resolveFederationSkin(atMs, ks) {
    var dateKey = shanghaiDateKey(atMs);
    var md = dateKey.slice(5);
    var kill = ks || skinState.killSwitch || { autoDisabled: false, disabledSkins: [] };

    // 若宿主站点本身已原生管理 data-skin（例如主站 scale-os），直接镜像宿主状态而不覆盖
    try {
      var hostSkin = document.documentElement.getAttribute('data-skin');
      if (hostSkin && KNOWN_SKIN_IDS[hostSkin]) {
        var hostInt = document.documentElement.getAttribute('data-intensity') || (hostSkin === 'memorial' ? 'solemn' : 'subtle');
        var hostPhase = document.documentElement.getAttribute('data-skin-phase') || 'active';
        return { skin: hostSkin, intensity: hostInt, phase: hostPhase, dateKey: dateKey, hostOwned: true };
      }
    } catch (_) {}

    var override = readSkinOverride();
    if (override) {
      return {
        skin: override,
        intensity: override === 'memorial' ? 'solemn' : 'subtle',
        phase: 'manual',
        dateKey: dateKey,
        hostOwned: false,
      };
    }

    if (kill.autoDisabled) {
      return { skin: 'default', intensity: 'subtle', phase: 'none', dateKey: dateKey, hostOwned: false };
    }

    var disabledMap = {};
    if (Array.isArray(kill.disabledSkins)) {
      for (var d = 0; d < kill.disabledSkins.length; d++) disabledMap[kill.disabledSkins[d]] = 1;
    }

    var table = getActiveSkinBootTable();
    var best = null;
    function consider(id, prio, intensity, phase) {
      if (disabledMap[id]) return;
      if (!best || prio > best.p || (prio === best.p && phase === 'active' && best.phase !== 'active')) {
        best = { id: id, p: prio, intensity: intensity, phase: phase };
      }
    }

    var solar = table.solar || [];
    for (var s = 0; s < solar.length; s++) {
      var sr = solar[s];
      if (sr.on && md >= sr.on[0] && md <= sr.on[1]) consider(sr.id, sr.p, sr.i, 'active');
      else if (sr.pre && md === sr.pre) consider(sr.id, sr.p, sr.i, 'preheat');
    }

    var lunar = table.lunar || [];
    for (var l = 0; l < lunar.length; l++) {
      var lr = lunar[l];
      if (dateKey >= lr.from && dateKey <= lr.to) consider(lr.id, lr.p, lr.i, 'active');
      else if (lr.pre && dateKey === lr.pre) consider(lr.id, lr.p, lr.i, 'preheat');
    }

    if (!best) {
      return { skin: 'default', intensity: 'subtle', phase: 'none', dateKey: dateKey, hostOwned: false };
    }
    return {
      skin: best.id,
      intensity: best.id === 'memorial' ? 'solemn' : 'subtle',
      phase: best.phase,
      dateKey: dateKey,
      hostOwned: false,
    };
  }

  function isMemorialActive() {
    if (skinState.skin === 'memorial') return true;
    try {
      var root = document.documentElement;
      if (root.getAttribute('data-skin') === 'memorial' || root.getAttribute('data-mpe-skin') === 'memorial') return true;
    } catch (_) {}
    return false;
  }

  function detectHostDarkMode() {
    try {
      var root = document.documentElement;
      var body = document.body;
      var themeAttrs = [
        root.getAttribute('data-theme'),
        root.getAttribute('data-color-mode'),
        root.getAttribute('data-bs-theme'),
        body && body.getAttribute('data-theme'),
        body && body.getAttribute('data-color-mode'),
      ];
      for (var i = 0; i < themeAttrs.length; i++) {
        var v = (themeAttrs[i] || '').toLowerCase();
        if (v === 'dark') return true;
        if (v === 'light') return false;
      }
      if (root.classList.contains('dark') || (body && body.classList.contains('dark'))) return true;
      if (root.classList.contains('light') || (body && body.classList.contains('light'))) return false;
      var cs = (root.style && root.style.colorScheme || '').toLowerCase();
      if (cs === 'dark') return true;
      if (cs === 'light') return false;
    } catch (_) {}
    try {
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return true;
    } catch (_) {}
    return false;
  }

  function syncHostColorMode() {
    try {
      var mode = detectHostDarkMode() ? 'dark' : 'light';
      var root = document.documentElement;
      if (root.getAttribute('data-mpe-mode') !== mode) {
        root.setAttribute('data-mpe-mode', mode);
      }
    } catch (_) {}
  }

  var SITE_SKIN_TIER = {
    'model-atlas': 'tier1',
    skills: 'tier1',
    'dsh-plugin-pack': 'tier1',
    'magpie-plugin-pack': 'tier1',
    'scale-engine': 'tier1',
    'maple-os': 'tier1',
    memloom: 'tier2',
    'holiday-engine': 'tier2',
    'ai-game-box': 'tier2',
    'game-box': 'tier2',
    maplesky: 'tier3',
    'beacon-of-ash': 'tier3',
    chessverse: 'tier3',
    'maple-strike': 'tier3',
  };

  function resolveSkinTier() {
    try {
      var attr = (document.documentElement.getAttribute('data-mpe-skin-tier') || '').toLowerCase();
      if (attr === 'tier1' || attr === 'tier2' || attr === 'tier3') return attr;
    } catch (_) {}
    var sid = String(detectSiteId() || 'general').toLowerCase();
    return SITE_SKIN_TIER[sid] || 'tier2';
  }

  function removeElById(id) {
    var existing = document.getElementById(id);
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
  }

  function syncSkinMounts() {
    var tier = resolveSkinTier();
    try {
      var root = document.documentElement;
      if (!skinState.hostOwned) {
        root.setAttribute('data-mpe-skin', skinState.skin);
        root.setAttribute('data-mpe-intensity', skinState.intensity);
        root.setAttribute('data-mpe-skin-tier', tier);
      } else {
        root.removeAttribute('data-mpe-skin');
        root.removeAttribute('data-mpe-intensity');
      }
    } catch (_) {}

    if (skinState.hostOwned) {
      removeElById('mpe-skin-ribbon');
      removeElById('mpe-skin-aura');
      removeElById('mpe-memorial-bar');
      return;
    }

    if (isMemorialActive()) {
      removeElById('mpe-skin-ribbon');
      removeElById('mpe-skin-aura');
      clearToast(false);
      // 移除已挂载的推广/定制卡片与枫虎吉祥物（公祭日绝不出现吉祥物）
      var cards = document.querySelectorAll('.mpe-service-card,.mpe-fenghu-slot');
      for (var c = 0; c < cards.length; c++) {
        if (cards[c].parentNode) cards[c].parentNode.removeChild(cards[c]);
      }
      if (!document.getElementById('mpe-memorial-bar') && document.body) {
        var bar = el('div', {
          id: 'mpe-memorial-bar',
          class: 'mpe-memorial-bar',
          role: 'note',
          'aria-label': '国家公祭日 · 12·13 铭记历史 珍爱和平',
        }, [
          el('span', { class: 'mpe-memorial-zh', text: '铭记历史 · 珍爱和平' }),
          el('span', { class: 'mpe-memorial-sep', 'aria-hidden': 'true', text: '·' }),
          el('span', { class: 'mpe-memorial-en', text: 'National Memorial Day (12·13)' }),
        ]);
        document.body.insertBefore(bar, document.body.firstChild);
      }
      return;
    }

    removeElById('mpe-memorial-bar');
    var noRibbon = false;
    try { noRibbon = document.documentElement.hasAttribute('data-mpe-no-ribbon'); } catch (_) {}
    // Tier 3 (3D/沉浸游戏站) 不在画布顶部叠加丝带与光场，100% 保护原作视觉灵魂；仅悬浮坞与弹窗同步节庆色
    var allowRibbon = tier !== 'tier3' && !noRibbon && !isPanelSurface();
    var allowAura = tier === 'tier1' && !noRibbon && !isPanelSurface();

    if (skinState.skin !== 'default' && allowRibbon && document.body) {
      if (!document.getElementById('mpe-skin-ribbon')) {
        var ribbon = el('div', {
          id: 'mpe-skin-ribbon',
          class: 'mpe-skin-ribbon',
          'aria-hidden': 'true',
          'data-mpe-skin': skinState.skin,
        });
        document.body.appendChild(ribbon);
      }
    } else {
      removeElById('mpe-skin-ribbon');
    }

    if (skinState.skin !== 'default' && allowAura && document.body) {
      if (!document.getElementById('mpe-skin-aura')) {
        var aura = el('div', {
          id: 'mpe-skin-aura',
          class: 'mpe-skin-aura',
          'aria-hidden': 'true',
          'data-mpe-skin': skinState.skin,
        });
        document.body.appendChild(aura);
      }
    } else {
      removeElById('mpe-skin-aura');
    }
  }

  function applyFederationSkin(atMs) {
    var resolved = resolveFederationSkin(atMs, skinState.killSwitch);
    skinState.skin = resolved.skin;
    skinState.intensity = resolved.intensity;
    skinState.phase = resolved.phase;
    skinState.dateKey = resolved.dateKey;
    skinState.hostOwned = resolved.hostOwned;
    syncHostColorMode();
    syncSkinMounts();
    return resolved;
  }

  function watchHostThemeAndSkin() {
    if (hostThemeObserverInstalled) return;
    hostThemeObserverInstalled = true;
    try {
      if (typeof MutationObserver !== 'undefined') {
        var obs = new MutationObserver(function (records) {
          var modeChanged = false;
          var skinChanged = false;
          for (var i = 0; i < records.length; i++) {
            var attr = records[i].attributeName;
            if (attr === 'data-skin' || attr === 'data-intensity' || attr === 'data-mpe-skin-override') skinChanged = true;
            else if (attr === 'class' || attr === 'data-theme' || attr === 'data-color-mode' || attr === 'data-bs-theme') modeChanged = true;
          }
          if (modeChanged) syncHostColorMode();
          if (skinChanged) applyFederationSkin();
        });
        obs.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['class', 'data-theme', 'data-color-mode', 'data-bs-theme', 'data-skin', 'data-intensity', 'data-mpe-skin-override'],
        });
        if (document.body) {
          obs.observe(document.body, {
            attributes: true,
            attributeFilter: ['class', 'data-theme', 'data-color-mode'],
          });
        }
      }
    } catch (_) {}
    try {
      if (window.matchMedia) {
        var mq = window.matchMedia('(prefers-color-scheme: dark)');
        if (mq.addEventListener) mq.addEventListener('change', syncHostColorMode);
        else if (mq.addListener) mq.addListener(syncHostColorMode);
      }
    } catch (_) {}
  }

  function fetchRemoteKillSwitch() {
    if (skinState.hostOwned) return;
    if (typeof fetch !== 'function') return;
    try {
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (_) {} }, 2500) : null;
      fetch(MASTER_ORIGIN + '/api/theme/skin-config', {
        mode: 'cors',
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined,
      }).then(function (r) {
        return r && r.ok ? r.json() : null;
      }).then(function (payload) {
        if (timer) clearTimeout(timer);
        var verified = verifyKillSwitch(payload);
        if (verified) {
          skinState.killSwitch = verified;
          applyFederationSkin();
        }
      }).catch(function () {
        if (timer) clearTimeout(timer);
      });
    } catch (_) {}
  }

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function safeUrl(u) {
    if (!u || typeof u !== 'string') return '';
    if (/^https?:\/\//i.test(u) || u.charAt(0) === '/' || u.charAt(0) === '#') return u;
    return '';
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'style') node.setAttribute('style', v);
        else if (k.indexOf('on') === 0 && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (v === true) node.setAttribute(k, '');
        else node.setAttribute(k, String(v));
      });
    }
    if (children) {
      (Array.isArray(children) ? children : [children]).forEach(function (c) {
        if (c == null || c === false) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
    }
    return node;
  }

  function injectCss() {
    if (document.getElementById('mpe-style')) return;
    var css = ''
      /* ── Semantic tokens (--mpe-*): light default ── */
      + ':root{'
      + '--mpe-bg:#ffffff;--mpe-bg-soft:#faf7f1;--mpe-bg-elevated:#f6f1e8;--mpe-fg:#292d2f;--mpe-fg-muted:#8a7c6a;--mpe-fg-subtle:#8a8d8f;'
      + '--mpe-border:#e6dfd4;--mpe-border-strong:rgba(120,105,85,.28);--mpe-hover-bg:rgba(120,110,95,.14);'
      + '--mpe-shadow:0 10px 32px rgba(30,25,18,.16);--mpe-modal-shadow:0 24px 60px rgba(20,16,10,.28);--mpe-mask:rgba(18,16,13,.5);'
      + '--mpe-brand:var(--hm-accent-text,#c24900);--mpe-brand-hover:var(--hm-brand-hover,#d95700);--mpe-brand-fg:#ffffff;'
      + '--mpe-brand-soft:rgba(245,101,0,.07);--mpe-brand-border:rgba(245,101,0,.32);--mpe-brand-ring:rgba(194,73,0,.22);'
      + '--mpe-forest:var(--hm-accent-forest,#1f4d36);--mpe-forest-hover:var(--hm-accent-forest-hover,#173b29);--mpe-forest-fg:#ffffff;--mpe-forest-soft:rgba(31,77,54,.12);'
      + '--mpe-warn-bg:rgba(245,170,30,.12);--mpe-warn-border:rgba(217,152,19,.45);--mpe-warn-fg:#8a5a00;'
      + '--mpe-danger-bg:rgba(220,38,38,.12);--mpe-danger-fg:#b91c1c;--mpe-info-bg:rgba(2,132,199,.12);--mpe-info-fg:#0369a1;'
      + '--mpe-cross-bg:rgba(127,110,85,.05);--mpe-cross-border:rgba(120,105,85,.2);--mpe-cross-fg:#3a352e;'
      + '--mpe-ribbon-a:var(--hm-ribbon-a,#f56500);--mpe-ribbon-b:var(--hm-ribbon-b,#9fd8c4);--mpe-ribbon-c:var(--hm-ribbon-c,#d63b2f);'
      + '}'
      /* ── Dark mode tokens: driven by host sync (data-mpe-mode="dark") + OS fallback ── */
      + 'html[data-mpe-mode="dark"]{'
      + '--mpe-bg:#181715;--mpe-bg-soft:#201f1c;--mpe-bg-elevated:#1c1b19;--mpe-fg:#f2efe9;--mpe-fg-muted:#b7ad9d;--mpe-fg-subtle:#9e988e;'
      + '--mpe-border:rgba(255,255,255,.12);--mpe-border-strong:rgba(255,255,255,.2);--mpe-hover-bg:rgba(255,255,255,.1);'
      + '--mpe-shadow:0 10px 32px rgba(0,0,0,.45);--mpe-modal-shadow:0 24px 60px rgba(0,0,0,.6);--mpe-mask:rgba(10,8,6,.62);'
      + '--mpe-brand:var(--hm-accent-text,#ff8a3d);--mpe-brand-hover:#ff9a52;--mpe-brand-fg:#1a1208;'
      + '--mpe-brand-soft:rgba(255,138,61,.1);--mpe-brand-border:rgba(255,138,61,.34);--mpe-brand-ring:rgba(255,138,61,.24);'
      + '--mpe-forest:var(--hm-accent-mint,#9fd8c4);--mpe-forest-hover:#7ec5ac;--mpe-forest-fg:#0f1c15;--mpe-forest-soft:rgba(159,216,196,.15);'
      + '--mpe-warn-bg:rgba(245,170,30,.14);--mpe-warn-border:rgba(245,170,30,.38);--mpe-warn-fg:#ffd18a;'
      + '--mpe-danger-bg:rgba(220,38,38,.18);--mpe-danger-fg:#fca5a5;--mpe-info-bg:rgba(56,189,248,.16);--mpe-info-fg:#cbd5e1;'
      + '--mpe-cross-bg:rgba(255,255,255,.04);--mpe-cross-border:rgba(255,255,255,.1);--mpe-cross-fg:#ece7df;'
      + '}'
      + '@media (prefers-color-scheme:dark){:root:not([data-mpe-mode="light"]){'
      + '--mpe-bg:#181715;--mpe-bg-soft:#201f1c;--mpe-bg-elevated:#1c1b19;--mpe-fg:#f2efe9;--mpe-fg-muted:#b7ad9d;--mpe-fg-subtle:#9e988e;'
      + '--mpe-border:rgba(255,255,255,.12);--mpe-border-strong:rgba(255,255,255,.2);--mpe-hover-bg:rgba(255,255,255,.1);'
      + '--mpe-shadow:0 10px 32px rgba(0,0,0,.45);--mpe-modal-shadow:0 24px 60px rgba(0,0,0,.6);--mpe-mask:rgba(10,8,6,.62);'
      + '--mpe-brand:var(--hm-accent-text,#ff8a3d);--mpe-brand-hover:#ff9a52;--mpe-brand-fg:#1a1208;'
      + '--mpe-brand-soft:rgba(255,138,61,.1);--mpe-brand-border:rgba(255,138,61,.34);--mpe-brand-ring:rgba(255,138,61,.24);'
      + '--mpe-forest:var(--hm-accent-mint,#9fd8c4);--mpe-forest-hover:#7ec5ac;--mpe-forest-fg:#0f1c15;--mpe-forest-soft:rgba(159,216,196,.15);'
      + '--mpe-warn-bg:rgba(245,170,30,.14);--mpe-warn-border:rgba(245,170,30,.38);--mpe-warn-fg:#ffd18a;'
      + '--mpe-danger-bg:rgba(220,38,38,.18);--mpe-danger-fg:#fca5a5;--mpe-info-bg:rgba(56,189,248,.16);--mpe-info-fg:#cbd5e1;'
      + '--mpe-cross-bg:rgba(255,255,255,.04);--mpe-cross-border:rgba(255,255,255,.1);--mpe-cross-fg:#ece7df;'
      + '}}'
      /* ── Per-skin festival brand + ribbon tokens (v2.0 Stage C: full --mpe-brand sync across all 13 subsites) ── */
      + 'html[data-mpe-skin="newyear"]{'
      + '--mpe-brand:#c9372c;--mpe-brand-hover:#ad2b22;--mpe-brand-fg:#ffffff;--mpe-brand-soft:rgba(201,55,44,.08);--mpe-brand-border:rgba(201,55,44,.34);--mpe-brand-ring:rgba(201,55,44,.22);'
      + '--mpe-forest:#9e6b12;--mpe-forest-hover:#7f540b;--mpe-forest-fg:#ffffff;--mpe-forest-soft:rgba(217,155,38,.14);'
      + '--mpe-ribbon-a:#c9372c;--mpe-ribbon-b:#d99b26;--mpe-ribbon-c:#f2c464}'
      + 'html[data-mpe-skin="newyear"][data-mpe-mode="dark"]{'
      + '--mpe-brand:#f2776b;--mpe-brand-hover:#ff9187;--mpe-brand-fg:#1a0d0c;--mpe-brand-soft:rgba(242,119,107,.12);--mpe-brand-border:rgba(242,119,107,.36);'
      + '--mpe-forest:#f0be59;--mpe-forest-hover:#ffd173;--mpe-forest-fg:#1a1208}'
      + 'html[data-mpe-skin="spring-festival"]{'
      + '--mpe-brand:#c62828;--mpe-brand-hover:#a91f1f;--mpe-brand-fg:#ffffff;--mpe-brand-soft:rgba(198,40,40,.08);--mpe-brand-border:rgba(198,40,40,.34);--mpe-brand-ring:rgba(198,40,40,.22);'
      + '--mpe-forest:#8c1d18;--mpe-forest-hover:#6e1511;--mpe-forest-fg:#ffffff;--mpe-forest-soft:rgba(198,40,40,.12);'
      + '--mpe-ribbon-a:#c62828;--mpe-ribbon-b:#e8b44a;--mpe-ribbon-c:#d9480f}'
      + 'html[data-mpe-skin="spring-festival"][data-mpe-mode="dark"]{'
      + '--mpe-brand:#f06a5e;--mpe-brand-hover:#ff857a;--mpe-brand-fg:#1a0d0c;--mpe-brand-soft:rgba(240,106,94,.12);--mpe-brand-border:rgba(240,106,94,.36);'
      + '--mpe-forest:#f4c86a;--mpe-forest-hover:#ffd985;--mpe-forest-fg:#1a1208}'
      + 'html[data-mpe-skin="labor-day"]{'
      + '--mpe-brand:#1e6b47;--mpe-brand-hover:#175438;--mpe-brand-fg:#ffffff;--mpe-brand-soft:rgba(30,107,71,.08);--mpe-brand-border:rgba(30,107,71,.32);--mpe-brand-ring:rgba(30,107,71,.22);'
      + '--mpe-forest:#1e6b47;--mpe-forest-hover:#144a31;--mpe-forest-fg:#ffffff;--mpe-forest-soft:rgba(30,107,71,.12);'
      + '--mpe-ribbon-a:#1e6b47;--mpe-ribbon-b:#6bbf9a;--mpe-ribbon-c:#f56500}'
      + 'html[data-mpe-skin="labor-day"][data-mpe-mode="dark"]{'
      + '--mpe-brand:#7bc9a4;--mpe-brand-hover:#97d8b9;--mpe-brand-fg:#0d1f16;--mpe-brand-soft:rgba(123,201,164,.12);--mpe-brand-border:rgba(123,201,164,.34);'
      + '--mpe-forest:#7bc9a4;--mpe-forest-fg:#0d1f16}'
      + 'html[data-mpe-skin="dragon-boat"]{'
      + '--mpe-brand:#166153;--mpe-brand-hover:#114d42;--mpe-brand-fg:#ffffff;--mpe-brand-soft:rgba(22,97,83,.08);--mpe-brand-border:rgba(22,97,83,.32);--mpe-brand-ring:rgba(22,97,83,.22);'
      + '--mpe-forest:#166153;--mpe-forest-hover:#0e3f36;--mpe-forest-fg:#ffffff;--mpe-forest-soft:rgba(22,97,83,.12);'
      + '--mpe-ribbon-a:#166153;--mpe-ribbon-b:#74c7b8;--mpe-ribbon-c:#d49b38}'
      + 'html[data-mpe-skin="dragon-boat"][data-mpe-mode="dark"]{'
      + '--mpe-brand:#74c7b8;--mpe-brand-hover:#92d6ca;--mpe-brand-fg:#0c1d1a;--mpe-brand-soft:rgba(116,199,184,.12);--mpe-brand-border:rgba(116,199,184,.34);'
      + '--mpe-forest:#74c7b8;--mpe-forest-fg:#0c1d1a}'
      + 'html[data-mpe-skin="mid-autumn"]{'
      + '--mpe-brand:#b58118;--mpe-brand-hover:#996c12;--mpe-brand-fg:#ffffff;--mpe-brand-soft:rgba(229,180,74,.12);--mpe-brand-border:rgba(229,180,74,.38);--mpe-brand-ring:rgba(229,180,74,.25);'
      + '--mpe-forest:#1f2d4d;--mpe-forest-hover:#151e34;--mpe-forest-fg:#f7d88b;--mpe-forest-soft:rgba(31,45,77,.12);'
      + '--mpe-ribbon-a:#263a66;--mpe-ribbon-b:#e5b44a;--mpe-ribbon-c:#f5ca69}'
      + 'html[data-mpe-skin="mid-autumn"][data-mpe-mode="dark"]{'
      + '--mpe-brand:#e5b44a;--mpe-brand-hover:#f0c462;--mpe-brand-fg:#15120a;--mpe-brand-soft:rgba(229,180,74,.14);--mpe-brand-border:rgba(229,180,74,.38);'
      + '--mpe-forest:#8fd4c1;--mpe-forest-hover:#a8e0d0;--mpe-forest-fg:#0d1322}'
      + 'html[data-mpe-skin="national-day"]{'
      + '--mpe-brand:#c82d23;--mpe-brand-hover:#aa231b;--mpe-brand-fg:#ffffff;--mpe-brand-soft:rgba(200,45,35,.08);--mpe-brand-border:rgba(200,45,35,.34);--mpe-brand-ring:rgba(200,45,35,.22);'
      + '--mpe-forest:#9e3b18;--mpe-forest-hover:#7e2d11;--mpe-forest-fg:#ffffff;--mpe-forest-soft:rgba(200,45,35,.12);'
      + '--mpe-ribbon-a:#c82d23;--mpe-ribbon-b:#f5c451;--mpe-ribbon-c:#f56500}'
      + 'html[data-mpe-skin="national-day"][data-mpe-mode="dark"]{'
      + '--mpe-brand:#f57367;--mpe-brand-hover:#ff8f85;--mpe-brand-fg:#1a0d0c;--mpe-brand-soft:rgba(245,115,103,.12);--mpe-brand-border:rgba(245,115,103,.36);'
      + '--mpe-forest:#f5c451;--mpe-forest-hover:#ffd473;--mpe-forest-fg:#1a1208}'
      /* ── Memorial Day (12/13 Asia/Shanghai): pure grayscale tokens + media grayscale (NEVER root filter!) ── */
      + 'html[data-mpe-skin="memorial"],html[data-skin="memorial"]{'
      + '--mpe-bg:#ffffff;--mpe-bg-soft:#f5f4f2;--mpe-bg-elevated:#ecebe9;--mpe-fg:#1e1e1e;--mpe-fg-muted:#4a4a4a;--mpe-fg-subtle:#666666;'
      + '--mpe-border:#d2d0cd;--mpe-border-strong:#b3b0ac;'
      + '--mpe-brand:#3f3f3f;--mpe-brand-hover:#2e2e2e;--mpe-brand-fg:#ffffff;--mpe-brand-soft:rgba(63,63,63,.08);--mpe-brand-border:rgba(63,63,63,.28);--mpe-brand-ring:rgba(63,63,63,.22);'
      + '--mpe-forest:#3d3d3d;--mpe-forest-hover:#2b2b2b;--mpe-forest-fg:#ffffff;--mpe-forest-soft:rgba(63,63,63,.12);'
      + '--mpe-warn-bg:rgba(63,63,63,.08);--mpe-warn-border:rgba(63,63,63,.25);--mpe-warn-fg:#2e2e2e;'
      + '--mpe-danger-bg:rgba(63,63,63,.1);--mpe-danger-fg:#2b2b2b;--mpe-info-bg:rgba(63,63,63,.1);--mpe-info-fg:#3f3f3f;'
      + '--mpe-cross-bg:rgba(63,63,63,.05);--mpe-cross-border:rgba(63,63,63,.18);--mpe-cross-fg:#2b2b2b;'
      + '}'
      + 'html[data-mpe-skin="memorial"][data-mpe-mode="dark"],html[data-skin="memorial"].dark{'
      + '--mpe-bg:#171717;--mpe-bg-soft:#1f1f1f;--mpe-bg-elevated:#141414;--mpe-fg:#f0f0f0;--mpe-fg-muted:#b8b8b8;--mpe-fg-subtle:#9e9e9e;'
      + '--mpe-border:rgba(240,240,240,.14);--mpe-border-strong:rgba(240,240,240,.22);'
      + '--mpe-brand:#a8a8a8;--mpe-brand-hover:#c2c2c2;--mpe-brand-fg:#0f0f0f;--mpe-brand-soft:rgba(200,200,200,.1);--mpe-brand-border:rgba(200,200,200,.24);--mpe-brand-ring:rgba(200,200,200,.2);'
      + '--mpe-forest:#b0b0b0;--mpe-forest-hover:#c8c8c8;--mpe-forest-fg:#0f0f0f;--mpe-forest-soft:rgba(200,200,200,.14);'
      + '--mpe-warn-bg:rgba(200,200,200,.1);--mpe-warn-border:rgba(200,200,200,.24);--mpe-warn-fg:#d6d6d6;'
      + '--mpe-danger-bg:rgba(200,200,200,.12);--mpe-danger-fg:#e0e0e0;--mpe-info-bg:rgba(200,200,200,.12);--mpe-info-fg:#d0d0d0;'
      + '--mpe-cross-bg:rgba(255,255,255,.04);--mpe-cross-border:rgba(240,240,240,.14);--mpe-cross-fg:#e6e6e6;'
      + '}'
      + 'html[data-mpe-skin="memorial"] img,html[data-mpe-skin="memorial"] video,html[data-mpe-skin="memorial"] canvas,html[data-mpe-skin="memorial"] iframe,html[data-mpe-skin="memorial"] svg,html[data-mpe-skin="memorial"] [data-bg-media]{filter:grayscale(1)!important}'
      + 'html[data-mpe-skin="memorial"] #mpk-partner-rail,html[data-mpe-skin="memorial"] .mpk-partner-rail,html[data-mpe-skin="memorial"] #partner-rail,html[data-mpe-skin="memorial"] .mpe-toast,html[data-mpe-skin="memorial"] .mpe-service-card,html[data-mpe-skin="memorial"] .mpe-fenghu-slot{display:none!important}'
      /* ── Federation skin ribbon & memorial notice bar ── */
      + '.mpe-skin-ribbon{position:fixed;top:0;left:0;right:0;height:4px;z-index:2147481700;pointer-events:none;'
      + 'background-image:repeating-linear-gradient(135deg,rgba(255,255,255,.18) 0,rgba(255,255,255,.18) 3px,transparent 3px,transparent 9px),'
      + 'linear-gradient(90deg,var(--mpe-ribbon-a) 0%,var(--mpe-ribbon-b) 50%,var(--mpe-ribbon-c) 100%);'
      + 'box-shadow:0 1px 8px color-mix(in srgb,var(--mpe-ribbon-a) 24%,transparent)}'
      + '.mpe-skin-aura{position:fixed;top:0;left:0;right:0;height:168px;z-index:0;pointer-events:none;opacity:.85;'
      + 'background-image:radial-gradient(ellipse 68% 92% at 84% 0%,color-mix(in srgb,var(--mpe-ribbon-a) 13%,transparent),transparent 72%),'
      + 'radial-gradient(ellipse 52% 84% at 16% 0%,color-mix(in srgb,var(--mpe-ribbon-b) 14%,transparent),transparent 70%)}'
      + 'html[data-mpe-skin="memorial"] .mpe-skin-aura,html[data-mpe-skin-tier="tier3"] .mpe-skin-aura,html[data-mpe-skin-tier="tier3"] .mpe-skin-ribbon{display:none!important}'
      + '.mpe-memorial-bar{position:relative;z-index:2147481690;width:100%;box-sizing:border-box;padding:8px 16px;text-align:center;'
      + 'display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:4px 10px;'
      + 'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;font-size:12.5px;line-height:1.45;'
      + 'background:var(--mpe-bg-elevated);color:var(--mpe-fg-muted);border-bottom:1px solid var(--mpe-border)}'
      + '.mpe-memorial-zh{font-weight:600;color:var(--mpe-fg);letter-spacing:.04em}'
      + '.mpe-memorial-sep{opacity:.45}'
      /* ── Components (100% semantic --mpe-* tokens) ── */
      + '.mpe-toast{position:fixed;right:16px;bottom:16px;z-index:2147482000;max-width:330px;width:calc(100vw - 32px);'
      + 'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;font-size:13px;line-height:1.5;'
      + 'background:var(--mpe-bg);color:var(--mpe-fg);border:1px solid var(--mpe-border);border-radius:14px;padding:12px 13px;'
      + 'box-shadow:var(--mpe-shadow);animation:mpe-in .28s cubic-bezier(.22,1,.36,1);pointer-events:auto}'
      + '@keyframes mpe-in{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}'
      + '.mpe-toast-badge{display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--mpe-fg-muted);margin-bottom:3px}'
      + '.mpe-toast-title{font-weight:700;font-size:13.5px;margin:0 18px 2px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
      + '.mpe-toast-desc{font-size:12px;line-height:1.5;opacity:.82;margin:0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}'
      + '.mpe-toast-actions{display:flex;align-items:center;gap:10px;margin-top:8px}'
      + '.mpe-toast-cta{display:inline-flex;align-items:center;gap:3px;font-size:12px;font-weight:600;color:var(--mpe-forest);text-decoration:none}'
      + '.mpe-toast-cta:hover{text-decoration:underline}'
      + '.mpe-toast-more{font-size:11.5px;color:var(--mpe-fg-muted);text-decoration:none}'
      + '.mpe-toast-more:hover{text-decoration:underline}'
      + '.mpe-toast-close{position:absolute;top:8px;right:8px;width:24px;height:24px;line-height:20px;text-align:center;border:0;border-radius:8px;'
      + 'background:transparent;color:var(--mpe-fg-subtle);font-size:16px;cursor:pointer;padding:0}'
      + '.mpe-toast-close:hover{background:var(--mpe-hover-bg)}'
      + '.mpe-modal-mask{position:fixed;inset:0;z-index:2147482100;background:var(--mpe-mask);backdrop-filter:blur(4px);'
      + 'display:flex;align-items:center;justify-content:center;padding:16px;animation:mpe-fade .22s ease}'
      + '@keyframes mpe-fade{from{opacity:0}to{opacity:1}}'
      + '.mpe-modal{position:relative;width:100%;max-width:440px;max-height:90vh;overflow-y:auto;border-radius:18px;padding:20px;'
      + 'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;font-size:13px;line-height:1.55;'
      + 'background:var(--mpe-bg);color:var(--mpe-fg);border:1px solid var(--mpe-border);box-shadow:var(--mpe-modal-shadow);animation:mpe-pop .26s cubic-bezier(.22,1,.36,1)}'
      + '@keyframes mpe-pop{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:none}}'
      + '.mpe-modal-head{display:flex;align-items:flex-start;gap:12px;padding-right:26px}'
      + '.mpe-modal-head-text{min-width:0;flex:1}'
      + '.mpe-modal-kicker{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--mpe-brand);margin:0 0 6px;font-weight:600}'
      + '.mpe-fenghu-slot{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;line-height:0}'
      + '.mpe-fenghu-avatar{width:54px;height:54px;border-radius:14px;background:var(--mpe-brand-soft);border:1px solid var(--mpe-brand-border);padding:3px;box-sizing:border-box}'
      + '.mpe-fenghu-peek{width:34px;height:34px;transition:transform .2s ease}'
      + '.mpe-fenghu-peek:hover{transform:translateY(-2px) rotate(-3deg)}'
      + '.mpe-fenghu-slot img{display:block;width:100%;height:100%;object-fit:contain}'
      + '.mpe-cross-brand{display:inline-flex;align-items:center;gap:10px;min-width:0}'
      + '.mpe-cross-meta{display:flex;flex-direction:column;gap:2px;min-width:0}'
      + '.mpe-cross-persona{font-size:11px;color:var(--mpe-brand);font-weight:600;opacity:.92}'
      + '.mpe-modal h2{font-size:18px;margin:0 0 8px;line-height:1.35}'
      + '.mpe-modal p{margin:0;font-size:12.5px;opacity:.82}'
      + '.mpe-modal-close{position:absolute;top:12px;right:12px;width:30px;height:30px;border:0;border-radius:9px;background:transparent;color:var(--mpe-fg-subtle);font-size:20px;'
      + 'line-height:28px;text-align:center;cursor:pointer;padding:0}'
      + '.mpe-modal-close:hover{background:var(--mpe-hover-bg)}'
      + '.mpe-ann{margin-top:14px;padding:10px 12px;border-radius:12px;border:1px solid var(--mpe-warn-border);background:var(--mpe-warn-bg)}'
      + '.mpe-ann b{display:block;font-size:12px;margin-bottom:3px;color:var(--mpe-warn-fg)}'
      + '.mpe-ann a{display:inline-block;margin-top:5px;font-size:12px;font-weight:600;color:var(--mpe-warn-fg);text-decoration:none}'
      + '.mpe-ann a:hover{text-decoration:underline}'
      + '.mpe-service{margin-top:12px;border:1px solid var(--mpe-brand-border);border-radius:12px;padding:11px 12px;background:var(--mpe-brand-soft)}'
      + '.mpe-service-head{font-size:11px;font-weight:700;letter-spacing:.06em;color:var(--mpe-brand);margin-bottom:4px}'
      + '.mpe-service-desc{font-size:11.5px;line-height:1.6;opacity:.86;margin:0}'
      + '.mpe-service-links{display:flex;flex-wrap:wrap;gap:6px 12px;margin-top:7px}'
      + '.mpe-service-links a{font-size:11.5px;font-weight:600;color:var(--mpe-brand);text-decoration:none;border-bottom:1px dashed currentColor}'
      + '.mpe-service-links a:hover{opacity:.8}'
      + '.mpe-service-card{grid-column:1/-1;margin:22px auto 0;max-width:1120px;padding:14px 16px;border-radius:14px;border:1px solid var(--mpe-brand-border);background:var(--mpe-brand-soft);color:inherit;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;font-size:13px;line-height:1.7;box-sizing:border-box;text-align:left}'
      + '.mpe-service-card-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 12px;margin-bottom:4px}'
      + '.mpe-service-card-head strong{font-size:13.5px;font-weight:700;color:var(--mpe-brand)}'
      + '.mpe-service-card-tag{font-size:11.5px;opacity:.72}'
      + '.mpe-service-card p{margin:0 0 4px;font-size:12.5px;opacity:.92}'
      + '.mpe-service-card-links{display:flex;flex-wrap:wrap;gap:8px 14px;margin-top:8px}'
      + '.mpe-service-card-btn{display:inline-flex;align-items:center;gap:4px;padding:6px 12px;border-radius:9px;border:1px solid var(--mpe-brand);background:var(--mpe-brand);color:var(--mpe-brand-fg)!important;font-size:12px;font-weight:600;text-decoration:none;line-height:1.3}'
      + '.mpe-service-card-btn:hover{opacity:.9;text-decoration:none}'
      + '.mpe-service-card-btn.is-ghost{background:transparent;color:var(--mpe-brand)!important}'
      + '.mpe-service-card-btn.is-ghost:hover{background:var(--mpe-brand-soft)}'
      + '.mpe-qrs{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px}'
      + '.mpe-qr{border:1px solid var(--mpe-border);border-radius:12px;padding:10px;text-align:center;background:var(--mpe-bg-soft);color:var(--mpe-fg)}'
      + '.mpe-qr img{width:100%;max-width:150px;height:auto;border-radius:8px;display:block;margin:0 auto;background:#fff}'
      + '.mpe-qr strong{display:block;font-size:12px;margin-bottom:6px}'
      + '.mpe-qr span{display:block;font-size:11px;line-height:1.45;opacity:.72;margin-top:6px}'
      + '.mpe-qr-media{position:relative;display:flex;align-items:center;justify-content:center;width:100%;min-height:150px;margin:0;padding:0;border:0;border-radius:8px;background:var(--mpe-bg-elevated);overflow:hidden;cursor:zoom-in}'
      + '.mpe-qr-media.is-loaded{background:#fff}'
      + '.mpe-qr-media img{width:100%;max-width:150px;height:auto;border-radius:8px;display:block;margin:0 auto;background:#fff;opacity:0;transition:opacity .25s ease}'
      + '.mpe-qr-media img.is-loaded{opacity:1}'
      + '.mpe-qr-spinner{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;font-size:11px;color:var(--mpe-fg-muted);text-align:center;padding:6px}'
      + '.mpe-qr-spinner i{display:block;width:20px;height:20px;border-radius:50%;border:2px solid var(--mpe-brand-ring);border-top-color:var(--mpe-brand);animation:mpe-spin .8s linear infinite}'
      + '@keyframes mpe-spin{to{transform:rotate(360deg)}}'
      + '.mpe-qr-zoomhint{position:absolute;right:4px;bottom:4px;padding:2px 6px;border-radius:6px;background:rgba(0,0,0,.62);color:#fff;font-size:10px;line-height:1.4;pointer-events:none}'
      + '.mpe-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}'
      + '.mpe-act{display:inline-flex;align-items:center;justify-content:center;gap:4px;flex:1 1 calc(50% - 4px);min-width:120px;padding:8px 10px;border-radius:9px;border:1px solid var(--mpe-border);background:var(--mpe-bg-soft);color:var(--mpe-fg);font-size:12px;font-weight:600;text-decoration:none;cursor:pointer;font-family:inherit;line-height:1.3}'
      + '.mpe-act:hover{border-color:var(--mpe-brand);color:var(--mpe-brand)}'
      + '.mpe-act.is-primary{background:var(--mpe-forest);border-color:var(--mpe-forest);color:var(--mpe-forest-fg)}'
      + '.mpe-act.is-primary:hover{background:var(--mpe-forest-hover);color:var(--mpe-forest-fg)}'
      + '.mpe-act.is-copied{border-color:var(--mpe-forest);color:var(--mpe-forest)}'
      + '.mpe-lb{position:fixed;inset:0;z-index:2147482200;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:16px;background:rgba(10,8,6,.86);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}'
      + '.mpe-lb[hidden]{display:none!important}'
      + '.mpe-lb-top{position:absolute;top:14px;left:16px;right:16px;display:flex;align-items:flex-start;justify-content:space-between;gap:10px;color:#fff}'
      + '.mpe-lb-title{font-size:13px;font-weight:700;line-height:1.4;text-align:center}'
      + '.mpe-lb-desc{font-size:11.5px;line-height:1.45;opacity:.78;margin-top:2px;text-align:center}'
      + '.mpe-lb-close{flex-shrink:0;width:34px;height:34px;border:0;border-radius:50%;background:rgba(255,255,255,.16);color:#fff;font-size:18px;cursor:pointer;line-height:34px;padding:0;text-align:center}'
      + '.mpe-lb-close:hover{background:rgba(255,255,255,.28)}'
      + '.mpe-lb-body{display:flex;align-items:center;justify-content:center;max-width:100%;max-height:74vh;overflow:auto}'
      + '.mpe-lb-body img{display:block;width:auto;height:auto;max-width:min(92vw,560px);max-height:74vh;border-radius:14px;background:#fff;padding:6px;box-sizing:border-box;cursor:zoom-in}'
      + '.mpe-lb-body.is-zoomed img{max-width:none;max-height:none;cursor:zoom-out}'
      + '.mpe-lb-tools{display:flex;align-items:center;gap:8px}'
      + '.mpe-lb-btn{border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.12);color:#fff;border-radius:999px;padding:6px 14px;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit}'
      + '.mpe-lb-btn:hover{background:rgba(255,255,255,.22)}'
      + '.mpe-lb-btn.is-solid{background:#fff;color:#292d2f;border-color:#fff}'
      + '.mpe-rec{margin-top:12px;border:1px solid var(--mpe-border);border-radius:12px;padding:11px 12px;background:var(--mpe-bg-soft)}'
      + '.mpe-rec-badge{font-size:11px;opacity:.62;margin-bottom:4px}'
      + '.mpe-rec-row{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}'
      + '.mpe-rec-title{font-weight:700;font-size:13px}'
      + '.mpe-rec-desc{font-size:11.5px;opacity:.78;margin-top:2px}'
      + '.mpe-rec-actions{display:flex;flex-direction:column;align-items:flex-end;gap:6px;flex-shrink:0}'
      + '.mpe-rec-cta{display:inline-block;padding:5px 10px;border-radius:8px;background:var(--mpe-forest);color:var(--mpe-forest-fg);font-size:11.5px;font-weight:600;text-decoration:none;white-space:nowrap}'
      + '.mpe-rec-more{font-size:11px;color:var(--mpe-fg-muted);text-decoration:none}'
      + '.mpe-rec-more:hover{text-decoration:underline}'
      + '.mpe-modal-footer{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:14px;flex-wrap:wrap}'
      + '.mpe-snooze{font-size:11.5px;color:var(--mpe-fg-subtle);background:none;border:0;cursor:pointer;padding:4px 0;text-decoration:underline}'
      + '.mpe-ok{padding:7px 14px;border-radius:10px;border:0;background:var(--mpe-forest);color:var(--mpe-forest-fg);font-size:12.5px;font-weight:600;cursor:pointer}'
      + '.mpe-nav-desc{display:block;font-size:max(9.5px,.8em);line-height:1.35;opacity:.62;margin-top:1px;font-weight:400;letter-spacing:normal;text-transform:none;max-width:100%;white-space:normal;overflow-wrap:anywhere}'
      + '.mpe-cross{margin:28px auto 0;max-width:1120px;padding:0 16px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}'
      + '.mpe-cross-inner{border:1px solid var(--mpe-cross-border);border-radius:14px;padding:14px 16px;display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;justify-content:space-between;'
      + 'background:var(--mpe-cross-bg);color:var(--mpe-cross-fg)}'
      + '.mpe-cross-title{font-size:12px;font-weight:700;letter-spacing:.04em;opacity:.8;flex-shrink:0}'
      + '.mpe-cross-links{display:flex;flex-wrap:wrap;gap:8px 14px}'
      + '.mpe-cross-links a{font-size:12px;color:inherit;opacity:.82;text-decoration:none;border-bottom:1px dashed currentColor}'
      + '.mpe-cross-links a:hover{opacity:1}'
      + '.mpe-mm{position:relative;display:inline-flex;align-items:center}'
      + '.mpe-mm-btn{display:inline-flex;align-items:center;gap:4px;padding:6px 10px;border-radius:9px;border:1px solid var(--mpe-border-strong);'
      + 'background:transparent;color:inherit;font-size:12.5px;font-weight:600;cursor:pointer;font-family:inherit}'
      + '.mpe-mm-btn:hover{background:var(--mpe-hover-bg)}'
      + '.mpe-mm-menu{position:absolute;top:calc(100% + 6px);right:0;min-width:256px;max-width:320px;max-height:min(70vh,560px);overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:rgba(127,110,85,.45) transparent;padding:8px;border-radius:12px;z-index:2147481900;'
      + 'background:var(--mpe-bg);color:var(--mpe-fg);border:1px solid var(--mpe-border);box-shadow:var(--mpe-shadow);text-align:left}'
      + '.mpe-mm-menu::-webkit-scrollbar{width:6px;height:6px}'
      + '.mpe-mm-menu::-webkit-scrollbar-thumb{background:rgba(127,110,85,.42);border-radius:999px}'
      + '.mpe-mm-menu::-webkit-scrollbar-track{background:transparent}'
      + '.mpe-mm-menu[hidden]{display:none!important}'
      + '.mpe-mm.mpe-mm-header{display:flex;justify-content:flex-end;width:100%;box-sizing:border-box;padding:6px 16px 8px}'
      + '.mpe-mm.mpe-mm-header .mpe-mm-menu{right:16px}'
      + '.mpe-mm-menu a{display:flex;flex-direction:column;align-items:flex-start;gap:1px;padding:8px 10px;border-radius:8px;color:inherit;text-decoration:none;font-size:12.5px;font-weight:600;line-height:1.35;white-space:normal}'
      + '.mpe-mm-menu a:hover{background:var(--mpe-hover-bg)}'
      + '.mpe-mm-menu .mpe-nav-title{display:block;font-weight:600}'
      + '.mpe-mm-menu .mpe-nav-desc{font-size:11px;opacity:.66}'
      + '.mpe-menu{max-height:min(72vh,600px)!important;overflow-y:auto!important;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;scrollbar-width:thin;scrollbar-color:rgba(127,110,85,.45) transparent}'
      + '.mpe-menu::-webkit-scrollbar{width:6px;height:6px}'
      + '.mpe-menu::-webkit-scrollbar-thumb{background:rgba(127,110,85,.42);border-radius:999px}'
      + '.mpe-menu::-webkit-scrollbar-track{background:transparent}'
      + '.mpe-menu a.mpe-has-desc{display:grid!important;grid-template-columns:minmax(0,1fr)!important;align-items:center!important;align-content:center!important;justify-items:stretch!important;row-gap:1px!important;height:auto!important;min-height:38px;white-space:normal!important;box-sizing:border-box;text-align:left}'
      + '.mpe-menu a.mpe-has-desc.mpe-has-prefix{grid-template-columns:auto minmax(0,1fr)!important;column-gap:var(--mpe-prefix-gap,8px)!important}'
      + '.mpe-menu a.mpe-has-desc.mpe-has-prefix>.mpe-nav-desc{grid-column:2}'
      + '.mpe-menu a.mpe-has-desc>.mpe-nav-title{display:block;font-size:inherit;font-weight:inherit;line-height:inherit;white-space:normal}'
      + ':where(.mpe-menu) :where(a.mpe-has-desc){padding:7px 10px;border-radius:8px}'
      + '.mpe-menu.mpe-has-arrow-after a.mpe-has-desc{position:relative;padding-right:calc(var(--mpe-arrow-r,11px) + 18px)}'
      + '.mpe-menu.mpe-has-arrow-after a.mpe-has-desc::after{position:absolute!important;right:var(--mpe-arrow-r,11px)!important;top:50%!important;transform:translateY(-50%)!important;display:block}'
      + ':where(.mpe-menu-group){display:block;padding:8px 10px 4px;margin:0;font-size:max(10px,.68em);font-weight:700;letter-spacing:.06em;text-transform:uppercase;line-height:1.4;opacity:.55}'
      + '.mpe-menu.mpe-menu-fix{position:fixed!important;transform:none!important;z-index:2147481800!important}'
      + '@media (max-width:640px){.mpe-menu{max-height:min(64vh,480px)}.mpe-mm-menu{min-width:220px;max-width:min(86vw,300px)}}'
      + '@media (prefers-reduced-motion:reduce){.mpe-toast,.mpe-modal,.mpe-modal-mask{animation:none!important}.mpe-fenghu-peek,.mpe-fenghu-peek:hover{transition:none!important;transform:none!important}}'
/* ── M4 Federation Floating Dock (bidirectional elevator + draggable right-edge handle + auto-dim) ── */
      + '@keyframes mpe-dock-in{from{opacity:0;transform:translateX(28px) scale(.96)}to{opacity:1;transform:none}}'
      + '.mpe-dock{position:fixed;inset:0;z-index:2147481850;pointer-events:none;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}'
      + 'html[data-mpe-modal="1"] .mpe-dock{opacity:0!important;pointer-events:none!important}'
      + 'html[data-mpe-skin="memorial"] .mpe-dock-community-btn,html[data-skin="memorial"] .mpe-dock-community-btn{display:none!important}'
      + '.mpe-dock-handle-wrap{position:absolute;right:0;pointer-events:auto;transition:top .15s ease-out,opacity .2s ease}'
      + '.mpe-dock-handle-wrap.is-dragging{transition:opacity .2s ease}'
      + '.mpe-dock-handle{position:relative;display:flex;align-items:center;justify-content:center;width:32px;height:104px;padding:0;'
      + 'border:1px solid var(--mpe-border);border-right:0;border-radius:16px 0 0 16px;background:var(--mpe-bg);color:var(--mpe-fg-muted);'
      + 'box-shadow:var(--mpe-shadow);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);cursor:grab;touch-action:none;user-select:none;'
      + 'transition:transform .18s cubic-bezier(.22,1,.36,1),color .15s ease,border-color .15s ease}'
      + '.mpe-dock-handle:hover{transform:translateX(-4px);color:var(--mpe-brand);border-color:var(--mpe-border-strong)}'
      + '.mpe-dock-handle:focus-visible{outline:2px solid var(--mpe-brand);outline-offset:2px}'
      + '.mpe-dock-handle.is-dragging{cursor:grabbing;transform:none}'
      + '.mpe-dock-handle-bar{pointer-events:none;position:absolute;left:0;bottom:0;width:3px;border-radius:999px;background:var(--mpe-brand);transition:height .15s ease-out,opacity .15s ease-out}'
      + '.mpe-dock-rail-wrap{position:absolute;right:14px;top:50%;transform:translateY(-50%);pointer-events:auto;transition:opacity .2s ease}'
      + '.mpe-dock[data-reading-dim="true"] .mpe-dock-rail-wrap{opacity:.45}'
      + '.mpe-dock[data-reading-dim="true"] .mpe-dock-rail-wrap:hover,.mpe-dock[data-reading-dim="true"] .mpe-dock-rail-wrap:focus-within{opacity:1}'
      + '.mpe-dock-rail{display:flex;flex-direction:column;align-items:center;gap:6px;padding:6px;border-radius:28px;border:1px solid var(--mpe-border);'
      + 'background:var(--mpe-bg);color:var(--mpe-fg);box-shadow:var(--mpe-shadow);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);'
      + 'max-height:calc(100dvh - 32px);outline:none;animation:mpe-dock-in .24s cubic-bezier(.22,1,.36,1)}'
      + '.mpe-dock-btn-wrap{position:relative;display:flex;align-items:center;justify-content:center}'
      + '.mpe-dock-btn{position:relative;display:flex;align-items:center;justify-content:center;width:40px;height:40px;border:0;border-radius:999px;'
      + 'background:transparent;color:var(--mpe-fg-muted);cursor:pointer;padding:0;transition:background-color .15s ease,color .15s ease,transform .15s ease}'
      + '.mpe-dock-btn:hover{background:var(--mpe-bg-elevated);color:var(--mpe-fg)}'
      + '.mpe-dock-btn:active{transform:scale(.95)}'
      + '.mpe-dock-btn:focus-visible{outline:2px solid var(--mpe-brand);outline-offset:2px}'
      + '.mpe-dock-btn.is-brand{background:var(--mpe-brand-soft);border:1px solid var(--mpe-brand-border);color:var(--mpe-brand)}'
      + '.mpe-dock-btn.is-brand:hover{background:var(--mpe-brand-ring);color:var(--mpe-brand)}'
      + '.mpe-dock-btn.is-copied{color:var(--mpe-forest);background:var(--mpe-forest-soft)}'
      + '.mpe-dock-btn .mpe-fenghu-slot{width:28px;height:28px}'
      + '.mpe-dock-sep{width:20px;height:1px;background:var(--mpe-border);margin:1px 0;flex-shrink:0}'
      + '.mpe-dock-elevator{position:relative;display:flex;flex-direction:column;align-items:center;width:40px;padding:2px;border-radius:20px;'
      + 'border:1px solid var(--mpe-border);background:var(--mpe-bg-soft);box-sizing:border-box}'
      + '.mpe-dock-elev-track{pointer-events:none;position:absolute;left:2px;top:8px;bottom:8px;width:2px;border-radius:999px;background:var(--mpe-border);overflow:hidden}'
      + '.mpe-dock-elev-fill{display:block;width:100%;border-radius:999px;background:var(--mpe-brand);transition:height .15s ease-out}'
      + '.mpe-dock-elev-slot{position:relative;display:flex;width:100%;justify-content:center}'
      + '.mpe-dock-elev-btn{display:flex;align-items:center;justify-content:center;width:100%;height:30px;border:0;background:transparent;color:var(--mpe-fg-muted);'
      + 'cursor:pointer;padding:0;transition:background-color .15s ease,color .15s ease,opacity .15s ease,transform .15s ease}'
      + '.mpe-dock-elev-btn.is-top{border-radius:16px 16px 6px 6px}'
      + '.mpe-dock-elev-btn.is-bottom{border-radius:6px 6px 16px 16px}'
      + '.mpe-dock-elev-btn:hover{background:var(--mpe-bg-elevated);color:var(--mpe-brand)}'
      + '.mpe-dock-elev-btn:active{transform:scale(.95)}'
      + '.mpe-dock-elev-btn:focus-visible{outline:2px solid var(--mpe-brand);outline-offset:1px}'
      + '.mpe-dock-elev-btn[data-at-edge="true"]{opacity:.42}'
      + '.mpe-dock-elev-sep{width:18px;height:1px;background:var(--mpe-border)}'
      + '.mpe-dock-tip{pointer-events:none;position:absolute;right:calc(100% + 10px);top:50%;transform:translateY(-50%) translateX(6px);opacity:0;'
      + 'display:flex;flex-direction:column;align-items:flex-end;gap:1px;white-space:nowrap;padding:6px 10px;border-radius:10px;'
      + 'border:1px solid var(--mpe-border);background:var(--mpe-bg);color:var(--mpe-fg);box-shadow:var(--mpe-shadow);text-align:right;'
      + 'transition:opacity .15s ease,transform .15s ease;z-index:10}'
      + '.mpe-dock-tip-title{font-size:12px;font-weight:600;line-height:1.3;color:var(--mpe-fg)}'
      + '.mpe-dock-tip-sub{font-size:10px;line-height:1.3;color:var(--mpe-fg-subtle)}'
      + '.mpe-dock-tip-pct{font-size:10px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--mpe-brand)}'
      + '.mpe-dock-btn-wrap:hover>.mpe-dock-tip,.mpe-dock-btn-wrap:focus-within>.mpe-dock-tip,'
      + '.mpe-dock-elev-slot:hover>.mpe-dock-tip,.mpe-dock-elev-slot:focus-within>.mpe-dock-tip,'
      + '.mpe-dock-handle-wrap:hover>.mpe-dock-tip,.mpe-dock-handle-wrap:focus-within>.mpe-dock-tip{opacity:1;transform:translateY(-50%) translateX(0)}'
      + '@media (max-width:640px){.mpe-dock-tip{display:none!important}.mpe-dock-rail-wrap{right:10px}}'
      + '@media print{.mpe-dock{display:none!important}}'
      + '@media (prefers-reduced-motion:reduce){.mpe-dock-rail{animation:none!important}.mpe-dock-handle,.mpe-dock-handle:hover,.mpe-dock-handle-wrap,.mpe-dock-rail-wrap,.mpe-dock-btn,.mpe-dock-elev-btn,.mpe-dock-tip{transition:none!important;transform:none!important}}';
    var style = el('style', { id: 'mpe-style' });
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  /* ------------------------------------------------------------ pool build */

  var poolPromise = null;

  /**
   * 是否属于「禁止第三方赞助」的宿主面：插件面板（data-mpe-panel / /plugins/）、
   * skills-pro 付费版（skills-pro.* / pro.* 域名或显式 data-mpe-no-sponsor="1"）。
   * 这些面只展示作者自有作品矩阵与求 Star，不展示任何第三方赞助商。
   */
  function isPanelSurface() {
    try {
      if (document.documentElement.getAttribute('data-mpe-panel')) return true;
      if (document.documentElement.getAttribute('data-mpe-no-sponsor') === '1') return true;
    } catch (_) {}
    try {
      var p = location.pathname || '';
      if (/\/plugins\//.test(p)) return true;
      if (SCRIPT_SITE && /hud|panel/i.test(SCRIPT_SITE)) return true;
      var host = (location.hostname || '').toLowerCase();
      if (/^(skills-pro|skillspro|pro)\./.test(host)) return true;
    } catch (_) {}
    return false;
  }

  function getFallbackPayload() {
    var fb = window.__MAPLE_PORTAL_FALLBACK__;
    if (fb && typeof fb === 'object') return fb;
    return null;
  }

  function normalizePool(sponsorsPayload, worksPayload) {
    var pool = [];
    var sponsors = sponsorsPayload && (Array.isArray(sponsorsPayload.sponsors) ? sponsorsPayload.sponsors : sponsorsPayload.railItems);
    if (!isPanelSurface() && Array.isArray(sponsors)) {
      sponsors.forEach(function (s) {
        if (!s || s.kind === 'author' || !safeUrl(s.url)) return;
        var url = s.url;
        // 过滤作者官网占位与自站链接
        if (s.kind === 'author' || /scale-os\.hongmaple\.top\/?$/.test(url)) return;
        pool.push({
          id: 'sponsor:' + (s.id || url),
          kind: 'sponsor',
          badge: s.badge || '赞助伙伴',
          title: s.name || '赞助伙伴',
          desc: s.tagline || s.bannerText || '',
          url: url,
          cta: s.ctaLabel || '立即体验',
          tier: s.tier || 'partner',
        });
      });
    }

    var works = worksPayload && Array.isArray(worksPayload.works) ? worksPayload.works : [];
    var featuredIds = ['memloom', 'scale-engine', 'model-atlas', 'ai-game-vault', 'maplesky'];
    works.forEach(function (w) {
      if (!w || !w.id || !safeUrl(w.siteUrl)) return;
      if (featuredIds.indexOf(w.id) === -1) return;
      pool.push({
        id: 'work:' + w.id,
        kind: 'work',
        badge: w.badge || '精选作品',
        title: w.name || w.id,
        desc: w.tagline || '',
        url: w.siteUrl,
        cta: w.siteLabel || '立即体验',
      });
    });

    var stars = works.filter(function (w) {
      return w && w.githubStarUrl && /github\.com\/hongmaple0820\//i.test(w.githubStarUrl);
    }).sort(function (a, b) {
      return (Number(b.githubStars) || 0) - (Number(a.githubStars) || 0);
    });
    if (stars.length > 0) {
      var top = stars[0];
      pool.push({
        id: 'star:' + top.id,
        kind: 'star',
        badge: '开源求 Star',
        title: top.name,
        desc: top.githubStars != null
          ? '已获 ' + top.githubStars + ' 个 GitHub Star，如果它对您有帮助，欢迎点一颗星支持持续更新。'
          : '如果它对您的工程流程有帮助，欢迎去 GitHub 点一颗星支持持续更新。',
        url: top.githubStarUrl,
        cta: '去 GitHub 点 Star',
      });
    }
    var memloom = works.filter(function (w) { return w && (w.id === 'memloom' || w.id === 'Memloom'); })[0];
    if (memloom && memloom.githubUrl) {
      pool.push({
        id: 'star:memloom',
        kind: 'star',
        badge: '求 Star 支持',
        title: 'Memloom · 零 SQLite 记忆 OS',
        desc: '纯文件记忆库与 13-Agent 接入矩阵完全开源，点一颗 Star 就是最实在的支持。',
        url: String(memloom.githubUrl).replace(/\/+$/, '') + '/stargazers',
        cta: 'Star Memloom',
      });
    }

    // 兜底：若远端与快照都不可用，至少提供主站核心入口
    if (pool.length === 0) {
      pool.push({
        id: 'star:profile',
        kind: 'star',
        badge: '开源求 Star',
        title: '鸿枫 · 开源项目合集',
        desc: '如果这些工具帮到了您，欢迎去 GitHub 点一颗 Star 支持持续更新。',
        url: 'https://github.com/hongmaple0820',
        cta: '前往 GitHub',
      });
    }
    return pool;
  }

  function loadScriptOnce(src) {
    return new Promise(function (resolve) {
      if (!src) { resolve(false); return; }
      var existing = document.querySelector('script[data-mpe-src="' + src + '"]');
      if (existing) {
        if (existing.getAttribute('data-mpe-loaded') === '1') { resolve(true); return; }
        existing.addEventListener('load', function () { resolve(true); }, { once: true });
        existing.addEventListener('error', function () { resolve(false); }, { once: true });
        return;
      }
      var s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.setAttribute('data-mpe-src', src);
      s.addEventListener('load', function () { s.setAttribute('data-mpe-loaded', '1'); resolve(true); }, { once: true });
      s.addEventListener('error', function () { resolve(false); }, { once: true });
      (document.head || document.documentElement).appendChild(s);
    });
  }

  function fetchJsonMaster(path) {
    if (typeof fetch !== 'function') return Promise.resolve(null);
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { try { if (ctrl) ctrl.abort(); } catch (_) {} }, 6000);
    return fetch(MASTER_ORIGIN + path, { credentials: 'omit', signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .finally(function () { clearTimeout(timer); });
  }

  function ensureDataLayer() {
    if (window.MapleDataClient || window.__MAPLE_PORTAL_FALLBACK__ || !SCRIPT_BASE) return Promise.resolve();
    return loadScriptOnce(SCRIPT_BASE + 'maple-portal-fallback.js')
      .then(function () { return loadScriptOnce(SCRIPT_BASE + 'maple-data-client.js'); });
  }

  function loadPool() {
    if (poolPromise) return poolPromise;
    poolPromise = new Promise(function (resolve) {
      function finish(sponsorsData, worksData) {
        resolve(normalizePool(sponsorsData, worksData));
      }
      function viaClientOrNetwork() {
        var mdc = window.MapleDataClient;
        var fallback = getFallbackPayload();
        if (mdc && typeof mdc.loadSponsors === 'function' && typeof mdc.loadWorks === 'function') {
          Promise.all([
            mdc.loadSponsors().then(function (r) { return r && r.data; }).catch(function () { return null; }),
            mdc.loadWorks().then(function (r) { return r && r.data; }).catch(function () { return null; }),
          ]).then(function (arr) {
            var sp = arr[0] || (fallback && fallback.sponsors);
            var wk = arr[1] || (fallback && fallback.works);
            if (sp || wk) finish(sp, wk);
            else Promise.all([fetchJsonMaster('/api/sponsors?surface=subsite'), fetchJsonMaster('/api/works')])
              .then(function (n) { finish(n[0], n[1]); });
          });
          return;
        }
        // 无数据客户端（如插件面板页面）：直接拉取主站开放 API
        Promise.all([fetchJsonMaster('/api/sponsors?surface=subsite'), fetchJsonMaster('/api/works')])
          .then(function (arr) {
            var sp = arr[0] || (fallback && fallback.sponsors);
            var wk = arr[1] || (fallback && fallback.works);
            finish(sp, wk);
          });
      }
      ensureDataLayer().then(viaClientOrNetwork).catch(viaClientOrNetwork);
    });
    return poolPromise;
  }

  /** 运行时护栏：只允许 sponsor / work / star；任何友链（friend/link）一律拒绝 */
  function isRecommendable(item) {
    if (!item || typeof item !== 'object') return false;
    var kind = String(item.kind || '');
    if (kind !== 'sponsor' && kind !== 'work' && kind !== 'star') return false;
    var id = String(item.id || '').toLowerCase();
    if (id.indexOf('friend') === 0 || kind === 'friend' || kind === 'link') return false;
    return true;
  }

  function readExposureLog() {
    var raw = safeGet('local', KEYS.exposureLogLocal);
    if (!raw) return [];
    try {
      var arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        return arr.filter(function (x) { return typeof x === 'string'; });
      }
    } catch (_) {}
    return [];
  }

  function recordExposure(id) {
    if (!id) return;
    var next = readExposureLog();
    next.push(String(id));
    var win = CFG.exposureWindow;
    if (next.length > win) next = next.slice(next.length - win);
    safeSet('local', KEYS.exposureLogLocal, JSON.stringify(next));
  }

  function clamp01(n) {
    n = Number(n);
    if (!isFinite(n) || n <= 0) return 0;
    if (n >= 1) return 1;
    return n;
  }

  /**
   * 两级轮盘抽选（与主站 src/lib/ecosystem-config.ts#pickRecommendation 同算法）：
   * 1) 类别配额 = quota[k] × min(1, n_k / saturation[k]) 归一化后轮盘选类别（赞助商优先且不被条目数稀释）；
   * 2) 类内权重 = tierFactor / (1 + 最近曝光次数)，曝光越多越难再中；
   * 3) excludeIds 先排除，候选为空回落全量；仅白名单类别（无友链）。
   */
  function pickWeighted(items, weights, excludeIds) {
    var quota = weights || CFG.quota;
    var saturation = CFG.saturation;
    var tierFactor = CFG.tierFactor;
    var excl = excludeIds || [];
    var safe = (items || []).filter(isRecommendable);
    if (!safe.length) return null;
    var candidates = excl.length
      ? safe.filter(function (i) { return excl.indexOf(i.id) === -1; })
      : safe;
    var list = candidates.length ? candidates : safe;
    var grouped = {};
    list.forEach(function (i) {
      if (!grouped[i.kind]) grouped[i.kind] = [];
      grouped[i.kind].push(i);
    });
    var kinds = ['sponsor', 'work', 'star'].filter(function (k) { return grouped[k] && grouped[k].length; });
    var kindWeights = {};
    var total = 0;
    kinds.forEach(function (k) {
      var base = Number(quota[k] != null ? quota[k] : 0);
      var sat = Math.max(1, Number(saturation[k] != null ? saturation[k] : 1));
      var eff = clamp01(base) * Math.min(1, grouped[k].length / sat);
      kindWeights[k] = eff;
      total += eff;
    });
    if (total <= 0) return list[Math.floor(Math.random() * list.length)] || null;
    var roll = Math.random() * total;
    var chosenKind = kinds[kinds.length - 1];
    for (var k = 0; k < kinds.length; k++) {
      roll -= kindWeights[kinds[k]];
      if (roll <= 0) { chosenKind = kinds[k]; break; }
    }
    var category = grouped[chosenKind];
    var exposureLog = readExposureLog();
    var counts = {};
    exposureLog.forEach(function (id) { counts[id] = (counts[id] || 0) + 1; });
    var itemWeights = category.map(function (item) {
      var factor = chosenKind === 'sponsor'
        ? (tierFactor[String(item.tier || 'partner')] != null ? tierFactor[String(item.tier || 'partner')] : 1)
        : 1;
      var exposures = counts[item.id] || 0;
      return Math.max(0.0001, factor / (1 + exposures));
    });
    var itemTotal = 0;
    itemWeights.forEach(function (w) { itemTotal += w; });
    if (itemTotal <= 0) return category[0] || null;
    var itemRoll = Math.random() * itemTotal;
    for (var i = 0; i < category.length; i++) {
      itemRoll -= itemWeights[i];
      if (itemRoll <= 0) return category[i];
    }
    return category[category.length - 1] || null;
  }

  function kindLabel(kind) {
    var en = isEn();
    if (kind === 'sponsor') return en ? 'Partner' : '赞助伙伴';
    if (kind === 'work') return en ? 'Selected Work' : '精选作品';
    return en ? 'Open Source' : '开源支持';
  }

  function moreUrl(item) {
    if (!item) return '';
    if (item.kind === 'sponsor') return MASTER_ORIGIN + '/sponsors';
    if (item.kind === 'work') return MASTER_ORIGIN + '/works';
    return '';
  }

  function isModalOpen() {
    return !!document.querySelector('.mpe-modal-mask');
  }

  /* ---------------------------------------------------------- corner toast */

  var toastState = { el: null, timer: null, remaining: 0, startedAt: 0, hovered: false, focused: false, item: null };

  function readDailyCount() {
    var localRaw = safeGet('local', KEYS.toastDayLocal);
    var cookieRaw = readCookie(KEYS.toastDayCookie);
    var today = todayKey();
    function parse(raw) {
      if (!raw) return { day: '', count: 0 };
      var text = String(raw).trim();
      if (text.charAt(0) === '{') {
        try {
          var obj = JSON.parse(text);
          // 兼容主站历史 JSON 格式 { date, count } 与 { day, count }
          var day = obj && (obj.date || obj.day);
          if (day) return { day: String(day), count: Number(obj.count) || 0 };
        } catch (_) {}
        return { day: '', count: 0 };
      }
      if (text.indexOf(':') > -1) {
        var p = text.split(':');
        return { day: p[0], count: Number(p[1]) || 0 };
      }
      return { day: '', count: 0 };
    }
    var a = parse(localRaw);
    var b = parse(cookieRaw);
    var pick = a.day === today && b.day === today
      ? (a.count >= b.count ? a : b)
      : (a.day === today ? a : (b.day === today ? b : { day: today, count: 0 }));
    return { day: today, count: pick.count };
  }

  function writeDailyCount(count) {
    var raw = todayKey() + ':' + count;
    safeSet('local', KEYS.toastDayLocal, raw);
    writeCookie(KEYS.toastDayCookie, raw, 2 * 24 * 60 * 60, CFG.toast.cookieDomain);
  }

  function readRecent() {
    var out = [];
    function pushFrom(raw) {
      if (!raw) return;
      var arr = [];
      try {
        if (raw.charAt(0) === '[') arr = JSON.parse(raw);
        else arr = raw.split(',');
      } catch (_) {
        arr = String(raw).split(',');
      }
      if (Array.isArray(arr)) {
        arr.forEach(function (id) { if (id) out.push(String(id)); });
      }
    }
    pushFrom(safeGet('local', KEYS.toastRecentLocal));
    pushFrom(readCookie(KEYS.toastRecentCookie));
    var uniq = [];
    out.forEach(function (id) { if (uniq.indexOf(id) === -1) uniq.push(id); });
    return uniq.slice(-CFG.toast.recentHistorySize);
  }

  function writeRecent(ids) {
    var list = ids.slice(-CFG.toast.recentHistorySize);
    safeSet('local', KEYS.toastRecentLocal, JSON.stringify(list));
    writeCookie(KEYS.toastRecentCookie, list.join('|'), 2 * 24 * 60 * 60, CFG.toast.cookieDomain);
  }

  function clearToast(manual) {
    if (toastState.timer) {
      clearTimeout(toastState.timer);
      toastState.timer = null;
    }
    if (toastState.el && toastState.el.parentNode) {
      toastState.el.parentNode.removeChild(toastState.el);
    }
    toastState.el = null;
    toastState.item = null;
    toastState.hovered = false;
    toastState.focused = false;
    if (manual) {
      var until = Date.now() + CFG.toast.manualCloseSilenceMs;
      writeSharedNumber(KEYS.toastSilenceLocal, KEYS.toastSilenceCookie, until, 2 * 24 * 60 * 60, CFG.toast.cookieDomain);
    }
  }

  function scheduleToastClose(ms) {
    toastState.startedAt = Date.now();
    toastState.remaining = ms;
    if (toastState.timer) clearTimeout(toastState.timer);
    toastState.timer = setTimeout(function () { clearToast(false); }, ms);
  }

  function renderToast(item) {
    if (isMemorialActive()) return;
    injectCss();
    clearToast(false);
    var en = isEn();
    var closeBtn = el('button', { type: 'button', class: 'mpe-toast-close', 'aria-label': en ? 'Close' : '关闭', title: en ? 'Close' : '关闭', text: '×' });
    closeBtn.addEventListener('click', function (e) { e.stopPropagation(); clearToast(true); });

    var ctaLink = el('a', {
      class: 'mpe-toast-cta',
      href: item.url,
      target: '_blank',
      rel: item.kind === 'sponsor' ? 'noopener noreferrer sponsored' : 'noopener noreferrer',
      text: item.cta + ' ↗',
    });
    ctaLink.addEventListener('click', function () { clearToast(false); });

    var actions = el('div', { class: 'mpe-toast-actions' }, [ctaLink]);
    var mu = moreUrl(item);
    if (mu) {
      actions.appendChild(el('a', {
        class: 'mpe-toast-more',
        href: mu,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: en ? 'View more →' : '查看更多 →',
      }));
    }

    var card = el('div', {
      class: 'mpe-toast',
      role: 'status',
      'aria-live': 'polite',
      style: 'position:fixed',
    }, [
      closeBtn,
      el('div', { class: 'mpe-toast-badge', text: kindLabel(item.kind) + ' · ' + (item.badge || '') }),
      el('p', { class: 'mpe-toast-title', text: item.title }),
      el('p', { class: 'mpe-toast-desc', text: item.desc || '' }),
      actions,
    ]);
    function pauseToast(reason) {
      if (!toastState.el) return;
      toastState[reason] = true;
      if (toastState.timer) {
        clearTimeout(toastState.timer);
        toastState.timer = null;
        toastState.remaining = Math.max(600, toastState.remaining - (Date.now() - toastState.startedAt));
      }
    }
    function resumeToast(reason) {
      if (!toastState.el) return;
      toastState[reason] = false;
      if (toastState.hovered || toastState.focused) return;
      scheduleToastClose(toastState.remaining || CFG.toast.autoCloseMs);
    }
    card.addEventListener('mouseenter', function () { pauseToast('hovered'); });
    card.addEventListener('mouseleave', function () { resumeToast('hovered'); });
    // 键盘聚焦到卡片内链接 / 关闭按钮时同样暂停自动关闭
    card.addEventListener('focusin', function () { pauseToast('focused'); });
    card.addEventListener('focusout', function (e) {
      if (e.relatedTarget && card.contains(e.relatedTarget)) return;
      resumeToast('focused');
    });

    document.body.appendChild(card);
    toastState.el = card;
    toastState.item = item;
    scheduleToastClose(CFG.toast.autoCloseMs);
  }

  function tryShowToast(pool) {
    if (isMemorialActive()) return;
    if (!pool || !pool.length) return;
    if (isModalOpen()) return;
    if (document.visibilityState && document.visibilityState !== 'visible') return;
    if (toastState.el) return;
    if (safeGet('session', KEYS.toastShownSession) === '1') return;
    // 与主站语义一致：本会话已弹过社区弹框 → 不再弹轻提示（一次会话最多打扰一次）；
    // 注意弹框冷却期本身不阻断轻提示（轻提示有自己的冷却 / 日上限门控）
    if (safeGet('session', KEYS.modalShownSession) === '1') return;

    var now = Date.now();
    var silenceUntil = readSharedNumber(KEYS.toastSilenceLocal, KEYS.toastSilenceCookie);
    if (silenceUntil > now) return;
    var lastShownAt = readSharedNumber(KEYS.toastLastLocal, KEYS.toastLastCookie);
    if (lastShownAt && now - lastShownAt < CFG.toast.cooldownMs) return;
    var daily = readDailyCount();
    if (daily.count >= CFG.toast.dailyMax) return;

    var recent = readRecent();
    var item = pickWeighted(pool, CFG.weights, recent);
    if (!item) return;

    safeSet('session', KEYS.toastShownSession, '1');
    writeSharedNumber(KEYS.toastLastLocal, KEYS.toastLastCookie, now, 24 * 60 * 60, CFG.toast.cookieDomain);
    writeDailyCount(daily.count + 1);
    recent.push(item.id);
    writeRecent(recent);
    recordExposure(item.id);
    renderToast(item);
  }

  function initToast(pool) {
    var narrow = (window.innerWidth || document.documentElement.clientWidth || 1280) < CFG.toast.narrowMaxWidth;
    var prob = narrow ? CFG.toast.probabilityNarrow : CFG.toast.probabilityDesktop;
    if (Math.random() > prob) return;
    var delay = Math.round(rand(CFG.toast.delayMinMs, CFG.toast.delayMaxMs));
    setTimeout(function () {
      var run = function () { tryShowToast(pool); };
      if (document.visibilityState && document.visibilityState !== 'visible') {
        var onVis = function () {
          if (document.visibilityState === 'visible') {
            document.removeEventListener('visibilitychange', onVis);
            run();
          }
        };
        document.addEventListener('visibilitychange', onVis);
      } else {
        run();
      }
    }, delay);
  }

  /* --------------------------------------------------------- community modal */

  var modalState = { mask: null, dwellTimer: null, dwellStart: 0, visibleAccum: 0, scrollArmed: false };

  function modalCooldownUntil() {
    return readSharedNumber(KEYS.modalCooldownLocal, KEYS.modalCooldownCookie);
  }

  function setModalCooldown(days) {
    var until = Date.now() + days * 24 * 60 * 60 * 1000;
    // 只延长不缩短：避免后续更短冷却覆盖掉已有的更长冷却
    if (until <= modalCooldownUntil()) return;
    writeSharedNumber(KEYS.modalCooldownLocal, KEYS.modalCooldownCookie, until, days * 24 * 60 * 60 + 86400, CFG.modal.cookieDomain);
  }

  /** 宿主表面：站点页面 7 天；项目本体（应用/游戏/工具/面板）15 天 */
  function detectSurface() {
    try {
      var attr = document.documentElement.getAttribute('data-mpe-surface');
      if (attr === 'product' || attr === 'site') return attr;
    } catch (_) {}
    try {
      if (document.documentElement.getAttribute('data-mpe-panel')) return 'product';
    } catch (_) {}
    try {
      var p = location.pathname || '';
      if (/\/plugins\//.test(p)) return 'product';
      if (SCRIPT_SITE && /hud|panel/i.test(SCRIPT_SITE)) return 'product';
    } catch (_) {}
    try {
      var host = (location.hostname || '').toLowerCase();
      if (/^(weather|pinjia|strike|blacksite)\./.test(host)) return 'product';
    } catch (_) {}
    return 'site';
  }

  function pickCooldownDays() {
    return detectSurface() === 'product'
      ? CFG.modal.productCooldownDays
      : CFG.modal.siteCooldownDays;
  }

  function qrSources(key) {
    var api = MASTER_ORIGIN + '/api/assets/' + key;
    var staticMap = {
      'wechat-group-qr': MASTER_ORIGIN + '/images/wechat-group-qr.webp',
      'wechat-public-qr': MASTER_ORIGIN + '/images/wechat-qr.jpg',
    };
    var optimizedMap = {
      'wechat-group-qr': MASTER_ORIGIN + '/images/qr/wechat-group.20270101.webp',
      'wechat-public-qr': MASTER_ORIGIN + '/images/qr/wechat-public.20270101.webp',
    };
    var locals = key === 'wechat-group-qr'
      ? ['./assets/wechat-group-qr.webp', './assets/social/wechat-group-qr.webp', './portal-kit/wechat-group-qr.webp']
      : ['./assets/wechat-public-qr.jpg', './assets/social/wechat-public-qr.jpg', './portal-kit/wechat-public-qr.jpg'];
    return locals.concat([optimizedMap[key], staticMap[key], api]);
  }

  var COMMUNITY_LINKS = {
    zsxq: 'https://t.zsxq.com/6T5Eq',
    wechatPublicName: '鸿枫技术栈',
    wechatId: 'mapleCx330',
    qqGroup: 'https://qm.qq.com/q/RuCfOyaOUm',
    qqGroupNumber: '628043364',
    feishuWiki: 'https://my.feishu.cn/wiki/CtlXw9ZXQiDWf6kg8oVcBocfnWb',
    email: '2496155694@qq.com',
  };

  function copyText(text, done) {
    function fallback() {
      var ok = false;
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { ok = document.execCommand('copy'); } catch (_) {}
        document.body.removeChild(ta);
      } catch (_) {}
      done(!!ok);
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
        return;
      }
    } catch (_) {}
    fallback();
  }

  var lbState = { root: null, body: null, img: null, title: null, desc: null, zoomBtn: null, zoomed: false, prevOverflow: '', onKey: null, lastFocus: null, close: null };

  function ensureLightbox() {
    if (lbState.root) return lbState.root;
    var en = isEn();
    var img = el('img', { alt: '', draggable: 'false' });
    var body = el('div', { class: 'mpe-lb-body' }, [img]);
    var title = el('div', { class: 'mpe-lb-title' });
    var desc = el('div', { class: 'mpe-lb-desc' });
    var closeBtn = el('button', { type: 'button', class: 'mpe-lb-close', 'aria-label': en ? 'Close preview' : '关闭预览', text: '×' });
    var zoomBtn = el('button', { type: 'button', class: 'mpe-lb-btn', text: en ? 'Zoom in' : '放大' });
    var closeText = el('button', { type: 'button', class: 'mpe-lb-btn is-solid', text: en ? 'Close' : '关闭' });
    var root = el('div', { class: 'mpe-lb', role: 'dialog', 'aria-modal': 'true', 'aria-label': en ? 'Image preview' : '图片预览', hidden: true }, [
      el('div', { class: 'mpe-lb-top' }, [el('div', { style: 'flex:1;min-width:0' }, [title, desc]), closeBtn]),
      body,
      el('div', { class: 'mpe-lb-tools' }, [zoomBtn, closeText]),
    ]);

    function applyZoom() {
      body.className = 'mpe-lb-body' + (lbState.zoomed ? ' is-zoomed' : '');
      zoomBtn.textContent = lbState.zoomed ? (isEn() ? 'Reset' : '还原') : (isEn() ? 'Zoom in' : '放大');
    }
    function close() {
      if (root.hidden) return;
      root.hidden = true;
      lbState.zoomed = false;
      applyZoom();
      if (lbState.onKey) {
        document.removeEventListener('keydown', lbState.onKey, true);
        lbState.onKey = null;
      }
      try { document.body.style.overflow = lbState.prevOverflow; } catch (_) {}
      if (lbState.lastFocus && lbState.lastFocus.focus) {
        try { lbState.lastFocus.focus({ preventScroll: true }); } catch (_) {}
      }
      lbState.lastFocus = null;
    }
    function toggleZoom() {
      lbState.zoomed = !lbState.zoomed;
      applyZoom();
    }

    root.addEventListener('click', function (e) {
      e.stopPropagation();
      if (e.target === root) close();
    });
    body.addEventListener('click', function (e) {
      e.stopPropagation();
      if (e.target === img) toggleZoom();
      else if (e.target === body) close();
    });
    img.addEventListener('click', function (e) { e.stopPropagation(); toggleZoom(); });
    zoomBtn.addEventListener('click', function (e) { e.stopPropagation(); toggleZoom(); });
    closeBtn.addEventListener('click', function (e) { e.stopPropagation(); close(); });
    closeText.addEventListener('click', function (e) { e.stopPropagation(); close(); });

    lbState.root = root;
    lbState.body = body;
    lbState.img = img;
    lbState.title = title;
    lbState.desc = desc;
    lbState.zoomBtn = zoomBtn;
    lbState.close = close;
    document.body.appendChild(root);
    return root;
  }

  function openLightbox(src, title, desc) {
    var root = ensureLightbox();
    var en = isEn();
    lbState.lastFocus = document.activeElement;
    lbState.zoomed = false;
    lbState.body.className = 'mpe-lb-body';
    lbState.zoomBtn.textContent = en ? 'Zoom in' : '放大';
    lbState.title.textContent = title || '';
    lbState.desc.textContent = desc || '';
    lbState.desc.style.display = desc ? '' : 'none';
    lbState.img.alt = title || '';
    lbState.img.src = src || '';
    if (root.hidden) {
      try { lbState.prevOverflow = document.body.style.overflow; } catch (_) {}
      try { document.body.style.overflow = 'hidden'; } catch (_) {}
      root.hidden = false;
      var onKey = function (e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (e.stopImmediatePropagation) e.stopImmediatePropagation();
          if (lbState.close) lbState.close();
        }
      };
      lbState.onKey = onKey;
      document.addEventListener('keydown', onKey, true);
    }
    try { lbState.zoomBtn.focus({ preventScroll: true }); } catch (_) {}
  }

  function makeResilientImg(key, alt, title, desc) {
    var sources = qrSources(key);
    var idx = 0;
    var en = isEn();
    var img = el('img', { alt: alt, loading: 'eager', decoding: 'async', draggable: 'false' });
    var spinner = el('span', { class: 'mpe-qr-spinner', 'aria-hidden': 'true' }, [
      el('i'),
      document.createTextNode(en ? 'Loading…' : '加载中…'),
    ]);
    var hint = el('span', { class: 'mpe-qr-zoomhint', text: en ? 'Tap to zoom' : '点击放大' });
    var media = el('button', {
      type: 'button',
      class: 'mpe-qr-media',
      'aria-label': (title || alt) + (en ? ' — open large preview' : ' — 点击放大预览'),
    }, [img, spinner, hint]);

    function next() {
      idx += 1;
      if (idx < sources.length) {
        img.src = sources[idx];
      } else {
        spinner.textContent = en ? 'QR code failed to load, please retry later' : '二维码加载失败，请稍后重试';
      }
    }
    img.addEventListener('load', function () {
      if (!img.naturalWidth) { next(); return; }
      img.classList.add('is-loaded');
      media.classList.add('is-loaded');
      if (spinner.parentNode) spinner.parentNode.removeChild(spinner);
    });
    img.addEventListener('error', next);
    img.src = sources[0];

    media.addEventListener('click', function (e) {
      e.stopPropagation();
      openLightbox(img.currentSrc || img.src || sources[0], title || alt, desc || '');
    });
    return media;
  }

  function openModal(pool, opts) {
    if (isMemorialActive()) return;
    if (isModalOpen()) return;
    if (modalState.dwellTimer) {
      clearTimeout(modalState.dwellTimer);
      modalState.dwellTimer = null;
    }
    injectCss();
    clearToast(false);
    safeSet('session', KEYS.modalShownSession, '1');

    var en = isEn();
    var highlight = !!(opts && opts.highlight);
    var item = pickWeighted(pool || [], CFG.weights, []);
    if (item) recordExposure(item.id);
    var cooldownDays = pickCooldownDays();

    var closeBtn = el('button', { type: 'button', class: 'mpe-modal-close', 'aria-label': en ? 'Close' : '关闭', title: en ? 'Close' : '关闭', text: '×' });

    function close(mode) {
      if (modalState.mask && modalState.mask.parentNode) modalState.mask.parentNode.removeChild(modalState.mask);
      modalState.mask = null;
      document.removeEventListener('keydown', onKey);
      document.documentElement.removeAttribute('data-mpe-modal');
      // 所有关闭路径（× / ESC / 点外部空白 / 按钮）一律生效完整冷却期
      setModalCooldown(pickCooldownDays());
      safeSet('session', KEYS.modalShownSession, '1');
      safeSet('local', KEYS.modalAnnouncementSeen, CFG.modal.announcementVersion);
      writeCookie('scaleos_eco_ann_seen', CFG.modal.announcementVersion, 400 * 24 * 60 * 60, CFG.modal.cookieDomain);
    }

    function onKey(e) {
      if (e.key === 'Escape') close('normal');
    }

    var content = [];
    content.push(closeBtn);
    var modalPersona = resolveFenghuPersona();
    var modalAvatar = makeFenghuNode('mpe-fenghu-avatar');
    var modalHeadText = el('div', { class: 'mpe-modal-head-text' }, [
      el('p', { class: 'mpe-modal-kicker', text: en ? ('HONGMAPLE · ' + modalPersona.labelEn.toUpperCase()) : ('鸿枫技术栈 · ' + modalPersona.labelZh) }),
      el('h2', { id: 'mpe-modal-title', text: en ? 'A small ask — follow & stay updated' : '不打扰您太久，想请您顺手关注一下' }),
      el('p', { text: en
        ? 'All tools and templates keep updating. If you find them useful, follow the official account or join the WeChat group for release notes and fix alerts.'
        : '所有工具与模板都会持续更新。如果您愿意，欢迎扫码关注公众号或加入交流群，第一时间收到更新与失效修复提醒。' }),
    ]);
    content.push(el('div', { class: 'mpe-modal-head' }, modalAvatar ? [modalAvatar, modalHeadText] : [modalHeadText]));

    if (highlight) {
      content.push(el('div', { class: 'mpe-ann' }, [
        el('b', { text: (en ? 'Update summary · ' : '更新摘要 · ') + CFG.modal.announcementTitle }),
        el('p', { text: CFG.modal.announcementSummary }),
        el('a', { href: CFG.modal.announcementUrl, target: '_blank', rel: 'noopener noreferrer', text: (en ? 'View changes' : '查看更新内容') + ' →' }),
      ]));
    }

    var qrWrap = el('div', { class: 'mpe-qrs' });
    var publicCard = el('div', { class: 'mpe-qr' }, [
      el('strong', { text: en ? 'WeChat Official Account' : '微信公众号 · 鸿枫技术栈' }),
      makeResilientImg(
        'wechat-public-qr',
        en ? 'WeChat official account QR code' : '微信公众号二维码',
        en ? 'WeChat Official Account' : '微信公众号 · 鸿枫技术栈',
        en ? 'Scan to follow, or copy the account name and search it in WeChat' : '扫码关注，或在微信中搜索公众号名称'
      ),
      el('span', { text: en ? 'Reply "group" for the latest group invite' : '回复「进群」获取最新群入口' }),
    ]);
    var groupCard = el('div', { class: 'mpe-qr' }, [
      el('strong', { text: en ? 'WeChat Group' : '微信交流群' }),
      makeResilientImg(
        'wechat-group-qr',
        en ? 'WeChat group QR code' : '微信交流群二维码',
        en ? 'WeChat Group' : '微信交流群',
        en ? 'Scan to join; if the QR expired, copy the WeChat ID below to get invited' : '扫码加入；若群码过期，可复制下方作者微信号拉群'
      ),
      el('span', { text: en ? 'If the QR expires, follow the account and reply "group" for the latest entry.' : '若二维码过期，可关注公众号回复「进群」获取最新入口。' }),
    ]);
    qrWrap.appendChild(publicCard);
    qrWrap.appendChild(groupCard);
    content.push(qrWrap);

    function copyAction(label, value) {
      var btn = el('button', { type: 'button', class: 'mpe-act', text: label });
      btn.addEventListener('click', function () {
        copyText(value, function (ok) {
          btn.textContent = ok
            ? (en ? 'Copied: ' + value : '已复制：' + value)
            : (en ? 'Copy failed — copy manually: ' + value : '复制失败，请手动复制：' + value);
          if (ok) btn.classList.add('is-copied');
          setTimeout(function () {
            btn.textContent = label;
            btn.classList.remove('is-copied');
          }, 2000);
        });
      });
      return btn;
    }

    content.push(el('div', { class: 'mpe-actions' }, [
      el('a', {
        class: 'mpe-act is-primary',
        href: COMMUNITY_LINKS.zsxq,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: en ? 'Open Knowledge Planet ↗' : '知识星球直达 ↗',
      }),
      el('a', {
        class: 'mpe-act',
        href: COMMUNITY_LINKS.qqGroup,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: (en ? 'QQ Group ' : 'QQ 交流群 ') + COMMUNITY_LINKS.qqGroupNumber + ' ↗',
      }),
      el('a', {
        class: 'mpe-act',
        href: COMMUNITY_LINKS.feishuWiki,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: en ? 'Feishu Wiki ↗' : '飞书知识库 ↗',
      }),
      copyAction(en ? 'Copy author WeChat ID' : '复制作者微信号', COMMUNITY_LINKS.wechatId),
      copyAction(en ? 'Copy official account name' : '复制公众号名', COMMUNITY_LINKS.wechatPublicName),
    ]));

    content.push(el('div', { class: 'mpe-service' }, [
      el('div', { class: 'mpe-service-head', text: en ? 'CUSTOM DEVELOPMENT · PAID PROJECTS' : '接单与定制开发 · 付费合作' }),
      el('p', { class: 'mpe-service-desc', text: en
        ? 'Also available for paid projects: AI app engineering, web apps & official sites, open-source customization, data visualization, developer tools and consulting. Scope first, written quote, milestone delivery.'
        : '除开源作品外，也承接付费定制：AI 应用工程化、Web 应用与官网、开源项目定制与私有化部署、数据可视化、开发者工具及技术咨询。先沟通范围，再书面报价，按里程碑交付。' }),
      el('div', { class: 'mpe-service-links' }, [
        el('a', {
          href: MASTER_ORIGIN + '/about#custom-dev',
          target: '_blank',
          rel: 'noopener noreferrer',
          text: en ? 'View scope & contact →' : '查看服务范围与咨询入口 →',
        }),
        el('a', {
          href: 'mailto:' + COMMUNITY_LINKS.email + '?subject=' + encodeURIComponent(en ? 'Custom development inquiry' : '定制开发咨询 · 需求简述'),
          text: en ? 'Email your brief' : '发送需求邮件',
        }),
      ]),
    ]));

    if (item) {
      var rec = el('div', { class: 'mpe-rec' }, [
        el('div', { class: 'mpe-rec-badge', text: kindLabel(item.kind) + ' · ' + (item.badge || '') }),
        el('div', { class: 'mpe-rec-row' }, [
          el('div', { style: 'min-width:0' }, [
            el('div', { class: 'mpe-rec-title', text: item.title }),
            el('p', { class: 'mpe-rec-desc', text: item.desc || '' }),
          ]),
          el('div', { class: 'mpe-rec-actions' }, [
            el('a', {
              class: 'mpe-rec-cta',
              href: item.url,
              target: '_blank',
              rel: item.kind === 'sponsor' ? 'noopener noreferrer sponsored' : 'noopener noreferrer',
              text: item.cta,
            }),
            moreUrl(item) ? el('a', { class: 'mpe-rec-more', href: moreUrl(item), target: '_blank', rel: 'noopener noreferrer', text: en ? 'View more →' : '查看更多 →' }) : null,
          ]),
        ]),
      ]);
      content.push(rec);
    }

    var snoozeBtn = el('button', { type: 'button', class: 'mpe-snooze', text: en ? "Don't show again for " + cooldownDays + ' days' : cooldownDays + ' 天内不再提示' });
    snoozeBtn.addEventListener('click', function () { close('snooze'); });
    var okBtn = el('button', { type: 'button', class: 'mpe-ok', text: en ? 'Got it' : '我知道了' });
    okBtn.addEventListener('click', function () { close('normal'); });
    content.push(el('div', { class: 'mpe-modal-footer' }, [snoozeBtn, okBtn]));
    content.push(el('p', {
      class: 'mpe-modal-hint',
      style: 'margin:10px 0 0;font-size:11px;line-height:1.6;opacity:.62;text-align:center',
      text: en
        ? 'Click the blank area outside the dialog, press ESC, or tap × at the top-right to close. It will not pop up again for ' + cooldownDays + ' days.'
        : '点击弹框外的空白处、按 ESC 或点右上角 × 均可关闭，关闭后 ' + cooldownDays + ' 天内不再弹出。',
    }));

    var modal = el('div', {
      class: 'mpe-modal',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'mpe-modal-title',
      tabindex: '-1',
    }, content);
    var mask = el('div', { class: 'mpe-modal-mask' }, [modal]);
    mask.addEventListener('click', function (e) { if (e.target === mask) close('normal'); });
    closeBtn.addEventListener('click', function () { close('normal'); });
    document.addEventListener('keydown', onKey);

    document.body.appendChild(mask);
    modalState.mask = mask;
    document.documentElement.setAttribute('data-mpe-modal', '1');
    try { closeBtn.focus({ preventScroll: true }); } catch (_) {}
  }

  function scheduleModal(pool) {
    if (isMemorialActive()) return;
    var now = Date.now();
    var seenVersion = readCookie('scaleos_eco_ann_seen') || safeGet('local', KEYS.modalAnnouncementSeen);
    var announcementPending = seenVersion !== CFG.modal.announcementVersion;
    var cooldownUntil = modalCooldownUntil();
    // 冷却优先：公告版本变更只影响「更新摘要」高亮，不能突破冷却
    if (now < cooldownUntil) return;
    if (safeGet('session', KEYS.modalShownSession) === '1') return;

    // 正常触发：累计可见停留满 30s，或停留 >=8s 且滚动超过 400px
    var accum = 0;
    var lastTick = Date.now();
    var fired = false;
    function fire() {
      if (fired) return;
      fired = true;
      stop();
      if (!isModalOpen() && safeGet('session', KEYS.modalShownSession) !== '1') {
        loadPool().then(function (p) { openModal(p, { highlight: announcementPending }); });
      }
    }
    function tick() {
      var t = Date.now();
      if (document.visibilityState === 'visible') accum += (t - lastTick);
      lastTick = t;
      if (accum >= CFG.modal.dwellMs) fire();
    }
    var interval = setInterval(tick, 1000);
    function stop() {
      clearInterval(interval);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onVis);
    }
    function onScroll() {
      if (accum < CFG.modal.minDwellForScrollMs) return;
      var y = window.pageYOffset || document.documentElement.scrollTop || document.body.scrollTop || 0;
      if (y >= CFG.modal.scrollThresholdPx) fire();
    }
    function onVis() { lastTick = Date.now(); }
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onVis);
  }

  /* ---------------------------------------------- menu decoration (task 4) */

  var DESC_BY_HREF = [
    { re: /\/ai-news(\b|\/|$)/, zh: '精选快讯·热点Top10·重置监控·Token羊毛', en: 'AI daily brief · Codex reset monitor · free token perks' },
    { re: /\/blog(\b|\/|$)/, zh: '鸿枫原创工程文章与技术复盘', en: 'Engineering field notes & original articles' },
    { re: /\/software(\b|\/|$)/, zh: '精选 AI 效率工具与开源软件清单', en: 'Curated AI productivity tools & software picks' },
    { re: /\/ai-tools(\b|\/|$)/, zh: '精选AI工具导航', en: 'Curated AI tools directory' },
    { re: /\/prompts(\b|\/|$)/, zh: '编程·去AI 味·学习·生图·视频高标准模板...', en: 'High-standard prompt templates for coding, writing, image & video' },
    { re: /\/github-rank(\b|\/|$)/, zh: '日/周/月飙升榜与 AI新星开源项目推荐', en: 'Daily / weekly / monthly trending & AI rising-star repos' },
    { re: /\/works(\b|\/|$)/, zh: '全部作品矩阵与在线应用入口', en: 'Full portfolio matrix & online apps' },
    { re: /\/methodology(\b|\/|$)/, zh: '工程方法论与工作流实践', en: 'Engineering methodology & workflow practices' },
    { re: /\/sponsors(\b|\/|$)/, zh: '赞助伙伴与生态合作', en: 'Sponsors & ecosystem partners' },
    { re: /\/ai-game-vault|\/ai-game-box/, zh: '500+ AI 创意网页游戏盒子 · 即点即玩', en: '500+ AI creative web games, play instantly' },
    { re: /\/model-atlas/, zh: '多模型能力图谱与作品盒子', en: 'Model capability atlas & works vault' },
    { re: /#(overview|hero|home)$/, zh: '项目概览与核心能力', en: 'Overview & core capabilities' },
    { re: /#(install|download|start|quickstart)/, zh: '安装与快速上手', en: 'Install & quick start' },
    { re: /#(catalog|skills|features|modules|plugins)/, zh: '功能模块与目录总览', en: 'Modules & catalog overview' },
    { re: /#(learn|tutorial|tutorials|docs|guide|guides)/, zh: '上手教程与实战示例', en: 'Tutorials & practical guides' },
    { re: /#(roadmap)/, zh: '版本路线图与后续计划', en: 'Roadmap & what is next' },
    { re: /#(changelog|releases|release)/, zh: '版本更新记录', en: 'Release notes & changelog' },
    { re: /#(faq)/, zh: '常见问题解答', en: 'Frequently asked questions' },
    { re: /#(guestbook|feedback)/, zh: '问题反馈与留言交流', en: 'Feedback & guestbook' },
    { re: /#(sponsor|partners|partner)/, zh: '赞助与伙伴计划', en: 'Sponsor & partner program' },
    { re: /#(worksMatrix|works-matrix|works)/, zh: '同作者作品矩阵', en: 'Portfolio matrix by the author' },
    { re: /#(friends|links)/, zh: '友情链接与生态伙伴', en: 'Friend links & ecosystem' },
    { re: /#(community|content-system|support|contact)/, zh: '公众号 / 交流群 / 社区入口', en: 'Community & support channels' },
    { re: /#(architecture|memory)/, zh: '记忆架构与工作原理', en: 'Memory architecture & how it works' },
    { re: /#(studio|dashboard|playground)/, zh: '可视化工作台与实时演示', en: 'Visual studio & live demo' },
    { re: /#(agents|agent)/, zh: 'Agent 集成与协作方式', en: 'Agent integration & collaboration' },
    { re: /#(cli|command)/, zh: '命令行安装与常用命令', en: 'CLI install & commands' },
    { re: /#(resources|knowledge)/, zh: '知识库与扩展资源', en: 'Knowledge base & resources' },
    { re: /#(contributing|contribute)/, zh: '参与贡献与开发指南', en: 'Contributing & dev guide' },
    { re: /#(license)/, zh: '开源协议与使用条款', en: 'License & terms' },
    { re: /#(patrons|donate|donation)/, zh: '赞助者与支持者名单', en: 'Patrons & supporters' },
    { re: /docs\.html/, zh: '完整文档中心与使用手册', en: 'Full documentation & handbook' },
    { re: /github\.com/, zh: '源码仓库与 Star 支持', en: 'Source repository & Star support' },
    // hash 路由站点（ai-game-box 等）
    { re: /^#\/?library\b/, zh: '全部游戏与筛选浏览', en: 'Browse all games' },
    { re: /^#\/?deals\b/, zh: '限免、漏洞与福利情报', en: 'Freebies, deals & alerts' },
    { re: /^#\/?assets\b/, zh: '素材与 AI 创作资源合集', en: 'Assets & creative resources' },
    { re: /^#\/?skills\b/, zh: 'Agent 接入与技能扩展', en: 'Agent integration & skills' },
    { re: /^#\/?models\b/, zh: '主流模型能力与价格对照', en: 'Model capability comparison' },
    { re: /^#\/?about\b/, zh: '项目背景与作者信息', en: 'About & author' },
    { re: /^#\/?sponsors\b/, zh: '赞助伙伴与生态合作', en: 'Sponsors & partners' },
  ];

  function descForAnchor(a) {
    var en = isEn();
    var href = a.getAttribute('href') || '';
    var txt = (a.textContent || '').trim();
    var key = a.getAttribute('data-i18n') || '';
    var jump = a.getAttribute('data-jump') || '';
    if (jump) {
      if (/works/i.test(jump)) return en ? 'Portfolio matrix by the author' : '同作者作品矩阵';
      if (/friend/i.test(jump)) return en ? 'Friend links & ecosystem' : '友情链接与生态伙伴';
    }
    var match;
    for (var i = 0; i < DESC_BY_HREF.length; i++) {
      if (DESC_BY_HREF[i].re.test(href)) {
        match = DESC_BY_HREF[i];
        return en ? match.en : match.zh;
      }
    }
    // 文本关键词兜底（覆盖各站内联导航：游戏库 / 免费情报 / 资源库 / 模型对照 等）
    var map = [
      { k: ['游戏库', 'library', 'games'], zh: '全部游戏与筛选浏览', en: 'Browse all games' },
      { k: ['免费情报', 'deals', '免费'], zh: '限免、漏洞与福利情报', en: 'Freebies, deals & alerts' },
      { k: ['资源库', 'assets', '资源'], zh: '素材与 AI 创作资源合集', en: 'Assets & creative resources' },
      { k: ['agent 接入', 'agent', 'skills', '技能'], zh: 'Agent 接入与技能扩展', en: 'Agent integration & skills' },
      { k: ['模型对照', 'models', '模型'], zh: '主流模型能力与价格对照', en: 'Model capability comparison' },
      { k: ['赞助', 'sponsor', 'partner'], zh: '赞助伙伴与生态合作', en: 'Sponsors & partners' },
      { k: ['关于', 'about'], zh: '项目背景与作者信息', en: 'About & author' },
      { k: ['公告', 'news', 'updates'], zh: '站点公告与更新动态', en: 'Announcements & updates' },
      { k: ['留言', 'guestbook'], zh: '访客留言与建议', en: 'Guestbook' },
      { k: ['faq'], zh: '常见问题解答', en: 'FAQ' },
      { k: ['教程', 'tutorial', 'learn'], zh: '上手教程与实战示例', en: 'Tutorials' },
      { k: ['路线图', 'roadmap'], zh: '版本路线图与后续计划', en: 'Roadmap' },
      { k: ['更新日志', 'changelog', 'releases'], zh: '版本更新记录', en: 'Changelog' },
      { k: ['社区', 'community'], zh: '公众号 / 交流群 / 社区入口', en: 'Community channels' },
    ];
    var hay = (txt + ' ' + key).toLowerCase();
    for (var j = 0; j < map.length; j++) {
      for (var m = 0; m < map[j].k.length; m++) {
        if (hay.indexOf(map[j].k[m].toLowerCase()) !== -1) return en ? map[j].en : map[j].zh;
      }
    }
    return '';
  }

  // 注入项沿用宿主菜单锚点的视觉：状态/交互类不复制，前缀装饰（编号、箭头等）按模板克隆
  var MPE_STATE_CLASS = /^(active|is-active|current|is-current|selected|is-selected|open|is-open|opened|hover|focus|focus-visible|expanded|show|is-show|visible|router-link-active|router-link-exact-active|nav-jump|has-active)$/i;
  var MPE_DECOR_CLASS = /(^|[\s_-])(num|number|idx|index|icon|ico|arrow|prefix|bullet|dot|badge)([\s_-]|$)/i;
  var MPE_GROUP_SELECTOR = '.nav-more-head, .nav-more-group, .nav-more-label, .nav-menu-k, .ms-master-menu-head, .mpe-menu-group';

  function isInjectedAnchor(a) {
    return !!(a && a.nodeType === 1 && (a.classList.contains('mpe-master-link') || a.hasAttribute('data-mpe-injected')));
  }

  function hasDecorPrefix(a) {
    try {
      var first = a && a.firstElementChild;
      if (!first) return false;
      var cls = String(first.className || '');
      if (/mpe-/.test(cls) || first.hasAttribute('data-nav') || first.hasAttribute('data-i18n')) return false;
      return MPE_DECOR_CLASS.test(cls);
    } catch (_) { return false; }
  }

  function attachDesc(a, desc) {
    if (!a || !desc) return;
    if (a.querySelector(':scope > .mpe-nav-desc')) return;
    // 若锚点里已有 <small> 描述则不重复添加
    if (a.querySelector('small')) return;
    // 站点 i18n 常用 el.textContent = dict[key] 覆盖整个锚点，会把追加的小字一起吞掉。
    // 若锚点自带 data-i18n，先把原始文本搬进一个带 data-i18n 的标题 span，让小字得以保留。
    if (a.getAttribute('data-i18n') && !a.querySelector(':scope > .mpe-nav-title')) {
      var i18nKey = a.getAttribute('data-i18n');
      var label = el('span', { class: 'mpe-nav-title', 'data-i18n': i18nKey });
      label.textContent = (a.textContent || '').trim();
      a.textContent = '';
      a.removeAttribute('data-i18n');
      a.appendChild(label);
    }
    a.appendChild(el('span', { class: 'mpe-nav-desc', text: desc }));
    a.classList.add('mpe-has-desc');
    if (hasDecorPrefix(a)) a.classList.add('mpe-has-prefix');
  }

  /* ---------------------------------------------- nav menus (scrollable + host-matched) */

  var MENU_SELECTOR = '.nav-more-menu, #masterNavMenu, #navMoreMenu, #navDrawerList, .nav-more-panel, .nav-menu, #msMasterNavMenu, .ms-master-nav-menu, [class*="dropdown"] [class*="menu"], [class*="megamenu"], [class*="submenu"]';
  var MENU_EXCLUDE_ANCESTOR = '.ms-fed-foot, .mp-fed-foot, .mpe-cross, .mpe-modal, .mpe-lg-modal, .mpe-toast, .mpe-mm-menu, .mpe-mm';

  function isMasterHostname(host) {
    var h = String(host || '').toLowerCase();
    return h === 'hongmaple.top' || h === 'scale-os.hongmaple.top';
  }

  function masterPathKey(href) {
    var u;
    try { u = new URL(href, location.href); } catch (_) { return ''; }
    if (!u || !isMasterHostname(u.hostname)) return '';
    return u.pathname.replace(/\/+$/, '') || '/';
  }

  function isRealMenu(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.closest('footer')) return false;
    if (node.closest(MENU_EXCLUDE_ANCESTOR)) return false;
    var tag = node.tagName;
    if (tag === 'P' || tag === 'SPAN' || tag === 'LI' || tag === 'DD' || tag === 'DT' || tag === 'BODY' || tag === 'MAIN' || /^H[1-6]$/.test(tag)) return false;
    if (node.querySelector('footer')) return false;
    return node.querySelectorAll('a[href]').length >= 2;
  }

  // 取宿主菜单里的原生锚点作模板：复制其 class（让注入项继承站点自己的字号/字重/内边距/hover/箭头），
  // 并识别 ::after 箭头与编号前缀等装饰，避免注入项吃「菜单容器」的默认字号而与原生项大小不一。
  function pickAnchorTemplate(menu) {
    var anchors = Array.prototype.slice.call(menu.querySelectorAll('a[href]'));
    var native = anchors.filter(function (a) { return !isInjectedAnchor(a); });
    if (!native.length) return null;
    var tpl = null;
    for (var i = 0; i < native.length; i++) {
      if (masterPathKey(native[i].getAttribute('href') || '')) { tpl = native[i]; break; }
    }
    if (!tpl) tpl = native[native.length - 1];
    var classes = [];
    try {
      Array.prototype.forEach.call(tpl.classList, function (c) {
        if (!c || /^mpe-/.test(c) || MPE_STATE_CLASS.test(c)) return;
        if (classes.indexOf(c) === -1) classes.push(c);
      });
    } catch (_) {}
    var hasArrowAfter = false;
    var padRight = '11px';
    var prefixGap = '8px';
    try {
      var aft = getComputedStyle(tpl, '::after');
      var content = aft ? String(aft.content || '') : '';
      hasArrowAfter = !!content && content !== 'none' && content !== 'normal' && content !== '""' && content !== "''" && /[↗→›»]/.test(content);
      var tcs = getComputedStyle(tpl);
      if (tcs && tcs.paddingRight && tcs.paddingRight !== '0px') padRight = tcs.paddingRight;
      if (tcs && tcs.columnGap && tcs.columnGap !== 'normal') prefixGap = tcs.columnGap;
    } catch (_) {}
    var decorClass = '';
    var decorTag = 'span';
    var decorText = '↗';
    try {
      for (var k = 0; k < tpl.children.length; k++) {
        var ch = tpl.children[k];
        var ccl = String(ch.className || '');
        if (ccl.indexOf('mpe-') !== -1 || ch.tagName === 'SMALL') break;
        if (ccl && MPE_DECOR_CLASS.test(ccl)) {
          decorClass = ccl;
          decorTag = ch.tagName.toLowerCase();
          var dt = (ch.textContent || '').trim();
          if (/^[↗→›»]/.test(dt)) decorText = dt.slice(0, 2);
          break;
        }
      }
    } catch (_) {}
    return {
      classes: classes,
      hasArrowAfter: hasArrowAfter,
      padRight: padRight,
      prefixGap: prefixGap,
      decorClass: decorClass,
      decorTag: decorTag,
      decorText: decorText,
    };
  }

  function createMasterAnchor(item, en, tpl) {
    var cls = ['mpe-master-link', 'mpe-has-desc'];
    if (tpl && tpl.classes && tpl.classes.length) cls = cls.concat(tpl.classes);
    var children = [];
    var inlineArrow = true;
    if (tpl && tpl.decorClass) {
      children.push(el(tpl.decorTag || 'span', { class: tpl.decorClass, text: tpl.decorText || '↗' }));
      cls.push('mpe-has-prefix');
      inlineArrow = false;
    }
    // 模板自带的悬停箭头（如 atlas 的 .nav-more-link::after）由宿主伪元素出箭头，不再重复拼文本箭头
    if (tpl && tpl.hasArrowAfter) inlineArrow = false;
    var label = en ? item.labelEn : item.label;
    children.push(el('span', { class: 'mpe-nav-title', text: inlineArrow ? label + ' ↗' : label }));
    children.push(el('span', { class: 'mpe-nav-desc', text: en ? item.descEn : item.desc }));
    return el('a', {
      href: MASTER_ORIGIN + item.path,
      target: '_blank',
      rel: 'noopener noreferrer',
      class: cls.join(' '),
      'data-mpe-injected': item.id,
    }, children);
  }

  // 若天然主站入口与注入项在容器内连续相邻，把分组标题放到整段主站入口之前（而不是只罩住新补的几条）
  function findMasterBlockStart(firstInjected) {
    if (!firstInjected || !firstInjected.parentNode) return null;
    var sibs = Array.prototype.slice.call(firstInjected.parentNode.children);
    var firstMaster = null;
    var firstMasterIdx = -1;
    var injIdx = -1;
    for (var i = 0; i < sibs.length; i++) {
      if (sibs[i] === firstInjected) { injIdx = i; break; }
      if (sibs[i].tagName !== 'A' || isInjectedAnchor(sibs[i])) continue;
      if (!firstMaster && masterPathKey(sibs[i].getAttribute('href') || '')) {
        firstMaster = sibs[i];
        firstMasterIdx = i;
      }
    }
    if (!firstMaster || injIdx < 0 || firstMasterIdx > injIdx) return null;
    for (var j = firstMasterIdx + 1; j < injIdx; j++) {
      var s = sibs[j];
      if (s.tagName === 'A' && !masterPathKey(s.getAttribute('href') || '')) return null;
    }
    return firstMaster;
  }

  function ensureGroupHeader(menu, refNode, en) {
    if (!refNode || !refNode.parentNode) return;
    var parent = refNode.parentNode;
    // 站点自带分组标签（atlas 的 p.nav-more-label、ai-game-box 的 .nav-more-head、memloom 的 .nav-menu-k 等）时不再重复注入
    if (menu.querySelector(MPE_GROUP_SELECTOR) || parent.querySelector(MPE_GROUP_SELECTOR)) return;
    var labels = menu.querySelectorAll('p, span, div, li, strong, h4, h5');
    for (var i = 0; i < labels.length; i++) {
      if (labels[i].children.length) continue;
      var txt = (labels[i].textContent || '').trim();
      if (/^(主站精选|Master\s*Picks|Master\s*Hub)$/i.test(txt)) return;
    }
    // 目标分组容器已有自己的标题元素（如 memloom 的 .nav-menu-k）时不再加标题
    var sibs = parent.children;
    for (var s = 0; s < sibs.length; s++) {
      var sb = sibs[s];
      if (sb === refNode) break;
      if (sb.tagName === 'A') continue;
      var st = (sb.textContent || '').trim();
      if (st.length > 0 && st.length <= 24 && !sb.querySelector('a[href]')) return;
    }
    var head = el(/^(UL|OL)$/.test(parent.tagName) ? 'li' : 'span', { class: 'mpe-menu-group', text: en ? 'Master Picks' : '主站精选' });
    parent.insertBefore(head, refNode);
  }

  function enhanceMenus() {
    var en = isEn();
    var menus = document.querySelectorAll(MENU_SELECTOR);
    Array.prototype.forEach.call(menus, function (menu) {
      if (!isRealMenu(menu)) return;

      var anchors = Array.prototype.slice.call(menu.querySelectorAll('a[href]'));
      var seenPaths = {};
      var lastMaster = null;
      anchors.forEach(function (a) {
        var key = masterPathKey(a.getAttribute('href') || '');
        if (key) {
          seenPaths[key] = true;
          lastMaster = a;
        }
      });

      // 仅对已含主站入口的菜单（或明确的“更多/主站”菜单）补齐缺失的主站条目，避免污染普通下拉与页面区块
      var menuSig = (menu.id || '') + ' ' + (menu.className || '').toString();
      var isMasterMenu = !!lastMaster || /nav-more-menu|masterNavMenu|navMoreMenu|navDrawerList|nav-more-panel/.test(menuSig);
      if (isMasterMenu) {
        var tpl = pickAnchorTemplate(menu);
        if (tpl) {
          // 只记录一次宿主原生值：本层给 .mpe-has-desc 加上箭头留白后，再次测量会读到被自己撑大的 padding-right
          if (tpl.hasArrowAfter && !menu.classList.contains('mpe-has-arrow-after')) {
            menu.classList.add('mpe-has-arrow-after');
            menu.style.setProperty('--mpe-arrow-r', tpl.padRight || '11px');
          }
          if (tpl.decorClass && !menu.style.getPropertyValue('--mpe-prefix-gap')) {
            menu.style.setProperty('--mpe-prefix-gap', tpl.prefixGap || '8px');
          }
        }
        var firstInjected = null;
        NAV_ITEMS.forEach(function (item) {
          var key = item.path.replace(/\/+$/, '') || '/';
          if (seenPaths[key]) return;
          var a = createMasterAnchor(item, en, tpl);
          seenPaths[key] = true;
          if (!firstInjected) firstInjected = a;
          // 跟随已有主站入口所在的容器（如 memloom 的 .nav-menu-group「Master Hub」），保持站点自己的分组结构
          if (lastMaster && lastMaster.parentNode) {
            lastMaster.parentNode.insertBefore(a, lastMaster.nextSibling);
          } else {
            menu.appendChild(a);
          }
          lastMaster = a;
        });
        if (firstInjected) {
          var blockStart = findMasterBlockStart(firstInjected);
          ensureGroupHeader(menu, blockStart || firstInjected, en);
        }
      }

      // 为菜单内链接补充一行小字描述（幂等，自愈：站点脚本重绘导致小字丢失时会补回）
      Array.prototype.forEach.call(menu.querySelectorAll('a[href]'), function (a) {
        if (a.querySelector(':scope > .mpe-nav-desc')) return;
        var d = descForAnchor(a);
        if (!d) return;
        a.setAttribute('data-mpe-desc', '1');
        attachDesc(a, d);
      });

      if (!menu.classList.contains('mpe-menu')) menu.classList.add('mpe-menu');
    });
  }

  // 兼容旧调用名
  function decorateMenus() {
    enhanceMenus();
  }

  // 语言切换（html[lang] 变化）后重建菜单小字与主站条目，保证中英文一致
  var lastEn = null;
  function refreshMenusForLang() {
    Array.prototype.forEach.call(document.querySelectorAll('.mpe-master-link'), function (a) {
      if (a.parentNode) a.parentNode.removeChild(a);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.mpe-menu-group'), function (g) {
      if (g.parentNode) g.parentNode.removeChild(g);
    });
    Array.prototype.forEach.call(document.querySelectorAll('a.mpe-has-desc > .mpe-nav-desc'), function (sp) {
      var a = sp.parentNode;
      if (!a) return;
      a.removeChild(sp);
      a.classList.remove('mpe-has-desc', 'mpe-has-prefix');
      a.removeAttribute('data-mpe-desc');
    });
    enhanceMenus();
  }

  function watchLang() {
    try {
      if (window.__MAPLE_ECO_LANG_WATCH__) return;
      window.__MAPLE_ECO_LANG_WATCH__ = true;
      lastEn = isEn();
      var mo = new MutationObserver(function () {
        var en = isEn();
        if (en === lastEn) return;
        lastEn = en;
        refreshMenusForLang();
      });
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    } catch (_) {}
  }

  // SPA 站点会重绘导航（把注入的按钮/小字一起清掉），观察 DOM 变化并自愈
  function watchMenuMutations() {
    try {
      if (window.__MAPLE_ECO_MENU_WATCH__ || !window.MutationObserver) return;
      window.__MAPLE_ECO_MENU_WATCH__ = true;
      var timer = null;
      var mo = new MutationObserver(function () {
        if (timer) return;
        timer = setTimeout(function () {
          timer = null;
          try {
            enhanceMenus();
            injectMasterMenuFallback();
          } catch (_) {}
        }, 500);
      });
      mo.observe(document.body || document.documentElement, { childList: true, subtree: true });
    } catch (_) {}
  }

  function isVisibleHost(el) {
    if (!el) return false;
    try {
      var r = el.getBoundingClientRect();
      if (r.width < 24 || r.height < 12) return false;
      if (r.right < 0 || r.bottom < 0 || r.left > (window.innerWidth || 1200)) return false;
      var cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return false;
      return true;
    } catch (_) { return false; }
  }

  function pickFallbackHost() {
    var header = document.querySelector('header');
    var navs = Array.prototype.slice.call(document.querySelectorAll('nav'));
    var linkNav = null;
    for (var i = 0; i < navs.length; i++) {
      if (navs[i].querySelectorAll('a[href]').length >= 2 && isVisibleHost(navs[i])) { linkNav = navs[i]; break; }
    }
    if (linkNav) return linkNav;
    if (header && isVisibleHost(header)) return header;
    for (var j = 0; j < navs.length; j++) {
      if (isVisibleHost(navs[j])) return navs[j];
    }
    // 站点把旧 header 移出屏幕（如 -9999px）时不注入，避免生成不可见按钮
    return null;
  }

  // 顶部固定/吸顶条（赞助轮播、公告条等）压住菜单顶部时，返回这些条的最低边；没有遮挡返回 0
  function topOccluderBottom(rect, menu) {
    var max = 0;
    var bars = document.querySelectorAll('.mdc-u-bar, [data-mdc-role], .sponsor-ribbon, .partner-strip, .mpe-rail, .mpe-announce');
    Array.prototype.forEach.call(bars, function (b) {
      if (b === menu || b.contains(menu) || menu.contains(b)) return;
      var c = getComputedStyle(b);
      if (c.position !== 'fixed' && c.position !== 'sticky') return;
      if (c.display === 'none' || c.visibility === 'hidden') return;
      var br = b.getBoundingClientRect();
      if (br.width < 40 || br.height < 8) return;
      if (br.right <= rect.left || br.left >= rect.right) return;
      if (br.bottom <= rect.top + 2 || br.top >= Math.min(rect.bottom, rect.top + 160)) return;
      if (br.bottom > max) max = br.bottom;
    });
    return max;
  }

  // 菜单越出视口（窄屏 header 横向滚动时常见）时，固定到视口内并允许滚动
  function clampMenusToViewport() {
    try {
      var vw = window.innerWidth || document.documentElement.clientWidth || 390;
      var vh = window.innerHeight || document.documentElement.clientHeight || 700;
      var list = document.querySelectorAll('.mpe-menu, .mpe-mm-menu, .nav-more-menu, .nav-menu, .nav-more-panel, #msMasterNavMenu');
      Array.prototype.forEach.call(list, function (m) {
        if (m.hidden) return;
        var cs = getComputedStyle(m);
        if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return;
        if (cs.position === 'static') return;
        // 复位上一轮为让开顶部吸顶条加的下移量后再测量
        if (m.hasAttribute('data-mpe-shift')) {
          m.style.removeProperty('margin-top');
          m.removeAttribute('data-mpe-shift');
        }
        var r = m.getBoundingClientRect();
        if (r.width < 40 || r.height < 20) return;
        // 顶部被吸顶条压住时把菜单下移让开（否则前几条永远被盖住）
        var occl = topOccluderBottom(r, m);
        if (occl > r.top + 2 && occl < r.bottom - 40) {
          var shift = Math.ceil(occl - r.top + 6);
          m.style.setProperty('margin-top', shift + 'px', 'important');
          m.setAttribute('data-mpe-shift', String(shift));
          r = m.getBoundingClientRect();
        }
        // 垂直方向：菜单底部超出视口（高菜单 + 低锚点，常见于注入主站条目后的子站长菜单）时，限制高度改为内部滚动
        if (r.bottom > vh - 8) {
          var avail = Math.max(180, Math.floor(vh - 8 - Math.max(8, r.top)));
          if (Math.abs(r.height - avail) > 4) {
            m.style.setProperty('max-height', avail + 'px', 'important');
            m.style.setProperty('overflow-y', 'auto', 'important');
            m.classList.add('mpe-menu-vfix');
          }
        }
        if (r.left >= 4 && r.right <= vw - 4) return;
        // 水平越界时只做平移收进视口，并保留菜单自身宽度（不要把窄下拉拉成通栏）
        var top = Math.max(8, Math.min(Math.round(r.top), vh - 140));
        var w = Math.min(Math.ceil(r.width), vw - 16);
        var left = Math.max(8, Math.min(Math.round(r.left), vw - 8 - w));
        m.style.setProperty('position', 'fixed', 'important');
        m.style.setProperty('left', left + 'px', 'important');
        m.style.setProperty('right', 'auto', 'important');
        m.style.setProperty('top', top + 'px', 'important');
        m.style.setProperty('width', w + 'px', 'important');
        m.style.setProperty('min-width', '0', 'important');
        m.style.setProperty('max-width', 'none', 'important');
        m.style.setProperty('transform', 'none', 'important');
        m.style.setProperty('max-height', Math.max(200, vh - top - 12) + 'px', 'important');
        m.classList.add('mpe-menu-fix');
      });
    } catch (_) {}
  }

  function watchMenuViewport() {
    try {
      if (window.__MAPLE_ECO_MENU_VP__) return;
      window.__MAPLE_ECO_MENU_VP__ = true;
      document.addEventListener('click', function () { setTimeout(clampMenusToViewport, 90); }, true);
      document.addEventListener('keydown', function () { setTimeout(clampMenusToViewport, 90); }, true);
      window.addEventListener('resize', function () {
        Array.prototype.forEach.call(document.querySelectorAll('.mpe-menu-fix'), function (m) {
          ['position', 'left', 'right', 'top', 'width', 'min-width', 'max-width', 'transform', 'max-height'].forEach(function (k) {
            m.style.removeProperty(k);
          });
          m.classList.remove('mpe-menu-fix');
        });
        Array.prototype.forEach.call(document.querySelectorAll('.mpe-menu-vfix'), function (m) {
          ['max-height', 'overflow-y'].forEach(function (k) { m.style.removeProperty(k); });
          m.classList.remove('mpe-menu-vfix');
        });
        Array.prototype.forEach.call(document.querySelectorAll('[data-mpe-shift]'), function (m) {
          m.style.removeProperty('margin-top');
          m.removeAttribute('data-mpe-shift');
        });
        setTimeout(clampMenusToViewport, 120);
      });
    } catch (_) {}
  }

  function injectMasterMenuFallback() {
    var existing = document.querySelector('.mpe-mm');
    // 任何导航/页头里已经出现主站链接（hongmaple.top 或 scale-os.hongmaple.top 任一域名）就不再补回退按钮
    var existingInNav = false;
    Array.prototype.forEach.call(document.querySelectorAll('nav a[href], header a[href]'), function (a) {
      if (a.closest && a.closest('.mpe-mm')) return;
      if (masterPathKey(a.getAttribute('href') || '')) existingInNav = true;
    });
    if (existingInNav) {
      // 导航异步渲染出主站链接后，撤掉早先注入的回退按钮，避免重复入口
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      return;
    }
    if (existing) {
      // 站点导航异步渲染完成后，把回退按钮从页头挪进真正的导航容器，避免独占一行 / 错位覆盖正文
      var better = pickFallbackHost();
      if (better && better.tagName === 'NAV' && better !== existing.parentNode && !existing.contains(better)) {
        better.appendChild(existing);
        existing.classList.remove('mpe-mm-header');
      } else if (existing.parentNode && existing.parentNode.tagName === 'HEADER') {
        existing.classList.add('mpe-mm-header');
      }
      return;
    }
    var host = pickFallbackHost();
    if (!host) return;
    // 页头本身可能是竖向布局，避免把按钮挤到奇怪的位置
    var en = isEn();
    var menu = el('div', { class: 'mpe-mm-menu', hidden: true, role: 'menu' });
    menu.appendChild(el('span', { class: 'mpe-menu-group', text: en ? 'Master Picks' : '主站精选' }));
    NAV_ITEMS.forEach(function (item) {
      menu.appendChild(el('a', {
        href: MASTER_ORIGIN + item.path,
        target: '_blank',
        rel: 'noopener noreferrer',
        class: 'mpe-has-desc',
        role: 'menuitem',
      }, [
        el('span', { class: 'mpe-nav-title', text: (en ? item.labelEn : item.label) + ' ↗' }),
        el('span', { class: 'mpe-nav-desc', text: en ? item.descEn : item.desc }),
      ]));
    });
    var btn = el('button', {
      type: 'button',
      class: 'mpe-mm-btn',
      'aria-haspopup': 'true',
      'aria-expanded': 'false',
      text: (en ? 'Master Picks' : '主站推荐') + ' ▾',
    });
    function close() {
      if (menu.hidden) return;
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    }
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = !menu.hidden;
      menu.hidden = open ? true : false;
      btn.setAttribute('aria-expanded', open ? 'false' : 'true');
    });
    document.addEventListener('click', function () { close(); });
    document.addEventListener('keydown', function (e) {
      if (e && (e.key === 'Escape' || e.key === 'Esc')) close();
    });
    var wrap = el('div', { class: 'mpe-mm' + (host.tagName === 'HEADER' ? ' mpe-mm-header' : '') }, [btn, menu]);
    host.appendChild(wrap);
  }

  /* ---------------------------------------------- cross flow & Fenghu persona */

  var FALLBACK_SITE_PERSONA = {
    'scale-os': 'default',
    general: 'default',
    memloom: 'memloom',
    maplesky: 'maplesky',
    'holiday-engine': 'holiday-engine',
    'beacon-of-ash': 'beacon-of-ash',
    chessverse: 'chessverse',
    'ai-game-box': 'arcade',
    'game-box': 'arcade',
    'maple-strike': 'arcade',
    'model-atlas': 'engineer',
    skills: 'engineer',
    'scale-engine': 'engineer',
    'dsh-plugin-pack': 'engineer',
    'magpie-plugin-pack': 'engineer',
    'maple-os': 'engineer',
  };

  var FALLBACK_PERSONA_LABELS = {
    default: { labelZh: '枫虎 · 社区总架构师', labelEn: 'Fenghu · Community Architect', propZh: '手持红枫叶' },
    memloom: { labelZh: '枫虎 · Memloom 记忆守望者', labelEn: 'Fenghu · Memory Keeper', propZh: '护目镜 + 发光记忆晶体' },
    maplesky: { labelZh: '枫虎 · MapleSky 气象观测员', labelEn: 'Fenghu · Weather Observer', propZh: '透明晴雨伞 + 风向叶' },
    'holiday-engine': { labelZh: '枫虎 · 拼假出行规划师', labelEn: 'Fenghu · Holiday Planner', propZh: '墨镜 + 小旅行包' },
    'beacon-of-ash': { labelZh: '枫虎 · 灰烬旅人', labelEn: 'Fenghu · Ash Wanderer', propZh: '暗灰斗篷 + 微光短刃' },
    chessverse: { labelZh: '枫虎 · 弈界棋手', labelEn: 'Fenghu · Chess Strategist', propZh: '手执黑白双子' },
    arcade: { labelZh: '枫虎 · 游戏竞技玩家', labelEn: 'Fenghu · Arcade Challenger', propZh: '复古手柄 + 战术目镜' },
    engineer: { labelZh: '枫虎 · 开源工程建造者', labelEn: 'Fenghu · Open-Source Builder', propZh: '工程目镜 + 星图扳手' },
  };

  function detectSiteId() {
    try {
      var explicit = window.__MAPLE_ECO_SITE__ || SCRIPT_SITE || document.documentElement.getAttribute('data-site') || '';
      if (explicit) return String(explicit).toLowerCase();
      var host = (location.hostname || '').toLowerCase();
      if (/aigv|ai-game|game-box/.test(host)) return 'ai-game-box';
      if (/atlas/.test(host)) return 'model-atlas';
      if (/weather|maplesky/.test(host)) return 'maplesky';
      if (/skills/.test(host)) return 'skills';
      if (/memloom/.test(host)) return 'memloom';
      if (/magpie/.test(host)) return 'magpie-plugin-pack';
      if (/dsh/.test(host)) return 'dsh-plugin-pack';
      if (/strike|blacksite/.test(host)) return 'maple-strike';
      if (/scale-engine/.test(host)) return 'scale-engine';
      if (/maple-os/.test(host)) return 'maple-os';
      if (/beacon|ash/.test(host)) return 'beacon-of-ash';
      if (/chess/.test(host)) return 'chessverse';
      if (/pinjia|holiday/.test(host)) return 'holiday-engine';
      return 'general';
    } catch (_) {
      return 'general';
    }
  }

  function resolveFenghuPersona(siteId) {
    var sid = String(siteId || detectSiteId() || 'general').toLowerCase();
    var fb = getFallbackPayload();
    var bundle = fb && fb.fenghuPersonas && typeof fb.fenghuPersonas === 'object' ? fb.fenghuPersonas : null;
    var map = (bundle && bundle.siteToPersona) || FALLBACK_SITE_PERSONA;
    var personaId = map[sid] || FALLBACK_SITE_PERSONA[sid] || 'default';
    var entry = bundle && bundle.personas && bundle.personas[personaId];
    var labels = FALLBACK_PERSONA_LABELS[personaId] || FALLBACK_PERSONA_LABELS.default;
    return {
      siteId: sid,
      personaId: personaId,
      labelZh: (entry && entry.labelZh) || labels.labelZh,
      labelEn: (entry && entry.labelEn) || labels.labelEn,
      propZh: (entry && entry.propZh) || labels.propZh,
      svg: (entry && typeof entry.svg === 'string' && entry.svg.indexOf('<svg') === 0) ? entry.svg : '',
    };
  }

  function makeFenghuNode(sizeClass, siteId) {
    if (isMemorialActive()) return null;
    var info = resolveFenghuPersona(siteId);
    var en = isEn();
    var label = en ? info.labelEn : info.labelZh;
    var src = info.svg
      ? ('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(info.svg))
      : (MASTER_ORIGIN + '/brand/fenghu.svg');
    return el('span', {
      class: 'mpe-fenghu-slot ' + (sizeClass || 'mpe-fenghu-peek'),
      'data-mpe-fenghu': info.personaId,
      'data-mpe-site': info.siteId,
      title: label,
    }, [
      el('img', {
        src: src,
        alt: label,
        width: sizeClass === 'mpe-fenghu-avatar' ? 48 : 34,
        height: sizeClass === 'mpe-fenghu-avatar' ? 48 : 34,
        decoding: 'async',
      }),
    ]);
  }

  function crossFlowLinks(siteId) {
    var en = isEn();
    var m = MASTER_ORIGIN;
    var githubProfile = 'https://github.com/hongmaple0820';
    if (siteId === 'ai-game-box' || siteId === 'game-box') {
      return [
        { label: en ? 'Workflow ecosystem' : '工作流生态', href: m + '/methodology' },
        { label: en ? 'Memloom memory OS' : 'Memloom 记忆 OS', href: m + '/works#memloom' },
        { label: en ? 'Maple Skills' : 'Maple Skills 技能包', href: m + '/skills' },
        { label: en ? 'Star on GitHub' : 'GitHub 求 Star', href: githubProfile },
      ];
    }
    if (siteId === 'skills' || siteId === 'memloom' || siteId === 'scale-engine' || siteId === 'magpie-plugin-pack' || siteId === 'dsh-plugin-pack') {
      return [
        { label: en ? 'Prompt library' : 'Prompt 提示词库', href: m + '/prompts' },
        { label: en ? 'Works matrix' : '作品矩阵', href: m + '/works' },
        { label: en ? 'Workflow methodology' : '工作流生态', href: m + '/methodology' },
        { label: en ? 'GitHub trending' : 'GitHub 排行榜', href: m + '/github-rank' },
      ];
    }
    return [
      { label: en ? 'Works vault' : '作品盒子', href: m + '/works' },
      { label: en ? 'Prompt library' : 'Prompt 提示词库', href: m + '/prompts' },
      { label: en ? 'Workflow ecosystem' : '工作流生态', href: m + '/methodology' },
      { label: en ? 'Star on GitHub' : 'GitHub 求 Star', href: githubProfile },
    ];
  }

  function injectCommunityService() {
    if (isMemorialActive()) return;
    if (/scale-os\.hongmaple\.top$/i.test(location.hostname || '')) return;
    var targets = [];
    var community = document.querySelector('#community');
    if (community) {
      targets.push({ host: community, target: community.querySelector('.container') || community.querySelector('.wrap') || community });
    }
    var aboutView = document.querySelector('#view-about');
    if (aboutView) {
      targets.push({ host: aboutView, target: aboutView.querySelector('.about-grid') || aboutView });
    }
    if (!targets.length) return;
    var en = isEn();
    for (var i = 0; i < targets.length; i++) {
      var host = targets[i].host;
      if (host.querySelector('.mpe-service-card')) continue;
      var card = el('div', { class: 'mpe-service-card' }, [
        el('div', { class: 'mpe-service-card-head' }, [
          el('strong', { text: en ? 'CUSTOM DEVELOPMENT · PAID PROJECTS' : '接单与定制开发 · 付费合作' }),
          el('span', { class: 'mpe-service-card-tag', text: en ? 'Scope first · Written quote · Milestone delivery' : '先沟通范围 · 书面报价 · 按里程碑交付' }),
        ]),
        el('p', { text: en
          ? 'Beyond open-source works, hongmaple also takes on paid projects: AI app & agent engineering, web apps and official sites, open-source customization & self-hosting, data visualization, developer tools, and technical consulting / architecture review. Engagement: fixed-scope delivery, milestone collaboration, ongoing advisory, open-source customization.'
          : '除开源作品外，鸿枫也承接付费定制项目：AI 应用与 Agent 工程化、Web 应用与官网、开源项目定制与私有化部署、数据可视化、开发者工具，以及技术咨询与架构评审。合作方式支持整包交付、里程碑协作、长期技术顾问与开源二次开发；先沟通范围，1–3 个工作日内给出书面方案与报价，按里程碑交付。' }),
        el('p', { text: en
          ? 'Contact: WeChat mapleCx330 (mention "custom dev") · QQ 2496155694 · Email 2496155694@qq.com'
          : '咨询入口：微信 mapleCx330（备注「定制开发」）· QQ 2496155694 · 邮箱 2496155694@qq.com' }),
        el('div', { class: 'mpe-service-card-links' }, [
          el('a', {
            class: 'mpe-service-card-btn',
            href: MASTER_ORIGIN + '/about#custom-dev',
            target: '_blank',
            rel: 'noopener noreferrer',
            text: en ? 'View scope & contact →' : '查看服务范围与咨询入口 →',
          }),
          el('a', {
            class: 'mpe-service-card-btn is-ghost',
            href: 'mailto:' + COMMUNITY_LINKS.email + '?subject=' + encodeURIComponent(en ? 'Custom development inquiry' : '定制开发咨询 · 需求简述'),
            text: en ? 'Email your brief' : '发送需求邮件',
          }),
        ]),
      ]);
      targets[i].target.appendChild(card);
    }
  }

  function injectCrossFlow() {
    if (document.querySelector('.mpe-cross')) return;
    if (/scale-os\.hongmaple\.top$/i.test(location.hostname || '')) return;
    var siteId = detectSiteId();
    var links = crossFlowLinks(siteId);
    var en = isEn();
    var persona = resolveFenghuPersona(siteId);
    var fenghuPeek = makeFenghuNode('mpe-fenghu-peek', siteId);
    var brandMeta = el('div', { class: 'mpe-cross-meta' }, [
      el('span', { class: 'mpe-cross-title', text: en ? 'EXPLORE THE ECOSYSTEM' : '继续逛逛鸿枫的生态' }),
      !isMemorialActive()
        ? el('span', { class: 'mpe-cross-persona', text: en ? persona.labelEn : persona.labelZh })
        : null,
    ]);
    var brandBlock = el('div', { class: 'mpe-cross-brand' }, fenghuPeek ? [fenghuPeek, brandMeta] : [brandMeta]);
    var box = el('div', { class: 'mpe-cross' }, [
      el('div', { class: 'mpe-cross-inner' }, [
        brandBlock,
        el('div', { class: 'mpe-cross-links' }, links.map(function (l) {
          return el('a', { href: l.href, target: '_blank', rel: 'noopener noreferrer', text: l.label + ' ↗' });
        })),
      ]),
    ]);
    var footer = document.querySelector('footer');
    if (footer && footer.parentNode) {
      footer.parentNode.insertBefore(box, footer);
    } else {
      document.body.appendChild(box);
    }
  }

  /* --------------------------------------------------------------- link guard */
  /*
   * 全子站 / 插件面板统一外链安全护栏（方案 B · 客户端同步启发式，零网络、fail-open）：
   * - 文档级冒泡监听站外 <a href="http(s)://..."> 点击（自有域 hongmaple.top 与同源放行，
   *   尊重 defaultPrevented / data-link-guard="skip" / download / 中键右键）
   * - 同步判定（不请求主站 API、不打开占位页、不包装 window.open）：
   *   · 高危协议（javascript: / data: / vbscript: / file: / blob: 等）→ 直接阻止，不提供继续入口
   *   · 含 userinfo（@）伪装 / 指向本机·内网保留地址 → 弹提示框说明原因，由您选择「返回」或「仍然前往」
   *   · 其余外部链接直接放行，零等待
   * - 「仍然前往」统一经主站 /go?u=<encoded> 中间页展示真实目标后再跳转
   */

  var LG = (function () {
    var installed = false;
    var modalMask = null;
    var escHandler = null;
    var OWN_DOMAIN = 'hongmaple.top';
    var DANGEROUS_SCHEMES = {
      'javascript:': 1, 'data:': 1, 'vbscript:': 1, 'file:': 1, 'blob:': 1, 'about:': 1,
      'chrome:': 1, 'chrome-extension:': 1, 'moz-extension:': 1, 'jar:': 1, 'view-source:': 1,
      'ms-msdt:': 1, 'search-ms:': 1,
    };

    function stripHost(host) {
      var h = String(host || '').trim().toLowerCase();
      if (h.charAt(0) === '[' && h.charAt(h.length - 1) === ']') h = h.slice(1, -1);
      while (h.length && h.charAt(h.length - 1) === '.') h = h.slice(0, -1);
      return h;
    }

    function isOwnHost(host) {
      var h = stripHost(host);
      return h === OWN_DOMAIN || h.slice(-(OWN_DOMAIN.length + 1)) === '.' + OWN_DOMAIN;
    }

    function isPrivateHost(host) {
      var h = stripHost(host);
      if (!h) return false;
      if (h === 'localhost' || h === 'ip6-localhost' || h === 'ip6-loopback') return true;
      if (/\.(localhost|local|internal|localdomain|home\.arpa|intranet)$/.test(h)) return true;
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
        var p = h.split('.').map(Number);
        var valid = true;
        for (var i = 0; i < 4; i++) {
          if (!(p[i] >= 0 && p[i] <= 255)) { valid = false; break; }
        }
        if (!valid) return false;
        var a = p[0];
        var b = p[1];
        if (a === 0 || a === 10 || a === 127) return true;
        if (a === 100 && b >= 64 && b <= 127) return true;
        if (a === 169 && b === 254) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 192 && b === 0 && (p[2] === 0 || p[2] === 2)) return true;
        if (a === 198 && (b === 18 || b === 19)) return true;
        if (a === 198 && b === 51 && p[2] === 100) return true;
        if (a === 203 && b === 0 && p[2] === 113) return true;
        return a >= 224;
      }
      if (h.indexOf(':') > -1) {
        if (h === '::' || h === '::1') return true;
        if (/^f[cd][0-9a-f]{0,2}:/.test(h)) return true;
        if (/^fe[89ab][0-9a-f]?:/.test(h)) return true;
        var mapped = /^::ffff:(.+)$/.exec(h);
        if (mapped) {
          if (/^\d{1,3}(\.\d{1,3}){3}$/.test(mapped[1])) return isPrivateHost(mapped[1]);
          var m = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped[1]);
          if (m) {
            var hi = parseInt(m[1], 16);
            var lo = parseInt(m[2], 16);
            return isPrivateHost(((hi >> 8) & 255) + '.' + (hi & 255) + '.' + ((lo >> 8) & 255) + '.' + (lo & 255));
          }
        }
        return false;
      }
      if (/^(0x[0-9a-f]+|\d+)$/i.test(h)) return true;
      return false;
    }

    function schemeOf(raw) {
      var m = /^([a-z][a-z0-9+.-]*):/i.exec(String(raw || '').trim());
      return m ? (m[1].toLowerCase() + ':') : '';
    }

    function dangerSchemeReason(scheme) {
      var name = scheme.replace(/:$/, '');
      return {
        code: 'unsupported-scheme',
        severity: 'danger',
        message: '仅支持 http / https 外链，已阻止 ' + name + ': 协议',
        messageEn: 'Only http / https links are allowed; ' + name + ' was blocked',
      };
    }

    /**
     * 同步判定（方案 B，fail-open）：
     * - null：无需处理（同源 / 自有域 / mailto 等无害协议 / 无法解析）
     * - { blocked: false, url, host }：普通外部链接，直接放行
     * - { blocked: true, hardBlock, url, host, reasons }：需阻止并提示（hardBlock 表示不允许继续）
     */
    function evaluate(raw) {
      if (!raw || typeof raw !== 'string') return null;
      var trimmed = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
      if (!trimmed) return null;
      var scheme = schemeOf(trimmed);
      if (scheme && DANGEROUS_SCHEMES[scheme]) {
        return {
          blocked: true,
          hardBlock: true,
          url: trimmed,
          host: scheme.replace(/:$/, '') + ':',
          reasons: [dangerSchemeReason(scheme)],
        };
      }
      if (scheme && scheme !== 'http:' && scheme !== 'https:') return null;
      var u;
      try {
        u = new URL(trimmed, location.href);
      } catch (_) {
        return null;
      }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      if (u.origin === location.origin) return null;
      var host = u.hostname.toLowerCase();
      if (isOwnHost(host)) return null;

      var reasons = [];
      if (u.username || u.password) {
        reasons.push({
          code: 'userinfo',
          severity: 'danger',
          message: '链接包含用户名或密码字段（@），可能被用于伪装真实域名',
          messageEn: 'URL contains userinfo (@) that may disguise the real host',
        });
      }
      if (isPrivateHost(host)) {
        reasons.push({
          code: 'private-host',
          severity: 'danger',
          message: '链接指向本机或内网地址，已阻止访问',
          messageEn: 'Link points to a loopback or private address and was blocked',
        });
      }
      if (reasons.length > 0) {
        return { blocked: true, hardBlock: false, url: u.toString(), host: host, reasons: reasons };
      }
      return { blocked: false, url: u.toString(), host: host };
    }

    function goUrlFor(url) {
      return MASTER_ORIGIN + CFG.linkGuard.goPath + encodeURIComponent(url);
    }

    function closeModal() {
      if (escHandler) {
        document.removeEventListener('keydown', escHandler, true);
        escHandler = null;
      }
      if (modalMask && modalMask.parentNode) modalMask.parentNode.removeChild(modalMask);
      modalMask = null;
    }

    function showModal(state) {
      closeModal();
      var en = isEn();
      var hard = !!state.hardBlock;
      var title = hard
        ? (en ? 'Link blocked for your safety' : '已为您阻止不安全的链接')
        : (en ? 'Please confirm before leaving' : '即将离开本站，请确认目标地址');
      var desc = hard
        ? (en ? 'Only standard http / https links can be opened. Script protocols and local-file links are blocked.' : '本站仅允许打开 http / https 外链，脚本协议或本地文件链接已被阻止。')
        : (en ? 'This link has unusual traits. You can go back, or continue via our in-site confirmation page.' : '该链接存在可疑特征，您可以返回，或经站内确认页继续访问。');

      var closeBtn = el('button', {
        type: 'button',
        class: 'mpe-lg-close',
        'aria-label': en ? 'Close' : '关闭',
        title: en ? 'Close' : '关闭',
        text: '×',
        onclick: closeModal,
      });

      var head = el('div', { class: 'mpe-lg-head' }, [
        el('div', { class: 'mpe-lg-icon ' + (hard ? 'mpe-lg-icon-danger' : 'mpe-lg-icon-warn'), text: hard ? '×' : '!' }),
        el('div', null, [
          el('div', { class: 'mpe-lg-title', text: title }),
          el('p', { class: 'mpe-lg-desc', text: desc }),
        ]),
      ]);

      var targetBox = el('div', { class: 'mpe-lg-target' }, [
        el('div', { class: 'mpe-lg-target-host', text: state.host }),
        el('p', { class: 'mpe-lg-target-url', text: state.url }),
      ]);

      var nodes = [closeBtn, head, targetBox];

      if (state.reasons && state.reasons.length) {
        var list = el('ul', { class: 'mpe-lg-reasons' });
        state.reasons.forEach(function (r) {
          var sev = r.severity === 'danger' ? 'danger' : (r.severity === 'warning' ? 'warning' : 'info');
          list.appendChild(el('li', { class: 'mpe-lg-reason mpe-lg-reason-' + sev }, [
            el('span', { class: 'mpe-lg-dot', text: '•' }),
            el('span', { text: en ? (r.messageEn || r.message) : (r.message || r.messageEn) }),
          ]));
        });
        nodes.push(list);
      }

      var cancelBtn = el('button', {
        type: 'button',
        class: 'mpe-lg-btn mpe-lg-btn-cancel',
        text: hard ? (en ? 'Close' : '关闭') : (en ? 'Go back' : '返回'),
        onclick: closeModal,
      });
      var actions = [cancelBtn];
      if (!hard) {
        var confirmBtn = el('button', {
          type: 'button',
          class: 'mpe-lg-btn mpe-lg-btn-primary',
          text: en ? 'Continue (confirmation page)' : '仍然前往（经确认页）',
          onclick: function () {
            var goUrl = goUrlFor(state.url);
            var newTab = state.newTab !== false;
            closeModal();
            if (newTab) {
              try { window.open(goUrl, '_blank', 'noopener,noreferrer'); } catch (_) {}
            } else {
              location.href = goUrl;
            }
          },
        });
        actions.push(confirmBtn);
      }
      nodes.push(el('div', { class: 'mpe-lg-actions' }, actions));

      var modal = el('div', { class: 'mpe-lg-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, nodes);
      modal.addEventListener('click', function (e) { e.stopPropagation(); });
      modalMask = el('div', { class: 'mpe-lg-mask', onclick: closeModal }, [modal]);
      (document.body || document.documentElement).appendChild(modalMask);
      escHandler = function (e) { if (e.key === 'Escape') closeModal(); };
      document.addEventListener('keydown', escHandler, true);
    }

    function onDocumentClick(event) {
      if (event.defaultPrevented) return;
      if (typeof event.button === 'number' && event.button !== 0) return;
      var target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      var anchor = target.closest('a[href]');
      if (!anchor) return;
      if (anchor.getAttribute('data-link-guard') === 'skip') return;
      if (anchor.hasAttribute('download')) return;
      var href = anchor.getAttribute('href') || '';
      if (!href || href.charAt(0) === '#') return;

      var verdict = evaluate(href);
      if (!verdict || !verdict.blocked) return;
      event.preventDefault();
      var targetAttr = (anchor.getAttribute('target') || '').toLowerCase();
      var wantsNewTab = targetAttr === '_blank' || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
      showModal({
        hardBlock: !!verdict.hardBlock,
        url: verdict.url,
        host: verdict.host,
        reasons: verdict.reasons,
        newTab: wantsNewTab,
      });
    }

    function injectStyle() {
      if (document.getElementById('mpe-lg-style')) return;
      var css = ''
        + '@keyframes mpe-lg-fade{from{opacity:0}to{opacity:1}}'
        + '@keyframes mpe-lg-pop{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:none}}'
        + '.mpe-lg-mask{position:fixed;inset:0;z-index:2147482200;background:var(--mpe-mask,rgba(18,16,13,.5));backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;animation:mpe-lg-fade .22s ease}'
        + '.mpe-lg-modal{position:relative;width:100%;max-width:460px;max-height:88vh;overflow-y:auto;border-radius:18px;padding:20px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;font-size:13px;line-height:1.55;background:var(--mpe-bg,#fff);color:var(--mpe-fg,#292d2f);border:1px solid var(--mpe-border,#e6dfd4);box-shadow:var(--mpe-modal-shadow,0 24px 60px rgba(20,16,10,.28));animation:mpe-lg-pop .26s cubic-bezier(.22,1,.36,1)}'
        + '.mpe-lg-close{position:absolute;top:12px;right:12px;width:30px;height:30px;border:0;border-radius:9px;background:transparent;color:var(--mpe-fg-subtle,#8a8d8f);font-size:20px;line-height:28px;text-align:center;cursor:pointer;padding:0}'
        + '.mpe-lg-close:hover{background:var(--mpe-hover-bg,rgba(120,110,95,.14))}'
        + '.mpe-lg-head{display:flex;gap:12px;align-items:flex-start;padding-right:26px}'
        + '.mpe-lg-icon{width:38px;height:38px;flex-shrink:0;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:700}'
        + '.mpe-lg-icon-danger{background:var(--mpe-danger-bg,rgba(220,38,38,.12));color:var(--mpe-danger-fg,#b91c1c)}'
        + '.mpe-lg-icon-warn{background:var(--mpe-warn-bg,rgba(245,170,30,.12));color:var(--mpe-warn-fg,#8a5a00)}'
        + '.mpe-lg-icon-info{background:var(--mpe-info-bg,rgba(2,132,199,.12));color:var(--mpe-info-fg,#0369a1)}'
        + '.mpe-lg-title{font-size:16px;font-weight:700;margin:0 0 4px}'
        + '.mpe-lg-desc{font-size:12.5px;opacity:.82;margin:0}'
        + '.mpe-lg-target{margin-top:14px;padding:10px 12px;border-radius:12px;border:1px solid var(--mpe-border,#e6dfd4);background:var(--mpe-bg-soft,#faf7f1)}'
        + '.mpe-lg-target-host{font-size:12.5px;font-weight:700;word-break:break-all;margin-bottom:4px}'
        + '.mpe-lg-target-url{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:1.5;word-break:break-all;opacity:.78;margin:0}'
        + '.mpe-lg-note{margin:12px 0 0;font-size:12px;opacity:.82}'
        + '.mpe-lg-reasons{list-style:none;margin:12px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}'
        + '.mpe-lg-reason{display:flex;gap:8px;align-items:flex-start;padding:7px 10px;border-radius:10px;font-size:12px;line-height:1.5}'
        + '.mpe-lg-reason-danger{background:var(--mpe-danger-bg,rgba(220,38,38,.12));color:var(--mpe-danger-fg,#b91c1c)}'
        + '.mpe-lg-reason-warning{background:var(--mpe-warn-bg,rgba(245,170,30,.12));color:var(--mpe-warn-fg,#8a5a00)}'
        + '.mpe-lg-reason-info{background:var(--mpe-info-bg,rgba(2,132,199,.12));color:var(--mpe-info-fg,#0369a1)}'
        + '.mpe-lg-dot{line-height:1.4}'
        + '.mpe-lg-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px;flex-wrap:wrap}'
        + '.mpe-lg-btn{padding:8px 14px;border-radius:10px;font-size:12.5px;font-weight:600;cursor:pointer;border:1px solid transparent;font-family:inherit}'
        + '.mpe-lg-btn-cancel{background:transparent;border-color:var(--mpe-border-strong,rgba(120,105,85,.28));color:var(--mpe-fg-muted,#8a7c6a)}'
        + '.mpe-lg-btn-cancel:hover{background:var(--mpe-hover-bg,rgba(120,110,95,.14))}'
        + '.mpe-lg-btn-primary{background:var(--mpe-forest,#1f4d36);color:var(--mpe-forest-fg,#fff)}'
        + '.mpe-lg-btn-primary:hover{background:var(--mpe-forest-hover,#173b29)}'
        + '@media (prefers-reduced-motion:reduce){.mpe-lg-mask,.mpe-lg-modal{animation:none!important}}';
      var style = el('style', { id: 'mpe-lg-style' });
      style.textContent = css;
      (document.head || document.documentElement).appendChild(style);
    }

    function install() {
      if (installed) return;
      if (typeof window === 'undefined' || typeof document === 'undefined') return;
      if (window.__MAPLE_LINK_GUARD_INSTALLED__) return;
      installed = true;
      window.__MAPLE_LINK_GUARD_INSTALLED__ = true;
      injectStyle();
      // 冒泡阶段监听：不抢站内 React 自身的点击处理，并尊重其 preventDefault
      document.addEventListener('click', onDocumentClick);
    }

    return {
      install: install,
      checkLink: function (url) {
        var verdict = evaluate(url);
        if (!verdict) {
          return { url: String(url || ''), host: '', blocked: false, hardBlock: false, safe: true, reasons: [], goUrl: '' };
        }
        return {
          url: verdict.url,
          host: verdict.host,
          blocked: !!verdict.blocked,
          hardBlock: !!verdict.hardBlock,
          safe: !verdict.blocked,
          reasons: verdict.reasons || [],
          goUrl: verdict.blocked && !verdict.hardBlock ? goUrlFor(verdict.url) : '',
        };
      },
      openExternal: function (url) {
        var verdict = evaluate(url);
        if (!verdict) {
          try { location.href = url; } catch (_) {}
          return;
        }
        if (verdict.blocked) {
          showModal({
            hardBlock: !!verdict.hardBlock,
            url: verdict.url,
            host: verdict.host,
            reasons: verdict.reasons,
            newTab: true,
          });
          return;
        }
        try { window.open(goUrlFor(verdict.url), '_blank', 'noopener,noreferrer'); } catch (_) {}
      },
    };
  })();

/* ---------------------------------------------- M4 federation floating dock */
  /*
   * Zero-dependency Federation Floating Dock (ported from GlobalDock 3.0):
   * - Bidirectional elevator capsule (Back to top / Scroll to bottom + reading progress)
   * - Collapsible draggable right-edge arrow handle (pointer drag + ArrowUp/Down/Home/End)
   * - Reading-intent auto-dim during continuous downward scrolling (>= 480px)
   * - Occupational Fenghu community trigger (auto-hidden on 12/13 Memorial Day) + Copy Link
   * - Cross-tab localStorage sync + prefers-reduced-motion + auto-skip on scale-os / panels
   */
  var DOCK = (function () {
    var MODE_KEY = 'mpe_dock_mode_v1';
    var HANDLE_KEY = 'mpe_dock_handle_v1';
    var HANDLE_HEIGHT = 104;
    var HANDLE_TOP_MARGIN = 96;
    var HANDLE_BOTTOM_MARGIN = 96;
    var HANDLE_DEFAULT_RATIO = 0.5;
    var HANDLE_KEYBOARD_STEP = 0.04;
    var SCROLL_EDGE_EPSILON_PX = 36;
    var SCROLL_MIN_SCROLLABLE_PX = 32;
    var SCROLL_DIM_DOWNWARD_PX = 480;
    var SCROLL_DIM_UPWARD_WAKE_PX = 24;
    var SCROLL_DIM_TOP_SAFE_PX = 200;
    var SCROLL_DIM_BOTTOM_SAFE_PX = 100;
    var SCROLL_DIM_MIN_MAX_SCROLL_PX = 320;

    function clampRatio(v) {
      var n = Number(v);
      if (!isFinite(n)) return HANDLE_DEFAULT_RATIO;
      if (n <= 0) return 0;
      if (n >= 1) return 1;
      return n;
    }

    function parseHandleRatio(raw) {
      if (raw == null || raw === '') return HANDLE_DEFAULT_RATIO;
      var n = Number(raw);
      return isFinite(n) ? clampRatio(n) : HANDLE_DEFAULT_RATIO;
    }

    function serializeHandleRatio(ratio) {
      return String(Math.round(clampRatio(ratio) * 10000) / 10000);
    }

    function computeHandleBounds(viewportHeight) {
      var vh = isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
      var min = HANDLE_TOP_MARGIN;
      var max = Math.max(min, vh - HANDLE_BOTTOM_MARGIN - HANDLE_HEIGHT);
      return { min: min, max: max };
    }

    function handleTopFromRatio(ratio, viewportHeight) {
      var b = computeHandleBounds(viewportHeight);
      return Math.round(b.min + clampRatio(ratio) * (b.max - b.min));
    }

    function handleRatioFromPointer(clientY, grabOffsetY, viewportHeight) {
      var b = computeHandleBounds(viewportHeight);
      var span = b.max - b.min;
      if (span <= 0) return HANDLE_DEFAULT_RATIO;
      return clampRatio((clientY - grabOffsetY - b.min) / span);
    }

    function stepHandleRatio(ratio, direction, step) {
      var delta = typeof step === 'number' && isFinite(step) ? step : HANDLE_KEYBOARD_STEP;
      return Math.round(clampRatio(ratio + (direction < 0 ? -delta : delta)) * 10000) / 10000;
    }

    function computeScrollMetrics(scrollY, scrollHeight, innerHeight) {
      var safeY = isFinite(scrollY) ? Math.max(0, scrollY) : 0;
      var safeDoc = isFinite(scrollHeight) ? Math.max(0, scrollHeight) : 0;
      var safeWin = isFinite(innerHeight) ? Math.max(0, innerHeight) : 0;
      var maxScroll = Math.max(0, safeDoc - safeWin);
      var scrollable = maxScroll > SCROLL_MIN_SCROLLABLE_PX;
      var progress = maxScroll > 0 ? Math.min(1, Math.max(0, safeY / maxScroll)) : 0;
      var atTop = !scrollable || safeY <= SCROLL_EDGE_EPSILON_PX;
      var atBottom = !scrollable || maxScroll - safeY <= SCROLL_EDGE_EPSILON_PX;
      return { progress: progress, scrollable: scrollable, atTop: atTop, atBottom: atBottom, maxScroll: maxScroll };
    }

    function createInitialScrollDimState(initialScrollY) {
      var y = isFinite(initialScrollY) ? Math.max(0, initialScrollY) : 0;
      return { lastScrollY: y, downwardRunPx: 0, upwardRunPx: 0, dimmed: false };
    }

    function stepScrollDimState(prev, scrollY, maxScroll) {
      var y = isFinite(scrollY) ? Math.max(0, scrollY) : 0;
      var max = isFinite(maxScroll) ? Math.max(0, maxScroll) : 0;
      if (max < SCROLL_DIM_MIN_MAX_SCROLL_PX) {
        return { lastScrollY: y, downwardRunPx: 0, upwardRunPx: 0, dimmed: false };
      }
      var delta = y - prev.lastScrollY;
      if (Math.abs(delta) < 1) return prev;
      if (y <= SCROLL_DIM_TOP_SAFE_PX || max - y <= SCROLL_DIM_BOTTOM_SAFE_PX) {
        return { lastScrollY: y, downwardRunPx: 0, upwardRunPx: 0, dimmed: false };
      }
      if (delta > 0) {
        var down = prev.downwardRunPx + delta;
        return { lastScrollY: y, downwardRunPx: down, upwardRunPx: 0, dimmed: prev.dimmed || down >= SCROLL_DIM_DOWNWARD_PX };
      }
      var up = prev.upwardRunPx + Math.abs(delta);
      return { lastScrollY: y, downwardRunPx: 0, upwardRunPx: up, dimmed: up >= SCROLL_DIM_UPWARD_WAKE_PX ? false : prev.dimmed };
    }

    function prefersReducedMotion() {
      try {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (_) {
        return false;
      }
    }

    function makeSvgIcon(kind) {
      var paths = {
        up: 'M12 19V5M5 12l7-7 7 7',
        down: 'M12 5v14M19 12l-7 7-7-7',
        left: 'M15 18l-6-6 6-6',
        collapse: 'M6 17l5-5-5-5M13 17l5-5-5-5',
        share: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
        check: 'M20 6L9 17l-5-5',
        community: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
      };
      var fallbackGlyph = { up: '↑', down: '↓', left: '‹', collapse: '»', share: '↗', check: '✓', community: '✦' };
      try {
        if (typeof document.createElementNS === 'function') {
          var ns = 'http://www.w3.org/2000/svg';
          var svg = document.createElementNS(ns, 'svg');
          svg.setAttribute('viewBox', '0 0 24 24');
          svg.setAttribute('width', '16');
          svg.setAttribute('height', '16');
          svg.setAttribute('fill', 'none');
          svg.setAttribute('stroke', 'currentColor');
          svg.setAttribute('stroke-width', '2');
          svg.setAttribute('stroke-linecap', 'round');
          svg.setAttribute('stroke-linejoin', 'round');
          svg.setAttribute('aria-hidden', 'true');
          var p = document.createElementNS(ns, 'path');
          p.setAttribute('d', paths[kind] || paths.up);
          svg.appendChild(p);
          return svg;
        }
      } catch (_) {}
      return el('span', { 'aria-hidden': 'true', text: fallbackGlyph[kind] || '•' });
    }

    function makeTip(title, sub, pctNode) {
      var kids = [el('span', { class: 'mpe-dock-tip-title', text: title })];
      if (sub) kids.push(el('span', { class: 'mpe-dock-tip-sub', text: sub }));
      if (pctNode) kids.push(pctNode);
      return el('span', { class: 'mpe-dock-tip', role: 'tooltip', 'aria-hidden': 'true' }, kids);
    }

    var state = {
      mounted: false,
      root: null,
      mode: 'open',
      handleRatio: HANDLE_DEFAULT_RATIO,
      dimState: createInitialScrollDimState(0),
      dimmed: false,
      hovered: false,
      focused: false,
      dragging: false,
      rafId: 0,
      refs: {},
    };

    function shouldSkipMount() {
      try {
        if (isPanelSurface()) return true;
        if (document.documentElement.getAttribute('data-mpe-no-dock') === '1') return true;
        if (document.querySelector('[data-testid="global-dock"]')) return true;
        if (/scale-os.hongmaple.top$/i.test(location.hostname || '')) return true;
      } catch (_) {}
      return false;
    }

    function readInitialMode() {
      var stored = safeGet('local', MODE_KEY);
      if (stored === 'open' || stored === 'collapsed') return stored;
      try {
        var vw = window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 1280;
        if (vw < 768) return 'collapsed';
      } catch (_) {}
      return 'open';
    }

    function scrollToEdge(edge) {
      var behavior = prefersReducedMotion() ? 'auto' : 'smooth';
      var top = 0;
      if (edge === 'bottom') {
        var docH = (document.documentElement && document.documentElement.scrollHeight) || 0;
        var bodyH = (document.body && document.body.scrollHeight) || 0;
        top = Math.max(docH, bodyH);
      }
      try {
        if (typeof window.scrollTo === 'function') {
          window.scrollTo({ top: top, behavior: behavior });
        }
      } catch (_) {
        try { window.scrollTo(0, top); } catch (__) {}
      }
    }

    function updateReadingDimAttr() {
      if (!state.root) return;
      var active = state.mode === 'open' && state.dimmed && !state.hovered && !state.focused && !isModalOpen();
      if (active) state.root.setAttribute('data-reading-dim', 'true');
      else state.root.removeAttribute('data-reading-dim');
    }

    function updateScrollUi() {
      state.rafId = 0;
      var y = window.pageYOffset || window.scrollY || (document.documentElement && document.documentElement.scrollTop) || 0;
      var docH = Math.max(
        (document.documentElement && document.documentElement.scrollHeight) || 0,
        (document.body && document.body.scrollHeight) || 0
      );
      var winH = window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 800;
      var m = computeScrollMetrics(y, docH, winH);
      var pct = Math.round(m.progress * 100);
      var en = isEn();
      var pctText = en ? (pct + '% read') : ('已浏览 ' + pct + '%');

      if (state.refs.elevFill) {
        state.refs.elevFill.style.height = Math.max(m.progress > 0.002 ? 8 : 0, pct) + '%';
      }
      if (state.refs.handleBar) {
        state.refs.handleBar.style.height = Math.max(4, pct) + '%';
        state.refs.handleBar.style.opacity = m.progress > 0.002 ? '1' : '0';
      }
      if (state.refs.topBtn) {
        state.refs.topBtn.setAttribute('data-at-edge', m.atTop ? 'true' : 'false');
      }
      if (state.refs.bottomBtn) {
        state.refs.bottomBtn.setAttribute('data-at-edge', m.atBottom ? 'true' : 'false');
      }
      if (state.refs.handleBtn) {
        state.refs.handleBtn.setAttribute(
          'aria-label',
          en ? ('Expand quick dock · ' + pctText) : ('展开快捷坞 · ' + pctText)
        );
      }
      if (state.refs.topPct) state.refs.topPct.textContent = pctText;
      if (state.refs.bottomPct) state.refs.bottomPct.textContent = pctText;
      if (state.refs.handlePct) state.refs.handlePct.textContent = pctText;

      state.dimState = stepScrollDimState(state.dimState, y, m.maxScroll);
      state.dimmed = state.dimState.dimmed;
      updateReadingDimAttr();
    }

    function scheduleScrollUi() {
      if (state.rafId) return;
      if (typeof window.requestAnimationFrame === 'function') {
        state.rafId = window.requestAnimationFrame(updateScrollUi);
      } else {
        updateScrollUi();
      }
    }

    function updateHandlePosition() {
      if (!state.refs.handleWrap) return;
      var vh = window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 800;
      state.refs.handleWrap.style.top = handleTopFromRatio(state.handleRatio, vh) + 'px';
    }

    function applyMode(nextMode, persist, focusTarget) {
      var m = nextMode === 'collapsed' ? 'collapsed' : 'open';
      state.mode = m;
      if (persist) safeSet('local', MODE_KEY, m);
      if (state.root) state.root.setAttribute('data-state', m);
      if (state.refs.handleWrap) state.refs.handleWrap.style.display = m === 'collapsed' ? '' : 'none';
      if (state.refs.railWrap) state.refs.railWrap.style.display = m === 'open' ? '' : 'none';
      if (m === 'collapsed') updateHandlePosition();
      updateReadingDimAttr();
      if (focusTarget === 'handle' && state.refs.handleBtn && state.refs.handleBtn.focus) {
        try { state.refs.handleBtn.focus({ preventScroll: true }); } catch (_) {}
      } else if (focusTarget === 'rail' && state.refs.rail && state.refs.rail.focus) {
        try { state.refs.rail.focus({ preventScroll: true }); } catch (_) {}
      }
    }

    function setHandleRatio(ratio, persist) {
      state.handleRatio = clampRatio(ratio);
      updateHandlePosition();
      if (persist) safeSet('local', HANDLE_KEY, serializeHandleRatio(state.handleRatio));
    }

    function mount() {
      if (state.mounted || shouldSkipMount()) return;
      if (!document.body) return;
      if (document.getElementById('mpe-dock')) return;

      injectCss();
      state.mounted = true;
      state.mode = readInitialMode();
      state.handleRatio = parseHandleRatio(safeGet('local', HANDLE_KEY));

      var en = isEn();
      var siteId = detectSiteId();
      var persona = resolveFenghuPersona(siteId);

      // 1. Collapsed right-edge draggable arrow handle
      var handleBar = el('span', { class: 'mpe-dock-handle-bar', 'aria-hidden': 'true' });
      var handlePct = el('span', { class: 'mpe-dock-tip-pct', text: en ? '0% read' : '已浏览 0%' });
      var handleBtn = el('button', {
        type: 'button',
        class: 'mpe-dock-handle',
        'data-mpe-dock-handle': '1',
        'aria-expanded': 'false',
        'aria-label': en ? 'Expand quick dock' : '展开快捷坞',
      }, [handleBar, makeSvgIcon('left')]);

      var dragInfo = null;
      var movedSinceDown = false;
      handleBtn.addEventListener('pointerdown', function (e) {
        if (e && e.pointerType === 'mouse' && e.button !== 0) return;
        var rect = handleBtn.getBoundingClientRect ? handleBtn.getBoundingClientRect() : { top: 0 };
        dragInfo = {
          pointerId: e.pointerId,
          grabOffsetY: e.clientY - rect.top,
          startY: e.clientY,
          moved: false,
          lastRatio: state.handleRatio,
        };
        movedSinceDown = false;
        state.dragging = true;
        handleBtn.classList.add('is-dragging');
        handleWrap.classList.add('is-dragging');
        handleBtn.setAttribute('data-dragging', 'true');
        try { if (handleBtn.setPointerCapture) handleBtn.setPointerCapture(e.pointerId); } catch (_) {}
      });
      handleBtn.addEventListener('pointermove', function (e) {
        if (!dragInfo || dragInfo.pointerId !== e.pointerId) return;
        if (!dragInfo.moved && Math.abs(e.clientY - dragInfo.startY) < 4) return;
        dragInfo.moved = true;
        movedSinceDown = true;
        var vh = window.innerHeight || 800;
        var next = handleRatioFromPointer(e.clientY, dragInfo.grabOffsetY, vh);
        dragInfo.lastRatio = next;
        setHandleRatio(next, false);
      });
      function finishDrag(e, commit) {
        if (!dragInfo || (e && dragInfo.pointerId !== e.pointerId)) return;
        var wasMoved = dragInfo.moved;
        var finalRatio = dragInfo.lastRatio;
        dragInfo = null;
        state.dragging = false;
        handleBtn.classList.remove('is-dragging');
        handleWrap.classList.remove('is-dragging');
        handleBtn.removeAttribute('data-dragging');
        try {
          if (e && handleBtn.hasPointerCapture && handleBtn.hasPointerCapture(e.pointerId)) {
            handleBtn.releasePointerCapture(e.pointerId);
          }
        } catch (_) {}
        if (commit && wasMoved) setHandleRatio(finalRatio, true);
        if (!wasMoved) movedSinceDown = false;
      }
      handleBtn.addEventListener('pointerup', function (e) { finishDrag(e, true); });
      handleBtn.addEventListener('pointercancel', function (e) { finishDrag(e, false); });
      handleBtn.addEventListener('lostpointercapture', function (e) { finishDrag(e, false); });
      handleBtn.addEventListener('click', function () {
        if (movedSinceDown) { movedSinceDown = false; return; }
        applyMode('open', true, 'rail');
      });
      handleBtn.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          setHandleRatio(stepHandleRatio(state.handleRatio, e.key === 'ArrowUp' ? -1 : 1), true);
        } else if (e.key === 'Home') {
          e.preventDefault();
          e.stopPropagation();
          setHandleRatio(0, true);
        } else if (e.key === 'End') {
          e.preventDefault();
          e.stopPropagation();
          setHandleRatio(1, true);
        }
      });

      var handleWrap = el('div', { class: 'mpe-dock-handle-wrap' }, [
        handleBtn,
        makeTip(
          en ? 'Expand quick dock' : '展开快捷坞',
          en ? 'Drag or ↑/↓ to reposition' : '拖动或按 ↑/↓ 可上下移动',
          handlePct
        ),
      ]);

      // 2. Expanded vertical glass rail
      var railItems = [];

      // 2a. Occupational Fenghu / Community entry (auto-hidden on Memorial Day)
      var fenghuNode = makeFenghuNode('mpe-fenghu-peek', siteId);
      var communityBtn = el('button', {
        type: 'button',
        class: 'mpe-dock-btn is-brand',
        'data-mpe-dock-community': '1',
        'aria-label': en ? ('Community · ' + persona.labelEn) : ('加入社区 · ' + persona.labelZh),
      }, [fenghuNode || makeSvgIcon('community')]);
      communityBtn.addEventListener('click', function () {
        if (isMemorialActive()) return;
        loadPool().then(function (pool) { openModal(pool, { highlight: false }); });
      });
      var communityWrap = el('div', { class: 'mpe-dock-btn-wrap mpe-dock-community-btn' }, [
        communityBtn,
        makeTip(
          en ? 'Community & Ecosystem' : '社区与生态入口',
          en ? persona.labelEn : persona.labelZh
        ),
      ]);
      railItems.push(communityWrap);

      // 2b. Copy / Share current page link
      var shareTipTitle = el('span', { class: 'mpe-dock-tip-title', text: en ? 'Copy page link' : '复制本页链接' });
      var shareBtn = el('button', {
        type: 'button',
        class: 'mpe-dock-btn',
        'data-mpe-dock-share': '1',
        'aria-label': en ? 'Copy page link' : '复制本页链接',
      }, [makeSvgIcon('share')]);
      shareBtn.addEventListener('click', function () {
        copyText(location.href || '', function (ok) {
          if (!ok) return;
          shareBtn.classList.add('is-copied');
          shareBtn.textContent = '';
          shareBtn.appendChild(makeSvgIcon('check'));
          shareTipTitle.textContent = en ? 'Link copied' : '已复制本页链接';
          setTimeout(function () {
            shareBtn.classList.remove('is-copied');
            shareBtn.textContent = '';
            shareBtn.appendChild(makeSvgIcon('share'));
            shareTipTitle.textContent = en ? 'Copy page link' : '复制本页链接';
          }, 1800);
        });
      });
      railItems.push(el('div', { class: 'mpe-dock-btn-wrap' }, [
        shareBtn,
        el('span', { class: 'mpe-dock-tip', role: 'tooltip', 'aria-hidden': 'true' }, [
          shareTipTitle,
          el('span', { class: 'mpe-dock-tip-sub', text: en ? 'One-click share URL' : '一键复制当前网址' }),
        ]),
      ]));

      // 2c. Bidirectional Elevator Capsule (Top / Bottom + reading progress track)
      var elevFill = el('span', { class: 'mpe-dock-elev-fill' });
      var elevTrack = el('span', { class: 'mpe-dock-elev-track', 'aria-hidden': 'true' }, [elevFill]);
      var topPct = el('span', { class: 'mpe-dock-tip-pct', text: en ? '0% read' : '已浏览 0%' });
      var bottomPct = el('span', { class: 'mpe-dock-tip-pct', text: en ? '0% read' : '已浏览 0%' });

      var topBtn = el('button', {
        type: 'button',
        class: 'mpe-dock-elev-btn is-top',
        'data-mpe-dock-top': '1',
        'data-at-edge': 'true',
        'aria-label': en ? 'Back to top' : '回到顶部',
      }, [makeSvgIcon('up')]);
      topBtn.addEventListener('click', function () { scrollToEdge('top'); });

      var bottomBtn = el('button', {
        type: 'button',
        class: 'mpe-dock-elev-btn is-bottom',
        'data-mpe-dock-bottom': '1',
        'data-at-edge': 'false',
        'aria-label': en ? 'Scroll to bottom' : '直达底部',
      }, [makeSvgIcon('down')]);
      bottomBtn.addEventListener('click', function () { scrollToEdge('bottom'); });

      var elevator = el('div', { class: 'mpe-dock-elevator', 'data-mpe-dock-elevator': '1' }, [
        elevTrack,
        el('div', { class: 'mpe-dock-elev-slot' }, [
          topBtn,
          makeTip(en ? 'Back to top' : '回到顶部', en ? 'Smooth scroll to top' : '平滑滚回页面顶部', topPct),
        ]),
        el('div', { class: 'mpe-dock-elev-sep', 'aria-hidden': 'true' }),
        el('div', { class: 'mpe-dock-elev-slot' }, [
          bottomBtn,
          makeTip(en ? 'Scroll to bottom' : '直达底部', en ? 'Smooth scroll to bottom' : '平滑滚至页面底部', bottomPct),
        ]),
      ]);
      railItems.push(elevator);

      railItems.push(el('div', { class: 'mpe-dock-sep', 'aria-hidden': 'true' }));

      // 2d. Collapse button
      var collapseBtn = el('button', {
        type: 'button',
        class: 'mpe-dock-btn',
        'data-mpe-dock-collapse': '1',
        'aria-label': en ? 'Collapse dock' : '收起快捷坞',
      }, [makeSvgIcon('collapse')]);
      collapseBtn.addEventListener('click', function () {
        applyMode('collapsed', true, 'handle');
      });
      railItems.push(el('div', { class: 'mpe-dock-btn-wrap' }, [
        collapseBtn,
        makeTip(en ? 'Collapse dock' : '收起快捷坞', en ? 'Fold to right-edge handle' : '收缩至右侧箭头把手'),
      ]));

      var rail = el('div', {
        class: 'mpe-dock-rail',
        role: 'toolbar',
        'aria-orientation': 'vertical',
        'aria-label': en ? 'Quick actions' : '快捷工具栏',
        tabindex: '-1',
      }, railItems);

      var railWrap = el('div', { class: 'mpe-dock-rail-wrap' }, [rail]);
      railWrap.addEventListener('mouseenter', function () { state.hovered = true; updateReadingDimAttr(); });
      railWrap.addEventListener('mouseleave', function () { state.hovered = false; updateReadingDimAttr(); });
      railWrap.addEventListener('focusin', function () { state.focused = true; updateReadingDimAttr(); });
      railWrap.addEventListener('focusout', function (e) {
        if (e && e.relatedTarget && railWrap.contains(e.relatedTarget)) return;
        state.focused = false;
        updateReadingDimAttr();
      });

      var root = el('aside', {
        id: 'mpe-dock',
        class: 'mpe-dock',
        'data-mpe-dock': '1',
        'data-state': state.mode,
        role: 'complementary',
        'aria-label': en ? 'Maple Ecosystem Quick Dock' : '鸿枫生态快捷工具坞',
      }, [handleWrap, railWrap]);

      document.body.appendChild(root);

      state.root = root;
      state.refs = {
        handleWrap: handleWrap,
        handleBtn: handleBtn,
        handleBar: handleBar,
        handlePct: handlePct,
        railWrap: railWrap,
        rail: rail,
        elevFill: elevFill,
        topBtn: topBtn,
        bottomBtn: bottomBtn,
        topPct: topPct,
        bottomPct: bottomPct,
      };

      applyMode(state.mode, false);
      updateHandlePosition();
      updateScrollUi();

      window.addEventListener('scroll', scheduleScrollUi, { passive: true });
      window.addEventListener('resize', function () {
        updateHandlePosition();
        scheduleScrollUi();
      });
      window.addEventListener('storage', function (e) {
        if (!e) return;
        if (e.key === MODE_KEY && (e.newValue === 'open' || e.newValue === 'collapsed')) {
          applyMode(e.newValue, false);
        } else if (e.key === HANDLE_KEY) {
          setHandleRatio(parseHandleRatio(e.newValue), false);
        }
      });
      document.addEventListener('keydown', function (e) {
        if (!e || e.key !== 'Escape') return;
        if (isModalOpen()) return;
        if (state.mode === 'open' && state.root && document.activeElement && state.root.contains(document.activeElement)) {
          e.stopPropagation();
          applyMode('collapsed', true, 'handle');
        }
      });
    }

    return {
      mount: mount,
      getMode: function () { return state.mode; },
      setMode: function (m) { applyMode(m, true); },
      getHandleRatio: function () { return state.handleRatio; },
      setHandleRatio: function (r) { setHandleRatio(r, true); },
      scrollToTop: function () { scrollToEdge('top'); },
      scrollToBottom: function () { scrollToEdge('bottom'); },
      // Pure helpers exposed for deterministic unit testing
      computeScrollMetrics: computeScrollMetrics,
      createInitialScrollDimState: createInitialScrollDimState,
      stepScrollDimState: stepScrollDimState,
      clampRatio: clampRatio,
      parseHandleRatio: parseHandleRatio,
      serializeHandleRatio: serializeHandleRatio,
      computeHandleBounds: computeHandleBounds,
      handleTopFromRatio: handleTopFromRatio,
      handleRatioFromPointer: handleRatioFromPointer,
      stepHandleRatio: stepHandleRatio,
      constants: {
        MODE_KEY: MODE_KEY,
        HANDLE_KEY: HANDLE_KEY,
        HANDLE_HEIGHT: HANDLE_HEIGHT,
        HANDLE_TOP_MARGIN: HANDLE_TOP_MARGIN,
        HANDLE_BOTTOM_MARGIN: HANDLE_BOTTOM_MARGIN,
        HANDLE_DEFAULT_RATIO: HANDLE_DEFAULT_RATIO,
        HANDLE_KEYBOARD_STEP: HANDLE_KEYBOARD_STEP,
        SCROLL_DIM_DOWNWARD_PX: SCROLL_DIM_DOWNWARD_PX,
        SCROLL_DIM_UPWARD_WAKE_PX: SCROLL_DIM_UPWARD_WAKE_PX,
      },
    };
  })();

  /* -------------------------------------------------------------------- init */

  function boot() {
    LG.install();
    // 插件面板 / skills-pro 付费版等：不注入菜单与互流大区块，保留弹框（项目本体 15 天冷却），
    // 且禁止第三方赞助（仅作者作品矩阵）与轻提示
    var isPanel = isPanelSurface();
    if (isPanel) {
      // 弹框样式必须注入，否则面板内弹框无样式
      injectCss();
      applyFederationSkin();
      watchHostThemeAndSkin();
      fetchRemoteKillSwitch();
    } else {
      injectCss();
      applyFederationSkin();
      watchHostThemeAndSkin();
      fetchRemoteKillSwitch();
      decorateMenus();
      injectMasterMenuFallback();
      watchLang();
      watchMenuMutations();
      watchMenuViewport();
      DOCK.mount();
      // 异步渲染的站点（React/Vue/定时挂载导航）延迟再补一次
      setTimeout(injectCommunityService, 300);
      setTimeout(function () { decorateMenus(); injectMasterMenuFallback(); }, 600);
      setTimeout(function () { decorateMenus(); injectMasterMenuFallback(); injectCommunityService(); }, 1800);
      setTimeout(function () { decorateMenus(); injectMasterMenuFallback(); injectCommunityService(); }, 3500);
      setTimeout(injectCrossFlow, 300);
    }

    loadPool().then(function (pool) {
      if (!isPanel) { injectCrossFlow(); injectCommunityService(); }
      // 轻提示仅站点页面弹出；插件面板不弹轻提示，仅保留低频社区弹框
      if (!isPanel && !isModalOpen()) initToast(pool);
      scheduleModal(pool);
    }).catch(function () {
      // 数据加载失败时仍尝试用兜底池
      var pool = normalizePool(null, null);
      if (!isPanel) { injectCrossFlow(); injectCommunityService(); }
      if (!isPanel) initToast(pool);
      scheduleModal(pool);
    });
  }

  window.MapleEcosystemLayer = {
    version: '1.5.0',
    dock: DOCK,
    config: CFG,
    navItems: NAV_ITEMS,
    openToastPreview: function () {
      if (isMemorialActive()) return;
      loadPool().then(function (pool) { var it = pickWeighted(pool, CFG.weights, []); if (it) renderToast(it); });
    },
    openModalPreview: function () {
      if (isMemorialActive()) return;
      loadPool().then(function (pool) { openModal(pool, { highlight: true }); });
    },
    skin: {
      getState: function () {
        return {
          skin: skinState.skin,
          intensity: skinState.intensity,
          phase: skinState.phase,
          dateKey: skinState.dateKey,
          hostOwned: skinState.hostOwned,
        };
      },
      resolve: function (atMs, ks) { return resolveFederationSkin(atMs, ks); },
      apply: function (atMs) { return applyFederationSkin(atMs); },
      isMemorial: isMemorialActive,
      syncColorMode: syncHostColorMode,
      getTier: resolveSkinTier,
    },
    persona: {
      get: function (siteId) { return resolveFenghuPersona(siteId); },
      detectSiteId: detectSiteId,
    },
    linkGuard: {
      check: function (url) { return LG.checkLink(url); },
      openExternal: function (url) { LG.openExternal(url); },
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

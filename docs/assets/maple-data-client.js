/*!
 * Maple Portal Pure Data, Dual-Master Failover, Unified Carousel & 4-Metric Telemetry HUD Client (v2.7.0)
 *
 * Capabilities:
 * 1. Dual-Master Geo-Aware Automatic Failover:
 *    - Domestic users prefer `https://hongmaple.top` -> silent failover to `https://scale-os.hongmaple.top`
 *    - International users prefer `https://scale-os.hongmaple.top` -> silent failover to `https://hongmaple.top`
 *    - Three-tier SWR cache (memory + in-flight dedup -> localStorage + strict schema validation -> local fallback)
 * 2. Unified Master-Parity Carousels (`mountUnifiedCarousel`):
 *    - Sponsor Rail (sticky/fixed, solid or glass per native palette):
 *        [Slot 0: Master Official Site (sponsored:false)] + [Slot 1..N: Commercial Sponsors]
 *    - Notice Bar (position:relative, non-sticky):
 *        [Slot 0: Sponsor Entry] -> [Slot 1: Community/About] -> [Optional: Changelog] -> [Local Notices] -> [Master Highlights]
 *    - 12+ Native Subsite Theme Palettes (incl. `chessverse` and `holiday-engine`), <=5 sliding dots, adaptive RTL marquee.
 * 3. Unified 4-Metric Site Telemetry HUD (`mountSiteTelemetryHud`):
 *    - Site Visits (PV) · Unique Visitors (UV) · Live Online (with pulse dot & 1000+ cap) · Today Visitors
 *    - 12+ Native Subsite Theme Palettes, 360px/390px zero-overflow responsive grid, zero technical copy leaks.
 * 4. Unified 3-QR Master Assets (`resolveCommunityQrUrls` + `bindResilientImg` / `bindInstantQrImg`)
 *    - 0ms instant local paint + silent dual-master background hot-swap.
 */
(function (global) {
  'use strict';

  var SCHEMA_VERSION = 2;
  var FETCH_TIMEOUT_MS = 7000;
  var CACHE_TTL_MS = 5 * 60 * 1000;
  var RAIL_INTERVAL_MS = 4500;
  var MAX_CAROUSEL_DOTS = 5;

  var MASTER_ORIGIN_CN = 'https://hongmaple.top';
  var MASTER_ORIGIN_INTL = 'https://scale-os.hongmaple.top';
  var MASTER_ORIGINS = [MASTER_ORIGIN_CN, MASTER_ORIGIN_INTL];

  var TELEMETRY_API = 'https://stats.hongmaple.top';
  var VERCOUNT_PRIMARY_SCRIPT = 'https://events.vercount.one/js';
  var VERCOUNT_FALLBACK_SCRIPT = 'https://cn.vercount.one/js';
  var TELEMETRY_TIMEOUT_MS = 12000;
  var TELEMETRY_CACHE_TTL_MS = 60000;
  var VERCOUNT_TIMEOUT_MS = 9000;

  var DOMESTIC_TZ_RE = /^Asia\/(Shanghai|Chongqing|Harbin|Urumqi|Kashgar|Hong_Kong|Macau|Taipei)$/i;
  var LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i;
  var SHARED_MIRROR_HOST_RE = /(?:^|\.)(?:github\.io|pages\.dev|vercel\.app)$/i;
  var VALID_VID_RE = /^[A-Za-z0-9_-]{8,64}$/;

  function isDomesticVisitor() {
    try {
      if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
        var tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
        if (tz) {
          if (DOMESTIC_TZ_RE.test(tz)) return true;
          return false;
        }
      }
    } catch (_) {}
    try {
      var navLang = (global.navigator && (global.navigator.language || (global.navigator.languages && global.navigator.languages[0]))) || '';
      if (/^zh\b/i.test(navLang)) return true;
      if (navLang) return false;
    } catch (_) {}
    try {
      var docLang = (global.document && global.document.documentElement && global.document.documentElement.getAttribute('lang')) || '';
      if (/^zh\b/i.test(docLang)) return true;
    } catch (_) {}
    return true;
  }

  function getOrderedMasterOrigins() {
    return isDomesticVisitor()
      ? [MASTER_ORIGIN_CN, MASTER_ORIGIN_INTL]
      : [MASTER_ORIGIN_INTL, MASTER_ORIGIN_CN];
  }

  var activeMasterOrigin = getOrderedMasterOrigins()[0];

  function getActiveMasterOrigin() {
    return activeMasterOrigin || getOrderedMasterOrigins()[0];
  }

  function getMasterFailoverList() {
    var primary = getActiveMasterOrigin();
    var secondary = primary === MASTER_ORIGIN_CN ? MASTER_ORIGIN_INTL : MASTER_ORIGIN_CN;
    return [primary, secondary];
  }

  function rewriteMasterOrigin(url, targetOrigin) {
    if (typeof url !== 'string' || !url) return url;
    var origin = targetOrigin || getActiveMasterOrigin();
    if (url.charAt(0) === '/') return origin + url;
    return url.replace(/^https:\/\/(?:scale-os\.)?hongmaple\.top(?=\/|$)/i, origin);
  }

  var MASTER_ORIGIN = activeMasterOrigin;

  function buildMasterNavLinks(origin) {
    var base = origin || getActiveMasterOrigin();
    return [
      {
        id: 'ai-news',
        label: 'AI 资讯',
        labelEn: 'AI News',
        desc: '精选快讯·热点Top10·重置监控·Token羊毛',
        descEn: 'AI daily brief · Codex reset monitor · free token perks',
        url: base + '/ai-news',
      },
      {
        id: 'blog',
        label: '博客',
        labelEn: 'Blog',
        desc: '鸿枫原创工程文章与技术复盘',
        descEn: 'Engineering field notes & original articles',
        url: base + '/blog',
      },
      {
        id: 'software',
        label: '软件推荐',
        labelEn: 'Software',
        desc: '精选 AI 效率工具与开源软件清单',
        descEn: 'Curated AI productivity tools & software picks',
        url: base + '/software',
      },
      {
        id: 'ai-tools',
        label: 'AI导航',
        labelEn: 'AI Tools',
        desc: '精选AI工具导航',
        descEn: 'Curated AI tools directory',
        url: base + '/ai-tools',
      },
      {
        id: 'prompts',
        label: 'Prompt提示词库',
        labelEn: 'Prompt Library',
        desc: '编程·去AI 味·学习·生图·视频高标准模板...',
        descEn: 'High-standard prompt templates for coding, writing, image & video',
        url: base + '/prompts',
      },
      {
        id: 'github-rank',
        label: 'GitHub排行榜',
        labelEn: 'GitHub Rank',
        desc: '日/周/月飙升榜与 AI新星开源项目推荐',
        descEn: 'Daily / weekly / monthly trending & AI rising-star repos',
        url: base + '/github-rank',
      },
    ];
  }

  var MASTER_NAV_LINKS = buildMasterNavLinks(MASTER_ORIGIN);

  var SUBSITE_SELF_ALIASES = {
    'scale-os': ['scale-os', 'scale-os.hongmaple.top', 'hongmaple.top'],
    maplesky: ['maplesky', 'maple-sky', 'weather.hongmaple.top', 'maplesky-web.pages.dev'],
    'model-atlas': ['model-atlas', 'modelatlas', 'atlas.hongmaple.top', 'model-atlas.pages.dev'],
    'ai-game-vault': ['ai-game-vault', 'ai-game-box', 'ai-game-vault.hongmaple.top', 'ai-game-vault.pages.dev'],
    'ai-game-box': ['ai-game-vault', 'ai-game-box', 'ai-game-vault.hongmaple.top', 'ai-game-vault.pages.dev'],
    memloom: ['memloom', 'memloom.hongmaple.top', 'hongmaple0820.github.io/memloom'],
    'maple-skills': ['maple-skills', 'skills', 'skills.hongmaple.top'],
    skills: ['maple-skills', 'skills', 'skills.hongmaple.top'],
    'dsh-plugin-pack': ['dsh-plugin-pack', 'dsh-plugins'],
    'magpie-plugin-pack': ['magpie-plugin-pack', 'magpie-plugins'],
    'maple-strike': ['maple-strike', 'maplestrike', 'strike.hongmaple.top'],
    'maple-os': ['maple-os', 'mapleos'],
    'beacon-of-ash': ['beacon-of-ash', 'beaconofash', 'ash.hongmaple.top'],
    chessverse: ['chessverse', 'chessverse-bl8p.zai.site', 'chess.hongmaple.top'],
    'holiday-engine': ['holiday-engine', 'pinjia', 'pinjia.scale-os.hongmaple.top', 'pinjia.hongmaple.top'],
  };

  var memoryCache = Object.create(null);
  var inflightMap = Object.create(null);

  var EMERGENCY_FALLBACK = {
    sponsors: {
      ok: true,
      schemaVersion: '1.0',
      railIntervalMs: RAIL_INTERVAL_MS,
      authorSite: {
        id: 'author-site',
        kind: 'author',
        slot: 0,
        name: '鸿枫 · 作者官网',
        nameEn: 'hongmaple · Official Site',
        mark: 'HM',
        url: MASTER_ORIGIN + '/',
        displayUrl: MASTER_ORIGIN.replace(/^https?:\/\//, ''),
        sponsored: false,
        badge: '作者官网',
        badgeEn: 'Author Site',
        tagline: 'SCALE OS 与 Memloom 作者 · 更多作品、AI 资讯与工程方法论',
        taglineEn: 'Author of SCALE OS & Memloom — more works, AI intelligence & engineering methodology',
        bannerText: 'SCALE OS 与 Memloom 作者 · 更多作品与工程方法论',
        bannerTextEn: 'Author of SCALE OS & Memloom — more projects & field notes',
        ctaLabel: '访问作者官网',
        ctaLabelEn: 'Visit Author Site',
      },
      sponsors: [
        {
          id: 'opendesign-ai',
          kind: 'partner',
          slot: 1,
          name: 'OpenDesign AI',
          mark: 'OD',
          url: 'https://go.open-design.ai/?utm_source=affiliate&utm_medium=creator&utm_campaign=affiliate_evergreen&utm_content=aff_097&ref=899f3749b63f4190961a5d37396e860a',
          displayUrl: 'open-design.ai',
          sponsored: true,
          tier: 'platinum',
          badge: '首席赞助',
          badgeEn: 'Platinum',
          tagline: 'AI 驱动的设计与原型工作流平台，助力开发者与创意团队高效构建现代产品界面。',
          taglineEn: 'AI-powered design & prototyping workflow platform helping builders ship modern product interfaces faster.',
          bannerText: 'AI 驱动的设计与原型工作流平台，高效构建现代产品界面',
          bannerTextEn: 'AI-powered design & prototyping workflow platform for modern product UI',
          ctaLabel: '立即体验',
          ctaLabelEn: 'Try Now',
          since: '2026-12',
        },
        {
          id: 'tencent-cloud',
          kind: 'partner',
          slot: 2,
          name: '腾讯云',
          mark: 'TC',
          url: 'https://cloud.tencent.com/act/cps/redirect?redirect=2446&cps_key=ce4be2ab278966aaff5883a31182fa5d&from=console&cps_promotion_id=103475',
          displayUrl: 'cloud.tencent.com',
          sponsored: true,
          tier: 'platinum',
          badge: '首席赞助',
          badgeEn: 'Platinum',
          tagline: '【腾讯云】云服务器、云数据库、COS、CDN、短信等云产品特惠热卖中',
          taglineEn: 'Tencent Cloud — CVM, databases, COS, CDN, SMS & more on special offer',
          bannerText: '【腾讯云】云服务器、云数据库、COS、CDN、短信等云产品特惠热卖中',
          bannerTextEn: 'Tencent Cloud products on special offer — servers, databases, COS, CDN, SMS',
          ctaLabel: '查看特惠',
          ctaLabelEn: 'View Offers',
          since: '2026-12',
        },
        {
          id: 'tuantuan',
          kind: 'partner',
          slot: 3,
          name: 'Tuantuan',
          mark: 'TT',
          url: 'https://ttuan.top/',
          displayUrl: 'ttuan.top',
          sponsored: true,
          tier: 'gold',
          badge: '金牌赞助',
          badgeEn: 'Gold',
          tagline: '影视与漫剧 AI 创作智能体工作台，同团队出品',
          taglineEn: 'AI creation workbench for film, animation & comic-drama production',
          bannerText: 'Tuantuan · 影视与漫剧 AI 创作智能体工作台',
          bannerTextEn: 'Tuantuan — AI workbench for film & comic-drama creation',
          ctaLabel: '前往体验',
          ctaLabelEn: 'Explore',
          since: '2026-12',
        },
        {
          id: 'metajing-api',
          kind: 'partner',
          slot: 4,
          name: 'MetaJing API',
          mark: 'MJ',
          url: 'https://api.metajing.cn/sign-up?aff=xNFx',
          displayUrl: 'api.metajing.cn',
          sponsored: true,
          tier: 'gold',
          badge: '金牌赞助',
          badgeEn: 'Gold',
          tagline: '多模型 API 聚合与分发平台，统一密钥接入主流大模型',
          taglineEn: 'Unified multi-model API aggregation & distribution platform',
          bannerText: 'MetaJing API · 多模型 API 聚合，统一密钥接入主流大模型',
          bannerTextEn: 'MetaJing API — unified multi-model API gateway',
          ctaLabel: '注册体验',
          ctaLabelEn: 'Sign Up',
          since: '2026-12',
        },
      ],
      railItems: [],
      communityAssets: {
        wechatGroupQrUrl: MASTER_ORIGIN + '/api/assets/wechat-group-qr',
        wechatGroupQrFallbackUrl: MASTER_ORIGIN + '/images/wechat-group-qr.webp',
        knowledgePlanetQrUrl: MASTER_ORIGIN + '/api/assets/knowledge-planet-qr',
        knowledgePlanetQrFallbackUrl: MASTER_ORIGIN + '/images/knowledge-planet-poster.webp',
        wechatPublicQrUrl: MASTER_ORIGIN + '/api/assets/wechat-public-qr',
        wechatPublicQrFallbackUrl: MASTER_ORIGIN + '/images/wechat-qr.jpg',
        knowledgePlanetUrl: 'https://t.zsxq.com/6T5Eq',
      },
    },
    works: { ok: true, works: [] },
    friends: { ok: true, friends: [] },
    announcements: { data: { announcements: [] } },
  };

  function getBundledFallback(kind) {
    var bundled = global.__MAPLE_PORTAL_FALLBACK__;
    if (bundled && bundled[kind]) return bundled[kind];
    return EMERGENCY_FALLBACK[kind];
  }

  function isSafeUrl(u) {
    return (
      typeof u === 'string' &&
      (/^https?:\/\//i.test(u) || u.charAt(0) === '/' || u.charAt(0) === '#' || u.slice(0, 2) === './')
    );
  }

  function detectLang(explicitLang) {
    if (explicitLang === 'en' || explicitLang === 'zh') return explicitLang;
    try {
      var dl = (document.documentElement.getAttribute('lang') || '').toLowerCase();
      if (dl.indexOf('en') === 0) return 'en';
      if (dl.indexOf('zh') === 0) return 'zh';
      var stored =
        localStorage.getItem('lang') ||
        localStorage.getItem('locale') ||
        localStorage.getItem('scale-os-lang') ||
        '';
      if (stored.toLowerCase().indexOf('en') === 0) return 'en';
    } catch (_) {}
    return 'zh';
  }

  /**
   * Compute a bounded sliding window of carousel dot indices (strictly <= maxDots, default 5).
   */
  function computePaginationWindow(activeIndex, total, maxDots) {
    var cap = typeof maxDots === 'number' && maxDots >= 1 ? Math.floor(maxDots) : MAX_CAROUSEL_DOTS;
    if (cap > MAX_CAROUSEL_DOTS) cap = MAX_CAROUSEL_DOTS;
    if (!total || total <= 0) {
      return { indices: [], activeIndex: 0, total: 0, hasPrevWindow: false, hasNextWindow: false };
    }
    var safeActive = ((Math.floor(activeIndex || 0) % total) + total) % total;
    var count = Math.min(total, cap);
    var start = Math.max(0, safeActive - Math.floor(count / 2));
    if (start + count > total) start = Math.max(0, total - count);
    var indices = [];
    for (var i = 0; i < count; i++) {
      indices.push(start + i);
    }
    return {
      indices: indices,
      activeIndex: safeActive,
      total: total,
      hasPrevWindow: start > 0,
      hasNextWindow: start + count < total,
    };
  }

  function validateSponsorsPayload(v) {
    if (!v || typeof v !== 'object') return false;
    var list = Array.isArray(v.sponsors) ? v.sponsors : Array.isArray(v.railItems) ? v.railItems : null;
    if (!list) return false;
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (!item || typeof item.name !== 'string' || !isSafeUrl(item.url)) return false;
    }
    return true;
  }

  function validateWorksPayload(v) {
    if (!v || typeof v !== 'object' || !Array.isArray(v.works) || v.works.length === 0) return false;
    for (var i = 0; i < v.works.length; i++) {
      var w = v.works[i];
      if (!w || typeof w.id !== 'string' || typeof w.name !== 'string' || !isSafeUrl(w.siteUrl)) return false;
    }
    return true;
  }

  function validateFriendsPayload(v) {
    if (!v || typeof v !== 'object' || !Array.isArray(v.friends) || v.friends.length === 0) return false;
    for (var i = 0; i < v.friends.length; i++) {
      var f = v.friends[i];
      if (!f || typeof f.id !== 'string' || typeof f.name !== 'string' || !isSafeUrl(f.url)) return false;
    }
    return true;
  }

  function extractAnnouncementsArray(v) {
    if (!v || typeof v !== 'object') return [];
    if (v.data && Array.isArray(v.data.announcements)) return v.data.announcements;
    if (Array.isArray(v.announcements)) return v.announcements;
    return [];
  }

  function validateAnnouncementsPayload(v) {
    var arr = extractAnnouncementsArray(v);
    if (!arr.length) return false;
    for (var i = 0; i < arr.length; i++) {
      if (!arr[i] || typeof arr[i].title !== 'string' || !arr[i].title.trim()) return false;
    }
    return true;
  }

  function readCache(key, validate) {
    var mem = memoryCache[key];
    if (mem && mem.schemaVersion === SCHEMA_VERSION && validate(mem.data)) {
      return mem;
    }
    try {
      var raw = global.localStorage && global.localStorage.getItem(key);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (
        parsed &&
        parsed.schemaVersion === SCHEMA_VERSION &&
        typeof parsed.updatedAt === 'number' &&
        validate(parsed.data)
      ) {
        memoryCache[key] = parsed;
        return parsed;
      }
    } catch (_) {}
    return null;
  }

  function writeCache(key, data) {
    var env = { schemaVersion: SCHEMA_VERSION, updatedAt: Date.now(), data: data };
    memoryCache[key] = env;
    try {
      if (global.localStorage) global.localStorage.setItem(key, JSON.stringify(env));
    } catch (_) {}
    return env;
  }

  function fetchJsonWithTimeout(url, timeoutMs) {
    if (inflightMap[url]) return inflightMap[url];
    var task = new Promise(function (resolve, reject) {
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var settled = false;
      var timer = setTimeout(function () {
        if (!settled) {
          settled = true;
          if (ctrl) {
            try { ctrl.abort(); } catch (_) {}
          }
          reject(new Error('timeout'));
        }
      }, timeoutMs || FETCH_TIMEOUT_MS);

      fetch(url, {
        signal: ctrl ? ctrl.signal : undefined,
        headers: { Accept: 'application/json' },
      })
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then(function (json) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(json);
          }
        })
        .catch(function (err) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(err);
          }
        });
    }).then(
      function (val) { delete inflightMap[url]; return val; },
      function (err) { delete inflightMap[url]; throw err; }
    );
    inflightMap[url] = task;
    return task;
  }

  /**
   * Fetch JSON from dual master origins with automatic sequential failover.
   * Remembers the healthy origin in memory for subsequent requests in this session.
   */
  function fetchJsonWithFailover(apiPath, validate, timeoutMs) {
    var origins = getMasterFailoverList();
    var idx = 0;

    function tryNext(lastErr) {
      if (idx >= origins.length) {
        return Promise.reject(lastErr || new Error('all_master_origins_failed'));
      }
      var origin = origins[idx++];
      var url = origin + apiPath;
      return fetchJsonWithTimeout(url, timeoutMs || FETCH_TIMEOUT_MS)
        .then(function (payload) {
          if (typeof validate === 'function' && !validate(payload)) {
            throw new Error('invalid_schema');
          }
          activeMasterOrigin = origin;
          return { payload: payload, origin: origin };
        })
        .catch(function (err) {
          return tryNext(err);
        });
    }

    return tryNext(null);
  }

  function loadFederatedData(opts) {
    var cacheKey = opts.cacheKey;
    var apiPath = opts.apiPath;
    var fallback = opts.fallback;
    var validate = opts.validate;
    var onUpdate = opts.onUpdate;
    var cached = readCache(cacheKey, validate);
    var isFresh = cached !== null && Date.now() - cached.updatedAt < CACHE_TTL_MS;

    function revalidate() {
      return fetchJsonWithFailover(apiPath, validate, FETCH_TIMEOUT_MS)
        .then(function (res) {
          var saved = writeCache(cacheKey, res.payload);
          var result = { data: saved.data, source: 'live', origin: res.origin, updatedAt: saved.updatedAt };
          if (typeof onUpdate === 'function') {
            try { onUpdate(result); } catch (_) {}
          }
          return result;
        })
        .catch(function () {
          return null;
        });
    }

    if (cached && isFresh) {
      return Promise.resolve({ data: cached.data, source: 'cache', updatedAt: cached.updatedAt });
    }
    if (cached) {
      revalidate();
      return Promise.resolve({ data: cached.data, source: 'cache', updatedAt: cached.updatedAt });
    }
    return revalidate().then(function (live) {
      if (live) return live;
      return { data: fallback, source: 'fallback', updatedAt: 0 };
    });
  }

  function loadSponsors(onUpdate) {
    return loadFederatedData({
      cacheKey: 'mpk:v2:sponsors:subsite',
      apiPath: '/api/sponsors?surface=subsite',
      fallback: getBundledFallback('sponsors'),
      validate: validateSponsorsPayload,
      onUpdate: onUpdate,
    });
  }

  function loadWorks(onUpdate) {
    return loadFederatedData({
      cacheKey: 'mpk:v2:works',
      apiPath: '/api/works',
      fallback: getBundledFallback('works'),
      validate: validateWorksPayload,
      onUpdate: onUpdate,
    });
  }

  function loadFriends(onUpdate) {
    return loadFederatedData({
      cacheKey: 'mpk:v2:friends',
      apiPath: '/api/friends',
      fallback: getBundledFallback('friends'),
      validate: validateFriendsPayload,
      onUpdate: onUpdate,
    });
  }

  function loadAnnouncements(onUpdate) {
    return loadFederatedData({
      cacheKey: 'mpk:v2:announcements',
      apiPath: '/api/announcements',
      fallback: getBundledFallback('announcements'),
      validate: validateAnnouncementsPayload,
      onUpdate: onUpdate,
    });
  }

  function getCommercialSponsors(payload) {
    var data = payload || getBundledFallback('sponsors');
    var raw = Array.isArray(data.sponsors)
      ? data.sponsors
      : Array.isArray(data.railItems)
        ? data.railItems.filter(function (i) { return i && i.kind !== 'author'; })
        : [];
    return raw.filter(function (s) { return s && s.kind !== 'author' && isSafeUrl(s.url); });
  }

  /**
   * Build deterministic subsite top sponsor carousel slides:
   *   [0] ALWAYS Master Official Site (routed to optimal domestic/international origin, sponsored:false, zero ref/utm)
   *   [1..N] Commercial sponsors synced identically with Master /api/sponsors?surface=subsite
   */
  function buildSubsiteRailSlides(payload, opts) {
    var lang = detectLang(opts && opts.lang);
    var isEn = lang === 'en';
    var data = payload || getBundledFallback('sponsors');
    var origin = getActiveMasterOrigin();
    var slides = [];

    var authorSrc = data.authorSite || EMERGENCY_FALLBACK.sponsors.authorSite;
    var cleanAuthorUrl = rewriteMasterOrigin((authorSrc.url || origin + '/').split('?')[0], origin);
    slides.push({
      id: 'author-site',
      kind: 'author',
      slot: 0,
      sponsored: false,
      external: true,
      mark: authorSrc.mark || 'HM',
      badge: isEn ? (authorSrc.badgeEn || 'Official Site') : (authorSrc.badge || '主站官网'),
      name: isEn ? (authorSrc.nameEn || 'SCALE OS · Official Site') : (authorSrc.name || '鸿枫 · 主站官网'),
      copy: isEn
        ? (authorSrc.bannerTextEn || authorSrc.taglineEn || 'More works, AI news, blog & software picks')
        : (authorSrc.bannerText || authorSrc.tagline || 'SCALE OS 主站 · 更多作品、AI 资讯、博客与软件推荐'),
      cta: isEn ? (authorSrc.ctaLabelEn || 'Visit Official Site') : (authorSrc.ctaLabel || '访问主站'),
      href: cleanAuthorUrl,
      displayUrl: origin.replace(/^https?:\/\//, ''),
    });

    var commercial = getCommercialSponsors(data);
    for (var i = 0; i < commercial.length; i++) {
      var s = commercial[i];
      slides.push({
        id: s.id || ('partner-' + i),
        kind: 'partner',
        slot: slides.length,
        sponsored: true,
        external: true,
        mark: s.mark || (s.name || 'SP').slice(0, 2).toUpperCase(),
        tier: s.tier || 'partner',
        badge: isEn ? (s.badgeEn || 'Sponsor') : (s.badge || '首席赞助'),
        name: isEn ? (s.nameEn || s.name) : s.name,
        copy: isEn
          ? (s.bannerTextEn || s.taglineEn || s.bannerText || s.tagline || '')
          : (s.bannerText || s.tagline || ''),
        cta: isEn ? (s.ctaLabelEn || 'Try Now') : (s.ctaLabel || '立即体验'),
        href: s.url,
        displayUrl: s.displayUrl || '',
      });
    }

    return slides;
  }

  var CATEGORY_BADGE_MAP = {
    release: { zh: '版本更新', en: 'Release' },
    feature: { zh: '新功能', en: 'Feature' },
    community: { zh: '社区', en: 'Community' },
    event: { zh: '活动', en: 'Event' },
    maintenance: { zh: '通知', en: 'Notice' },
  };

  /**
   * Build deterministic notice carousel slides (v2.7.0 unified standard):
   *   [0] Sponsor Entry (sponsorGuide -> default Master /sponsors; skipped only on sponsor page)
   *   [1] Community / About guide (aboutGuide -> default Master /#content-system)
   *   [2] Optional Changelog / Release guide (`opts.changelogGuide`)
   *   [3..K] Site-local announcements (`localItems`)
   *   [K+1..N] Master shared announcements (when `opts.includeMasterAnnouncements === true`, or auto-merged when `localItems` is empty and `opts.includeMasterAnnouncements !== false`)
   */
  function buildSubsiteNoticeSlides(localItems, opts) {
    var lang = detectLang(opts && opts.lang);
    var isEn = lang === 'en';
    var origin = getActiveMasterOrigin();
    var slides = [];
    var seenTitles = Object.create(null);

    var pushUnique = function (slide) {
      var key = String(slide.name || '').trim().toLowerCase();
      if (key && seenTitles[key]) return;
      if (key) seenTitles[key] = true;
      slide.slot = slides.length;
      slides.push(slide);
    };

    var sponsorCfg = (opts && opts.sponsorGuide);
    if (!(opts && opts.isSponsorPage) && sponsorCfg !== false) {
      var spObj = (sponsorCfg && typeof sponsorCfg === 'object') ? sponsorCfg : {};
      var spHref = spObj.href || (origin + '/sponsors');
      pushUnique({
        id: 'notice-sponsor-entry',
        kind: 'recruit',
        sponsored: false,
        external: typeof spObj.external === 'boolean' ? spObj.external : /^https?:\/\//i.test(spHref),
        badge: isEn ? (spObj.badgeEn || 'Sponsor') : (spObj.badge || '赞助支持'),
        name: isEn ? (spObj.nameEn || spObj.name || 'Partner Slot Open') : (spObj.name || '伙伴位开放中'),
        copy: isEn
          ? (spObj.copyEn || spObj.copy || 'Open for quality AI & developer products — clean fixed placement')
          : (spObj.copy || '面向优质 AI 与开发者产品开放 · 固定展位长期呈现'),
        cta: isEn ? (spObj.ctaEn || 'Sponsor') : (spObj.cta || '前往赞助页'),
        href: spHref,
        onClick: typeof spObj.onClick === 'function' ? spObj.onClick : null,
      });
    }

    var aboutCfg = (opts && opts.aboutGuide);
    if (aboutCfg !== false) {
      var abObj = (aboutCfg && typeof aboutCfg === 'object') ? aboutCfg : {};
      var abHref = abObj.href || (origin + '/#content-system');
      pushUnique({
        id: 'notice-community-about',
        kind: 'community',
        sponsored: false,
        external: typeof abObj.external === 'boolean' ? abObj.external : /^https?:\/\//i.test(abHref),
        badge: isEn ? (abObj.badgeEn || 'Community') : (abObj.badge || '加入社区'),
        name: isEn ? (abObj.nameEn || abObj.name || 'Fenglin Agent Community') : (abObj.name || '枫琳 Agent 社群'),
        copy: isEn
          ? (abObj.copyEn || abObj.copy || 'WeChat group, Knowledge Planet, Official Account & project docs')
          : (abObj.copy || '微信交流群 · 知识星球 · 微信公众号与工程实战讨论'),
        cta: isEn ? (abObj.ctaEn || 'Join Community') : (abObj.cta || '加入社区'),
        href: abHref,
        onClick: typeof abObj.onClick === 'function' ? abObj.onClick : null,
      });
    }

    var changelogCfg = opts && opts.changelogGuide;
    if (changelogCfg && typeof changelogCfg === 'object') {
      var chHref = changelogCfg.href || '#changelog';
      pushUnique({
        id: 'notice-changelog-guide',
        kind: 'notice',
        sponsored: false,
        external: typeof changelogCfg.external === 'boolean' ? changelogCfg.external : /^https?:\/\//i.test(chHref),
        badge: isEn ? (changelogCfg.badgeEn || 'Changelog') : (changelogCfg.badge || '更新日志'),
        name: isEn ? (changelogCfg.nameEn || changelogCfg.name || 'Recent Updates') : (changelogCfg.name || '版本更新动态'),
        copy: isEn ? (changelogCfg.copyEn || changelogCfg.copy || '') : (changelogCfg.copy || ''),
        cta: isEn ? (changelogCfg.ctaEn || 'View Updates') : (changelogCfg.cta || '查看更新'),
        href: chHref,
        onClick: typeof changelogCfg.onClick === 'function' ? changelogCfg.onClick : null,
      });
    }

    var list = Array.isArray(localItems) ? localItems : [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it) continue;
      var href = it.href || it.url || '#';
      var titleText = it.name || it.title || it.text || '';
      var copyText = (it.name || it.title) ? (it.copy || it.desc || it.summary || '') : '';
      if (!titleText && !copyText) continue;
      pushUnique({
        id: it.id || ('local-notice-' + i),
        kind: 'notice',
        sponsored: false,
        external: typeof it.external === 'boolean' ? it.external : /^https?:\/\//i.test(href),
        badge: it.badge || it.tag || (isEn ? 'Notice' : '公告'),
        name: titleText,
        copy: copyText,
        cta: it.cta || (isEn ? 'Details' : '查看详情'),
        href: href,
        onClick: typeof it.onClick === 'function' ? it.onClick : null,
      });
    }

    // Merge shared Master announcements when explicitly requested or when local notices are empty
    var wantMaster =
      (opts && opts.includeMasterAnnouncements === true) ||
      Boolean(opts && opts.masterAnnouncements) ||
      (list.length === 0 && !(opts && opts.includeMasterAnnouncements === false));

    if (wantMaster) {
      var masterRaw = (opts && opts.masterAnnouncements) || getBundledFallback('announcements');
      var masterArr = Array.isArray(masterRaw) ? masterRaw : extractAnnouncementsArray(masterRaw);
      var maxMaster = (opts && typeof opts.maxMasterNotices === 'number' && opts.maxMasterNotices >= 0)
        ? Math.floor(opts.maxMasterNotices)
        : (list.length === 0 ? 3 : 2);
      var added = 0;
      for (var m = 0; m < masterArr.length && added < maxMaster; m++) {
        var ma = masterArr[m];
        if (!ma || !ma.title) continue;
        var rawAction = ma.actionUrl || '/announcements';
        var resolvedHref = /^https?:\/\//i.test(rawAction)
          ? rewriteMasterOrigin(rawAction, origin)
          : (origin + (rawAction.charAt(0) === '/' ? rawAction : '/' + rawAction));
        var catMeta = CATEGORY_BADGE_MAP[ma.category] || { zh: '主站动态', en: 'Update' };
        pushUnique({
          id: 'master-notice-' + (ma.slug || ma.id || m),
          kind: 'notice',
          sponsored: false,
          external: true,
          badge: isEn ? catMeta.en : catMeta.zh,
          name: ma.title,
          copy: ma.summary || '',
          cta: ma.actionLabel || (isEn ? 'Read More' : '查看详情'),
          href: resolvedHref,
          onClick: null,
        });
        added++;
      }
    }

    return slides;
  }

  function isCurrentWork(work, siteId) {
    if (!work || !siteId) return false;
    var key = String(siteId).toLowerCase();
    var aliases = SUBSITE_SELF_ALIASES[key] || [key];
    var wid = String(work.id || '').toLowerCase();
    var wurl = String(work.siteUrl || '').toLowerCase();
    for (var i = 0; i < aliases.length; i++) {
      var a = aliases[i];
      if (wid === a || wurl.indexOf(a) !== -1) return true;
    }
    return false;
  }

  function filterFriendsForSubsite(payload, siteId) {
    var data = payload || getBundledFallback('friends');
    var list = Array.isArray(data.friends) ? data.friends : [];
    if (!siteId) return list.slice();
    var key = String(siteId).toLowerCase();
    var aliases = SUBSITE_SELF_ALIASES[key] || [key];
    return list.filter(function (f) {
      if (!f || !isSafeUrl(f.url)) return false;
      var fid = String(f.id || '').toLowerCase();
      var furl = String(f.url || '').toLowerCase();
      for (var i = 0; i < aliases.length; i++) {
        var a = aliases[i];
        if (fid === a || furl.indexOf(a) !== -1) return false;
      }
      return true;
    });
  }

  /**
   * Resolve dual-master resilient QR chains for ALL 3 community QRs:
   * - wechat (WeChat Tech Group)
   * - zsxq (Knowledge Planet)
   * - wechatPublic (WeChat Official Account 「鸿枫技术栈」)
   */
  function resolveCommunityQrUrls(payload, opts) {
    var assets = (payload && payload.communityAssets) || EMERGENCY_FALLBACK.sponsors.communityAssets;
    var origins = getMasterFailoverList();
    var primary = origins[0];
    var secondary = origins[1];
    var localWechat = (opts && opts.localWechatQr) || '';
    var localZsxq = (opts && opts.localZsxqQr) || '';
    var localWechatPublic = (opts && opts.localWechatPublicQr) || '';

    var dedupe = function (arr) {
      var out = [];
      for (var i = 0; i < arr.length; i++) {
        if (arr[i] && out.indexOf(arr[i]) === -1) out.push(arr[i]);
      }
      return out;
    };

    return {
      wechat: dedupe([
        rewriteMasterOrigin(assets.wechatGroupQrUrl || (primary + '/api/assets/wechat-group-qr'), primary),
        secondary + '/api/assets/wechat-group-qr',
        rewriteMasterOrigin(assets.wechatGroupQrFallbackUrl || (primary + '/images/wechat-group-qr.webp'), primary),
        secondary + '/images/wechat-group-qr.webp',
        localWechat,
      ]),
      zsxq: dedupe([
        rewriteMasterOrigin(assets.knowledgePlanetQrUrl || (primary + '/api/assets/knowledge-planet-qr'), primary),
        secondary + '/api/assets/knowledge-planet-qr',
        rewriteMasterOrigin(assets.knowledgePlanetQrFallbackUrl || (primary + '/images/knowledge-planet-poster.webp'), primary),
        secondary + '/images/knowledge-planet-poster.webp',
        localZsxq,
      ]),
      wechatPublic: dedupe([
        rewriteMasterOrigin(assets.wechatPublicQrUrl || (primary + '/api/assets/wechat-public-qr'), primary),
        secondary + '/api/assets/wechat-public-qr',
        rewriteMasterOrigin(assets.wechatPublicQrFallbackUrl || (primary + '/images/wechat-qr.jpg'), primary),
        secondary + '/images/wechat-qr.jpg',
        localWechatPublic,
      ]),
      knowledgePlanetUrl: assets.knowledgePlanetUrl || 'https://t.zsxq.com/6T5Eq',
    };
  }

  function isRemoteUrl(u) {
    return typeof u === 'string' && /^https?:\/\//i.test(u);
  }

  function syncZoomAttr(img, url) {
    if (!img || !url) return;
    try {
      if (typeof img.getAttribute === 'function' && img.getAttribute('data-zoom-src') !== null) {
        img.setAttribute('data-zoom-src', url);
      }
      if (typeof img.closest === 'function') {
        var zoomBtn = img.closest('[data-zoom]');
        if (zoomBtn && typeof zoomBtn.setAttribute === 'function') {
          zoomBtn.setAttribute('data-zoom', url);
        }
      }
    } catch (_) {}
  }

  function setQrSourceTag(img, tag) {
    try {
      if (img && typeof img.setAttribute === 'function') {
        img.setAttribute('data-mpk-qr-source', tag);
      }
    } catch (_) {}
  }

  function bindSequentialImg(img, urls, onSuccess) {
    if (!img || !urls.length) return img;
    var step = 0;
    img.src = urls[0];
    syncZoomAttr(img, urls[0]);
    img.onerror = function () {
      step += 1;
      if (step < urls.length) {
        img.src = urls[step];
        syncZoomAttr(img, urls[step]);
      } else {
        img.onerror = null;
      }
    };
    if (typeof onSuccess === 'function') {
      img.onload = function () {
        if (!img.naturalWidth || img.naturalWidth > 0) {
          try { onSuccess(img.currentSrc || img.src); } catch (_) {}
        }
      };
    }
    return img;
  }

  /**
   * Bind a resilient QR/community image with ZERO-MS instant local display + silent dual-master hot-swap.
   */
  function bindResilientImg(img, chain, opts) {
    if (!img || !Array.isArray(chain) || chain.length === 0) return img;
    var clean = [];
    for (var i = 0; i < chain.length; i++) {
      if (chain[i] && clean.indexOf(chain[i]) === -1) clean.push(chain[i]);
    }
    if (!clean.length) return img;

    var preferRemoteFirst = Boolean(opts && opts.preferRemoteFirst);
    var probeTimeoutMs = (opts && typeof opts.probeTimeoutMs === 'number' && opts.probeTimeoutMs > 0)
      ? opts.probeTimeoutMs
      : 10000;
    var onUpgrade = opts && typeof opts.onUpgrade === 'function' ? opts.onUpgrade : null;

    var remotes = [];
    var locals = [];
    for (var j = 0; j < clean.length; j++) {
      if (isRemoteUrl(clean[j])) remotes.push(clean[j]);
      else locals.push(clean[j]);
    }

    if (preferRemoteFirst || locals.length === 0) {
      setQrSourceTag(img, 'remote-sequential');
      return bindSequentialImg(img, clean);
    }

    var token = (img._mpkQrToken || 0) + 1;
    img._mpkQrToken = token;

    var fallbackOrder = locals.concat(remotes);
    setQrSourceTag(img, 'local-instant');
    bindSequentialImg(img, fallbackOrder);

    if (remotes.length > 0 && typeof global.Image === 'function') {
      var probeIdx = 0;
      var probeNext = function () {
        if (img._mpkQrToken !== token || probeIdx >= remotes.length) return;
        var candidate = remotes[probeIdx++];
        var probe = new global.Image();
        var done = false;
        var timer = typeof setTimeout === 'function'
          ? setTimeout(function () {
              if (!done) {
                done = true;
                probe.onload = null;
                probe.onerror = null;
                probeNext();
              }
            }, probeTimeoutMs)
          : null;

        probe.onload = function () {
          if (done) return;
          done = true;
          if (timer && typeof clearTimeout === 'function') clearTimeout(timer);
          if (img._mpkQrToken !== token) return;
          if (typeof probe.naturalWidth === 'number' && probe.naturalWidth === 0) {
            probeNext();
            return;
          }
          img.onerror = null;
          img.src = candidate;
          syncZoomAttr(img, candidate);
          setQrSourceTag(img, 'master-live');
          if (onUpgrade) {
            try { onUpgrade(candidate, img); } catch (_) {}
          }
        };
        probe.onerror = function () {
          if (done) return;
          done = true;
          if (timer && typeof clearTimeout === 'function') clearTimeout(timer);
          probeNext();
        };
        probe.src = candidate;
      };
      probeNext();
    }

    return img;
  }

  /* ── Adaptive Right-to-Left Smart Marquee ─────────────────────────────────── */

  function computeMarqueePlan(contentWidth, viewportWidth, opts) {
    var speedPxPerSec = Math.max(16, (opts && typeof opts.speedPxPerSec === 'number') ? opts.speedPxPerSec : 44);
    var leadPauseMs = Math.max(0, (opts && typeof opts.leadPauseMs === 'number') ? opts.leadPauseMs : 1100);
    var tailPauseMs = Math.max(0, (opts && typeof opts.tailPauseMs === 'number') ? opts.tailPauseMs : 900);
    var minHoldMs = Math.max(1500, (opts && typeof opts.minHoldMs === 'number') ? opts.minHoldMs : RAIL_INTERVAL_MS);
    var maxHoldMs = Math.max(minHoldMs, (opts && typeof opts.maxHoldMs === 'number') ? opts.maxHoldMs : 18000);
    var thresholdPx = Math.max(1, (opts && typeof opts.thresholdPx === 'number') ? opts.thresholdPx : 3);

    var cw = typeof contentWidth === 'number' && isFinite(contentWidth) ? contentWidth : 0;
    var vw = typeof viewportWidth === 'number' && isFinite(viewportWidth) ? viewportWidth : 0;
    var rawOverflow = Math.ceil(cw - vw);

    if (vw <= 0 || rawOverflow <= thresholdPx) {
      return {
        shouldScroll: false,
        overflowPx: 0,
        leadPauseMs: 0,
        scrollDurationMs: 0,
        tailPauseMs: 0,
        totalDurationMs: 0,
        recommendedHoldMs: minHoldMs,
      };
    }

    var overflowPx = rawOverflow + 12;
    var maxScrollMs = Math.max(1200, maxHoldMs - leadPauseMs - tailPauseMs - 250);
    var scrollDurationMs = Math.min(maxScrollMs, Math.max(1200, Math.round((overflowPx / speedPxPerSec) * 1000)));
    var totalDurationMs = leadPauseMs + scrollDurationMs + tailPauseMs;
    var recommendedHoldMs = Math.min(maxHoldMs, Math.max(minHoldMs, totalDurationMs + 250));

    return {
      shouldScroll: true,
      overflowPx: overflowPx,
      leadPauseMs: leadPauseMs,
      scrollDurationMs: scrollDurationMs,
      tailPauseMs: tailPauseMs,
      totalDurationMs: totalDurationMs,
      recommendedHoldMs: recommendedHoldMs,
    };
  }

  function isReducedMotionPreferred() {
    try {
      return Boolean(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {
      return false;
    }
  }

  function bindSmartMarquee(trackEl, innerEl, opts) {
    if (!trackEl || !innerEl) return null;
    var measure = function () {
      var reduced = isReducedMotionPreferred();
      var baseSpeed = (opts && typeof opts.speedPxPerSec === 'number') ? opts.speedPxPerSec : 44;
      var effectiveOpts = reduced
        ? Object.assign({}, opts || {}, { speedPxPerSec: Math.min(baseSpeed, 36) })
        : opts;
      var vw = trackEl.clientWidth || 0;
      var cw = innerEl.scrollWidth || 0;
      var plan = computeMarqueePlan(cw, vw, effectiveOpts);
      if (plan.shouldScroll) {
        innerEl.style.setProperty('--mdc-shift', '-' + plan.overflowPx + 'px');
        innerEl.style.animationDelay = plan.leadPauseMs + 'ms';
        innerEl.style.animationDuration = plan.scrollDurationMs + 'ms';
        trackEl.classList.remove('is-scrolling');
        void innerEl.offsetWidth;
        trackEl.classList.add('is-scrolling');
      } else {
        trackEl.classList.remove('is-scrolling');
        innerEl.style.removeProperty('--mdc-shift');
        innerEl.style.animationDelay = '';
        innerEl.style.animationDuration = '';
      }
      return plan;
    };
    var initialPlan = measure();
    return { plan: initialPlan, refresh: measure };
  }

  var MDC_STYLE_ID = 'mdc-carousel-v23-style';
  var CAROUSEL_BAR_SELECTOR = [
    '#partner-rail', '.partner-rail', '#ashPartnerRail', '#ms-partner-rail',
    '#mapleOsPartnerRail', '#partnerStrip', '#sponsorRibbon', '#patronStrip',
    '.partner-strip', '.mos-partner-rail', '.sponsor-ribbon',
    '#notice-bar', '.notice-bar', '#ashNoticeBar', '#skillsNoticeBar',
    '#memloomNoticeBar', '#dshNoticeBar', '#magpieNoticeBar', '#msStrikeNoticeBar',
    '#mapleOsNoticeBar', '#ms-local-notice',
  ].join(', ');

  var CAROUSEL_SLIDE_SELECTOR = [
    '.car-slide', '.pr-slide', '.ms-rail-slide', '.mos-rail-slide',
    '.partner-item', '.sponsor-slide', '.patron-strip-link', '.partner-slide',
    '.ln-slide', '.ms-notice-slide',
  ].join(', ');

  var BADGE_MATCH_SELECTOR = [
    '.car-badge', '.pr-badge', '.mos-rail-badge', '.ms-rail-badge',
    '.partner-badge', '.sponsor-ribbon-tag', '.patron-strip-k',
    '.ln-pill', '.ln-tag', '.ms-notice-tag', '.notice-tag',
  ].join(', ');

  var CTA_MATCH_SELECTOR = [
    '.car-cta', '.pr-cta', '.pr-go', '.mos-rail-cta', '.ms-rail-cta',
    '.partner-go', '.partner-cta', '.sponsor-slide-cta', '.patron-strip-arrow',
  ].join(', ');

  function injectUnifiedCarouselStyles(doc) {
    if (!doc || typeof doc.getElementById !== 'function' || typeof doc.createElement !== 'function') return;
    if (doc.getElementById(MDC_STYLE_ID)) return;
    var head = doc.head || doc.documentElement;
    if (!head || typeof head.appendChild !== 'function') return;

    var style = doc.createElement('style');
    style.id = MDC_STYLE_ID;
    style.textContent = [
      '@keyframes mdc-marquee-rtl{from{transform:translate3d(0,0,0)}to{transform:translate3d(var(--mdc-shift,0px),0,0)}}',
      '[data-mdc-carousel="1"] a[data-mdc-slide="1"],[data-mdc-carousel="1"] button[data-mdc-slide="1"]{min-width:0!important;max-width:100%!important;overflow:hidden!important}',
      '.mdc-marquee-track{position:relative;display:inline-flex!important;align-items:center;min-width:0!important;flex:0 1 auto!important;max-width:100%!important;overflow:hidden!important;vertical-align:middle}',
      '.mdc-marquee-track.is-scrolling{justify-content:flex-start!important;mask-image:linear-gradient(90deg,transparent 0,#000 8px,#000 calc(100% - 14px),transparent 100%);-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 8px,#000 calc(100% - 14px),transparent 100%)}',
      '.mdc-marquee-inner{display:inline-flex!important;align-items:center;gap:6px;white-space:nowrap!important;will-change:transform}',
      '.mdc-marquee-track.is-scrolling .mdc-marquee-inner{padding-left:2px;padding-right:12px;animation-name:mdc-marquee-rtl;animation-timing-function:linear;animation-fill-mode:both;animation-iteration-count:1}',
      '[data-mdc-carousel="1"]:hover .mdc-marquee-inner,[data-mdc-carousel="1"]:focus-within .mdc-marquee-inner{animation-play-state:paused!important}',
      '.mdc-marquee-inner .car-copy,.mdc-marquee-inner .pr-copy,.mdc-marquee-inner .mos-rail-copy,.mdc-marquee-inner .ms-rail-copy,.mdc-marquee-inner .partner-desc,.mdc-marquee-inner .sponsor-slide-text,.mdc-marquee-inner .patron-strip-text,.mdc-marquee-inner .ln-text,.mdc-marquee-inner .ms-notice-text{display:inline!important;overflow:visible!important;text-overflow:clip!important;white-space:nowrap!important;flex:none!important}',
      '.mdc-marquee-inner .car-name,.mdc-marquee-inner .pr-name,.mdc-marquee-inner .mos-rail-name,.mdc-marquee-inner .ms-rail-name,.mdc-marquee-inner .partner-name,.mdc-marquee-inner .patron-strip-name,.mdc-marquee-inner strong{display:inline!important;overflow:visible!important;text-overflow:clip!important;white-space:nowrap!important;flex:none!important}',
      '.mdc-marquee-sep{opacity:.42;user-select:none;flex:none}',
      '[data-mdc-carousel="1"] [data-mdc-cta="1"]{display:inline-flex!important;align-items:center;gap:2px;flex:none!important;white-space:nowrap!important;font-size:10.5px!important;line-height:1.25!important;padding:2px 8px!important;border-radius:999px!important;font-weight:600!important}',
      '[data-mdc-carousel="1"] [data-mdc-badge="1"]{flex:none!important;white-space:nowrap!important;border-radius:5px!important;font-size:10px!important;font-weight:700!important;line-height:1.25!important;padding:2px 6px!important}',
      '@media (max-width:480px){[data-mdc-carousel="1"] [data-mdc-cta="1"]{font-size:10px!important;padding:2px 6px!important}[data-mdc-carousel="1"] [data-mdc-badge="1"]{font-size:9.5px!important;padding:1.5px 5px!important}}',
    ].join('\n');
    head.appendChild(style);
  }

  function isSlideVisuallyActive(slide) {
    if (!slide || slide.hasAttribute('hidden')) return false;
    if (slide.getAttribute('aria-hidden') === 'true') return false;
    try {
      var cs = global.getComputedStyle ? global.getComputedStyle(slide) : null;
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0)) {
        return false;
      }
      var rect = typeof slide.getBoundingClientRect === 'function' ? slide.getBoundingClientRect() : null;
      return Boolean(rect && rect.width > 0 && rect.height > 0);
    } catch (_) {
      return false;
    }
  }

  function wrapSlideForMarquee(slide, doc) {
    if (!slide || !doc || typeof doc.createElement !== 'function') return null;
    slide.setAttribute('data-mdc-slide', '1');
    var existingTrack = typeof slide.querySelector === 'function' ? slide.querySelector('.mdc-marquee-track') : null;
    if (existingTrack) {
      return {
        track: existingTrack,
        inner: existingTrack.querySelector('.mdc-marquee-inner'),
      };
    }

    var children = Array.prototype.slice.call(slide.children || []);
    if (!children.length) return null;

    var middleEls = [];
    for (var i = 0; i < children.length; i++) {
      var ch = children[i];
      if (!ch || ch.nodeType !== 1) continue;
      if (typeof ch.matches === 'function') {
        if (ch.matches(BADGE_MATCH_SELECTOR)) {
          ch.setAttribute('data-mdc-badge', '1');
          continue;
        }
        if (ch.matches(CTA_MATCH_SELECTOR)) {
          ch.setAttribute('data-mdc-cta', '1');
          continue;
        }
      }
      middleEls.push(ch);
    }

    if (!middleEls.length) return null;

    var track = doc.createElement('span');
    track.className = 'mdc-marquee-track';
    var inner = doc.createElement('span');
    inner.className = 'mdc-marquee-inner';

    var firstMiddle = middleEls[0];
    slide.insertBefore(track, firstMiddle);

    for (var m = 0; m < middleEls.length; m++) {
      var node = middleEls[m];
      if (m > 0 && middleEls.length >= 2) {
        var prevTxt = (middleEls[m - 1].textContent || '').trim();
        var curTxt = (node.textContent || '').trim();
        if (prevTxt && curTxt && prevTxt.charAt(prevTxt.length - 1) !== '·' && curTxt.charAt(0) !== '·') {
          var sep = doc.createElement('span');
          sep.className = 'mdc-marquee-sep';
          sep.setAttribute('aria-hidden', 'true');
          sep.textContent = '·';
          inner.appendChild(sep);
        }
      }
      inner.appendChild(node);
    }

    track.appendChild(inner);
    return { track: track, inner: inner };
  }

  var _enhancedBars = typeof WeakSet === 'function' ? new WeakSet() : null;
  var _resizeBound = false;

  function enhanceSubsiteCarousels(rootDoc) {
    var doc = rootDoc || (typeof document !== 'undefined' ? document : null);
    if (!doc || typeof doc.querySelectorAll !== 'function') return { barsEnhanced: 0, slidesMeasured: 0 };
    if (typeof doc.querySelector === 'function' && doc.querySelector('[data-testid="sponsor-top-banner"]')) {
      return { barsEnhanced: 0, slidesMeasured: 0 };
    }

    var bars = doc.querySelectorAll(CAROUSEL_BAR_SELECTOR);
    if (!bars || !bars.length) return { barsEnhanced: 0, slidesMeasured: 0 };

    injectUnifiedCarouselStyles(doc);
    var barsEnhanced = 0;
    var slidesMeasured = 0;

    var refreshBar = function (bar) {
      if (!bar || typeof bar.querySelectorAll !== 'function') return;
      var slides = bar.querySelectorAll(CAROUSEL_SLIDE_SELECTOR);
      for (var s = 0; s < slides.length; s++) {
        var slide = slides[s];
        var wrapped = wrapSlideForMarquee(slide, doc);
        if (!wrapped || !wrapped.track || !wrapped.inner) continue;
        if (isSlideVisuallyActive(slide)) {
          bindSmartMarquee(wrapped.track, wrapped.inner, { minHoldMs: RAIL_INTERVAL_MS });
          slidesMeasured++;
        } else {
          wrapped.track.classList.remove('is-scrolling');
        }
      }
    };

    for (var b = 0; b < bars.length; b++) {
      var bar = bars[b];
      if (!bar || bar.tagName === 'BODY' || bar.tagName === 'HTML') continue;
      if (bar.getAttribute('data-mdc-unified') === '1') continue;
      bar.setAttribute('data-mdc-carousel', '1');
      refreshBar(bar);
      barsEnhanced++;

      if (_enhancedBars && !_enhancedBars.has(bar) && typeof global.MutationObserver === 'function') {
        _enhancedBars.add(bar);
        (function (targetBar) {
          var pendingRaf = 0;
          var schedule = function () {
            if (pendingRaf) return;
            var raf = typeof global.requestAnimationFrame === 'function'
              ? global.requestAnimationFrame
              : function (fn) { return setTimeout(fn, 16); };
            pendingRaf = raf(function () {
              pendingRaf = 0;
              refreshBar(targetBar);
            });
          };
          var obs = new global.MutationObserver(function (mutations) {
            for (var k = 0; k < mutations.length; k++) {
              var mut = mutations[k];
              if (mut.type === 'attributes' && mut.attributeName === 'style') continue;
              if (mut.target && mut.target.classList && (mut.target.classList.contains('mdc-marquee-track') || mut.target.classList.contains('mdc-marquee-inner'))) {
                continue;
              }
              schedule();
              break;
            }
          });
          obs.observe(targetBar, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ['class', 'hidden', 'aria-hidden'],
          });
          if (typeof global.ResizeObserver === 'function') {
            var ro = new global.ResizeObserver(schedule);
            ro.observe(targetBar);
          }
        })(bar);
      }
    }

    if (!_resizeBound && typeof global.addEventListener === 'function') {
      _resizeBound = true;
      var resizeTimer = 0;
      global.addEventListener('resize', function () {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
          enhanceSubsiteCarousels(doc);
        }, 180);
      }, { passive: true });
    }

    return { barsEnhanced: barsEnhanced, slidesMeasured: slidesMeasured };
  }

  if (typeof document !== 'undefined' && typeof setTimeout === 'function') {
    var scheduleAutoEnhance = function () {
      setTimeout(function () { enhanceSubsiteCarousels(document); }, 80);
      setTimeout(function () { enhanceSubsiteCarousels(document); }, 650);
      setTimeout(function () { enhanceSubsiteCarousels(document); }, 2200);
    };
    scheduleAutoEnhance();
    if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', scheduleAutoEnhance, { once: true });
    }
  }

  /* ── v2.7.0 Unified Carousel & 4-Metric Telemetry HUD Styles (12+ Native Palettes) ── */

  var MDC_UNIFIED_STYLE_ID = 'mdc-unified-carousel-v27-style';

  function escHtmlStr(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function svgIcon(kind) {
    if (kind === 'author' || kind === 'partner') {
      return '<svg class="mdc-u-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/></svg>';
    }
    if (kind === 'recruit') {
      return '<svg class="mdc-u-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z"/></svg>';
    }
    if (kind === 'community') {
      return '<svg class="mdc-u-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
    }
    return '<svg class="mdc-u-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>';
  }

  function injectUnifiedV27Styles(doc) {
    if (!doc || typeof doc.getElementById !== 'function' || typeof doc.createElement !== 'function') return;
    if (doc.getElementById(MDC_UNIFIED_STYLE_ID)) return;
    var head = doc.head || doc.documentElement;
    if (!head || typeof head.appendChild !== 'function') return;

    var style = doc.createElement('style');
    style.id = MDC_UNIFIED_STYLE_ID;
    style.textContent = [
      '@keyframes mdc-u-marquee{from{transform:translate3d(0,0,0)}to{transform:translate3d(var(--mdc-shift,0px),0,0)}}',
      '@keyframes mdc-u-in{from{opacity:0;transform:translateX(8px)}to{opacity:1;transform:translateX(0)}}',
      '@keyframes mdc-hud-breathe{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.82)}}',

      /* ── Shared Base Tokens (Carousel + Telemetry HUD) ── */
      '.mdc-u-bar,.mdc-hud{box-sizing:border-box;font-family:var(--mdc-font,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif);-webkit-font-smoothing:antialiased;--mdc-rail-h:44px;--mdc-notice-h:36px;--mdc-cta-radius:999px;--mdc-badge-radius:5px;--mdc-hud-radius:14px;--mdc-shadow:0 2px 10px -4px rgba(0,0,0,.14);--mdc-bg-sponsor:#FFF4E4;--mdc-bg-notice:#F7F1E7;--mdc-bg-hud:#FFFFFF;--mdc-bd-sponsor:#E5D5BE;--mdc-bd-notice:#E8DFD2;--mdc-bd-hud:#E8DFD2;--mdc-fg:#292D2F;--mdc-muted:#4A4E51;--mdc-ctrl:#6B6E70;--mdc-sep:#C8BEB0;--mdc-orange:#C24900;--mdc-orange-bg:rgba(194,73,0,.13);--mdc-orange-bd:rgba(194,73,0,.30);--mdc-orange-fg:#FFFFFF;--mdc-green:#1F4D36;--mdc-green-bg:rgba(31,77,54,.12);--mdc-green-bd:rgba(31,77,54,.26);--mdc-green-fg:#FFFFFF;--mdc-live:#10B981;--mdc-dot:#D4C7B5}',
      '.mdc-u-bar{display:block!important;width:100%!important;max-width:100%!important;overflow:hidden!important}',

      /* Default dark fallback ONLY when no site palette is specified */
      '.mdc-u-bar:not([data-mdc-palette])[data-mdc-theme="dark"],.mdc-hud:not([data-mdc-palette])[data-mdc-theme="dark"],html.dark .mdc-u-bar:not([data-mdc-palette])[data-mdc-theme="auto"],html.dark .mdc-hud:not([data-mdc-palette])[data-mdc-theme="auto"],html[data-theme="dark"] .mdc-u-bar:not([data-mdc-palette])[data-mdc-theme="auto"],html[data-theme="dark"] .mdc-hud:not([data-mdc-palette])[data-mdc-theme="auto"],body.dark .mdc-u-bar:not([data-mdc-palette])[data-mdc-theme="auto"],body.dark .mdc-hud:not([data-mdc-palette])[data-mdc-theme="auto"],body[data-theme="dark"] .mdc-u-bar:not([data-mdc-palette])[data-mdc-theme="auto"],body[data-theme="dark"] .mdc-hud:not([data-mdc-palette])[data-mdc-theme="auto"]{--mdc-bg-sponsor:#1A1511;--mdc-bg-notice:#141311;--mdc-bg-hud:#161513;--mdc-bd-sponsor:rgba(255,255,255,.11);--mdc-bd-notice:rgba(255,255,255,.08);--mdc-bd-hud:rgba(255,255,255,.10);--mdc-fg:#F5F2EC;--mdc-muted:#C4BEB4;--mdc-ctrl:#A39E96;--mdc-sep:rgba(255,255,255,.25);--mdc-orange:#FF8533;--mdc-orange-bg:rgba(255,133,51,.18);--mdc-orange-bd:rgba(255,133,51,.36);--mdc-orange-fg:#0F0E0D;--mdc-green:#9FD8C4;--mdc-green-bg:rgba(159,216,196,.15);--mdc-green-bd:rgba(159,216,196,.30);--mdc-green-fg:#0F0E0D;--mdc-live:#34D399;--mdc-dot:rgba(255,255,255,.25)}',

      /* ═══════════════════════════════════════════════════════════════════════
         12 Native Subsite Theme Palettes (Carousel + 4-Metric Telemetry HUD)
         ═══════════════════════════════════════════════════════════════════════ */

      /* 1. MapleSky · iOS 26 Translucent Liquid Glass */
      '[data-mdc-palette="maplesky"]{--mdc-font:var(--ios-font,-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif);--mdc-rail-h:38px;--mdc-notice-h:32px;--mdc-hud-radius:16px;--mdc-bg-sponsor:linear-gradient(155deg,rgba(16,28,52,.46) 0%,rgba(10,19,38,.58) 100%);--mdc-bg-notice:linear-gradient(155deg,rgba(14,24,44,.36) 0%,rgba(9,16,32,.46) 100%);--mdc-bg-hud:linear-gradient(155deg,rgba(16,28,52,.48) 0%,rgba(10,19,38,.60) 100%);--mdc-bd-sponsor:rgba(255,255,255,.22);--mdc-bd-notice:rgba(255,255,255,.15);--mdc-bd-hud:rgba(255,255,255,.18);--mdc-fg:#f4f8ff;--mdc-muted:rgba(226,238,255,.82);--mdc-ctrl:rgba(226,238,255,.82);--mdc-sep:rgba(255,255,255,.32);--mdc-orange:#38bdf8;--mdc-orange-bg:rgba(56,189,248,.18);--mdc-orange-bd:rgba(125,211,252,.48);--mdc-orange-fg:#06253b;--mdc-green:#6ee7b7;--mdc-green-bg:rgba(16,185,129,.18);--mdc-green-bd:rgba(110,231,183,.42);--mdc-green-fg:#042f2e;--mdc-live:#34d399;--mdc-dot:rgba(255,255,255,.34);--mdc-shadow:0 8px 26px rgba(4,10,24,.30),inset 0 1px 0 rgba(255,255,255,.26);backdrop-filter:blur(24px) saturate(185%)!important;-webkit-backdrop-filter:blur(24px) saturate(185%)!important;text-shadow:0 1px 2px rgba(2,8,20,.42)}',
      ':root[data-ui-theme="daylight"] [data-mdc-palette="maplesky"]{--mdc-bg-sponsor:linear-gradient(155deg,rgba(255,255,255,.56) 0%,rgba(240,248,255,.66) 100%);--mdc-bg-notice:linear-gradient(155deg,rgba(255,255,255,.46) 0%,rgba(241,247,255,.56) 100%);--mdc-bg-hud:linear-gradient(155deg,rgba(255,255,255,.60) 0%,rgba(240,248,255,.72) 100%);--mdc-bd-sponsor:rgba(15,23,42,.14);--mdc-bd-notice:rgba(15,23,42,.10);--mdc-bd-hud:rgba(15,23,42,.12);--mdc-fg:#0f172a;--mdc-muted:#334155;--mdc-ctrl:#334155;--mdc-sep:rgba(15,23,42,.24);--mdc-orange:#0284c7;--mdc-orange-bg:rgba(2,132,199,.12);--mdc-orange-bd:rgba(2,132,199,.36);--mdc-orange-fg:#ffffff;--mdc-green:#047857;--mdc-green-bg:rgba(4,120,87,.12);--mdc-green-bd:rgba(4,120,87,.30);--mdc-green-fg:#ffffff;--mdc-live:#059669;--mdc-dot:rgba(15,23,42,.22);--mdc-shadow:0 6px 20px rgba(15,23,42,.10),inset 0 1px 0 rgba(255,255,255,.85);text-shadow:none}',

      /* 2. AI Game Vault · Arsenal Tactical Dark + Acid Lime / Cyan (+ Light mode) */
      '[data-mdc-palette="ai-game-vault"]{--mdc-font:var(--font,-apple-system,sans-serif);--mdc-cta-radius:4px;--mdc-badge-radius:3px;--mdc-hud-radius:10px;--mdc-bg-sponsor:var(--panel-solid,#121609);--mdc-bg-notice:var(--bg-2,#101309);--mdc-bg-hud:var(--panel-solid,#121609);--mdc-bd-sponsor:var(--line-2,rgba(200,220,150,.26));--mdc-bd-notice:var(--line,rgba(200,220,150,.15));--mdc-bd-hud:var(--line-2,rgba(200,220,150,.22));--mdc-fg:var(--text,#eef3e2);--mdc-muted:var(--text-dim,#aab79a);--mdc-ctrl:var(--muted,#859378);--mdc-sep:rgba(200,220,150,.28);--mdc-orange:var(--lime,#d4f24a);--mdc-orange-bg:rgba(212,242,74,.14);--mdc-orange-bd:rgba(212,242,74,.38);--mdc-orange-fg:#0b0d09;--mdc-green:var(--cyan,#57e0d0);--mdc-green-bg:rgba(87,224,208,.13);--mdc-green-bd:rgba(87,224,208,.32);--mdc-green-fg:#0b0d09;--mdc-live:#57e0d0;--mdc-dot:rgba(200,220,150,.28);--mdc-shadow:0 6px 18px -10px rgba(0,0,0,.6)}',
      'body[data-theme="light"] [data-mdc-palette="ai-game-vault"],html[data-theme="light"] [data-mdc-palette="ai-game-vault"]{--mdc-bg-sponsor:#ffffff;--mdc-bg-notice:#eceee1;--mdc-bg-hud:#ffffff;--mdc-bd-sponsor:rgba(60,80,30,.24);--mdc-bd-notice:rgba(60,80,30,.16);--mdc-bd-hud:rgba(60,80,30,.20);--mdc-fg:#1a2110;--mdc-muted:#46522f;--mdc-ctrl:#6c7857;--mdc-orange:#5a7a00;--mdc-orange-bg:rgba(90,122,0,.12);--mdc-orange-bd:rgba(90,122,0,.32);--mdc-orange-fg:#ffffff;--mdc-green:#0a8f80;--mdc-green-bg:rgba(10,143,128,.12);--mdc-green-bd:rgba(10,143,128,.30);--mdc-green-fg:#ffffff;--mdc-live:#0a8f80;--mdc-sep:rgba(60,80,30,.28);--mdc-dot:rgba(60,80,30,.24);--mdc-shadow:0 4px 14px -8px rgba(40,50,20,.14)}',

      /* 3. ModelAtlas · Editorial Archive */
      '[data-mdc-palette="model-atlas"]{--mdc-font:var(--font-sans,-apple-system,sans-serif);--mdc-hud-radius:12px;--mdc-bg-sponsor:var(--surface,#fbf8f1);--mdc-bg-notice:var(--bg,#f3efe5);--mdc-bg-hud:var(--surface,#fbf8f1);--mdc-bd-sponsor:var(--line,#d8d1c1);--mdc-bd-notice:var(--line,#d8d1c1);--mdc-bd-hud:var(--line,#d8d1c1);--mdc-fg:var(--text,#141310);--mdc-muted:var(--text-2,#3b3830);--mdc-ctrl:var(--muted,#6e675a);--mdc-sep:var(--line-strong,#b9af9b);--mdc-orange:var(--accent-solid,#b8321c);--mdc-orange-bg:var(--accent-soft,rgba(184,50,28,.10));--mdc-orange-bd:color-mix(in srgb,var(--accent-solid,#b8321c) 32%,transparent);--mdc-orange-fg:var(--on-accent,#fff7ee);--mdc-green:var(--ok,#2c6642);--mdc-green-bg:var(--ok-soft,rgba(44,102,66,.10));--mdc-green-bd:color-mix(in srgb,var(--ok,#2c6642) 30%,transparent);--mdc-green-fg:#ffffff;--mdc-live:var(--ok,#2c6642);--mdc-dot:var(--line-strong,#b9af9b);--mdc-shadow:none}',
      ':root[data-theme="dark"] [data-mdc-palette="model-atlas"]{--mdc-green-fg:#0d0d0f}',

      /* 4. Memloom · Loom Archive */
      '[data-mdc-palette="memloom"]{--mdc-font:var(--sans,-apple-system,sans-serif);--mdc-cta-radius:3px;--mdc-badge-radius:3px;--mdc-hud-radius:6px;--mdc-shadow:none;--mdc-bg-sponsor:var(--paper-2,#E8E2D5);--mdc-bg-notice:var(--paper,#F2EEE5);--mdc-bg-hud:var(--paper-2,#E8E2D5);--mdc-bd-sponsor:var(--rule,#CFC7B5);--mdc-bd-notice:var(--rule,#CFC7B5);--mdc-bd-hud:var(--rule,#CFC7B5);--mdc-fg:var(--ink,#16130E);--mdc-muted:var(--ink-soft,#4A4438);--mdc-ctrl:var(--ink-soft,#4A4438);--mdc-sep:var(--rule,#CFC7B5);--mdc-orange:var(--thread,#A63D18);--mdc-orange-bg:color-mix(in srgb,var(--thread,#A63D18) 12%,transparent);--mdc-orange-bd:color-mix(in srgb,var(--thread,#A63D18) 32%,transparent);--mdc-orange-fg:#F2EEE5;--mdc-green:var(--ink,#16130E);--mdc-green-bg:color-mix(in srgb,var(--ink,#16130E) 9%,transparent);--mdc-green-bd:var(--rule,#CFC7B5);--mdc-green-fg:var(--paper,#F2EEE5);--mdc-live:#2e7d52;--mdc-dot:var(--rule,#CFC7B5)}',
      'html[data-theme="dark"] [data-mdc-palette="memloom"]{--mdc-orange-fg:#12100C;--mdc-green:#D4C9B6;--mdc-green-fg:#12100C;--mdc-live:#5ec28a}',

      /* 5. Maple Skills · Engineering Manual */
      '[data-mdc-palette="skills"]{--mdc-font:var(--sans,-apple-system,sans-serif);--mdc-cta-radius:6px;--mdc-hud-radius:10px;--mdc-shadow:none;--mdc-bg-sponsor:var(--paper-2,#ece5d5);--mdc-bg-notice:var(--paper,#f4efe3);--mdc-bg-hud:var(--paper-2,#ece5d5);--mdc-bd-sponsor:var(--line,#cfc6b2);--mdc-bd-notice:var(--line,#cfc6b2);--mdc-bd-hud:var(--line,#cfc6b2);--mdc-fg:var(--ink,#1c2b25);--mdc-muted:var(--ink-soft,#4b5a53);--mdc-ctrl:var(--ink-faint,#7b847e);--mdc-sep:var(--line,#cfc6b2);--mdc-orange:var(--accent,#9f2f21);--mdc-orange-bg:color-mix(in srgb,var(--accent,#9f2f21) 12%,transparent);--mdc-orange-bd:color-mix(in srgb,var(--accent,#9f2f21) 32%,transparent);--mdc-orange-fg:var(--accent-ink,#f9f6ef);--mdc-green:var(--ink,#1c2b25);--mdc-green-bg:color-mix(in srgb,var(--ink,#1c2b25) 9%,transparent);--mdc-green-bd:var(--line,#cfc6b2);--mdc-green-fg:var(--paper,#f4efe3);--mdc-live:#1f6f50;--mdc-dot:var(--line,#cfc6b2)}',
      ':root[data-theme="dark"] [data-mdc-palette="skills"]{--mdc-green:#9fd8c4;--mdc-green-bg:rgba(159,216,196,.13);--mdc-green-bd:rgba(159,216,196,.30);--mdc-green-fg:#121514;--mdc-live:#4ade80}',

      /* 6. DSH Plugin Pack · Deep Teal Field Manual */
      '[data-mdc-palette="dsh-plugin-pack"]{--mdc-font:var(--font-sans,-apple-system,sans-serif);--mdc-cta-radius:6px;--mdc-hud-radius:10px;--mdc-shadow:none;--mdc-bg-sponsor:var(--bg-elevated,#16242a);--mdc-bg-notice:var(--bg,#101a1d);--mdc-bg-hud:var(--bg-elevated,#16242a);--mdc-bd-sponsor:var(--border,rgba(150,190,190,.18));--mdc-bd-notice:var(--border,rgba(150,190,190,.16));--mdc-bd-hud:var(--border,rgba(150,190,190,.20));--mdc-fg:var(--text,#eaf3f1);--mdc-muted:var(--text-muted,#9fb6b4);--mdc-ctrl:var(--text-subtle,#6d8785);--mdc-sep:var(--border-strong,rgba(150,190,190,.34));--mdc-orange:var(--accent,#2dd4a7);--mdc-orange-bg:var(--accent-soft,rgba(45,212,167,.13));--mdc-orange-bd:color-mix(in srgb,var(--accent,#2dd4a7) 36%,transparent);--mdc-orange-fg:var(--accent-ink,#071c17);--mdc-green:var(--amber,#f5b544);--mdc-green-bg:var(--amber-soft,rgba(245,181,68,.12));--mdc-green-bd:color-mix(in srgb,var(--amber,#f5b544) 32%,transparent);--mdc-green-fg:#071c17;--mdc-live:var(--accent,#2dd4a7);--mdc-dot:var(--border-strong,rgba(150,190,190,.34))}',
      '[data-theme="light"] [data-mdc-palette="dsh-plugin-pack"]{--mdc-green-fg:#ffffff}',

      /* 7. Magpie Plugin Pack · Engineering Graph Manual */
      '[data-mdc-palette="magpie-plugin-pack"]{--mdc-font:var(--font-sans,-apple-system,sans-serif);--mdc-cta-radius:5px;--mdc-hud-radius:8px;--mdc-shadow:none;--mdc-bg-sponsor:var(--paper-2,#efeade);--mdc-bg-notice:var(--paper-3,#e8e2d3);--mdc-bg-hud:var(--paper-2,#efeade);--mdc-bd-sponsor:var(--rule,rgba(27,26,21,.16));--mdc-bd-notice:var(--rule,rgba(27,26,21,.16));--mdc-bd-hud:var(--rule,rgba(27,26,21,.18));--mdc-fg:var(--ink,#1b1a15);--mdc-muted:var(--ink-2,#4c493c);--mdc-ctrl:var(--ink-3,#7c7663);--mdc-sep:var(--rule-2,rgba(27,26,21,.32));--mdc-orange:var(--accent,#0e4f57);--mdc-orange-bg:var(--accent-soft,rgba(14,79,87,.09));--mdc-orange-bd:color-mix(in srgb,var(--accent,#0e4f57) 34%,transparent);--mdc-orange-fg:#f4f0e5;--mdc-green:var(--warm,#9a4a12);--mdc-green-bg:var(--warm-soft,rgba(154,74,18,.09));--mdc-green-bd:color-mix(in srgb,var(--warm,#9a4a12) 32%,transparent);--mdc-green-fg:#ffffff;--mdc-live:var(--accent,#0e4f57);--mdc-dot:var(--rule-2,rgba(27,26,21,.3))}',
      '[data-theme="dark"] [data-mdc-palette="magpie-plugin-pack"]{--mdc-orange-fg:#14140f;--mdc-green-fg:#14140f}',

      /* 8. MapleStrike · Tactical Slate Arena */
      '[data-mdc-palette="maple-strike"]{--mdc-font:var(--font,-apple-system,sans-serif);--mdc-cta-radius:6px;--mdc-hud-radius:10px;--mdc-bg-sponsor:var(--panel,#111924);--mdc-bg-notice:var(--bg-alt,#0c121b);--mdc-bg-hud:var(--panel,#111924);--mdc-bd-sponsor:var(--border,#1e2b3b);--mdc-bd-notice:var(--border,#1e2b3b);--mdc-bd-hud:var(--border,#1e2b3b);--mdc-fg:var(--text,#eef3f9);--mdc-muted:var(--text-soft,#b8c6d8);--mdc-ctrl:var(--muted,#8296ad);--mdc-sep:var(--border-strong,#2d4057);--mdc-orange:var(--accent,#e07a38);--mdc-orange-bg:color-mix(in srgb,var(--accent,#e07a38) 15%,transparent);--mdc-orange-bd:color-mix(in srgb,var(--accent,#e07a38) 38%,transparent);--mdc-orange-fg:var(--accent-ink,#0e0804);--mdc-green:var(--accent-2,#43d9c3);--mdc-green-bg:color-mix(in srgb,var(--accent-2,#43d9c3) 14%,transparent);--mdc-green-bd:color-mix(in srgb,var(--accent-2,#43d9c3) 34%,transparent);--mdc-green-fg:#081210;--mdc-live:var(--accent-2,#43d9c3);--mdc-dot:var(--border-strong,#2d4057);--mdc-shadow:none}',
      'html[data-theme="light"] [data-mdc-palette="maple-strike"]{--mdc-green-fg:#ffffff}',

      /* 9. MapleOS · Obsidian Ceramic Workstation */
      '[data-mdc-palette="maple-os"]{--mdc-font:var(--font,-apple-system,sans-serif);--mdc-cta-radius:6px;--mdc-hud-radius:10px;--mdc-bg-sponsor:var(--panel,#101823);--mdc-bg-notice:var(--bg-alt,#0b111a);--mdc-bg-hud:var(--panel,#101823);--mdc-bd-sponsor:var(--border,#1d2937);--mdc-bd-notice:var(--border,#1d2937);--mdc-bd-hud:var(--border,#1d2937);--mdc-fg:var(--text,#e8eef7);--mdc-muted:var(--text-soft,#b8c6d8);--mdc-ctrl:var(--muted,#8296ad);--mdc-sep:var(--border-strong,#2a3a4d);--mdc-orange:var(--accent,#43d9c3);--mdc-orange-bg:color-mix(in srgb,var(--accent,#43d9c3) 14%,transparent);--mdc-orange-bd:color-mix(in srgb,var(--accent,#43d9c3) 36%,transparent);--mdc-orange-fg:var(--accent-ink,#04120f);--mdc-green:var(--accent-2,#7c9dff);--mdc-green-bg:color-mix(in srgb,var(--accent-2,#7c9dff) 14%,transparent);--mdc-green-bd:color-mix(in srgb,var(--accent-2,#7c9dff) 34%,transparent);--mdc-green-fg:#0b111a;--mdc-live:var(--accent,#43d9c3);--mdc-dot:var(--border-strong,#2a3a4d);--mdc-shadow:none}',
      'html[data-theme="light"] [data-mdc-palette="maple-os"]{--mdc-green-fg:#ffffff}',

      /* 10. Beacon of Ash · Dark Ash & Ember PBR */
      '[data-mdc-palette="beacon-of-ash"]{--mdc-font:var(--font-sans,-apple-system,sans-serif);--mdc-cta-radius:6px;--mdc-hud-radius:10px;--mdc-bg-sponsor:var(--panel,#16161c);--mdc-bg-notice:var(--bg-alt,#111115);--mdc-bg-hud:var(--panel,#16161c);--mdc-bd-sponsor:var(--border,rgba(255,255,255,.11));--mdc-bd-notice:var(--border,rgba(255,255,255,.09));--mdc-bd-hud:var(--border,rgba(255,255,255,.12));--mdc-fg:var(--text,#f4f4f5);--mdc-muted:var(--text-soft,#b8b8c2);--mdc-ctrl:var(--muted,#848494);--mdc-sep:rgba(160,160,175,.32);--mdc-orange:var(--ember,#f97316);--mdc-orange-bg:var(--ember-soft,rgba(249,115,22,.14));--mdc-orange-bd:var(--border-strong,rgba(249,115,22,.42));--mdc-orange-fg:var(--ember-ink,#120802);--mdc-green:var(--cryo,#38bdf8);--mdc-green-bg:var(--cryo-soft,rgba(56,189,248,.13));--mdc-green-bd:color-mix(in srgb,var(--cryo,#38bdf8) 34%,transparent);--mdc-green-fg:#082f49;--mdc-live:#34d399;--mdc-dot:rgba(160,160,175,.30);--mdc-shadow:none}',
      'html[data-theme="light"] [data-mdc-palette="beacon-of-ash"]{--mdc-green-fg:#ffffff;--mdc-sep:rgba(24,24,27,.22);--mdc-dot:rgba(24,24,27,.22)}',

      /* 11. ChessVerse · 弈界（沉稳石黑 + 鎏金琥珀，支持官网浅色自动联动） */
      '[data-mdc-palette="chessverse"]{--mdc-font:var(--sans,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif);--mdc-cta-radius:7px;--mdc-badge-radius:5px;--mdc-hud-radius:12px;--mdc-rail-h:42px;--mdc-notice-h:36px;--mdc-bg-sponsor:var(--panel,#171412);--mdc-bg-notice:var(--bg-soft,#110f0d);--mdc-bg-hud:var(--panel,#171412);--mdc-bd-sponsor:var(--border,#2c2623);--mdc-bd-notice:var(--border-soft,#231f1c);--mdc-bd-hud:var(--border,#2c2623);--mdc-fg:var(--text-strong,#f5f2ec);--mdc-muted:var(--text-dim,#a8a29e);--mdc-ctrl:var(--muted,#867f78);--mdc-sep:rgba(212,168,83,.28);--mdc-orange:var(--accent,#d4a853);--mdc-orange-bg:var(--accent-soft,rgba(212,168,83,.14));--mdc-orange-bd:rgba(212,168,83,.38);--mdc-orange-fg:var(--accent-ink,#181410);--mdc-green:var(--ok,#34d399);--mdc-green-bg:rgba(52,211,153,.12);--mdc-green-bd:rgba(52,211,153,.32);--mdc-green-fg:#0b1712;--mdc-live:var(--ok,#34d399);--mdc-dot:rgba(212,168,83,.28);--mdc-shadow:0 4px 18px -8px rgba(0,0,0,.55)}',
      'html[data-theme="light"] [data-mdc-palette="chessverse"]{--mdc-bg-sponsor:var(--panel,#ffffff);--mdc-bg-notice:var(--bg-soft,#f5f4f2);--mdc-bg-hud:var(--panel,#ffffff);--mdc-bd-sponsor:var(--border,#e7e5e4);--mdc-bd-notice:var(--border-soft,#efedeb);--mdc-bd-hud:var(--border,#e7e5e4);--mdc-fg:var(--text-strong,#1c1917);--mdc-muted:var(--text-dim,#57534e);--mdc-ctrl:var(--muted,#78716c);--mdc-sep:rgba(180,83,9,.22);--mdc-orange:var(--accent,#b45309);--mdc-orange-bg:var(--accent-soft,rgba(180,83,9,.10));--mdc-orange-bd:rgba(180,83,9,.32);--mdc-orange-fg:#ffffff;--mdc-green:var(--ok,#059669);--mdc-green-bg:rgba(5,150,105,.10);--mdc-green-bd:rgba(5,150,105,.30);--mdc-green-fg:#ffffff;--mdc-live:#059669;--mdc-dot:rgba(28,25,23,.22);--mdc-shadow:0 4px 14px -8px rgba(28,25,23,.12)}',

      /* 12. Holiday Engine · 2027 拼假计算器（深夜星幕 + 液态玻璃 + 节日暖金） */
      '[data-mdc-palette="holiday-engine"]{--mdc-font:"Noto Sans SC",-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;--mdc-rail-h:38px;--mdc-notice-h:34px;--mdc-cta-radius:999px;--mdc-badge-radius:6px;--mdc-hud-radius:16px;--mdc-bg-sponsor:linear-gradient(155deg,rgba(14,20,42,.66) 0%,rgba(8,12,26,.78) 100%);--mdc-bg-notice:linear-gradient(155deg,rgba(11,16,34,.56) 0%,rgba(7,10,20,.68) 100%);--mdc-bg-hud:linear-gradient(155deg,rgba(15,22,46,.68) 0%,rgba(9,13,28,.80) 100%);--mdc-bd-sponsor:rgba(243,196,90,.26);--mdc-bd-notice:rgba(255,255,255,.13);--mdc-bd-hud:rgba(243,196,90,.22);--mdc-fg:#F7F1E4;--mdc-muted:rgba(247,241,228,.78);--mdc-ctrl:rgba(247,241,228,.72);--mdc-sep:rgba(243,196,90,.30);--mdc-orange:var(--gold,#F3C45A);--mdc-orange-bg:rgba(243,196,90,.16);--mdc-orange-bd:rgba(243,196,90,.42);--mdc-orange-fg:#1B1203;--mdc-green:#34D399;--mdc-green-bg:rgba(52,211,153,.15);--mdc-green-bd:rgba(52,211,153,.36);--mdc-green-fg:#052016;--mdc-live:#34D399;--mdc-dot:rgba(247,241,228,.30);--mdc-shadow:0 8px 24px rgba(3,6,16,.38),inset 0 1px 0 rgba(255,255,255,.16);backdrop-filter:blur(20px) saturate(165%)!important;-webkit-backdrop-filter:blur(20px) saturate(165%)!important}',

      '.mdc-u-bar *,.mdc-hud *{box-sizing:border-box}',
      '.mdc-u-bar[data-mdc-role="sponsor"]{background:var(--mdc-bg-sponsor)!important;border-bottom:1px solid var(--mdc-bd-sponsor)!important;height:var(--mdc-rail-h,44px)!important;min-height:var(--mdc-rail-h,44px)!important;padding:0!important;margin:0!important;box-shadow:var(--mdc-shadow);z-index:45}',
      '.mdc-u-bar[data-mdc-role="sponsor"][data-mdc-sticky="sticky"]{position:sticky!important;top:var(--mdc-top,0px)}',
      '.mdc-u-bar[data-mdc-role="sponsor"][data-mdc-sticky="fixed"]{position:fixed!important;left:0;right:0;top:var(--mdc-top,0px)}',
      '.mdc-u-bar[data-mdc-role="notice"]{position:relative!important;top:auto!important;background:var(--mdc-bg-notice)!important;border-bottom:1px solid var(--mdc-bd-notice)!important;height:var(--mdc-notice-h,36px)!important;min-height:var(--mdc-notice-h,36px)!important;padding:0!important;margin:0!important;z-index:20}',
      '.mdc-u-bar[hidden]{display:none!important}',

      /* 3-column Master layout */
      '.mdc-u-inner{width:100%;max-width:1440px;height:100%;margin:0 auto;padding:0 6px;display:flex;align-items:center;justify-content:space-between;gap:6px}',
      '@media (min-width:640px){.mdc-u-inner{padding:0 24px;gap:10px}}',
      '@media (min-width:1024px){.mdc-u-inner{padding:0 36px}}',

      '.mdc-u-btn{appearance:none;border:0;background:transparent;color:var(--mdc-ctrl);width:28px;height:28px;padding:0;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:none;transition:background .15s,color .15s;line-height:1}',
      '.mdc-u-bar[data-mdc-role="notice"] .mdc-u-btn{width:24px;height:24px}',
      '.mdc-u-btn:hover:not(:disabled){background:rgba(128,128,128,.12);color:var(--mdc-orange)}',
      '.mdc-u-bar[data-mdc-role="notice"] .mdc-u-btn:hover:not(:disabled){color:var(--mdc-green)}',
      '.mdc-u-btn:disabled{opacity:.32;pointer-events:none}',
      '.mdc-u-btn svg{width:15px;height:15px;display:block}',
      '.mdc-u-bar[data-mdc-role="notice"] .mdc-u-btn svg{width:14px;height:14px}',

      '.mdc-u-center{flex:1 1 auto;min-width:0;height:100%;display:flex;align-items:center;justify-content:center;gap:8px;overflow:hidden}',
      '.mdc-u-slide{max-width:100%;min-width:0;display:inline-flex;align-items:center;gap:6px;text-decoration:none!important;color:inherit;white-space:nowrap;overflow:hidden;font-size:12px;line-height:1.2;animation:mdc-u-in 200ms cubic-bezier(.22,1,.36,1) both}',
      '@media (max-width:480px){.mdc-u-slide{font-size:11px;gap:5px}}',

      '.mdc-u-badge{flex:none;display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:var(--mdc-badge-radius,5px);font-size:10px;font-weight:700;line-height:1.25;letter-spacing:.01em;white-space:nowrap;border:1px solid var(--mdc-orange-bd);background:var(--mdc-orange-bg);color:var(--mdc-orange)}',
      '.mdc-u-badge.is-green{border-color:var(--mdc-green-bd);background:var(--mdc-green-bg);color:var(--mdc-green)}',
      '.mdc-u-ico{width:11px;height:11px;flex:none;display:inline-block}',
      '@media (max-width:400px){.mdc-u-ico{display:none}.mdc-u-badge{padding:1.5px 5px;font-size:9.5px}}',

      '.mdc-u-track{position:relative;flex:0 1 auto;min-width:0;max-width:100%;display:inline-flex;align-items:center;overflow:hidden}',
      '.mdc-u-track.is-scrolling{justify-content:flex-start;mask-image:linear-gradient(90deg,transparent 0,#000 8px,#000 calc(100% - 14px),transparent 100%);-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 8px,#000 calc(100% - 14px),transparent 100%)}',
      '.mdc-u-m-inner{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;flex:none;will-change:transform}',
      '.mdc-u-track.is-scrolling .mdc-u-m-inner{animation-name:mdc-u-marquee;animation-timing-function:linear;animation-fill-mode:both;animation-iteration-count:1}',
      '.mdc-u-bar:hover .mdc-u-m-inner,.mdc-u-bar:focus-within .mdc-u-m-inner,.mdc-u-bar.is-paused .mdc-u-m-inner{animation-play-state:paused!important}',

      '.mdc-u-name{font-weight:700;color:var(--mdc-fg);transition:color .15s}',
      '.mdc-u-slide:hover .mdc-u-name{color:var(--mdc-orange)}',
      '.mdc-u-bar[data-mdc-role="notice"] .mdc-u-slide:hover .mdc-u-name{color:var(--mdc-green)}',
      '.mdc-u-sep{color:var(--mdc-sep);user-select:none}',
      '.mdc-u-copy{color:var(--mdc-muted);font-weight:400}',

      '.mdc-u-cta{flex:none;display:inline-flex;align-items:center;gap:2px;padding:3px 9px;border-radius:var(--mdc-cta-radius,999px);font-size:11px;font-weight:600;line-height:1.15;white-space:nowrap;transition:background .15s,color .15s,border-color .15s,opacity .15s}',
      '.mdc-u-cta.is-solid{background:var(--mdc-orange);color:var(--mdc-orange-fg);border:1px solid transparent}',
      '.mdc-u-slide:hover .mdc-u-cta.is-solid{opacity:.9}',
      '.mdc-u-cta.is-outline-orange{background:transparent;color:var(--mdc-orange);border:1px solid var(--mdc-orange-bd)}',
      '.mdc-u-slide:hover .mdc-u-cta.is-outline-orange{background:var(--mdc-orange);color:var(--mdc-orange-fg)}',
      '.mdc-u-cta.is-outline-green{background:transparent;color:var(--mdc-green);border:1px solid var(--mdc-green-bd)}',
      '.mdc-u-slide:hover .mdc-u-cta.is-outline-green{background:var(--mdc-green);color:var(--mdc-green-fg)}',
      '@media (max-width:480px){.mdc-u-cta{padding:2px 7px;font-size:10px}}',

      '.mdc-u-dots{display:none;align-items:center;gap:4px;margin-left:4px;flex:none}',
      '@media (min-width:768px){.mdc-u-dots{display:inline-flex}}',
      '.mdc-u-dot{appearance:none;border:0;padding:0;height:6px;width:6px;border-radius:999px;background:var(--mdc-dot);cursor:pointer;transition:width .18s,background .18s,opacity .18s}',
      '.mdc-u-dot.is-edge{width:4px;opacity:.65}',
      '.mdc-u-dot.is-active{width:14px;background:var(--mdc-orange)}',
      '.mdc-u-bar[data-mdc-role="notice"] .mdc-u-dot.is-active{background:var(--mdc-green)}',
      '.mdc-u-bar[data-mdc-role="notice"] .mdc-u-dot.is-active.is-orange{background:var(--mdc-orange)}',

      '.mdc-u-right{flex:none;display:inline-flex;align-items:center;gap:4px}',
      '.mdc-u-count{display:none;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;color:var(--mdc-ctrl);font-variant-numeric:tabular-nums}',
      '@media (min-width:1024px){.mdc-u-count{display:inline}}',
      '.mdc-u-all{display:none;font-size:11px;font-weight:500;color:var(--mdc-ctrl);text-decoration:none!important;white-space:nowrap;padding:0 4px}',
      '.mdc-u-all:hover{color:var(--mdc-green)}',
      '@media (min-width:640px){.mdc-u-all{display:inline}}',

      /* ── Unified 4-Metric Site Telemetry HUD (.mdc-hud) ── */
      '.mdc-hud{width:100%;max-width:100%;background:var(--mdc-bg-hud);border:1px solid var(--mdc-bd-hud);border-radius:var(--mdc-hud-radius,14px);padding:14px 16px;color:var(--mdc-fg);box-shadow:var(--mdc-shadow);overflow:hidden}',
      '.mdc-hud[data-mdc-variant="compact"]{padding:10px 14px}',
      '.mdc-hud[data-mdc-variant="strip"]{padding:8px 14px;border-radius:10px}',
      '.mdc-hud-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:10px;margin-bottom:10px;border-bottom:1px solid var(--mdc-bd-hud)}',
      '.mdc-hud[data-mdc-variant="compact"] .mdc-hud-head{padding-bottom:7px;margin-bottom:8px}',
      '.mdc-hud-tag{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--mdc-ctrl)}',
      '.mdc-hud-live{display:inline-flex;align-items:center;gap:6px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:var(--mdc-ctrl)}',
      '.mdc-hud-dot{width:7px;height:7px;border-radius:999px;display:inline-block;flex:none;background:var(--mdc-ctrl);opacity:.45;transition:background .2s,opacity .2s}',
      '.mdc-hud[data-online="live"] .mdc-hud-dot{background:var(--mdc-live);opacity:1;box-shadow:0 0 0 3px color-mix(in srgb,var(--mdc-live) 22%,transparent);animation:mdc-hud-breathe 1.9s ease-in-out infinite}',
      '.mdc-hud-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px 14px;margin:0;padding:0}',
      '.mdc-hud[data-mdc-variant="strip"] .mdc-hud-grid{gap:6px 12px}',
      '@media (max-width:560px){.mdc-hud-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 12px}}',
      '.mdc-hud-cell{min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.mdc-hud[data-mdc-variant="strip"] .mdc-hud-cell{flex-direction:row;align-items:baseline;justify-content:space-between;gap:6px}',
      '.mdc-hud-label{font-size:11.5px;color:var(--mdc-muted);display:inline-flex;align-items:center;gap:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.mdc-hud-val{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:17px;font-weight:700;line-height:1.25;font-variant-numeric:tabular-nums;color:var(--mdc-orange);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.mdc-hud[data-mdc-variant="compact"] .mdc-hud-val{font-size:15px}',
      '.mdc-hud[data-mdc-variant="strip"] .mdc-hud-val{font-size:13.5px}',
      '.mdc-hud-cell.is-live-metric .mdc-hud-val{color:var(--mdc-green)}',
      '.mdc-hud[data-vercount="loading"] .mdc-hud-cell.is-vercount .mdc-hud-val,.mdc-hud[data-vercount="offline"] .mdc-hud-cell.is-vercount .mdc-hud-val,.mdc-hud[data-vercount="mirror"] .mdc-hud-cell.is-vercount .mdc-hud-val{opacity:.48}',
      '.mdc-hud[data-state="loading"] .mdc-hud-cell.is-live-metric .mdc-hud-val,.mdc-hud[data-state="offline"] .mdc-hud-cell.is-live-metric .mdc-hud-val{opacity:.48}',
      '.mdc-hud-foot{margin-top:10px;padding-top:8px;border-top:1px solid var(--mdc-bd-hud);font-size:11px;line-height:1.45;color:var(--mdc-ctrl);overflow-wrap:anywhere}',
      '.mdc-hud[data-mdc-variant="compact"] .mdc-hud-foot{margin-top:8px;padding-top:6px;font-size:10.5px}',
      '@media (max-width:420px){.mdc-hud{padding:11px 12px}.mdc-hud-val{font-size:15px}.mdc-hud-label{font-size:11px}}',

      '@media (prefers-reduced-motion:reduce){.mdc-u-slide,.mdc-hud-dot{animation:none!important}}',
    ].join('\n');
    head.appendChild(style);
  }

  /**
   * Mount a 1:1 Master-parity unified carousel with native subsite theme harmonization.
   */
  function mountUnifiedCarousel(hostEl, config) {
    if (!hostEl || typeof document === 'undefined') return null;
    var cfg = config || {};
    var doc = hostEl.ownerDocument || document;
    injectUnifiedV27Styles(doc);

    if (hostEl._mdcUnifiedCtrl && typeof hostEl._mdcUnifiedCtrl.destroy === 'function') {
      hostEl._mdcUnifiedCtrl.destroy();
    }

    var role = cfg.role === 'notice' ? 'notice' : 'sponsor';
    var stickyMode = role === 'notice'
      ? false
      : (cfg.sticky === 'fixed' ? 'fixed' : cfg.sticky === false ? false : 'sticky');
    var theme = cfg.theme === 'dark' || cfg.theme === 'light' ? cfg.theme : 'auto';
    var palette = typeof cfg.palette === 'string' && cfg.palette.trim() ? cfg.palette.trim().toLowerCase() : '';
    var dismissible = Boolean(cfg.dismissible);
    var minIntervalMs = typeof cfg.minIntervalMs === 'number' && cfg.minIntervalMs >= 1500
      ? cfg.minIntervalMs
      : (role === 'notice' ? 6000 : RAIL_INTERVAL_MS);

    hostEl.setAttribute('data-mdc-unified', '1');
    hostEl.setAttribute('data-mdc-role', role);
    hostEl.setAttribute('data-mdc-theme', theme);
    if (palette) hostEl.setAttribute('data-mdc-palette', palette);
    else hostEl.removeAttribute('data-mdc-palette');
    if (stickyMode) hostEl.setAttribute('data-mdc-sticky', stickyMode);
    else hostEl.removeAttribute('data-mdc-sticky');
    hostEl.classList.add('mdc-u-bar');
    hostEl.setAttribute('role', 'region');
    hostEl.setAttribute('aria-roledescription', 'carousel');
    if (cfg.ariaLabel) hostEl.setAttribute('aria-label', cfg.ariaLabel);

    var slides = Array.isArray(cfg.slides) ? cfg.slides.slice() : [];
    var idx = 0;
    var epoch = 0;
    var timer = 0;
    var paused = false;
    var destroyed = false;
    var holdMs = minIntervalMs;
    var activeRo = null;

    var syncTopOffset = function () {
      if (!stickyMode || !cfg.headerSelector) return;
      var header = doc.querySelector(cfg.headerSelector);
      if (header) {
        var h = Math.round(header.getBoundingClientRect().height);
        if (h >= 0 && h < 160) hostEl.style.setProperty('--mdc-top', h + 'px');
      }
    };
    syncTopOffset();

    var stopTimer = function () {
      if (timer) {
        clearTimeout(timer);
        timer = 0;
      }
    };

    var scheduleNext = function () {
      stopTimer();
      if (destroyed || paused || hostEl.hidden || doc.hidden || slides.length < 2) return;
      timer = setTimeout(function () {
        idx = (idx + 1) % slides.length;
        epoch += 1;
        paint();
      }, Math.max(minIntervalMs, holdMs));
    };

    var disconnectTrackObserver = function () {
      if (activeRo) {
        try { activeRo.disconnect(); } catch (_) {}
        activeRo = null;
      }
    };

    var measureActiveMarquee = function () {
      if (destroyed || hostEl.hidden) return;
      var track = hostEl.querySelector('.mdc-u-track');
      var inner = hostEl.querySelector('.mdc-u-m-inner');
      if (!track || !inner) {
        holdMs = minIntervalMs;
        scheduleNext();
        return;
      }
      var reduced = isReducedMotionPreferred();
      var plan = computeMarqueePlan(inner.scrollWidth, track.clientWidth, {
        minHoldMs: minIntervalMs,
        speedPxPerSec: reduced ? 36 : 44,
      });
      if (plan.shouldScroll) {
        var prevShift = inner.style.getPropertyValue('--mdc-shift');
        var nextShift = '-' + plan.overflowPx + 'px';
        if (prevShift !== nextShift || !track.classList.contains('is-scrolling')) {
          inner.style.setProperty('--mdc-shift', nextShift);
          inner.style.animationDelay = plan.leadPauseMs + 'ms';
          inner.style.animationDuration = plan.scrollDurationMs + 'ms';
          track.classList.remove('is-scrolling');
          void inner.offsetWidth;
          track.classList.add('is-scrolling');
        }
        track.setAttribute('data-marquee-scrolling', 'true');
        holdMs = plan.recommendedHoldMs;
      } else {
        track.classList.remove('is-scrolling');
        track.setAttribute('data-marquee-scrolling', 'false');
        inner.style.removeProperty('--mdc-shift');
        inner.style.animationDelay = '';
        inner.style.animationDuration = '';
        holdMs = minIntervalMs;
      }
      scheduleNext();
    };

    var paint = function () {
      disconnectTrackObserver();
      stopTimer();
      if (destroyed) return;
      if (!slides.length) {
        hostEl.hidden = true;
        return;
      }
      hostEl.hidden = false;
      if (idx < 0 || idx >= slides.length) idx = 0;

      var isEn = detectLang(cfg.lang) === 'en';
      var item = slides[idx];
      var total = slides.length;
      var win = computePaginationWindow(idx, total, MAX_CAROUSEL_DOTS);

      var isGreenBadge = item.kind === 'community' || item.kind === 'notice';
      var ctaCls = role === 'sponsor'
        ? 'mdc-u-cta is-solid'
        : (item.kind === 'recruit' ? 'mdc-u-cta is-outline-orange' : 'mdc-u-cta is-outline-green');
      var ctaArrow = item.external ? '&#8599;' : '&#8594;';
      var extAttrs = item.external
        ? (' target="_blank" rel="' + (item.sponsored ? 'noopener noreferrer sponsored' : 'noopener noreferrer') + '"')
        : '';

      var dotsHtml = total > 1
        ? ('<div class="mdc-u-dots" role="tablist" aria-label="' + (isEn ? 'Switch slide' : '切换轮播') + '">' +
            win.indices.map(function (dotIdx, pos) {
              var isEdge = (pos === 0 && win.hasPrevWindow) || (pos === win.indices.length - 1 && win.hasNextWindow);
              var isOrangeDot = slides[dotIdx] && slides[dotIdx].kind === 'recruit';
              return '<button type="button" class="mdc-u-dot' +
                (dotIdx === idx ? ' is-active' : '') +
                (isEdge ? ' is-edge' : '') +
                (isOrangeDot ? ' is-orange' : '') +
                '" data-mdc-dot="' + dotIdx + '" role="tab" aria-selected="' + String(dotIdx === idx) +
                '" aria-label="' + escHtmlStr(slides[dotIdx].name || ('Slide ' + (dotIdx + 1))) + '"></button>';
            }).join('') +
          '</div>')
        : '';

      var allLinkHtml = (cfg.allLink && cfg.allLink.href)
        ? ('<a class="mdc-u-all" href="' + escHtmlStr(cfg.allLink.href) + '"' +
            (/^https?:\/\//i.test(cfg.allLink.href) ? ' target="_blank" rel="noopener noreferrer"' : '') +
            '>' + escHtmlStr(cfg.allLink.label || (isEn ? 'All' : '全部公告')) + '</a>')
        : '';

      var closeBtnHtml = dismissible
        ? ('<button type="button" class="mdc-u-btn" data-mdc-close aria-label="' + (isEn ? 'Temporarily hide' : '暂时收起') + '" title="' + (isEn ? 'Hide temporarily (restores on reload)' : '暂时收起（刷新自动恢复）') + '">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>' +
          '</button>')
        : '';

      hostEl.innerHTML =
        '<div class="mdc-u-inner">' +
          '<button type="button" class="mdc-u-btn" data-mdc-prev' + (total < 2 ? ' disabled' : '') + ' aria-label="' + (isEn ? 'Previous' : '上一条') + '" title="' + (isEn ? 'Previous' : '上一条') + '">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>' +
          '</button>' +
          '<div class="mdc-u-center">' +
            '<a class="mdc-u-slide" href="' + escHtmlStr(item.href || '#') + '"' + extAttrs + ' data-mdc-active-link="1" data-kind="' + escHtmlStr(item.kind || '') + '">' +
              '<span class="mdc-u-badge' + (isGreenBadge ? ' is-green' : '') + '">' + svgIcon(item.kind) + '<span>' + escHtmlStr(item.badge || '') + '</span></span>' +
              '<span class="mdc-u-track" data-marquee-scrolling="false">' +
                '<span class="mdc-u-m-inner">' +
                  '<span class="mdc-u-name">' + escHtmlStr(item.name || '') + '</span>' +
                  (item.copy ? ('<span class="mdc-u-sep" aria-hidden="true">·</span><span class="mdc-u-copy">' + escHtmlStr(item.copy) + '</span>') : '') +
                '</span>' +
              '</span>' +
              (item.cta ? ('<span class="' + ctaCls + '"><span>' + escHtmlStr(item.cta) + '</span><span aria-hidden="true">' + ctaArrow + '</span></span>') : '') +
            '</a>' +
            dotsHtml +
          '</div>' +
          '<div class="mdc-u-right">' +
            (total > 1 ? ('<span class="mdc-u-count" aria-hidden="true">' + (idx + 1) + '/' + total + '</span>') : '') +
            allLinkHtml +
            '<button type="button" class="mdc-u-btn" data-mdc-next' + (total < 2 ? ' disabled' : '') + ' aria-label="' + (isEn ? 'Next' : '下一条') + '" title="' + (isEn ? 'Next' : '下一条') + '">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>' +
            '</button>' +
            closeBtnHtml +
          '</div>' +
        '</div>';

      var prevEl = hostEl.querySelector('[data-mdc-prev]');
      var nextEl = hostEl.querySelector('[data-mdc-next]');
      var closeEl = hostEl.querySelector('[data-mdc-close]');
      var linkEl = hostEl.querySelector('[data-mdc-active-link]');

      if (prevEl) prevEl.addEventListener('click', function () { step(-1); });
      if (nextEl) nextEl.addEventListener('click', function () { step(1); });
      if (closeEl && dismissible) {
        closeEl.addEventListener('click', function () {
          stopTimer();
          disconnectTrackObserver();
          hostEl.hidden = true;
          if (typeof cfg.onDismiss === 'function') {
            try { cfg.onDismiss(); } catch (_) {}
          }
        });
      }
      if (linkEl && typeof item.onClick === 'function') {
        linkEl.addEventListener('click', function (e) {
          item.onClick(e, item);
        });
      }
      hostEl.querySelectorAll('[data-mdc-dot]').forEach(function (dot) {
        dot.addEventListener('click', function () {
          var nextIdx = Number(dot.getAttribute('data-mdc-dot'));
          if (Number.isFinite(nextIdx) && nextIdx !== idx) {
            idx = nextIdx;
            epoch += 1;
            paint();
          }
        });
      });

      var raf = typeof global.requestAnimationFrame === 'function'
        ? global.requestAnimationFrame
        : function (fn) { return setTimeout(fn, 16); };
      raf(measureActiveMarquee);
      setTimeout(measureActiveMarquee, 180);

      if (typeof global.ResizeObserver === 'function') {
        var tr = hostEl.querySelector('.mdc-u-track');
        var inn = hostEl.querySelector('.mdc-u-m-inner');
        if (tr && inn) {
          activeRo = new global.ResizeObserver(function () { measureActiveMarquee(); });
          activeRo.observe(tr);
          activeRo.observe(inn);
        }
      }
    };

    var step = function (delta) {
      if (slides.length < 2) return;
      idx = (idx + delta + slides.length) % slides.length;
      epoch += 1;
      paint();
    };

    var onEnter = function () { paused = true; hostEl.classList.add('is-paused'); stopTimer(); };
    var onLeave = function () { paused = false; hostEl.classList.remove('is-paused'); scheduleNext(); };
    var onFocusOut = function (e) {
      if (!hostEl.contains(e.relatedTarget)) onLeave();
    };
    var onKeyDown = function (e) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    };
    var touchX = null;
    var onTouchStart = function (e) { touchX = e.touches && e.touches[0] ? e.touches[0].clientX : null; };
    var onTouchEnd = function (e) {
      if (touchX == null) return;
      var endX = e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientX : touchX;
      var dx = endX - touchX;
      touchX = null;
      if (Math.abs(dx) >= 36) step(dx < 0 ? 1 : -1);
    };
    var onVis = function () {
      if (doc.hidden) { stopTimer(); hostEl.classList.add('is-paused'); }
      else if (!paused) { hostEl.classList.remove('is-paused'); scheduleNext(); }
    };
    var onResize = function () { syncTopOffset(); measureActiveMarquee(); };

    hostEl.addEventListener('pointerenter', onEnter);
    hostEl.addEventListener('pointerleave', onLeave);
    hostEl.addEventListener('focusin', onEnter);
    hostEl.addEventListener('focusout', onFocusOut);
    hostEl.addEventListener('keydown', onKeyDown);
    hostEl.addEventListener('touchstart', onTouchStart, { passive: true });
    hostEl.addEventListener('touchend', onTouchEnd, { passive: true });
    doc.addEventListener('visibilitychange', onVis);
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('resize', onResize, { passive: true });
    }

    paint();

    var ctrl = {
      update: function (nextSlides, nextCfg) {
        if (nextCfg) {
          if (nextCfg.lang) cfg.lang = nextCfg.lang;
          if (nextCfg.allLink !== undefined) cfg.allLink = nextCfg.allLink;
          if (nextCfg.palette) {
            palette = String(nextCfg.palette).trim().toLowerCase();
            hostEl.setAttribute('data-mdc-palette', palette);
          }
          if (nextCfg.theme) {
            theme = nextCfg.theme;
            hostEl.setAttribute('data-mdc-theme', theme);
          }
        }
        slides = Array.isArray(nextSlides) ? nextSlides.slice() : [];
        if (idx >= slides.length) idx = 0;
        epoch += 1;
        paint();
      },
      show: function () {
        hostEl.hidden = false;
        paint();
      },
      step: step,
      destroy: function () {
        destroyed = true;
        stopTimer();
        disconnectTrackObserver();
        hostEl.removeEventListener('pointerenter', onEnter);
        hostEl.removeEventListener('pointerleave', onLeave);
        hostEl.removeEventListener('focusin', onEnter);
        hostEl.removeEventListener('focusout', onFocusOut);
        hostEl.removeEventListener('keydown', onKeyDown);
        hostEl.removeEventListener('touchstart', onTouchStart);
        hostEl.removeEventListener('touchend', onTouchEnd);
        doc.removeEventListener('visibilitychange', onVis);
        if (typeof global.removeEventListener === 'function') {
          global.removeEventListener('resize', onResize);
        }
      },
    };
    hostEl._mdcUnifiedCtrl = ctrl;
    return ctrl;
  }

  /* ── v2.7.0 Unified 4-Metric Site Telemetry HUD (`mountSiteTelemetryHud`) ── */

  function isLocalPreviewHost(protocol, hostname) {
    if (!/^https?:$/i.test(protocol || '')) return true;
    var h = String(hostname || '').trim();
    if (!h) return true;
    return LOCAL_HOST_RE.test(h) || /\.local$/i.test(h);
  }

  function isSharedMirrorHost(hostname) {
    var h = String(hostname || '').trim().toLowerCase();
    if (!h) return false;
    return SHARED_MIRROR_HOST_RE.test(h);
  }

  function canCountTelemetryHit() {
    var loc = global.location || {};
    if (isLocalPreviewHost(loc.protocol, loc.hostname)) return false;
    try {
      if (global.document && global.document.prerendering) return false;
      if (global.navigator && global.navigator.webdriver) return false;
    } catch (_) {}
    return true;
  }

  function getOrCreateVid(siteId) {
    var key = 'mdc:vid:' + siteId;
    try {
      var existing = global.localStorage && global.localStorage.getItem(key);
      if (existing && VALID_VID_RE.test(existing)) return existing;
      var gen = (global.crypto && typeof global.crypto.randomUUID === 'function')
        ? global.crypto.randomUUID()
        : ('v' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));
      if (global.localStorage) global.localStorage.setItem(key, gen);
      return gen;
    } catch (_) {
      return '';
    }
  }

  function hasLandedCountText(text) {
    var s = String(text || '').trim();
    if (!s || s === '—' || s === '-' || s === '...' || s === '…') return false;
    return /\d/.test(s);
  }

  function formatMetricNumber(n, capped) {
    if (capped) return '1000+';
    if (typeof n !== 'number' || !isFinite(n) || n < 0) return '—';
    try { return Math.floor(n).toLocaleString('en-US'); } catch (_) { return String(Math.floor(n)); }
  }

  /**
   * Mount the unified 4-metric Site Telemetry HUD (Site Visits / Unique Visitors / Live Online / Today)
   * harmonized to the host subsite's native theme palette, with zero technical/bottom-card copy leaks.
   *
   * @param {HTMLElement} hostEl
   * @param {object} config
   *   - site: string (required, e.g. 'chessverse', 'holiday-engine', 'memloom', 'model-atlas', ...)
   *   - palette: string (native palette id)
   *   - theme: 'auto' | 'light' | 'dark'
   *   - variant: 'card' | 'compact' | 'strip'
   *   - lang: 'zh' | 'en'
   *   - title: string (optional header tag override)
   *   - footnote: string | false (optional footnote override; pass false to hide)
   *   - showHeader: boolean (default true for card/compact, false for strip)
   *   - statsApi: string (default 'https://stats.hongmaple.top')
   */
  function mountSiteTelemetryHud(hostEl, config) {
    if (!hostEl || typeof document === 'undefined') return null;
    var cfg = config || {};
    var doc = hostEl.ownerDocument || document;
    injectUnifiedV27Styles(doc);

    if (hostEl._mdcHudCtrl && typeof hostEl._mdcHudCtrl.destroy === 'function') {
      hostEl._mdcHudCtrl.destroy();
    }

    var siteId = String(cfg.site || 'scale-os').trim().toLowerCase();
    var apiBase = String(cfg.statsApi || TELEMETRY_API).replace(/\/+$/, '');
    var palette = typeof cfg.palette === 'string' && cfg.palette.trim() ? cfg.palette.trim().toLowerCase() : '';
    var theme = cfg.theme === 'dark' || cfg.theme === 'light' ? cfg.theme : 'auto';
    var variant = cfg.variant === 'compact' || cfg.variant === 'strip' ? cfg.variant : 'card';
    var showHeader = typeof cfg.showHeader === 'boolean' ? cfg.showHeader : (variant !== 'strip');
    var lang = detectLang(cfg.lang);

    var destroyed = false;
    var vercountState = 'loading';
    var workerState = 'loading';
    var snapshot = null;
    var vercountTimer = 0;
    var vercountObserver = null;
    var pingTimer = 0;

    hostEl.classList.add('mdc-hud');
    hostEl.setAttribute('data-mdc-hud', '1');
    hostEl.setAttribute('data-mdc-theme', theme);
    hostEl.setAttribute('data-mdc-variant', variant);
    if (palette) hostEl.setAttribute('data-mdc-palette', palette);
    else hostEl.removeAttribute('data-mdc-palette');
    hostEl.setAttribute('role', 'group');

    var getLabels = function () {
      var isEn = lang === 'en';
      return {
        aria: isEn ? 'Site visit statistics' : '站点访问与实时在线统计',
        tag: cfg.title || (isEn ? 'SITE PULSE' : '站点动态'),
        pv: isEn ? 'Site Visits' : '全站访问',
        uv: isEn ? 'Visitors' : '独立访客',
        online: isEn ? 'Online' : '在线',
        today: isEn ? 'Today' : '今日',
        footDefault: isEn ? 'Anonymous live visit stats · No personal data collected' : '匿名实时访问统计 · 不采集个人信息',
        footMirror: isEn ? 'Live online & today stats · Cumulative visits counted on primary domain' : '实时在线与今日统计 · 累计访问在主域汇总',
        pvOfflineTitle: isEn ? 'Visit counters temporarily unavailable' : '累计访问计数暂不可用',
        pvMirrorTitle: isEn ? 'Cumulative visits are counted on the primary domain' : '累计访问在主域汇总统计',
        liveOfflineTitle: isEn ? 'Live online & today stats temporarily unavailable' : '实时在线与今日统计暂不可用',
      };
    };

    var syncStates = function () {
      if (destroyed) return;
      var L = getLabels();
      var onlineLive =
        workerState === 'ready' &&
        snapshot !== null &&
        ((snapshot.online !== null && snapshot.online > 0) || snapshot.onlineCapped);

      hostEl.setAttribute('aria-label', L.aria);
      hostEl.setAttribute('data-vercount', vercountState);
      hostEl.setAttribute('data-state', workerState);
      hostEl.setAttribute('data-online', onlineLive ? 'live' : 'idle');

      var liveText = hostEl.querySelector('[data-mdc-live-label]');
      if (liveText) liveText.textContent = onlineLive ? 'LIVE' : 'IDLE';

      var onlineEl = hostEl.querySelector('[data-mdc-online]');
      if (onlineEl) {
        onlineEl.textContent = (workerState === 'ready' && snapshot)
          ? formatMetricNumber(snapshot.online, snapshot.onlineCapped)
          : '—';
      }
      var todayEl = hostEl.querySelector('[data-mdc-today]');
      if (todayEl) {
        todayEl.textContent = (workerState === 'ready' && snapshot)
          ? formatMetricNumber(snapshot.todayUv, false)
          : '—';
      }

      var pvTitle = vercountState === 'offline' ? L.pvOfflineTitle : (vercountState === 'mirror' ? L.pvMirrorTitle : '');
      var liveTitle = workerState === 'offline' ? L.liveOfflineTitle : '';
      hostEl.querySelectorAll('.mdc-hud-cell.is-vercount').forEach(function (c) {
        if (pvTitle) c.setAttribute('title', pvTitle);
        else c.removeAttribute('title');
      });
      hostEl.querySelectorAll('.mdc-hud-cell.is-live-metric').forEach(function (c) {
        if (liveTitle) c.setAttribute('title', liveTitle);
        else c.removeAttribute('title');
      });

      var footEl = hostEl.querySelector('[data-mdc-foot]');
      if (footEl) {
        if (typeof cfg.footnote === 'string') {
          footEl.textContent = cfg.footnote;
        } else {
          footEl.textContent = vercountState === 'mirror' ? L.footMirror : L.footDefault;
        }
      }
    };

    var renderDom = function () {
      var L = getLabels();
      // Preserve landed PV/UV text across language switches
      var prevPvEl = hostEl.querySelector('[data-mdc-pv]');
      var prevUvEl = hostEl.querySelector('[data-mdc-uv]');
      var savedPv = prevPvEl && hasLandedCountText(prevPvEl.textContent) ? prevPvEl.textContent : '—';
      var savedUv = prevUvEl && hasLandedCountText(prevUvEl.textContent) ? prevUvEl.textContent : '—';

      // Avoid duplicate global IDs if page already mounted Vercount/Worker IDs elsewhere
      var ownPvId = !doc.getElementById('vercount_value_site_pv') || hostEl.contains(doc.getElementById('vercount_value_site_pv'));
      var ownUvId = !doc.getElementById('vercount_value_site_uv') || hostEl.contains(doc.getElementById('vercount_value_site_uv'));
      var ownOnId = !doc.getElementById('hud-telemetry-online') || hostEl.contains(doc.getElementById('hud-telemetry-online'));
      var ownTdId = !doc.getElementById('hud-telemetry-today') || hostEl.contains(doc.getElementById('hud-telemetry-today'));

      var headHtml = showHeader
        ? ('<div class="mdc-hud-head">' +
            '<span class="mdc-hud-tag">' + escHtmlStr(L.tag) + '</span>' +
            '<span class="mdc-hud-live"><i class="mdc-hud-dot" aria-hidden="true"></i><span data-mdc-live-label>IDLE</span></span>' +
          '</div>')
        : '';

      var footHtml = cfg.footnote === false
        ? ''
        : ('<div class="mdc-hud-foot" data-mdc-foot>' + escHtmlStr(L.footDefault) + '</div>');

      hostEl.innerHTML =
        headHtml +
        '<dl class="mdc-hud-grid">' +
          '<div class="mdc-hud-cell is-vercount">' +
            '<dt class="mdc-hud-label">' + escHtmlStr(L.pv) + '</dt>' +
            '<dd class="mdc-hud-val" style="margin:0"><span' + (ownPvId ? ' id="vercount_value_site_pv"' : '') + ' data-mdc-pv>' + escHtmlStr(savedPv) + '</span></dd>' +
          '</div>' +
          '<div class="mdc-hud-cell is-vercount">' +
            '<dt class="mdc-hud-label">' + escHtmlStr(L.uv) + '</dt>' +
            '<dd class="mdc-hud-val" style="margin:0"><span' + (ownUvId ? ' id="vercount_value_site_uv"' : '') + ' data-mdc-uv>' + escHtmlStr(savedUv) + '</span></dd>' +
          '</div>' +
          '<div class="mdc-hud-cell is-live-metric">' +
            '<dt class="mdc-hud-label"><i class="mdc-hud-dot" aria-hidden="true"></i><span>' + escHtmlStr(L.online) + '</span></dt>' +
            '<dd class="mdc-hud-val" style="margin:0"><span' + (ownOnId ? ' id="hud-telemetry-online"' : '') + ' data-mdc-online>—</span></dd>' +
          '</div>' +
          '<div class="mdc-hud-cell is-live-metric">' +
            '<dt class="mdc-hud-label">' + escHtmlStr(L.today) + '</dt>' +
            '<dd class="mdc-hud-val" style="margin:0"><span' + (ownTdId ? ' id="hud-telemetry-today"' : '') + ' data-mdc-today>—</span></dd>' +
          '</div>' +
        '</dl>' +
        footHtml;

      syncStates();
    };

    var bootVercount = function () {
      var hostname = (global.location && global.location.hostname) || '';
      if (isSharedMirrorHost(hostname)) {
        vercountState = 'mirror';
        syncStates();
        return;
      }
      var landed = false;
      var getSpans = function () {
        return [hostEl.querySelector('[data-mdc-pv]'), hostEl.querySelector('[data-mdc-uv]')];
      };
      var checkLanded = function () {
        if (destroyed) return false;
        var spans = getSpans();
        if (spans.some(function (el) { return el && hasLandedCountText(el.textContent); })) {
          landed = true;
          if (vercountTimer) { clearTimeout(vercountTimer); vercountTimer = 0; }
          vercountState = 'ready';
          syncStates();
          return true;
        }
        return false;
      };

      if (checkLanded()) return;

      if (typeof global.MutationObserver === 'function') {
        vercountObserver = new global.MutationObserver(function () {
          if (checkLanded() && vercountObserver) {
            vercountObserver.disconnect();
            vercountObserver = null;
          }
        });
        getSpans().forEach(function (el) {
          if (el) vercountObserver.observe(el, { childList: true, characterData: true, subtree: true });
        });
      }

      var markOffline = function () {
        if (destroyed || landed) return;
        vercountState = 'offline';
        syncStates();
      };

      var injectScript = function (src, onFail) {
        if (destroyed || landed || !doc.head) return;
        var old = doc.querySelector('script[data-mdc-vc="' + src + '"]');
        if (old && old.parentNode) old.parentNode.removeChild(old);
        var s = doc.createElement('script');
        s.src = src;
        s.async = true;
        s.setAttribute('data-mdc-vc', src);
        s.onerror = function () {
          if (s.parentNode) s.parentNode.removeChild(s);
          if (typeof onFail === 'function') onFail();
        };
        doc.head.appendChild(s);
      };

      vercountTimer = setTimeout(markOffline, VERCOUNT_TIMEOUT_MS);
      injectScript(VERCOUNT_PRIMARY_SCRIPT, function () {
        injectScript(VERCOUNT_FALLBACK_SCRIPT, function () {
          if (vercountTimer) { clearTimeout(vercountTimer); vercountTimer = 0; }
          markOffline();
        });
      });
    };

    var fetchWorker = function (mode) {
      var url = apiBase + '/api/' + mode + '?site=' + encodeURIComponent(siteId);
      var isPost = mode === 'hit' || mode === 'ping';
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (ctrl) { try { ctrl.abort(); } catch (_) {} }
      }, TELEMETRY_TIMEOUT_MS);

      var init = isPost
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ vid: getOrCreateVid(siteId) }),
            signal: ctrl ? ctrl.signal : undefined,
          }
        : {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: ctrl ? ctrl.signal : undefined,
          };

      return fetch(url, init)
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (raw) {
          clearTimeout(timer);
          if (!raw || raw.ok !== true || raw.site !== siteId) return null;
          var online = typeof raw.online === 'number' && isFinite(raw.online) && raw.online >= 0 ? Math.floor(raw.online) : null;
          var todayUv = typeof raw.todayUv === 'number' && isFinite(raw.todayUv) && raw.todayUv >= 0 ? Math.floor(raw.todayUv) : null;
          var heartbeat = typeof raw.heartbeat === 'number' && isFinite(raw.heartbeat) && raw.heartbeat >= 15 ? Math.floor(raw.heartbeat) : 0;
          return {
            site: siteId,
            online: online,
            todayUv: todayUv,
            onlineCapped: raw.onlineCapped === true,
            heartbeat: heartbeat,
          };
        })
        .catch(function () {
          clearTimeout(timer);
          return null;
        });
    };

    var stopPing = function () {
      if (pingTimer) { clearInterval(pingTimer); pingTimer = 0; }
    };

    var sendPing = function () {
      if (destroyed || doc.visibilityState === 'hidden' || !canCountTelemetryHit()) return;
      fetchWorker('ping').then(function (fresh) {
        if (destroyed || !fresh) return;
        snapshot = fresh;
        workerState = 'ready';
        try {
          if (global.sessionStorage) {
            global.sessionStorage.setItem('mdc:telemetry:cache:' + siteId, JSON.stringify({ ts: Date.now(), data: fresh }));
          }
        } catch (_) {}
        syncStates();
      });
    };

    var startPing = function (snap) {
      stopPing();
      if (!snap || snap.heartbeat < 15 || !canCountTelemetryHit()) return;
      pingTimer = setInterval(sendPing, Math.max(15, snap.heartbeat) * 1000);
    };

    var onVisChange = function () {
      if (doc.visibilityState === 'visible' && pingTimer) sendPing();
    };

    var bootWorker = function () {
      var cacheKey = 'mdc:telemetry:cache:' + siteId;
      var hitKey = 'mdc:telemetry:hit:' + siteId;

      try {
        var rawCache = global.sessionStorage && global.sessionStorage.getItem(cacheKey);
        if (rawCache) {
          var parsed = JSON.parse(rawCache);
          if (parsed && parsed.data && parsed.data.site === siteId && Date.now() - parsed.ts < TELEMETRY_CACHE_TTL_MS) {
            snapshot = parsed.data;
            workerState = 'ready';
            syncStates();
            startPing(snapshot);
            return;
          }
        }
      } catch (_) {}

      var shouldHit = false;
      try {
        shouldHit = canCountTelemetryHit() && !(global.sessionStorage && global.sessionStorage.getItem(hitKey) === '1');
      } catch (_) {}

      var handleResult = function (snap, didHit) {
        if (destroyed) return;
        if (snap) {
          snapshot = snap;
          workerState = 'ready';
          try {
            if (global.sessionStorage) {
              if (didHit) global.sessionStorage.setItem(hitKey, '1');
              global.sessionStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: snap }));
            }
          } catch (_) {}
          syncStates();
          startPing(snap);
        } else {
          workerState = 'offline';
          syncStates();
        }
      };

      if (shouldHit) {
        fetchWorker('hit').then(function (snap) {
          if (snap) {
            handleResult(snap, true);
          } else {
            fetchWorker('stats').then(function (fallbackSnap) {
              handleResult(fallbackSnap, false);
            });
          }
        });
      } else {
        fetchWorker('stats').then(function (snap) {
          handleResult(snap, false);
        });
      }
    };

    renderDom();
    bootVercount();
    bootWorker();
    doc.addEventListener('visibilitychange', onVisChange);

    var ctrl = {
      update: function (nextCfg) {
        if (!nextCfg) return;
        if (nextCfg.lang) lang = detectLang(nextCfg.lang);
        if (nextCfg.title !== undefined) cfg.title = nextCfg.title;
        if (nextCfg.footnote !== undefined) cfg.footnote = nextCfg.footnote;
        if (nextCfg.palette) {
          palette = String(nextCfg.palette).trim().toLowerCase();
          hostEl.setAttribute('data-mdc-palette', palette);
        }
        if (nextCfg.theme) {
          theme = nextCfg.theme;
          hostEl.setAttribute('data-mdc-theme', theme);
        }
        renderDom();
      },
      destroy: function () {
        destroyed = true;
        stopPing();
        if (vercountTimer) { clearTimeout(vercountTimer); vercountTimer = 0; }
        if (vercountObserver) {
          try { vercountObserver.disconnect(); } catch (_) {}
          vercountObserver = null;
        }
        doc.removeEventListener('visibilitychange', onVisChange);
      },
    };
    hostEl._mdcHudCtrl = ctrl;
    return ctrl;
  }

  global.MapleDataClient = {
    version: '2.7.0',
    MASTER_ORIGIN: MASTER_ORIGIN,
    MASTER_ORIGIN_CN: MASTER_ORIGIN_CN,
    MASTER_ORIGIN_INTL: MASTER_ORIGIN_INTL,
    MASTER_ORIGINS: MASTER_ORIGINS,
    getActiveMasterOrigin: getActiveMasterOrigin,
    getMasterFailoverList: getMasterFailoverList,
    rewriteMasterOrigin: rewriteMasterOrigin,
    RAIL_INTERVAL_MS: RAIL_INTERVAL_MS,
    MAX_CAROUSEL_DOTS: MAX_CAROUSEL_DOTS,
    MASTER_NAV_LINKS: MASTER_NAV_LINKS,
    buildMasterNavLinks: buildMasterNavLinks,
    computePaginationWindow: computePaginationWindow,
    computeMarqueePlan: computeMarqueePlan,
    bindSmartMarquee: bindSmartMarquee,
    enhanceSubsiteCarousels: enhanceSubsiteCarousels,
    mountUnifiedCarousel: mountUnifiedCarousel,
    mountSiteTelemetryHud: mountSiteTelemetryHud,
    getFallback: getBundledFallback,
    loadSponsors: loadSponsors,
    loadWorks: loadWorks,
    loadFriends: loadFriends,
    loadAnnouncements: loadAnnouncements,
    getCommercialSponsors: getCommercialSponsors,
    buildSubsiteRailSlides: buildSubsiteRailSlides,
    buildSubsiteNoticeSlides: buildSubsiteNoticeSlides,
    isCurrentWork: isCurrentWork,
    filterFriendsForSubsite: filterFriendsForSubsite,
    resolveCommunityQrUrls: resolveCommunityQrUrls,
    bindResilientImg: bindResilientImg,
    bindInstantQrImg: bindResilientImg,
  };
})(typeof window !== 'undefined' ? window : globalThis);

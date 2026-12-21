/* 双托管官网入口单一数据源：页脚静态 HTML 保留可读 URL 兜底，site.js 按这里覆盖。
   发版手册与 README 中的两个入口地址必须与此保持一致，由 docs-health 门禁守护。 */
(function (global) {
  var SITE_LINKS = {
    primary: {
      id: 'cloudflare-pages',
      label: 'Cloudflare Pages',
      url: 'https://scale-engine.hongmaple.top/'
    },
    mirror: {
      id: 'github-pages',
      label: 'GitHub Pages',
      url: 'https://hongmaple0820.github.io/scale-engine/'
    }
  }
  global.SCALE_SITE_LINKS = SITE_LINKS
})(typeof window !== 'undefined' ? window : globalThis)

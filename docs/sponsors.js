/* SCALE Engine 赞助商单一数据源：顶部横幅与 #sponsor 区块都读这里。
   新增赞助商只需往 SPONSORS 数组追加一项；1 家显示单条，多家自动轮播。
   文案按「生态伙伴 + 轻披露」口吻写，不是叫卖广告；链接带 affiliate 参数，
   因此页面显式标注 [ SPONSORED ] 并说明订阅可支持项目维护。 */
(function (global) {
  var SPONSORS = [
    {
      id: 'opendesign-router',
      name: 'OpenDesign Router',
      category: { en: 'AI MODEL ROUTER', zh: 'AI 模型路由' },
      //  affiliate 推广链接：通过此链接订阅可支持 SCALE Engine 的持续维护。
      url: 'https://go.open-design.ai/?utm_source=affiliate&utm_medium=creator&utm_campaign=affiliate_evergreen&utm_content=aff_097&ref=899f3749b63f4190961a5d37396e860a',
      mark: 'OD',
      en: {
        pitch: 'One account for your team’s models, credits and coding agents.',
        detail: 'If your team runs Claude Code, Codex or OpenCode across several people, model access and credits get messy fast. OpenDesign Router puts 100+ language, image and video models, per-member keys, shared budgets and automatic failover behind a single account — so you stop paying for empty seats.',
        why: 'We recommend it because it solves a problem our own users hit: keeping a governed agent workflow affordable and predictable for a whole team, not just one developer.',
        tags: ['Unlimited seats', 'Shared credits', '20+ agent integrations'],
        cta: 'See what it covers ↗'
      },
      zh: {
        pitch: '一个账户，管好团队的模型、额度与编码 Agent。',
        detail: '团队里一旦多人同时跑 Claude Code、Codex 或 OpenCode，模型接入和额度管理很快就会乱。OpenDesign Router 把 100+ 语言 / 图像 / 视频模型、成员独立 Key、共享预算与自动故障转移收进一个账户，不用再为空座位买单。',
        why: '我们推荐它，是因为它正好解决自己用户常遇到的问题：让一套受治理的 Agent 工作流在团队里也能成本可控、可预期，而不只是单人玩具。',
        tags: ['无限席位', '共享额度', '20+ Agent 集成'],
        cta: '看看它覆盖什么 ↗'
      }
    }
  ]
  global.SCALE_SPONSORS = SPONSORS
})(typeof window !== 'undefined' ? window : globalThis)

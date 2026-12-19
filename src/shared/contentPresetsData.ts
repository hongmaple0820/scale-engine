// SCALE Engine — Curated Content Studio Presets, Model Capabilities & Templates
// 零 Node 运行时依赖：对齐 dsh-imagegen-video 11 家主流供应商预设、生图/视频模型能力矩阵、模板库与灵感案例。

/** 统一全模态能力分类（语言/多模态、生图、视频、音频语音、向量检索）。 */
export type ModelModality = 'llm' | 'image' | 'video' | 'audio' | 'embedding'

export const MODEL_MODALITY_LABELS: Record<ModelModality, string> = {
  llm: '语言 / 多模态',
  image: '图像生成',
  video: '视频生成',
  audio: '语音 / 音频',
  embedding: '向量 / 重排',
}

/** 供应商快速预设条目（覆盖语言/多模态、图像、视频、音频与向量全模态）。 */
export interface ContentProviderPreset {
  id: string
  name: string
  region: 'global' | 'cn' | 'local'
  modalities: ModelModality[]
  baseUrl: string
  allowLocal?: boolean
  defaultLlmModel?: string
  defaultImageModel: string
  defaultVideoModel?: string
  defaultAudioModel?: string
  defaultEmbeddingModel?: string
  suggestedModels: string[]
  keyConsoleUrl: string
  description: string
}

/** 单个模型的能力矩阵（驱动工作台胶囊按钮显示）。 */
export interface ModelCapabilitySpec {
  family: string
  track: 'image' | 'video'
  aspectRatios: string[]
  resolutions: string[]
  durations?: number[]
  maxRefImages: number
  supportsFirstLastFrame?: boolean
  promptCharLimit: number
}

/** 提示词模板库条目。 */
export interface CreationPromptTemplate {
  id: string
  title: string
  category: '产品海报' | '公众号头图' | '技术架构' | '影视分镜' | '电商摄影' | '社交媒体'
  track: 'image' | 'video'
  aspectRatio: string
  prompt: string
  tags: string[]
}

/** 灵感画廊精选案例。 */
export interface InspirationCase {
  id: string
  title: string
  track: 'image' | 'video'
  category: string
  aspectRatio: string
  modelTag: string
  accentGradient: string
  prompt: string
}

/** 15 家内置精选全模态 AI 供应商预设（语言/多模态、图像、视频、音频、向量与本地推理）。 */
export const CONTENT_PROVIDER_PRESETS: readonly ContentProviderPreset[] = [
  {
    id: 'openai',
    name: 'OpenAI 官方',
    region: 'global',
    modalities: ['llm', 'image', 'video', 'audio', 'embedding'],
    baseUrl: 'https://api.openai.com/v1',
    defaultLlmModel: 'gpt-4.1',
    defaultImageModel: 'gpt-image-1',
    defaultVideoModel: 'sora-2',
    defaultAudioModel: 'gpt-4o-mini-tts',
    defaultEmbeddingModel: 'text-embedding-3-large',
    suggestedModels: ['gpt-4.1', 'gpt-4o', 'gpt-image-1', 'dall-e-3', 'sora-2', 'gpt-4o-mini-tts', 'text-embedding-3-large'],
    keyConsoleUrl: 'https://platform.openai.com/api-keys',
    description: '全模态官方通道：GPT-4.1 / GPT-Image-1 / Sora / TTS / Embedding 一站式兼容',
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    region: 'global',
    modalities: ['llm'],
    baseUrl: 'https://api.anthropic.com/v1',
    defaultLlmModel: 'claude-sonnet-4-6',
    defaultImageModel: '',
    suggestedModels: ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5'],
    keyConsoleUrl: 'https://console.anthropic.com/settings/keys',
    description: 'Claude 原生 Messages API，适合深度编码、长文推理与视觉理解',
  },
  {
    id: 'gemini',
    name: 'Google Gemini / Imagen',
    region: 'global',
    modalities: ['llm', 'image', 'video', 'embedding'],
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultLlmModel: 'gemini-2.5-pro',
    defaultImageModel: 'imagen-3.0-generate-002',
    defaultVideoModel: 'veo-2.0-generate-001',
    defaultEmbeddingModel: 'text-embedding-004',
    suggestedModels: ['gemini-2.5-pro', 'gemini-2.5-flash', 'imagen-3.0-generate-002', 'gemini-2.5-flash-image-preview', 'veo-2.0-generate-001', 'text-embedding-004'],
    keyConsoleUrl: 'https://aistudio.google.com/apikey',
    description: 'Gemini 2.5 多模态长上下文 + Imagen 3 + Veo 2 视频通道',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek 官方',
    region: 'cn',
    modalities: ['llm'],
    baseUrl: 'https://api.deepseek.com/v1',
    defaultLlmModel: 'deepseek-chat',
    defaultImageModel: '',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    keyConsoleUrl: 'https://platform.deepseek.com/api_keys',
    description: '高性价比中文推理与代码生成官方 OpenAI 兼容端点',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter 聚合网关',
    region: 'global',
    modalities: ['llm', 'image', 'embedding'],
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultLlmModel: 'anthropic/claude-sonnet-4',
    defaultImageModel: 'openai/gpt-image-1',
    suggestedModels: ['anthropic/claude-sonnet-4', 'openai/gpt-4.1', 'google/gemini-2.5-pro', 'deepseek/deepseek-r1'],
    keyConsoleUrl: 'https://openrouter.ai/keys',
    description: '单密钥路由 300+ 语言/多模态前沿模型，适合多模型兜底与对比',
  },
  {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    region: 'cn',
    modalities: ['llm', 'image', 'video', 'audio', 'embedding'],
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultLlmModel: 'deepseek-ai/DeepSeek-V3',
    defaultImageModel: 'Kwai-Kolors/Kolors',
    defaultVideoModel: 'Wan-AI/Wan2.1-T2V-14B',
    defaultAudioModel: 'FunAudioLLM/CosyVoice2-0.5B',
    defaultEmbeddingModel: 'BAAI/bge-m3',
    suggestedModels: ['deepseek-ai/DeepSeek-V3', 'Kwai-Kolors/Kolors', 'black-forest-labs/FLUX.1-dev', 'Wan-AI/Wan2.1-T2V-14B', 'FunAudioLLM/CosyVoice2-0.5B', 'BAAI/bge-m3'],
    keyConsoleUrl: 'https://cloud.siliconflow.cn/account/ak',
    description: '全模态国产聚合网关：DeepSeek / FLUX / Wan2.1 / CosyVoice2 / BGE-M3',
  },
  {
    id: 'bailian',
    name: '阿里云百炼 DashScope',
    region: 'cn',
    modalities: ['llm', 'image', 'video', 'audio', 'embedding'],
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultLlmModel: 'qwen-max',
    defaultImageModel: 'wan2.2-t2i-plus',
    defaultVideoModel: 'wan2.2-kf2v-plus',
    defaultAudioModel: 'cosyvoice-v2',
    defaultEmbeddingModel: 'text-embedding-v3',
    suggestedModels: ['qwen-max', 'qwen-vl-max', 'wan2.2-t2i-plus', 'qwen-image-plus', 'wan2.2-kf2v-plus', 'cosyvoice-v2', 'text-embedding-v3'],
    keyConsoleUrl: 'https://bailian.console.aliyun.com/?tab=model#/api-key',
    description: '通义千问多模态、通义万相生图/视频、CosyVoice 语音与向量模型',
  },
  {
    id: 'volcengine',
    name: '火山方舟 Doubao',
    region: 'cn',
    modalities: ['llm', 'image', 'video', 'embedding'],
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultLlmModel: 'doubao-1-5-pro-32k',
    defaultImageModel: 'doubao-seedream-3-0-t2i',
    defaultVideoModel: 'doubao-seedance-1-0-pro',
    defaultEmbeddingModel: 'doubao-embedding-large',
    suggestedModels: ['doubao-1-5-pro-32k', 'doubao-seedream-3-0-t2i', 'doubao-seedance-1-0-pro', 'doubao-embedding-large'],
    keyConsoleUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    description: '豆包大模型、即梦 Seedream 生图与 Seedance 首尾帧视频模型',
  },
  {
    id: 'zhipu',
    name: '智谱 BigModel',
    region: 'cn',
    modalities: ['llm', 'image', 'video', 'embedding'],
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultLlmModel: 'glm-4-plus',
    defaultImageModel: 'cogview-4',
    defaultVideoModel: 'cogvideox-2',
    defaultEmbeddingModel: 'embedding-3',
    suggestedModels: ['glm-4-plus', 'glm-4v-plus', 'cogview-4', 'cogvideox-2', 'embedding-3'],
    keyConsoleUrl: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys',
    description: 'GLM-4 多模态、CogView-4 中文海报与 CogVideoX-2 视频模型',
  },
  {
    id: 'stepfun',
    name: '阶跃星辰 StepFun',
    region: 'cn',
    modalities: ['llm', 'image', 'video', 'audio'],
    baseUrl: 'https://api.stepfun.com/v1',
    defaultLlmModel: 'step-2-16k',
    defaultImageModel: 'step-2x-large',
    defaultVideoModel: 'step-video-t2v',
    defaultAudioModel: 'step-tts-mini',
    suggestedModels: ['step-2-16k', 'step-2x-large', 'step-1x-medium', 'step-video-t2v', 'step-tts-mini'],
    keyConsoleUrl: 'https://platform.stepfun.com/interface-key',
    description: '阶跃全模态语言、图像、人物视频与语音合成接口',
  },
  {
    id: 'together',
    name: 'Together AI',
    region: 'global',
    modalities: ['llm', 'image', 'embedding'],
    baseUrl: 'https://api.together.xyz/v1',
    defaultLlmModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    defaultImageModel: 'black-forest-labs/FLUX.1-schnell-Free',
    defaultEmbeddingModel: 'BAAI/bge-large-en-v1.5',
    suggestedModels: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'black-forest-labs/FLUX.1-schnell-Free', 'black-forest-labs/FLUX.1.1-pro'],
    keyConsoleUrl: 'https://api.together.xyz/settings/api-keys',
    description: 'Llama 3.3 + FLUX.1 Schnell/Pro 海外高速推理集群',
  },
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    region: 'global',
    modalities: ['llm', 'image'],
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    defaultLlmModel: 'accounts/fireworks/models/deepseek-v3',
    defaultImageModel: 'accounts/fireworks/models/flux-1-schnell-fp8',
    suggestedModels: ['accounts/fireworks/models/deepseek-v3', 'accounts/fireworks/models/flux-1-schnell-fp8', 'accounts/fireworks/models/flux-1-dev-fp8'],
    keyConsoleUrl: 'https://fireworks.ai/account/api-keys',
    description: '超低延迟 FP8 LLM 与 FLUX 推理接口',
  },
  {
    id: 'fal',
    name: 'Fal.ai 兼容代理',
    region: 'global',
    modalities: ['image', 'video', 'audio'],
    baseUrl: 'https://fal.run/v1',
    defaultImageModel: 'fal-ai/flux-pro/v1.1',
    defaultVideoModel: 'fal-ai/kling-video/v1.6/pro',
    defaultAudioModel: 'fal-ai/stable-audio',
    suggestedModels: ['fal-ai/flux-pro/v1.1', 'fal-ai/kling-video/v1.6/pro', 'fal-ai/stable-audio'],
    keyConsoleUrl: 'https://fal.ai/dashboard/keys',
    description: '聚集 FLUX 1.1 Pro、Kling 可灵与音频生成的媒体网关',
  },
  {
    id: 'ollama-local',
    name: '本机 Ollama (零费用)',
    region: 'local',
    modalities: ['llm', 'embedding'],
    baseUrl: 'http://127.0.0.1:11434/v1',
    allowLocal: true,
    defaultLlmModel: 'qwen2.5-coder:14b',
    defaultImageModel: '',
    defaultEmbeddingModel: 'nomic-embed-text',
    suggestedModels: ['qwen2.5-coder:14b', 'deepseek-r1:14b', 'llama3.2-vision', 'nomic-embed-text'],
    keyConsoleUrl: 'http://127.0.0.1:11434',
    description: '本机零费用隐私推理：Ollama OpenAI 兼容语言、视觉理解与向量检索',
  },
  {
    id: 'comfyui-local',
    name: '本地网关 (127.0.0.1)',
    region: 'local',
    modalities: ['image', 'video'],
    baseUrl: 'http://127.0.0.1:8188/v1',
    allowLocal: true,
    defaultImageModel: 'local-flux-dev',
    defaultVideoModel: 'local-wan2.1',
    suggestedModels: ['local-flux-dev', 'local-sdxl', 'local-wan2.1'],
    keyConsoleUrl: 'http://127.0.0.1:8188',
    description: '零外网隐私费用：对接本机 ComfyUI / NewAPI / OneAPI 代理',
  },
]

/** 根据生图模型名解析受支持的比例、清晰度与最大参考图数量。 */
export function describeImageModel(modelId: string): ModelCapabilitySpec {
  const m = modelId.toLowerCase()
  if (m.includes('imagen') || m.includes('gemini')) {
    return {
      family: 'Gemini / Imagen',
      track: 'image',
      aspectRatios: ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '21:9'],
      resolutions: ['1K', '2K', '4K'],
      maxRefImages: 4,
      promptCharLimit: 8000,
    }
  }
  if (m.includes('flux') || m.includes('kolors') || m.includes('cogview') || m.includes('seedream')) {
    return {
      family: 'FLUX / 国产高清矩阵',
      track: 'image',
      aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'],
      resolutions: ['1K', '2K'],
      maxRefImages: 2,
      promptCharLimit: 4000,
    }
  }
  return {
    family: 'OpenAI GPT-Image / 通用',
    track: 'image',
    aspectRatios: ['auto', '1:1', '16:9', '9:16', '3:2', '2:3'],
    resolutions: ['1K', '2K'],
    maxRefImages: 4,
    promptCharLimit: 4000,
  }
}

/** 根据视频模型名解析受支持的比例、分辨率、时长与首尾帧能力。 */
export function describeVideoModel(modelId: string): ModelCapabilitySpec {
  const m = modelId.toLowerCase()
  if (m.includes('veo') || m.includes('sora')) {
    return {
      family: m.includes('veo') ? 'Google Veo' : 'OpenAI Sora',
      track: 'video',
      aspectRatios: ['16:9', '9:16', '1:1'],
      resolutions: ['720P', '1080P'],
      durations: [5, 8, 10, 15],
      maxRefImages: 2,
      supportsFirstLastFrame: true,
      promptCharLimit: 5000,
    }
  }
  if (m.includes('seedance') || m.includes('kling') || m.includes('wan') || m.includes('cogvideo')) {
    return {
      family: 'Seedance / Wan / Kling',
      track: 'video',
      aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
      resolutions: ['480P', '720P', '1080P'],
      durations: [5, 10],
      maxRefImages: 2,
      supportsFirstLastFrame: true,
      promptCharLimit: 3000,
    }
  }
  return {
    family: '通用分镜视频渲染',
    track: 'video',
    aspectRatios: ['16:9', '9:16', '1:1'],
    resolutions: ['480P', '720P', '1080P'],
    durations: [5, 8, 12, 16],
    maxRefImages: 2,
    supportsFirstLastFrame: true,
    promptCharLimit: 3000,
  }
}

/** 内置高频创作提示词模板库。 */
export const CREATION_PROMPT_TEMPLATES: readonly CreationPromptTemplate[] = [
  {
    id: 'tpl-wechat-cover',
    title: '公众号科技深度封面图',
    category: '公众号头图',
    track: 'image',
    aspectRatio: '16:9',
    prompt: '极简现代主义社论插画，深邃靛蓝与琥珀金光影对比，右侧留白安全排版区，清晰几何线条表达多智能体协同网络，干净矢量质感',
    tags: ['头图', '社论', '留白'],
  },
  {
    id: 'tpl-product-hero',
    title: '极简 SaaS 产品主视觉渲染',
    category: '产品海报',
    track: 'image',
    aspectRatio: '16:9',
    prompt: '磨砂玻璃质感立体界面卡片悬浮在温润浅灰背景前，柔和漫反射棚拍打光，高精度微交互光泽细节，商业级 UI 海报摄影',
    tags: ['3D', '毛玻璃', '官网首屏'],
  },
  {
    id: 'tpl-iso-arch',
    title: '等距微缩工程架构图',
    category: '技术架构',
    track: 'image',
    aspectRatio: '4:3',
    prompt: '精致 2.5D 等距视角系统架构模型，模块化数据流管道与晶莹剔透节点，柔和工作室全局光照，工程技术白皮书配图风格',
    tags: ['架构', '2.5D', '白皮书'],
  },
  {
    id: 'tpl-ecommerce-bottle',
    title: '电商产品棚拍静物主图',
    category: '电商摄影',
    track: 'image',
    aspectRatio: '1:1',
    prompt: '极简高端哑光陶瓷瓶置于天然洞石底座上，清晨斜射窗光在水面与叶影间折射，85mm 定焦浅景深商业广告级实拍',
    tags: ['静物', '棚拍', '85mm'],
  },
  {
    id: 'tpl-poster-vertical',
    title: '竖版活动发布视觉海报',
    category: '社交媒体',
    track: 'image',
    aspectRatio: '9:16',
    prompt: '先锋杂志排版构图，顶部大面积干净留白便于标题叠加，下方动态光束与雕塑感金属徽章，小红书与朋友圈高点击视觉',
    tags: ['竖版', '海报', '高转化'],
  },
  {
    id: 'tpl-ink-brand',
    title: '新中式东方美学品牌插画',
    category: '公众号头图',
    track: 'image',
    aspectRatio: '3:2',
    prompt: '宣纸肌理融合现代平面构成，远山薄雾与朱砂印章点缀，克制留白意境，适合品牌故事与年终回顾推文',
    tags: ['国潮', '品牌故事', '留白'],
  },
  {
    id: 'tpl-video-launch',
    title: '新品发布会 15s 高能开场短片',
    category: '影视分镜',
    track: 'video',
    aspectRatio: '16:9',
    prompt: '电影级推镜开场，暗场聚光灯逐帧点亮精密金属机械结构，随后切入流畅丝滑的全景 UI 数据流动画面，24fps 电影质感',
    tags: ['发布会', '推镜', '电影感'],
  },
  {
    id: 'tpl-video-reels',
    title: '竖屏短视频产品 3 镜快剪',
    category: '社交媒体',
    track: 'video',
    aspectRatio: '9:16',
    prompt: '第 1 镜痛点特写手忙脚乱切换窗口；第 2 镜指尖轻点开启一体化工作台，光效平滑转场；第 3 镜清爽成果一览，明快节奏',
    tags: ['短视频', '快剪', '种草'],
  },
  {
    id: 'tpl-video-tutorial',
    title: '功能演练与分镜口播微课',
    category: '技术架构',
    track: 'video',
    aspectRatio: '16:9',
    prompt: '清晰稳定的桌面演练镜头，柔和缩放聚焦关键按钮状态变化，配以稳重科技感背景节奏，适合产品教程与发布日志',
    tags: ['教程', '演练', '缩放'],
  },
  {
    id: 'tpl-video-logo',
    title: '品牌徽标光影粒子演绎',
    category: '产品海报',
    track: 'video',
    aspectRatio: '1:1',
    prompt: '细腻金色与钴蓝微粒从中心汇聚成极简几何徽标，光线扫过产生柔和棱镜折射，结尾稳态定格 2 秒',
    tags: ['Logo', '粒子', '定格'],
  },
]

/** 精选灵感画廊展示条目（自带安全渐近视觉预览，无外部网络依赖）。 */
export const INSPIRATION_CASES: readonly InspirationCase[] = [
  {
    id: 'insp-1',
    title: 'AI 工作台极简刊头',
    track: 'image',
    category: '公众号头图',
    aspectRatio: '16:9',
    modelTag: 'gpt-image-1',
    accentGradient: 'linear-gradient(135deg, #1e3a8a 0%, #0f172a 55%, #b45309 100%)',
    prompt: '极简社论插画，深夜工程师工作台泛着柔和琥珀台灯光芒，玻璃幕墙外城市微光，宽幅 16:9 留白排版区',
  },
  {
    id: 'insp-2',
    title: '等距透明架构晶体',
    track: 'image',
    category: '技术架构',
    aspectRatio: '4:3',
    modelTag: 'FLUX.1-dev',
    accentGradient: 'linear-gradient(135deg, #0f766e 0%, #134e4a 55%, #0284c7 100%)',
    prompt: '2.5D 等距透明玻璃态系统集群架构图，发光光纤连接调度核心，干净浅灰科技背景',
  },
  {
    id: 'insp-3',
    title: '商业静物光影棚拍',
    track: 'image',
    category: '电商摄影',
    aspectRatio: '1:1',
    modelTag: 'imagen-3',
    accentGradient: 'linear-gradient(135deg, #78350f 0%, #292524 60%, #d97706 100%)',
    prompt: '天然胡桃木与磨砂铝材质旗舰智能硬件，柔和斜侧光投下精致百叶窗光影，85mm 广告棚拍',
  },
  {
    id: 'insp-4',
    title: '发布会电影级推镜',
    track: 'video',
    category: '影视分镜',
    aspectRatio: '16:9',
    modelTag: 'sora-2 / veo',
    accentGradient: 'linear-gradient(135deg, #312e81 0%, #090d16 65%, #4f46e5 100%)',
    prompt: '慢速推进电影镜头，深色金属空间内全息界面逐层展开，光线沿着线条流动点亮产品主徽标',
  },
  {
    id: 'insp-5',
    title: '竖屏种草转场短片',
    track: 'video',
    category: '社交媒体',
    aspectRatio: '9:16',
    modelTag: 'seedance-pro',
    accentGradient: 'linear-gradient(135deg, #9d174d 0%, #1e1b4b 60%, #db2777 100%)',
    prompt: '明快 9:16 竖屏节奏，一镜到底平滑过渡三个高颜值桌面场景，高亮关键特性卡',
  },
  {
    id: 'insp-6',
    title: '新中式品牌长卷视觉',
    track: 'image',
    category: '公众号头图',
    aspectRatio: '3:2',
    modelTag: 'cogview-4',
    accentGradient: 'linear-gradient(135deg, #7f1d1d 0%, #1c1917 55%, #b91c1c 100%)',
    prompt: '东方留白水墨结合当代极简几何，云雾山峦与朱砂印记，温润宣纸纤维纹理',
  },
]

/** 公众号 5 阶段创作向导配置。 */
export const WECHAT_WIZARD_STAGES = [
  { id: 'topic', label: '1. 选题策划', skill: 'wewrite-topic' },
  { id: 'write', label: '2. 深度写作', skill: 'wewrite-write' },
  { id: 'review', label: '3. 审校润色', skill: 'wewrite-review' },
  { id: 'visual', label: '4. 配图排版', skill: 'wewrite-visual' },
  { id: 'publish', label: '5. 草稿箱', skill: 'wewrite-publish' },
] as const

/** Track 2 AI 生图风格预设。 */
export const IMAGE_STYLE_PRESETS = [
  { id: 'editorial', label: '科技编辑插画', suffix: 'minimalist editorial vector illustration, clean lines' },
  { id: 'photoreal', label: '写实摄影', suffix: 'editorial photography, natural lighting, 35mm' },
  { id: 'isometric', label: '等距架构图', suffix: 'clean isometric 3D diagram, soft studio lighting' },
  { id: 'cover', label: '公众号头图', suffix: 'wide banner cover art, high contrast typography-safe space' },
] as const

/** Track 3 分镜视频纵横比与分辨率预设。 */
export const VIDEO_ASPECT_OPTIONS = ['16:9', '9:16', '1:1'] as const
export const VIDEO_RESOLUTION_OPTIONS = ['480p', '720p', '1080p'] as const

/** Track 4 Suno 音乐情绪与 TTS 音色预设。 */
export const MUSIC_MOOD_OPTIONS = ['科技感轻电子', '温暖治愈钢琴', '激昂史诗配乐', 'Lo-Fi 专注节拍'] as const
export const SPEECH_VOICE_OPTIONS = ['alloy', 'nova', 'shimmer', 'echo'] as const

/** 内容工坊安全剪贴板复制工具。 */
export async function copyContentText(text: string): Promise<boolean> {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // ignore clipboard errors
  }
  return false
}

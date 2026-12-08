// 17 关节 3D 骨架正运动学求解器 + 11 套精选姿势预设 + OpenPose 风格 Canvas2D 渲染器（零外部依赖）。

export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface PoseRigParams {
  yaw: number
  pitch: number
  zoom: number
  torsoTilt: number
  headTurn: number
  leftArmLift: number
  rightArmLift: number
  leftLegLift: number
  rightLegLift: number
}

export interface PosePresetItem {
  id: string
  name: string
  category: string
  params: PoseRigParams
}

export interface ProjectedJoint {
  id: string
  x: number
  y: number
  depth: number
  color: string
}

const BONE_CONNECTIONS: ReadonlyArray<readonly [string, string, string]> = [
  ['pelvis', 'neck', '#e11d48'],
  ['neck', 'head', '#f43f5e'],
  ['neck', 'lShoulder', '#f97316'],
  ['lShoulder', 'lElbow', '#f59e0b'],
  ['lElbow', 'lWrist', '#eab308'],
  ['neck', 'rShoulder', '#10b981'],
  ['rShoulder', 'rElbow', '#14b8a6'],
  ['rElbow', 'rWrist', '#06b6d4'],
  ['pelvis', 'lHip', '#3b82f6'],
  ['lHip', 'lKnee', '#6366f1'],
  ['lKnee', 'lAnkle', '#8b5cf6'],
  ['pelvis', 'rHip', '#ec4899'],
  ['rHip', 'rKnee', '#d946ef'],
  ['rKnee', 'rAnkle', '#a855f7'],
  ['head', 'lEye', '#38bdf8'],
  ['head', 'rEye', '#38bdf8'],
  ['neck', 'chest', '#fb7185'],
]

/** 11 套策划姿势预设（参考 dsh-imagegen-video Pose Studio）。 */
export const POSE_PRESETS: readonly PosePresetItem[] = [
  { id: 'classic_stand', name: '经典自然站姿', category: '日常', params: { yaw: 12, pitch: 5, zoom: 1, torsoTilt: 0, headTurn: -4, leftArmLift: 12, rightArmLift: 16, leftLegLift: 4, rightLegLift: 6 } },
  { id: 'hero_three_quarter', name: '英雄三四分侧立', category: '宣传海报', params: { yaw: 34, pitch: -8, zoom: 1.08, torsoTilt: -6, headTurn: -18, leftArmLift: 24, rightArmLift: 48, leftLegLift: 12, rightLegLift: 4 } },
  { id: 'dynamic_run', name: '动感冲刺奔跑', category: '运动动作', params: { yaw: -45, pitch: 6, zoom: 1, torsoTilt: 22, headTurn: 12, leftArmLift: 88, rightArmLift: -40, leftLegLift: 68, rightLegLift: -32 } },
  { id: 'elegant_sit', name: '优雅侧身坐姿', category: '人像棚拍', params: { yaw: 28, pitch: 10, zoom: 1.05, torsoTilt: 8, headTurn: -10, leftArmLift: 32, rightArmLift: 42, leftLegLift: 85, rightLegLift: 74 } },
  { id: 'presenter_wave', name: '演讲挥手致意', category: '商业演示', params: { yaw: -16, pitch: 0, zoom: 1, torsoTilt: -4, headTurn: 8, leftArmLift: 16, rightArmLift: 135, leftLegLift: 5, rightLegLift: 8 } },
  { id: 'martial_stance', name: '武术弓步格斗', category: '高张力动作', params: { yaw: 48, pitch: 8, zoom: 1.05, torsoTilt: 14, headTurn: -25, leftArmLift: 96, rightArmLift: 68, leftLegLift: 48, rightLegLift: 36 } },
  { id: 'midair_jump', name: '腾空跃起欢跃', category: '创意大片', params: { yaw: 18, pitch: -14, zoom: 0.94, torsoTilt: -10, headTurn: 6, leftArmLift: 145, rightArmLift: 140, leftLegLift: 55, rightLegLift: 35 } },
  { id: 'thinking_chin', name: '沉思托腮微侧', category: '人物特写', params: { yaw: -24, pitch: 6, zoom: 1.12, torsoTilt: 6, headTurn: 14, leftArmLift: 22, rightArmLift: 112, leftLegLift: 6, rightLegLift: 10 } },
  { id: 'cheer_stretch', name: '双臂张开欢呼', category: '社交氛围', params: { yaw: 0, pitch: -10, zoom: 0.96, torsoTilt: -8, headTurn: 0, leftArmLift: 155, rightArmLift: 155, leftLegLift: 8, rightLegLift: 8 } },
  { id: 'lean_inspect', name: '前倾俯身观察', category: '叙事场景', params: { yaw: 52, pitch: 16, zoom: 1.06, torsoTilt: 32, headTurn: -14, leftArmLift: 42, rightArmLift: 74, leftLegLift: 18, rightLegLift: 12 } },
  { id: 't_pose_ref', name: 'T-Pose 标准绑骨参考', category: 'ControlNet 基准', params: { yaw: 0, pitch: 0, zoom: 0.95, torsoTilt: 0, headTurn: 0, leftArmLift: 90, rightArmLift: 90, leftLegLift: 0, rightLegLift: 0 } },
]

function deg(angle: number): number {
  return (angle * Math.PI) / 180
}

function rotateY(v: Vec3, a: number): Vec3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c }
}

function rotateX(v: Vec3, a: number): Vec3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { x: v.x, y: v.y * c - v.z * s, z: v.y * s + v.z * c }
}

function buildSkeletonJoints3D(p: PoseRigParams): Record<string, Vec3> {
  const tilt = deg(p.torsoTilt)
  const hTurn = deg(p.headTurn)
  const pelvis: Vec3 = { x: 0, y: 0.05, z: 0 }
  const spineVec = rotateX({ x: 0, y: -0.48, z: 0 }, tilt)
  const chest: Vec3 = { x: pelvis.x + spineVec.x * 0.55, y: pelvis.y + spineVec.y * 0.55, z: pelvis.z + spineVec.z * 0.55 }
  const neck: Vec3 = { x: pelvis.x + spineVec.x, y: pelvis.y + spineVec.y, z: pelvis.z + spineVec.z }
  const headOffset = rotateY({ x: 0, y: -0.22, z: 0.02 }, hTurn)
  const head: Vec3 = { x: neck.x + headOffset.x, y: neck.y + headOffset.y, z: neck.z + headOffset.z }
  const lEyeOff = rotateY({ x: -0.05, y: -0.03, z: 0.08 }, hTurn)
  const rEyeOff = rotateY({ x: 0.05, y: -0.03, z: 0.08 }, hTurn)

  const armReach = (liftDeg: number, side: -1 | 1): { sh: Vec3; el: Vec3; wr: Vec3 } => {
    const sh: Vec3 = { x: neck.x + side * 0.21, y: neck.y + 0.04, z: neck.z }
    const a = deg(liftDeg)
    const upper = { x: sh.x + side * Math.sin(a) * 0.27, y: sh.y + Math.cos(a) * 0.27, z: sh.z + Math.sin(a * 0.5) * 0.08 }
    const bend = a + 0.35
    const wr = { x: upper.x + side * Math.sin(bend) * 0.24, y: upper.y + Math.cos(bend) * 0.24, z: upper.z + 0.14 }
    return { sh, el: upper, wr }
  }

  const legReach = (liftDeg: number, side: -1 | 1): { hip: Vec3; knee: Vec3; ankle: Vec3 } => {
    const hip: Vec3 = { x: pelvis.x + side * 0.11, y: pelvis.y + 0.06, z: pelvis.z }
    const a = deg(liftDeg)
    const knee = { x: hip.x + side * 0.03, y: hip.y + Math.cos(a) * 0.39, z: hip.z + Math.sin(a) * 0.39 }
    const shin = a - Math.max(0, a * 0.65)
    const ankle = { x: knee.x, y: knee.y + Math.cos(shin) * 0.39, z: knee.z - Math.abs(Math.sin(a)) * 0.12 }
    return { hip, knee, ankle }
  }

  const lArm = armReach(p.leftArmLift, -1)
  const rArm = armReach(p.rightArmLift, 1)
  const lLeg = legReach(p.leftLegLift, -1)
  const rLeg = legReach(p.rightLegLift, 1)

  return {
    pelvis,
    chest,
    neck,
    head,
    lEye: { x: head.x + lEyeOff.x, y: head.y + lEyeOff.y, z: head.z + lEyeOff.z },
    rEye: { x: head.x + rEyeOff.x, y: head.y + rEyeOff.y, z: head.z + rEyeOff.z },
    lShoulder: lArm.sh,
    lElbow: lArm.el,
    lWrist: lArm.wr,
    rShoulder: rArm.sh,
    rElbow: rArm.el,
    rWrist: rArm.wr,
    lHip: lLeg.hip,
    lKnee: lLeg.knee,
    lAnkle: lLeg.ankle,
    rHip: rLeg.hip,
    rKnee: rLeg.knee,
    rAnkle: rLeg.ankle,
  }
}

/** 根据相机偏航/俯仰/缩放计算 17 关节 2D 投影坐标。 */
export function solvePose2D(
  params: PoseRigParams,
  width: number,
  height: number,
): { joints: Record<string, ProjectedJoint>; bones: ReadonlyArray<readonly [string, string, string]> } {
  const joints3d = buildSkeletonJoints3D(params)
  const ry = deg(params.yaw)
  const rx = deg(params.pitch)
  const scale = Math.min(width, height) * 0.44 * Math.max(0.5, Math.min(1.6, params.zoom))
  const out: Record<string, ProjectedJoint> = {}

  for (const [id, raw] of Object.entries(joints3d)) {
    const cam = rotateX(rotateY(raw, ry), rx)
    const persp = 2.6 / (2.6 - cam.z * 0.45)
    out[id] = {
      id,
      x: width * 0.5 + cam.x * scale * persp,
      y: height * 0.47 + cam.y * scale * persp,
      depth: cam.z,
      color: '#ffffff',
    }
  }
  return { joints: out, bones: BONE_CONNECTIONS }
}

/** 将当前 17 关节姿势骨架渲染到 HTML5 Canvas（支持暗色 OpenPose 纯净背景导出）。 */
export function renderPoseToCanvas(
  canvas: HTMLCanvasElement,
  params: PoseRigParams,
  options: { darkBackground?: boolean; showGrid?: boolean } = {},
): string {
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  const w = canvas.width
  const h = canvas.height
  ctx.clearRect(0, 0, w, h)
  ctx.fillStyle = options.darkBackground === false ? '#f8fafc' : '#090d16'
  ctx.fillRect(0, 0, w, h)

  if (options.showGrid !== false) {
    ctx.strokeStyle = options.darkBackground === false ? 'rgba(15,23,42,0.08)' : 'rgba(148,163,184,0.12)'
    ctx.lineWidth = 1
    const floorY = h * 0.86
    ctx.beginPath()
    ctx.moveTo(w * 0.12, floorY)
    ctx.lineTo(w * 0.88, floorY)
    ctx.stroke()
  }

  const { joints, bones } = solvePose2D(params, w, h)
  ctx.lineCap = 'round'
  for (const [from, to, color] of bones) {
    const a = joints[from]
    const b = joints[to]
    if (!a || !b) continue
    ctx.strokeStyle = color
    ctx.lineWidth = 7
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }

  for (const [id, pt] of Object.entries(joints)) {
    const radius = id === 'head' ? 9 : 5.5
    ctx.fillStyle = id === 'head' ? '#fb7185' : '#ffffff'
    ctx.beginPath()
    ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#0f172a'
    ctx.lineWidth = 1.5
    ctx.stroke()
  }
  return canvas.toDataURL('image/png')
}

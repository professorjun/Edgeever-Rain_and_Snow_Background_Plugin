import type {
  FluidPalette,
  InkBlueprintStyle,
  ObjectEffectId,
  ObjectPresetKey,
  ObjectWidgetSize,
} from "./types";

export interface StudioObjectMeta {
  id: ObjectEffectId;
  name: string;
  zhName: string;
  techBadge: string;
  description: string;
}

const PRESET_SVGS: Record<ObjectPresetKey, string> = {
  prism: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
    <path fill="#111111" d="M128 16L224 72V184L128 240L32 184V72L128 16ZM128 52L64 89V167L128 204L192 167V89L128 52Z"/>
    <polygon fill="#111111" points="128,74 172,100 172,156 128,182 84,156 84,100"/>
  </svg>`,
  starburst: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
    <path fill="#111111" d="M128 12L152 88L228 64L176 128L228 192L152 168L128 244L104 168L28 192L80 128L28 64L104 88Z"/>
  </svg>`,
  rings: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
    <path fill="#111111" fill-rule="evenodd" d="M128 20A108 108 0 1 0 128 236A108 108 0 1 0 128 20ZM128 58A70 70 0 1 1 128 198A70 70 0 1 1 128 58Z"/>
    <circle cx="128" cy="128" r="34" fill="#111111"/>
  </svg>`,
};

export function getObjectPresetDataUrl(preset: ObjectPresetKey): string {
  const svg = PRESET_SVGS[preset] ?? PRESET_SVGS.prism;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const OBJECT_WIDGET_SIZE_PX: Record<ObjectWidgetSize, number> = {
  sm: 160,
  md: 220,
  lg: 300,
};

export const OBJECT_PRESET_LABELS: Record<ObjectPresetKey, string> = {
  prism: "多面晶体徽章",
  starburst: "八芒星耀",
  rings: "星环几何",
};

export const FLUID_PALETTE_LABELS: Record<FluidPalette, string> = {
  ink: "极简水墨（默认）",
  aurora: "极光青蓝",
  gold: "暗金丝绸",
  prism: "霓虹色散",
};

export const INK_STYLE_LABELS: Record<InkBlueprintStyle, string> = {
  ink: "手绘版画墨线",
  blueprint: "建筑蓝图消隐",
  topo: "测绘等高线",
};

export const OBJECT_EFFECTS: readonly StudioObjectMeta[] = [
  {
    id: "compute-particles",
    name: "Compute Particles",
    zhName: "GPU 粒子雕塑",
    techBadge: "WebGPU Compute + Bloom",
    description: "GPU 计算着色器驱动 14,000+ 粒子（WebGL2 自动降级），叠加 3D 旋度噪声流场、射线排斥与 HDR Bloom",
  },
  {
    id: "dispersion-glass",
    name: "Dispersion Glass",
    zhName: "色散水晶玻璃",
    techBadge: "PhysicalNode + CA + Bloom",
    description: "高动态 HDR 棚拍反射 + 真实透射色散水晶材质，配合 RenderPipeline 边缘光学色差与辉光",
  },
  {
    id: "liquid-chrome",
    name: "Liquid Chrome",
    zhName: "TSL 液态铬金",
    techBadge: "TSL MaterialX + Bloom",
    description: "基于 MaterialX 3D 分形噪点实时扰动液态金属曲面与法线，呈现镜面反射与掠射虹彩",
  },
  {
    id: "shape-ascii",
    name: "Shape-Match ASCII",
    zhName: "6D 形状匹配 ASCII",
    techBadge: "Alex Harri 6D TSL",
    description: "GPU 端 6 区域形状向量采样匹配算法 + 预烘焙字形图集，边缘贴合斜率如矢量画般锐利",
  },
  {
    id: "ink-blueprint",
    name: "Ink & Blueprint",
    zhName: "MRT 法线版画 / 蓝图",
    techBadge: "MRT Normal + Sobel",
    description: "通过 MRT 输出视图法线与深度，经 Sobel 算子提取极细抗锯齿轮廓，支持版画/蓝图/等高线三切",
  },
];

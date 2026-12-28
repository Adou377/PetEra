// 账号头像引用的唯一实现（纯函数、零依赖，渲染进程与 Electron 主进程共用）。
// 当前形态：压缩后的 data URL 存 User.image；未来若切到云端 URL，
// 只需在本模块扩展解析与校验，UI 与业务 handler 不漂移（单机/联网双模式护栏）。

export const AVATAR_SIZE = 256;
export const AVATAR_SOURCE_MAX_BYTES = 5 * 1024 * 1024; // 上传原图上限（5MB）
export const AVATAR_TARGET_MAX_BYTES = 100 * 1024; // 前端压缩目标上限（100KB）
export const AVATAR_STORED_MAX_BYTES = 150 * 1024; // 主进程落库上限（留 base64 与编码余量）

const DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

type AvatarMime = "png" | "jpeg" | "webp";

/** 解析可渲染的头像 src；合规 data URL 或 http(s) URL 直出，空值/非法值回退默认头像 */
export function resolveAvatarSrc(image: string | null | undefined): string | null {
  if (!image) return null;
  if (DATA_URL_RE.test(image) || /^https?:\/\/\S+$/i.test(image)) return image;
  return null;
}

/**
 * 校验落库头像 data URL：只允许 PNG / JPEG / WebP（拒绝 SVG 防脚本注入），
 * 同时核对解码后的图片魔数与字节体积，防伪造 base64 撑大 SQLite。
 */
export function validateAvatarDataUrl(
  dataUrl: string | null | undefined
): { ok: true; dataUrl: string | null } | { ok: false; error: string } {
  if (!dataUrl) return { ok: true, dataUrl: null };

  const match = DATA_URL_RE.exec(dataUrl);
  if (!match) return { ok: false, error: "头像格式仅支持 PNG / JPEG / WebP" };

  let bytes: Uint8Array;
  try {
    const binary = atob(match[2]);
    bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  } catch {
    return { ok: false, error: "头像数据损坏，请重新上传" };
  }

  if (bytes.length > AVATAR_STORED_MAX_BYTES) {
    return { ok: false, error: "头像过大，请重新上传" };
  }
  if (!hasImageSignature(bytes, match[1] as AvatarMime)) {
    return { ok: false, error: "头像文件内容与声明格式不符" };
  }
  return { ok: true, dataUrl };
}

function hasImageSignature(bytes: Uint8Array, mime: AvatarMime): boolean {
  if (mime === "png") {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mime === "jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return (
    bytes.length >= 12 &&
    ascii(bytes, 0, 4) === "RIFF" &&
    ascii(bytes, 8, 12) === "WEBP"
  );
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

// 云端 HTTP 服务构建时替换 electron：业务 handler 中仅桌面专属功能会调用 electron API，
// 这些信道已在 http-api.ts 中拦截；其余业务 handler 不依赖 electron。
module.exports = {};

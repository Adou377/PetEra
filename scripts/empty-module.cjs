// esbuild 空模块替身：主进程打包时替换 "server-only"（其真身在非 Next 环境会抛错）
module.exports = {};
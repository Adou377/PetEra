// 首帧防闪脚本：内联进 <head>，在首字节绘制前把主题设到 <html> 上。
//
// 设计约束（theme-implementation-spec.md §0）：
// - 只读 localStorage 里的快照，**不重复派生逻辑**（派生只在运行时做一次）；
// - 无存储时只按系统偏好加/去 .dark，不写任何 CSS 变量 —— 此时 globals.css 的
//   :root 终值就是默认的「珊瑚橙 + 浅色」，首帧即最终值，不闪；
// - 全程 try/catch：任何异常都静默退化为 CSS 默认值，绝不让首帧白屏。
//
// 快照里的 tokens 是「CSS 变量名 → HEX」的字典，与运行时注入共用同一份映射。
export const THEME_INIT_SCRIPT = `(function(){try{
var KEY="petera.theme";
var root=document.documentElement;
var snap=null;
try{var raw=window.localStorage.getItem(KEY);if(raw){snap=JSON.parse(raw);}}catch(e){snap=null;}
var mode=snap&&(snap.mode==="light"||snap.mode==="dark"||snap.mode==="system")?snap.mode:"system";
var prefersDark=false;
try{prefersDark=!!(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches);}catch(e){prefersDark=false;}
var resolved=mode==="system"?(prefersDark?"dark":"light"):mode;
if(resolved==="dark"){root.classList.add("dark");}else{root.classList.remove("dark");}
if(snap&&snap.tokens){
var set=snap.tokens[resolved];
if(set&&typeof set==="object"){
for(var key in set){
if(Object.prototype.hasOwnProperty.call(set,key)&&typeof set[key]==="string"){
root.style.setProperty(key,set[key]);
}
}
}
}
}catch(e){}})();`;

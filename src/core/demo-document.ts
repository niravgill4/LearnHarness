/**
 * The document that actually runs in the learner's sandboxed frame. The
 * builder tests exactly this document, so what passed is what is shown.
 */
import { SIM_KIT_PAGE } from "./sim-kit-page.generated.ts";

/** The number is the engine version the script was written for. */
const SIM_MARK = '<script data-cognera-sim="1">';

/** Host bridge. It runs before the demo, so errors in the demo's first line are seen. */
export const DEMO_BRIDGE_SCRIPT = `<script>(function(){
var send=function(m){try{parent.postMessage(m,"*")}catch(e){}};
["localStorage","sessionStorage"].forEach(function(name){try{window[name].length}catch(e){
var d=new Map();var s={getItem:function(k){return d.has(String(k))?d.get(String(k)):null},setItem:function(k,v){d.set(String(k),String(v))},removeItem:function(k){d.delete(String(k))},clear:function(){d.clear()},key:function(i){return Array.from(d.keys())[i]||null},get length(){return d.size}};
try{Object.defineProperty(window,name,{value:s,configurable:true})}catch(x){}}});
var sent=0,extra=0,same=0;
var post=function(){
var b=document.body;if(!b)return;
var h=Math.max(b.scrollHeight,b.getBoundingClientRect().height);
var cs=getComputedStyle(b);
h=Math.ceil(h+(parseFloat(cs.marginTop)||0)+(parseFloat(cs.marginBottom)||0));
var over=h-innerHeight;
if(sent&&over>0&&Math.abs(innerHeight-sent)<=1&&Math.abs(over-extra)<=1){if(++same>1)return}else if(over!==0)same=0;
extra=over;if(h===sent)return;sent=h;send({type:"demo-resize",height:h})
};
if(typeof ResizeObserver!=="undefined"){var o=new ResizeObserver(post);o.observe(document.documentElement);document.addEventListener("DOMContentLoaded",function(){if(document.body)o.observe(document.body);post()})}
window.addEventListener("resize",post);
// The app may start listening after the first report: it asks again.
window.addEventListener("message",function(e){if(e.source===parent&&e.data&&e.data.type==="demo-measure"){sent=0;post()}});
window.addEventListener("load",post);
window.addEventListener("error",function(e){if(/ResizeObserver loop/.test(e.message||""))return;if(e.message)send({type:"demo-error",message:e.message})});
window.addEventListener("unhandledrejection",function(e){send({type:"demo-error",message:String(e.reason&&e.reason.message||e.reason)})});
var own=false;
var report=function(observation){own=true;send({type:"demo-observation",observation:observation})};
window.cognera=Object.freeze({reportObservation:report});
if(document.documentElement.hasAttribute("data-sim"))return;
var capture=function(){
if(own){own=false;return}
var parameters=Object.create(null);
Array.prototype.slice.call(document.querySelectorAll("input,select,textarea"),0,24).forEach(function(e,i){
if(e.disabled||/^(password|hidden|file|submit|button|reset)$/i.test(e.type||""))return;
var label=e.getAttribute("aria-label")||(e.labels&&e.labels[0]&&e.labels[0].textContent)||e.name||e.id||("Control "+(i+1));
label=label.trim().slice(0,100);if(!label||label==="__proto__"||label==="constructor"||label==="prototype")return;
parameters[label]=/^(checkbox|radio)$/i.test(e.type)?e.checked:String(e.value).slice(0,240)
});
var results=Array.prototype.slice.call(document.querySelectorAll("output,[data-cognera-result]"),0,8).map(function(e){return (e.textContent||"").trim()}).join("; ").slice(0,1200);
if(Object.keys(parameters).length||results)send({type:"demo-observation",observation:{parameters:parameters,result:results}})
};
var scheduled;var schedule=function(){clearTimeout(scheduled);scheduled=setTimeout(capture,150)};
document.addEventListener("input",schedule);document.addEventListener("change",schedule);document.addEventListener("click",schedule);
window.addEventListener("load",function(){setTimeout(capture,200);setTimeout(post,50);setTimeout(post,400)});
})();</script>`;

/** Simulations need nothing from the network, so their document may not use it. */
const SIM_POLICY = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">`;
/** Pages often hide a later step with the hidden attribute and then show it by accident, because their own display rule wins. */
const HIDDEN_STAYS_HIDDEN = `<style>[hidden]:not([hidden="until-found"]){display:none!important}</style>`;
const DOCTYPE = /^\s*<!doctype[^>]*>/i;

export function isSimDocument(html: string): boolean {
	return html.includes(SIM_MARK);
}

/** Store only the author's script; the engine is added when it is shown. */
export function simDocument(title: string, code: string): string {
	const safe = title.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safe}</title></head><body>${SIM_MARK}\n${code.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--")}\n</script></body></html>`;
}

export function simCode(html: string): string {
	const from = html.indexOf(SIM_MARK);
	return from < 0 ? "" : html.slice(from + SIM_MARK.length, html.lastIndexOf("</script>")).trim();
}

/** The frame document. Everything the host adds goes first, right after the doctype. */
export function buildDemoSrcDoc(html: string, options: { dark?: boolean } = {}): string {
	const body = html.replace(DOCTYPE, "");
	if (!isSimDocument(html)) return `<!doctype html>${DEMO_BRIDGE_SCRIPT}${HIDDEN_STAYS_HIDDEN}${body}`;
	return `<!doctype html><html data-sim data-theme="${options.dark ? "dark" : "light"}">${SIM_POLICY}${DEMO_BRIDGE_SCRIPT}<script>${SIM_KIT_PAGE}</script>${body}`;
}

/** A file that opens anywhere: simulations carry their engine with them. */
export function downloadableDemo(html: string): string {
	return isSimDocument(html) ? `<!doctype html><script>${SIM_KIT_PAGE}</script>${html.replace(DOCTYPE, "")}` : html;
}

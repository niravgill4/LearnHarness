/**
 * Finds the demo in whatever a model sent back. Models wrap code in fences,
 * escape it twice, add script tags, or answer in prose with the code inside.
 */
export type Draft = { kind: "sim"; code: string } | { kind: "html"; html: string };

/** Some models send code as an already-escaped string: one long line of \\n. */
function unescape(text: string): string {
	if (text.includes("\n") || !/\\n/.test(text)) return text;
	const inner = text.trim().replace(/^"([\s\S]*)"$/, "$1");
	return inner.replace(/\\(n|t|r|"|'|`|\\)/g, (_, c: string) => ({ n: "\n", t: "\t", r: "" })[c] ?? c);
}

/** Fenced blocks, including a last one that was cut off before its closing fence. */
function fences(text: string): string[] {
	return [...text.matchAll(/```[^\n`]*\n([\s\S]*?)(?:\n\s*```|$)/g)].map((m) => m[1]!.trim()).filter(Boolean);
}

/** End of the parenthesis that opens at `open`, ignoring strings, comments and templates. */
function closing(code: string, open: number): number {
	let depth = 0;
	for (let i = open; i < code.length; i++) {
		const c = code[i]!;
		if (c === '"' || c === "'" || c === "`") { for (i++; i < code.length && code[i] !== c; i++) if (code[i] === "\\") i++; }
		else if (c === "/" && code[i + 1] === "/") { while (i < code.length && code[i] !== "\n") i++; }
		else if (c === "/" && code[i + 1] === "*") { i = code.indexOf("*/", i + 2) + 1; if (i <= 0) return -1; }
		else if (c === "(" || c === "[" || c === "{") depth++;
		else if (c === ")" || c === "]" || c === "}") { depth--; if (depth === 0) return i; }
	}
	return -1;
}

const CALL = /(?:^|[^\w.$])(sim\s*\(\s*\{)/;

/** Reduce a script to what the engine runs. */
export function cleanSimCode(input: string): string {
	let code = unescape(input).trim();
	const blocks = fences(code);
	code = blocks.filter((b) => CALL.test(b)).at(-1) ?? (blocks.length === 1 ? blocks[0]! : code);
	const scripts = [...code.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]!);
	const script = scripts.find((s) => CALL.test(s));
	if (script) code = script.trim();
	code = code.replace(/^\s*import\s.*$/gm, "").replace(/^\s*export\s+default\s+/m, "").trim();
	if (!CALL.test(code)) {
		const named = /(?:const|let|var)\s+(\w+)\s*=\s*\{[\s\S]*\b(?:draw|render)\b/.exec(code);
		if (/^\(?\{[\s\S]*\}\)?;?$/.test(code)) code = `sim(${code.replace(/;$/, "")});`;
		else if (named) code += `\nsim(${named[1]});`;
	}
	// Prose after the call would be a syntax error.
	const call = CALL.exec(code);
	if (call) {
		const open = code.indexOf("(", call.index); const end = closing(code, open);
		if (end > 0) {
			const rest = code.slice(end + 1).replace(/^\s*;/, "").trim();
			const looksLikeCode = !rest || /^(?:\/\/|\/\*|function\b|const\b|let\b|var\b)/.test(rest);
			if (!looksLikeCode) code = `${code.slice(0, end + 1)};`;
			const before = code.slice(0, call.index).trim();
			if (before && !/[;{}=]/.test(before)) code = code.slice(call.index).trim();
		}
	}
	return code;
}

export function cleanHtml(input: string): string {
	const text = unescape(input).trim();
	const html = fences(text).filter((b) => /<(?:!doctype|html|body|canvas|svg|div|script)/i.test(b)).at(-1) ?? text;
	const from = html.search(/<!doctype|<html/i); const to = html.toLowerCase().lastIndexOf("</html>");
	return (from > 0 ? html.slice(from, to > from ? to + 7 : undefined) : html).trim();
}

/** The demo inside a plain reply, or null when the reply is only words. */
export function draftFromText(text: string, allowHtml = true): Draft | null {
	const reply = text.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "");
	if (CALL.test(unescape(reply))) return { kind: "sim", code: cleanSimCode(reply) };
	const block = fences(reply).find((b) => /\bdraw\s*[(:]/.test(b) && !/<\w/.test(b));
	if (block) return { kind: "sim", code: cleanSimCode(block) };
	if (allowHtml && /<(?:!doctype html|html|canvas|svg)[\s>]/i.test(reply)) return { kind: "html", html: cleanHtml(reply) };
	return null;
}

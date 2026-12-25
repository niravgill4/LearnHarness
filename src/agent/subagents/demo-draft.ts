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

/** Some models call the tool's name inside the script: write_sim({...}) for sim({...}). */
const renamed = (code: string) => CALL.test(code) ? code : code.replace(/(^|[^\w.$])write_sim(?=\s*\(\s*\{)/g, "$1sim");

/** Reduce a script to what the engine runs. */
export function cleanSimCode(input: string): string {
	let code = renamed(unescape(input).trim());
	const blocks = fences(code);
	code = blocks.filter((b) => CALL.test(b)).at(-1) ?? (blocks.length === 1 ? blocks[0]! : code);
	const scripts = [...code.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]!);
	const script = scripts.find((s) => CALL.test(s));
	if (script) code = script.trim();
	// A line that starts with a comma right after a line that ends with one is a syntax error.
	code = code.replace(/,([ \t]*\r?\n\s*),[ \t]*/g, ",$1");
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

const quoted = (name: string) => name.replace(/\$/g, "\\$");

/** `const name = <expression>` anywhere in the script, including `const { name } = c.p`. */
function declarations(code: string, name: string): string[] {
	const n = quoted(name);
	const found = [...code.matchAll(new RegExp(`(?:\\b(?:const|let|var)|,)\\s*${n}\\s*=(?!=)\\s*([^;\\n]+?)\\s*(?:;|$)`, "gm"))].map((m) => m[1]!.replace(/\s*\/\/.*$/, "").replace(/[,;]$/, ""));
	for (const m of code.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*c\.(?:p|params|controls)\b/g)) {
		for (const part of m[1]!.split(",")) {
			const [key, alias] = part.split(":").map((x) => x.trim());
			if ((alias ?? key) === name) found.push(`c.p.${key}`);
		}
	}
	return found;
}

/**
 * A constant made inside one function doesn't exist in the others, and small
 * models repeat that mistake for as long as they are asked to fix it. When the
 * constant only depends on the controls, it means the same everywhere, so it is
 * shared. Returns null when nothing can be shared without guessing.
 */
export function shareConstants(code: string, problems: string[]): string | null {
	const wanted = new Set(problems.flatMap((p) => [...p.matchAll(/'([A-Za-z_$][\w$]*)' is not defined/g)].map((m) => m[1]!)));
	const values = new Map<string, string>();
	const resolve = (name: string, seen: Set<string>): boolean => {
		if (values.has(name)) return true;
		if (seen.has(name) || name === "c" || name === "sim") return false;
		seen.add(name);
		const n = quoted(name);
		// A state value changes while the run goes on; sharing its starting value would be wrong physics.
		if (new RegExp(`\\b(?:s|state)\\.${n}(?![\\w$])|return\\s*\\{(?:[^{}]*,)?\\s*${n}\\s*[:,}]`).test(code)) return false;
		const found = new Set(declarations(code, name));
		if (found.size !== 1) return false;
		if (new RegExp(`(?<![\\w$.])${n}\\s*(?:[-+*/]=|\\+\\+|--)`).test(code)) return false;
		const expression = [...found][0]!;
		const rest = expression.replace(/\bc\.(?:p|params|controls)\.[\w$]+/g, "0").replace(/\bMath\.(?!random)\w+/g, "0").replace(/(?<![\w$.])(?:\d+\.?\d*(?:e[-+]?\d+)?|\.\d+)/gi, "0");
		if (!/^[\w$\s+\-*/%().,]+$/.test(rest) || rest.split("(").length !== rest.split(")").length) return false;
		for (const other of rest.match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) ?? []) if (!resolve(other, seen)) return false;
		values.set(name, expression);
		return true;
	};
	for (const name of wanted) resolve(name, new Set());
	const open = "sim.shared({ ";
	const earlier = code.startsWith(open);
	const added = [...values].filter(([name]) => !(earlier && code.split("\n")[0]!.includes(`${name}: (c) => (`))).map(([name, expression]) => `${name}: (c) => (${expression})`).join(", ");
	if (!added) return null;
	// On the first line, so that the line numbers in later messages stay right.
	return earlier ? `${open}${added}, ${code.slice(open.length)}` : `${open}${added} }); ${code}`;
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
	if (CALL.test(renamed(unescape(reply)))) return { kind: "sim", code: cleanSimCode(reply) };
	const block = fences(reply).find((b) => /\bdraw\s*[(:]/.test(b) && !/<\w/.test(b));
	if (block) return { kind: "sim", code: cleanSimCode(block) };
	if (allowHtml && /<(?:!doctype html|html|canvas|svg)[\s>]/i.test(reply)) return { kind: "html", html: cleanHtml(reply) };
	return null;
}

import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";

const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });

/** The readable part of a web page. Call it through readPage (lib/isolated-parse.ts):
 * a few megabytes of tags can take gigabytes and most of a minute. */
export function pageMarkdown(html: string): { title: string; content: string } | null {
	const { document } = parseHTML(html);
	const article = new Readability(document as unknown as Document).parse();
	if (!article?.content) return null;
	return { title: article.title ?? "", content: turndown.turndown(article.content) };
}

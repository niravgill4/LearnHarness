/** Draws a landscape as live ASCII art: every cell of a character grid picks
 * the character whose ink best matches the picture behind it, printed in the
 * picture's own color. One WebGL draw call a frame, and none at all while the
 * surface is paused, hidden or off screen. The picture is decorative; without
 * WebGL the caller's still image stays in place. */

/** Lightest to heaviest. Index 0 is an empty cell. */
export const ASCII_RAMP = [" ", "·", ":", "-", "~", "+", "=", "*", "x", "o", "%", "#", "8", "@"] as const;

export interface AsciiScene { id: string; still: string; clip: string; tint: string; inset: number }
/** Bottom, right, top, left, in CSS pixels. */
export type AsciiEdge = readonly [number, number, number, number];
export interface AsciiOptions {
	/** Character cell height in CSS pixels. */
	cell: number;
	/** How far the art thins out into the page, given the surface's width. */
	edge: (width: number) => AsciiEdge;
	/** Vertical focus of the picture when it is cropped, 0 (top) to 1. */
	focus: number;
}

const CELL_RATIO = 0.64;
const FRAME_MS = 1000 / 24;

const VERTEX = "attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x*.5+.5,.5-a.y*.5);gl_Position=vec4(a,0.,1.);}";
const FRAGMENT = `precision highp float;
uniform sampler2D A,B,G;uniform vec2 R,C,F;uniform float S,N,T,D,Q,IA,IB,V,I,Y;uniform vec3 GA,GB,P;uniform vec4 E;varying vec2 v;
vec2 fit(vec2 p,float i){float r=(R.x/R.y)/(1.7778*(1.-2.*i));vec2 s=r>1.?vec2(1.,1./r):vec2(r,1.);vec2 u=(p-vec2(.5,Y))*s+vec2(.5,clamp(Y,s.y*.5,1.-s.y*.5));return vec2(i+u.x*(1.-2.*i),u.y);}
float lum(vec3 c){return dot(c,vec3(.3,.55,.15));}
vec3 grade(vec3 c,vec3 g){vec3 k=pow(c,vec3(D>.5?1.05:.82));vec3 lift=D>.5?g*.16:g*mix(.92,.42,lum(c));vec3 o=lift+k*(1.-lift);return clamp(mix(vec3(lum(o)),o,D>.5?1.2:1.6),0.,1.);}
vec3 pic(vec2 p){vec3 a=grade(texture2D(A,fit(p,IA)).rgb,GA);if(Q>=1.)return a;vec3 b=grade(texture2D(B,fit(p,IB)).rgb,GB);return mix(b,a,step(length((p-F)*vec2(R.x/R.y,1.)),Q*2.6));}
float edge(vec2 p){vec2 q=p*R/S,z=R/S;float e=1.;if(E.x>0.)e*=smoothstep(0.,E.x,z.y-q.y);if(E.y>0.)e*=smoothstep(0.,E.y,z.x-q.x);if(E.z>0.)e*=smoothstep(0.,E.z,q.y);if(E.w>0.)e*=smoothstep(E.w*.56,E.w,q.x);return e;}
float hash(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
void main(){
 vec2 px=v*R,id=floor(px/C),at=(id+.5)*C/R;vec3 c=pic(at);float l=lum(c),h=hash(id);
 vec2 dx=vec2(C.x/R.x,0.),dy=vec2(0.,C.y/R.y);float local=(lum(pic(at+dx*1.5))+lum(pic(at-dx*1.5))+lum(pic(at+dy*1.5))+lum(pic(at-dy*1.5)))*.25;
 float sat=max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b));
 float near=V*exp(-dot((v-F)*R/S,(v-F)*R/S)/15000.);
 float d=D>.5?l*1.12+(l-local)*1.6:1.06-l*.98+sat*.3+(local-l)*1.8;
 d=clamp(d+sin(T*1.15+id.x*.21-id.y*.33+h*2.2)*.035+near*.22,.09,.985);
 float e=edge(at)*I*1.06;float on=step(h*.82+.03,e);
 float k=floor(clamp(d*mix(.45,1.,smoothstep(.1,.8,e)),0.,.999)*N);
 vec2 f=fract(px/C);float a=texture2D(G,vec2((k+f.x)/N,f.y)).a*on;
 vec3 ink=D>.5?clamp(c*1.18+.06,0.,1.):pow(c,vec3(1.6))*.62;
 vec3 wash=mix(P,c,D>.5?.3:.5);float w=smoothstep(.18,.95,e)*(1.-near*.25);
 gl_FragColor=vec4(mix(wash*w,ink,a),max(w,a));}`;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** The page color behind the art, so custom themes keep a matching wash. */
function pageColor(element: Element): number[] {
	const match = getComputedStyle(element).getPropertyValue("--background").trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
	if (!match) return [1, 1, 1];
	const hex = match[1]!;
	return rgb(`#${hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex}`);
}

type Picture = { scene: AsciiScene; source: HTMLVideoElement | HTMLImageElement; ready: boolean };

/** Stop a clip and its download. */
function release(picture: Picture | null) {
	if (!(picture?.source instanceof HTMLVideoElement)) return;
	picture.source.pause();
	picture.source.removeAttribute("src");
	picture.source.load();
}

export class AsciiLandscapeRenderer {
	private readonly gl: WebGLRenderingContext;
	private readonly uniform = new Map<string, WebGLUniformLocation | null>();
	private readonly program: WebGLProgram;
	private readonly textures: WebGLTexture[];
	private readonly resize: ResizeObserver;
	private readonly theme: MutationObserver;
	private current: Picture | null = null;
	/** The last scene that loaded: what is on screen while `current` loads. */
	private shown: Picture | null = null;
	private previous: Picture | null = null;
	private frame = 0;
	private last = 0;
	private time = 0;
	private wipe = 1;
	private intro = 0;
	private scale = 1;
	private cell: [number, number] = [1, 1];
	private pointer: [number, number] = [0.5, 0.5];
	private target: [number, number] = [0.5, 0.5];
	private glow = 0;
	private glowTarget = 0;
	private running = false;
	private visible = true;
	private dead = false;
	private dark = false;
	private page = [1, 1, 1];

	/** null when the browser has no WebGL; the still image then stays. */
	static create(canvas: HTMLCanvasElement, options: AsciiOptions, onReady: () => void): AsciiLandscapeRenderer | null {
		const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "low-power" });
		if (!gl) return null;
		try { return new AsciiLandscapeRenderer(canvas, gl, options, onReady); } catch { return null; }
	}

	private constructor(private readonly canvas: HTMLCanvasElement, gl: WebGLRenderingContext, private readonly options: AsciiOptions, private readonly onReady: () => void) {
		this.gl = gl;
		const program = gl.createProgram();
		for (const [type, code] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
			const shader = gl.createShader(type);
			if (!shader) throw new Error("ASCII landscape: no shader");
			gl.shaderSource(shader, code);
			gl.compileShader(shader);
			if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "ASCII landscape: shader");
			gl.attachShader(program, shader);
		}
		gl.bindAttribLocation(program, 0, "a");
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("ASCII landscape: link");
		gl.useProgram(program);
		this.program = program;
		gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
		this.textures = [0, 1, 2].map((unit) => {
			const texture = gl.createTexture();
			gl.activeTexture(gl.TEXTURE0 + unit);
			gl.bindTexture(gl.TEXTURE_2D, texture);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
			return texture;
		});
		this.readTheme();
		this.fit();
		this.resize = new ResizeObserver(() => { this.fit(); this.draw(); });
		this.resize.observe(canvas);
		this.theme = new MutationObserver(() => { this.readTheme(); this.draw(); });
		this.theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
	}

	/** Show a scene. With one already up, the new one opens out from the pointer. */
	show(scene: AsciiScene, moving: boolean, animate: boolean) {
		if (this.current && this.current.scene.id === scene.id && (this.current.source instanceof HTMLVideoElement) === moving) return;
		const before = this.shown;
		// A scene replaced before it loaded would otherwise keep downloading.
		if (this.current !== before) release(this.current);
		const source = moving ? document.createElement("video") : new Image();
		const picture: Picture = { scene, source, ready: false };
		this.current = picture;
		const ready = () => {
			if (this.dead || this.current !== picture) return;
			picture.ready = true;
			this.shown = picture;
			const changed = before && before.scene.id !== scene.id;
			const leaving = changed && animate ? before : null;
			// Only the scene still wiping away is needed; the rest can go.
			for (const old of new Set([before, this.previous])) if (old !== leaving) release(old);
			this.previous = leaving;
			this.wipe = this.previous ? 0 : 1;
			if (!animate) this.intro = 1;
			if (this.previous) this.pointer = this.target;
			if (before?.source instanceof HTMLVideoElement) before.source.pause();
			this.onReady();
			this.sync();
			this.draw();
			this.wake();
		};
		if (source instanceof HTMLVideoElement) {
			Object.assign(source, { muted: true, loop: true, playsInline: true, preload: "auto", disableRemotePlayback: true });
			source.addEventListener("loadeddata", ready, { once: true });
			// A clip that cannot play leaves the still, drawn the same way.
			source.addEventListener("error", () => { if (this.current === picture) { this.current = before; this.show(scene, false, animate); } }, { once: true });
			source.src = scene.clip;
		} else {
			source.addEventListener("load", ready, { once: true });
			source.src = scene.still;
		}
	}

	setRunning(running: boolean, visible: boolean) {
		this.running = running;
		this.visible = visible;
		this.sync();
		this.wake();
	}

	/** Pointer position over the art (0 to 1), or null when it leaves. */
	point(position: [number, number] | null) {
		if (position) this.target = position;
		this.glowTarget = position ? 1 : 0;
		this.wake();
	}

	dispose() {
		this.dead = true;
		cancelAnimationFrame(this.frame);
		this.resize.disconnect();
		this.theme.disconnect();
		for (const picture of new Set([this.current, this.shown, this.previous])) release(picture);
		for (const texture of this.textures) this.gl.deleteTexture(texture);
		this.gl.deleteProgram(this.program);
	}

	private sync() {
		const source = this.current?.source;
		if (!(source instanceof HTMLVideoElement) || !this.current?.ready) return;
		if (this.running && this.visible) void source.play().catch(() => { /* The first frame stays up. */ });
		else source.pause();
	}

	private readTheme() {
		this.dark = document.documentElement.classList.contains("dark");
		this.page = pageColor(document.documentElement);
	}

	private fit() {
		const { canvas, gl } = this;
		const scale = Math.min(window.devicePixelRatio || 1, 2);
		const width = Math.max(1, Math.round(canvas.clientWidth * scale)), height = Math.max(1, Math.round(canvas.clientHeight * scale));
		if (canvas.width !== width) canvas.width = width;
		if (canvas.height !== height) canvas.height = height;
		const cell: [number, number] = [Math.max(3, Math.round(this.options.cell * CELL_RATIO * scale)), Math.max(5, Math.round(this.options.cell * scale))];
		if (scale === this.scale && cell[0] === this.cell[0] && cell[1] === this.cell[1]) return;
		// The character sheet: one row, one cell a character, at device size.
		const sheet = document.createElement("canvas");
		sheet.width = cell[0] * ASCII_RAMP.length;
		sheet.height = cell[1];
		const pen = sheet.getContext("2d");
		if (!pen) return; // Nothing is stored yet, so the next fit tries again.
		this.scale = scale;
		this.cell = cell;
		pen.font = `700 ${Math.round(cell[1] * 1.12)}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
		pen.textAlign = "center";
		pen.textBaseline = "middle";
		pen.fillStyle = "#fff";
		ASCII_RAMP.forEach((character, i) => {
			pen.save();
			pen.beginPath();
			pen.rect(i * cell[0], 0, cell[0], cell[1]);
			pen.clip();
			pen.fillText(character, (i + 0.5) * cell[0], cell[1] * 0.52);
			pen.restore();
		});
		gl.activeTexture(gl.TEXTURE2);
		gl.bindTexture(gl.TEXTURE_2D, this.textures[2]!);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
	}

	private wake() {
		if (!this.frame && !this.dead) this.frame = requestAnimationFrame((now) => this.tick(now));
	}

	private tick(now: number) {
		this.frame = 0;
		if (this.dead || !this.visible || !this.current?.ready) { this.last = 0; return; }
		const elapsed = this.last ? now - this.last : FRAME_MS;
		if (elapsed < FRAME_MS - 4) return this.wake();
		const step = Math.min(80, elapsed);
		this.last = now;
		if (this.running) this.time += step / 1000;
		this.wipe = Math.min(1, this.wipe + step / 1100);
		this.intro = Math.min(1, this.intro + step / 900);
		this.pointer = [this.pointer[0] + (this.target[0] - this.pointer[0]) * 0.22, this.pointer[1] + (this.target[1] - this.pointer[1]) * 0.22];
		this.glow += (this.glowTarget - this.glow) * 0.14;
		if (this.wipe === 1) { release(this.previous); this.previous = null; }
		this.draw();
		if (this.running || this.wipe < 1 || this.intro < 1 || this.glowTarget || this.glow > 0.01) this.wake();
		else this.last = 0;
	}

	private at(name: string) {
		if (!this.uniform.has(name)) this.uniform.set(name, this.gl.getUniformLocation(this.program, name));
		return this.uniform.get(name)!;
	}

	private draw() {
		const { gl, canvas, current } = this;
		if (this.dead || !current?.ready) return;
		const other = this.previous ?? current;
		const upload = (unit: number, picture: Picture) => {
			gl.activeTexture(gl.TEXTURE0 + unit);
			gl.bindTexture(gl.TEXTURE_2D, this.textures[unit]!);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, picture.source);
		};
		upload(0, current);
		if (this.previous) upload(1, this.previous);
		gl.viewport(0, 0, canvas.width, canvas.height);
		gl.uniform1i(this.at("A"), 0);
		gl.uniform1i(this.at("B"), this.previous ? 1 : 0);
		gl.uniform1i(this.at("G"), 2);
		gl.uniform2f(this.at("R"), canvas.width, canvas.height);
		gl.uniform2f(this.at("C"), this.cell[0], this.cell[1]);
		gl.uniform2f(this.at("F"), this.pointer[0], this.pointer[1]);
		gl.uniform1f(this.at("S"), this.scale);
		gl.uniform1f(this.at("N"), ASCII_RAMP.length);
		gl.uniform1f(this.at("T"), this.time);
		gl.uniform1f(this.at("D"), this.dark ? 1 : 0);
		gl.uniform1f(this.at("Q"), this.wipe < 1 ? 1 - Math.pow(1 - this.wipe, 2.4) : 1);
		gl.uniform1f(this.at("I"), 1 - Math.pow(1 - this.intro, 3));
		gl.uniform1f(this.at("V"), this.glow);
		gl.uniform1f(this.at("Y"), this.options.focus);
		gl.uniform1f(this.at("IA"), current.scene.inset);
		gl.uniform1f(this.at("IB"), other.scene.inset);
		gl.uniform3fv(this.at("GA"), rgb(current.scene.tint));
		gl.uniform3fv(this.at("GB"), rgb(other.scene.tint));
		gl.uniform3fv(this.at("P"), this.page);
		gl.uniform4fv(this.at("E"), [...this.options.edge(canvas.clientWidth)]);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	}
}

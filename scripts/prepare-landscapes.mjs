import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

// Rebuild only from the user's supplied exports; pass their attachment paths in order.
// Also writes the small copies used by thumbnails, the sidebar and dialogs, and
// the tiny stills for the scene picker on the sign-in page.
const names = [
	'rainforest-falls-mist',
	'lighthouse-storm',
	'cherry-blossom-river',
	'camel-caravan-dusk',
	'autumn-pagoda-maples',
	'balloon-valley-sunrise',
	'elephants-at-waterhole',
	'floating-islands',
	'sea-cliff-puffins'
];
const barred = new Set(['lighthouse-storm', 'cherry-blossom-river', 'floating-islands']);
const inputs = process.argv.slice(2);
if (inputs.length !== names.length) throw new Error('Pass the nine original export paths in the documented order.');
const out = resolve('public/landscapes');
mkdirSync(`${out}/small`, { recursive: true });
mkdirSync(`${out}/thumb`, { recursive: true });
names.forEach((name, i) => {
 const filter = 'crop=1616:908:152:86,scale=1440:-2:flags=lanczos,setsar=1';
 execFileSync('ffmpeg', ['-y','-hide_banner','-loglevel','error','-i',inputs[i],'-an','-vf',filter,'-r','24','-c:v','libx264','-preset','slow','-crf','24','-pix_fmt','yuv420p','-movflags','+faststart',`${out}/${name}.mp4`], {stdio:'inherit'});
 execFileSync('ffmpeg', ['-y','-hide_banner','-loglevel','error','-ss','1','-i',inputs[i],'-vf',filter,'-frames:v','1','-c:v','libwebp','-quality','88',`${out}/${name}.webp`], {stdio:'inherit'});
 const small = `${barred.has(name) ? 'crop=iw*0.89:ih*0.89,' : ''}scale=560:-2:flags=area,setsar=1`;
 execFileSync('ffmpeg', ['-y','-hide_banner','-loglevel','error','-i',`${out}/${name}.mp4`,'-an','-vf',small,'-r','24','-c:v','libx264','-preset','slow','-crf','25','-pix_fmt','yuv420p','-movflags','+faststart',`${out}/small/${name}.mp4`], {stdio:'inherit'});
 execFileSync('ffmpeg', ['-y','-hide_banner','-loglevel','error','-ss','1','-i',`${out}/${name}.mp4`,'-vf',small,'-frames:v','1','-c:v','libwebp','-quality','82',`${out}/small/${name}.webp`], {stdio:'inherit'});
 execFileSync('ffmpeg', ['-y','-hide_banner','-loglevel','error','-i',`${out}/small/${name}.webp`,'-vf','scale=96:96:force_original_aspect_ratio=increase,crop=96:96','-c:v','libwebp','-quality','70',`${out}/thumb/${name}.webp`], {stdio:'inherit'});
});

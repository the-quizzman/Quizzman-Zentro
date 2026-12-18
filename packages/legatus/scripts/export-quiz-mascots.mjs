// Export small, static portraits using Quiz's own artwork and renderer.
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [quizKit = '/opt/qm-quiz-engine/app/public/js/live-kit', output] = process.argv.slice(2);
if (!output) throw new Error('Pass the Quiz live-kit directory and the output directory');
const { MASCOTS, mascotHtml } = await import(pathToFileURL(resolve(quizKit, 'mascot-system.js')).href);
const { LEGACY_MASCOT_ALIASES } = await import(pathToFileURL(resolve(quizKit, 'mascot-catalog.js')).href);
await mkdir(output, { recursive: true });
for (const { id } of MASCOTS) {
  const svg = mascotHtml(id, { mode: 'face', themeId: 'default', expression: 'happy' }).match(/<svg\b[^]*?<\/svg>/)?.[0];
  if (!svg) throw new Error('Missing Quiz artwork for ' + id);
  const portrait = svg.replace(/^<svg(?![^>]*\bxmlns=)/, '<svg xmlns="http://www.w3.org/2000/svg"');
  await writeFile(join(output, id + '.svg'), portrait.replace(/[ \t]+$/gm, '') + '\n');
}
const registry = Object.fromEntries(MASCOTS.map(({ id, accent }) => [id, accent]));
await writeFile(new URL('../src/runtime/components/quiz-mascot-catalog.js', import.meta.url),
  '// Generated from Quiz mascot-catalog.js by export-quiz-mascots.mjs.\n' +
  'export const ACCENTS = Object.freeze(' + JSON.stringify(registry, null, 2) + ');\n' +
  'export const ALIASES = Object.freeze(' + JSON.stringify(LEGACY_MASCOT_ALIASES, null, 2) + ');\n');

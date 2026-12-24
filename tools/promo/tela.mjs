// Generates promo shots with tela (https://github.com/sfumato-ai/tela): image-to-video (MiniMax-H3 FL2VA, first frame =
// a piece of the game's own painted art) and a chained 2x RelayVSR upscale. Read tools/promo/README.md first.
//
//   node tools/promo/tela.mjs [--format 9x16,4x5] [--only eclipse,heroes] [--vram 12gb] [--no-upscale]
//
// Weights come from $TELA_MODELS (default ~/.tela/models): minimax-h3-fl2va-nvfp4 (or -int4), the LightX2V 8-step
// FL2VA LoRA, Qwen3-VL-2B-Instruct + its Plato Key, the video VAE, RelayVSR x2. Outputs go to <PROMO_OUT>/tela/<format>/.
import fs from 'node:fs';
import path from 'node:path';
import { OUT_ROOT, REPO, args, mkdirp, run } from './lib.mjs';

const A = args({ format: '9x16', vram: '12gb', shots: path.join(REPO, 'tools/promo/tela-shots.json') });
const SIZES = { '9x16': [576, 1024], '4x5': [640, 800], '1x1': [768, 768] };
const MODELS = process.env.TELA_MODELS || path.join(process.env.USERPROFILE || process.env.HOME, '.tela', 'models');
const ckpt = ['minimax-h3-fl2va-nvfp4.safetensors', 'minimax-h3-fl2va-int4.safetensors'].find((f) => fs.existsSync(path.join(MODELS, 'diffusion_models', f)));
if (!ckpt) throw new Error(`no FL2VA checkpoint in ${MODELS}/diffusion_models`);
const { shots } = JSON.parse(fs.readFileSync(A.shots, 'utf8'));
const only = A.only ? new Set(A.only.split(',')) : null;
const log = [];

for (const fmt of A.format.split(',')) {
  const [w, h] = SIZES[fmt];
  const dir = mkdirp(path.join(OUT_ROOT, 'tela', fmt));
  for (const s of shots) {
    if (only && !only.has(s.id)) continue;
    // the first frame: a box of the output's shape out of the painting (full height), scaled to the render size
    const src = path.resolve(REPO, s.src);
    const first = path.join(dir, `${s.id}-first.png`);
    const crop = `crop='min(iw,ih*${w}/${h})':'min(ih,iw*${h}/${w})':'(iw-min(iw,ih*${w}/${h}))*${s.crop}':'(ih-min(ih,iw*${h}/${w}))/2'`;
    run('ffmpeg', ['-y', '-v', 'error', '-i', src, '-vf', `${crop},scale=${w}:${h}:flags=lanczos`, first]);
    const prompt = path.join(dir, `${s.id}-prompt.txt`);
    fs.writeFileSync(prompt, s.prompt);
    const out = path.join(dir, `${s.id}${A['no-upscale'] ? '' : '_2x'}.mp4`);
    fs.rmSync(out, { force: true });
    const argv = [
      'render',
      '--checkpoint', ckpt, '--spark', 'on',
      '--lora', 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors:1.0:branch',
      '--sampler', 'euler', '--cfg', '1.0', '--shift', '6/3',
      '--knots', '1.0,0.976744,0.947368,0.909091,0.857143,0.782609,0.666667,0.461538,0.0',
      '--text-encoder', path.join(MODELS, 'text_encoders', 'Qwen3-VL-2B-Instruct'),
      '--plato-key', 'qwen3vl_2b_to_h3_32b_ridge.safetensors',
      '--vram-budget', A.vram,
      '--first-frame', first, '--size', `${w}x${h}`, '--frames', String(s.frames ?? 90),
      '--audio', 'none', '--seed', String(s.seed ?? 0),
      '--prompt', '@' + prompt,
      ...(A['no-upscale'] ? [] : ['--upscaler', 'relayvsr:x2']),
      '-o', out,
    ];
    const t0 = Date.now();
    run(process.env.TELA_BIN || 'tela', argv, { env: { ...process.env, TELA_OVERWRITE: '1' } });
    const sec = (Date.now() - t0) / 1000;
    log.push({ fmt, id: s.id, size: `${w}x${h}`, frames: s.frames, seconds: +sec.toFixed(1), out });
    console.log(`${fmt} ${s.id}: ${sec.toFixed(1)} s → ${out}`);
  }
}
const logFile = path.join(OUT_ROOT, 'tela', 'render-times.json');
const prev = fs.existsSync(logFile) ? JSON.parse(fs.readFileSync(logFile, 'utf8')) : [];
fs.writeFileSync(logFile, JSON.stringify([...prev, ...log.map((l) => ({ ...l, at: new Date().toISOString() }))], null, 1));

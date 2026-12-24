# Promo videos (Facebook / Instagram)

**Round 2 (current):** real game footage only, no AI video. `stage.ts` picks fights from the real engine,
`record-v2.mjs` captures them and the Tower, town, pick and shop at device pixel ratio 2, and the Remotion project in
[`remotion/`](remotion/README.md) cuts two directions on the beat of the game's music. The round-1 tools below
(`record.mjs`, `tela.mjs`, `assemble.mjs`) are kept for reference; the owner turned the tela shots down (morphing).

Short videos for Reels / Story (9:16, 1080×1920) and the feed (4:5, 1080×1350), cut from the real game plus shots that
[tela](https://github.com/sfumato-ai/tela) makes from the game's own painted art. The ideas, hooks, Thai text and
captions are in [`docs/promo/CONTENT-PLAN.md`](../../docs/promo/CONTENT-PLAN.md).

**Generated media never goes into git.** Everything is written under `PROMO_OUT` (default `~/mochi-promo`):
`rec/<format>/` gameplay clips, `tela/<format>/` tela shots, `work/` intermediate cuts, `out/` finished videos.
Nothing here posts anywhere; uploading is done by hand.

## One-time setup

```bash
# Playwright (not a project dependency), in a cache folder outside the repo
mkdir -p ~/.cache/mochi-promo/deps && cd ~/.cache/mochi-promo/deps && npm init -y && npm i playwright && npx playwright install chromium
# (PROMO_DEPS=<folder with node_modules/playwright> points the scripts at another install)
```

ffmpeg + ffprobe on `PATH`. tela (only for `tela.mjs`): see "tela" below.

## 1. Record gameplay: `record.mjs`

```bash
npm run build
node tools/promo/record.mjs --serve --format 9x16,4x5 --fights 3,5 [--hero pyro] [--lang th]
```

`--serve` starts `npm start` on port 18350 with an empty temp `DATA_DIR`, `TEST_TOOLS=on` and a random
`ADMIN_TOKEN`, and stops it at the end (never live or staging data). The player is turned into a local test player
(town at Lv10, every hero) so the town looks built; the run itself is a normal Classic Casual run.

Scenes (`--scenes town,pick,shop,fight`): `town` (the map without the Today card, zoom out and back), `pick` (the
hero pick → Start), `shop` (day-1 buys), `fight-d<day>` (the fight of each `--fights` day watched at 1x; other fights
are skipped). Frames come from the DevTools screencast at device pixels (432×768 @2.5 and 540×675 @2), so text stays
sharp. Each clip has a `.json` with marks: `ult` when a ★ line appears in the fight feed, `result` at the end.
`--hero` picks that hero when the deal offers it (3 random cards), else the first card.

## 2. tela shots: `tela.mjs`

```bash
node tools/promo/tela.mjs --format 9x16,4x5 [--only eclipse,heroes] [--vram 12gb] [--no-upscale]
```

Shots are listed in `tela-shots.json`: a painting from `src/web/public/assets/img/story/`, which part of it to keep,
the prompt, frames and seed. The first frame is that crop (so the clip starts on the game's real art), MiniMax-H3
FL2VA with the LightX2V 8-step LoRA animates it, and RelayVSR doubles the size (576×1024 → 1152×2048,
640×800 → 1280×1600) in the same command. Render times go to `tela/render-times.json`.

Prompts follow tela's `skills/tela/models/minimax-h3.md` (compact 1–3 sentences for first-frame shots: camera move,
what moves, ambient sound; never name what should not be there). The game's art stays as it is: tela output is only
for promo material.

### tela install (Windows, 16 GB card)

The Windows release zip (v0.5.18, 2026-12-09) is behind the source: it has no `--upscaler`, `--plato-key` or
`-i`. Build it from source instead (about 4 minutes for sm_120 only; needs CUDA 12.8+ toolkit, CMake, and MSVC 2022
Build Tools, whose bundled Ninja is used):

```bat
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
set PATH=C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;%PATH%
git clone --depth 1 https://github.com/sfumato-ai/tela.git && cd tela
cmake -S native -B build -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_CUDA_ARCHITECTURES=120 -DH3_TESTS=OFF
cmake --build build --parallel 12 && cmake --install build --prefix %USERPROFILE%\tela-src\install
```

and point the scripts at it: `TELA_BIN=~/tela-src/install/bin/tela.exe` (the CUDA toolkit's `bin` must be on `PATH`
for its DLLs). `-DCMAKE_CUDA_ARCHITECTURES=86` / `89` for RTX 30 / 40.

Weights (~27 GB) into `~/.tela/models` with `hf download` (`uvx --from "huggingface_hub[hf_xet]" hf download ...`;
plain curl stalled on the xet-backed files):

| File | From | Size |
|---|---|---|
| `diffusion_models/minimax-h3-fl2va-nvfp4.safetensors` (Blackwell; `-int4` on RTX 30/40) | `sfumato-ai/MiniMax-H3-NVFP4` `dit/` | 12.8 GB |
| `loras/minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors` | `lightx2v/Minimax-h3-Turbo` | 2.0 GB |
| `text_encoders/Qwen3-VL-2B-Instruct/` (whole repo) | `Qwen/Qwen3-VL-2B-Instruct` | 4.3 GB |
| `plato_keys/qwen3vl_2b_to_h3_32b_ridge.safetensors` | dataset `sfumato-ai/tela-showcase` `plato-keys/keys/` | 41 MB |
| `vae/minimax_h3_video_vae_int8_convrot.safetensors`, `vae/minimax_h3_audio_vae_fp32.safetensors` | `Comfy-Org/MiniMax-H3` | 2.8 + 0.6 GB |
| `diffusion_models/relayvsr_x2_lightx2v_int8_convrot.safetensors`, `vae/relayvsr_flash_vae_x2_fp32.safetensors` | `Comfy-Org/RelayVSR` | 5.2 + 0.1 GB |

The 2B encoder + Plato Key replaces the 15 GB Qwen3-VL-32B encoder (tela README, "Plato Keys"). `--vram-budget`
(default here 12gb) leaves room for the desktop on a 16 GB card.

Measured on the RTX 5060 Ti 16 GB (32 GB RAM): a 90-frame 576×1024 clip with the chained 2x upscale takes about
85 s (text 9 s, DiT 52 s with 13 of 50 blocks streamed at `--vram-budget 12gb`, peak 11.7 GB, VAE 6 s, upscale 8 s);
a still upscale (`tela render -i art.png --upscaler relayvsr`) about 2.5 s.

**Licences (read before posting tela shots):**
- tela: BUSL-1.1, free for production use by individuals and companies under USD 1M revenue / funding.
- MiniMax-H3 weights and the LightX2V LoRA: "MiniMax H3 Community License". Commercial use is allowed (written
  permission only above USD 20M yearly revenue; MiniMax claims no rights over outputs), **but** the licence covers
  only the "Applicable Territory" = worldwide **except the EU, the UK, South Korea and the USA**, and its section IV.4
  forbids using or displaying outputs outside it. Its Acceptable Use Policy (item 12) also requires that content
  published in public is clearly and prominently disclosed as machine-generated. So: tela shots only in posts
  geo-limited to allowed countries (for example Thailand), labelled as AI-generated (Meta's "AI info" label plus a
  line in the caption); a worldwide post uses the gameplay-only cut.
- RelayVSR and Qwen3-VL-2B: Apache-2.0.

## 3. Cut the video: `assemble.mjs`

```bash
node tools/promo/assemble.mjs --edit trailer --format 9x16,4x5
```

An edit list (`edits/<name>.json`) names the music (the game's own, `src/web/public/assets/music/`), sound effects
(hero voices from `assets/voice/`) and the segments: source clip (`rec/…` or `tela/…`, the format folder is added),
`start` (seconds, or `ult-0.4` = 0.4 s before the clip's first ultimate), `dur`, `fit` (`cover`, `arena` = the fight
stage punched in over a blurred copy of the screen, `card` = the end card) and Thai `text` (`<br>` breaks a line,
`<b>` is gold) at `pos` top / middle / bottom. Text is drawn by Chromium with the game's Mitr font, so Thai vowels and
tone marks shape correctly. Output: `out/<name>-<format>.mp4`, H.264 + AAC 48 kHz, ready to upload.

Safe zones: Reels covers about the top 250 px and the bottom 420 px of 1920 with its own buttons; the text positions
stay inside.

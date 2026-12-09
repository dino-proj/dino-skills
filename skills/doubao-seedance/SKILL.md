---
name: doubao-seedance
description: 'Generate, edit, or extend videos with synchronized audio using Volcengine Ark Doubao Seedance 2.5 / 2.0 (text-to-video, first/last frame image-to-video, omni-modal image/video/audio reference, and draft-to-final workflow). Use for Doubao, Seedance, 火山方舟, 视频生成, 文生视频, 图生视频, 首尾帧, 全模态参考, 视频编辑, 视频延长, or doubao-seedance-2-5-260628 tasks. 使用火山方舟 Doubao Seedance 2.5 / 2.0 生成、编辑或延长有声/无声视频。'
argument-hint: 'Describe the video scene, output path, duration/ratio/resolution, and optional reference images, videos or audio'
user-invocable: true
disable-model-invocation: false
license: MIT
compatibility: 'Node.js 18+ on macOS, Windows or Linux. Key storage uses the macOS Keychain or a Windows DPAPI file; elsewhere set ARK_API_KEY.'
---

# Doubao Seedance Video Generation

Generate, edit, or extend videos (with optional synchronized speech, sound effects, and music) through the Volcengine Ark Content Generation Tasks API using the bundled script.

`$SKILL_DIR` below means the directory that contains this `SKILL.md` (where the skill was installed, e.g. `.agents/skills/doubao-seedance`). Always call the scripts through that absolute path. On Windows, run the commands in PowerShell and replace trailing `\` line continuations with a backtick (`` ` ``), or put each command on one line.

## Security

- Read credentials through `scripts/credentials.mjs`: prefer `ARK_API_KEY`; on macOS, fall back to the generic-password Keychain item with service `dino-skills` and account `ARK_API_KEY`; on Windows, to the DPAPI-encrypted file `%APPDATA%\dino-skills\ARK_API_KEY.secure`, which only the current Windows user can decrypt. The same key and entry are shared with `doubao-seedream`, `doubao-tts`, and `doubao-seed-audio`.
- Never ask the user to paste an API key into chat.
- Never print, log, commit, or save the API key in plaintext, command arguments, shell history, prompts, or tool responses. Keychain is the only permitted persistent credential store for the bundled scripts.
- Never run `security find-generic-password -w` or decrypt the Windows key file directly in a visible terminal tool call. The credential helper captures its output privately in the Node process and emits only sanitized errors.
- Save or rotate the key by having the user run `security add-generic-password -U -s dino-skills -a ARK_API_KEY -w` in their own terminal. With `-w` last, macOS prompts for the key with hidden input, so it never appears in command arguments or shell history; never append the key after `-w`. Stop the agent turn at the prompt. Do not collect the key with chat or question tools. On Windows, have the user run this in their own PowerShell instead (hidden prompt, encrypted for the current user): `$d = "$env:APPDATA\dino-skills"; New-Item -Force -ItemType Directory $d | Out-Null; Read-Host -AsSecureString ARK_API_KEY | ConvertFrom-SecureString | Set-Content "$d\ARK_API_KEY.secure"`.
- If macOS asks for Keychain authorization or a password, the user handles that locally. Do not bypass access controls, unlock the keychain programmatically, or grant all applications access.
- Missing credentials or denied access are blockers. Do not search project `.env` files for substitute keys.
- Real human faces: Seedance 2.5 / 2.0 does not allow direct upload of unverified real-person face photos/videos; use authorized `asset://<ASSET_ID>` assets or recent Seedance outputs when needed.

## Workflow

1. Check credential availability without printing the key or calling the API:
   ```bash
   node "$SKILL_DIR"/scripts/generate-video.mjs --check-credentials
   ```
2. Choose the task mode (the three input families are mutually exclusive):
   - **Text to video**: `--prompt` / `--prompt-file` only.
   - **First frame / First + Last frame**: `--first-frame` (and optional `--last-frame`) + optional prompt. Best when exact start/end frames matter.
   - **Omni-modal reference** (`--image`, `--video`, `--audio` + optional `--task-type reference|edit|extend`): combine reference images, videos, and/or audio to generate, edit, or extend a video.
   - **Draft → Final (Seedance 2.5)**: run `--draft` first (fast 480p preview), inspect the result, then finalize with `--draft-task <task-id>` at target resolution.
3. Write a clear prompt (≤ 500 Chinese characters or ≤ 1000 English words recommended). Describe subject, action, camera movement, lighting, style, pacing, and sound/dialogue. Put spoken dialogue inside double quotes for synchronized speech.
4. Run [generate-video.mjs](./scripts/generate-video.mjs). Video generation is asynchronous and can take 1–10+ minutes; the script prints `Task ID: ...` immediately and polls until completion. If a shell times out, resume downloading with `--task-id <id>` instead of creating a duplicate paid task.
5. Verify the output file exists and is non-empty. Save each new attempt to a new path.

## Usage

Text to video:

```bash
node "$SKILL_DIR"/scripts/generate-video.mjs \
  --prompt '清晨海边，镜头贴近水面缓慢推进，金色阳光洒在海浪上，海鸥掠过天空，伴随轻柔海浪声。' \
  --resolution 720p \
  --ratio 16:9 \
  --duration 5 \
  --output ./videos/sunrise.mp4
```

Image to video (first frame, or first + last frame; optionally save the generated last frame to chain the next clip):

```bash
node "$SKILL_DIR"/scripts/generate-video.mjs \
  --first-frame ./frames/start.png \
  --last-frame ./frames/end.png \
  --prompt '镜头平稳向前推进，微风吹动衣角与草叶。' \
  --resolution 720p \
  --duration 5 \
  --last-frame-output ./frames/clip1-tail.jpg \
  --output ./videos/clip1.mp4
```

Omni-modal reference (images, public video URLs or `asset://` IDs, and local/URL audio):

```bash
node "$SKILL_DIR"/scripts/generate-video.mjs \
  --image ./refs/character.png \
  --video https://example.com/camera-ref.mp4 \
  --audio ./refs/bgm.mp3 \
  --task-type reference \
  --prompt '保持参考图中的角色形象，复刻参考视频的环绕运镜，画面节奏贴合参考音频。' \
  --resolution 720p \
  --duration 10 \
  --output ./videos/omni.mp4
```

Video editing or extension (Seedance 2.5; requires `--video`, `--ratio adaptive`, and for `edit` requires `--duration -1`; `.mov` is recommended for editing/extension):

```bash
node "$SKILL_DIR"/scripts/generate-video.mjs \
  --video https://example.com/source.mov \
  --task-type edit \
  --ratio adaptive \
  --duration -1 \
  --prompt '将画面中的白天改为霓虹雨夜，保留原有人物动作与运镜。' \
  --output ./videos/edited.mov
```

Draft preview → Final render (Seedance 2.5):

```bash
# Step 1: fast 480p preview (prints Task ID)
node "$SKILL_DIR"/scripts/generate-video.mjs \
  --prompt '赛博朋克雨夜街头，霓虹倒映在水洼中，镜头低角度跟拍。' \
  --draft \
  --ratio 16:9 \
  --duration 5 \
  --output ./videos/cyber-draft.mp4

# Step 2: render final video from the draft task ID (valid for 14 days)
node "$SKILL_DIR"/scripts/generate-video.mjs \
  --draft-task cgt-2026xxxx-xxxx \
  --resolution 1080p \
  --output ./videos/cyber-final.mp4
```

Resume polling an existing task without re-submitting:

```bash
node "$SKILL_DIR"/scripts/generate-video.mjs \
  --task-id cgt-2026xxxx-xxxx \
  --output ./videos/sunrise.mp4
```

## Options

- `--prompt <text>` / `--prompt-file <path>`: Text prompt describing the scene, camera, and audio/dialogue.
- `--first-frame <path|url|asset>` / `--last-frame <path|url|asset>`: First and optional last frame images (jpeg/png/webp/bmp/tiff/gif/heic/heif, ≤ 30 MB). Mutually exclusive with `--image`/`--video`/`--audio`. On Seedance 2.5, output ratio follows `first_frame` (`adaptive`).
- `--image <path|url|asset>`: Reference image, repeatable (Seedance 2.5 up to 30; 2.5-flash up to 10; 2.0 up to 9).
- `--video <url|asset>`: Reference video, repeatable (public HTTP(S) URL or `asset://<ID>`, mp4/mov ≤ 200 MB; local files cannot be base64-encoded).
- `--audio <path|url|asset>`: Reference audio, repeatable (wav/mp3 ≤ 15 MB, public URL, or `asset://<ID>`).
- `--task-type <auto|reference|edit|extend>`: Seedance 2.5 omni-reference task type hint (`omni_reference_task_type`).
- `--draft` / `--draft-task <task-id>`: Two-step preview and finalization (Seedance 2.5; draft runs at `480p`).
- `--model <id>`: Defaults to `doubao-seedance-2-5-260628`. Other Ark models include `doubao-seedance-2-5-flash-261115` (faster/lower cost, 480p/720p), `doubao-seedance-2-0-260128`, `doubao-seedance-2-0-fast-260128`, `doubao-seedance-2-0-mini-260615`, or a custom Endpoint ID (`ep-...`).
- `--resolution <480p|720p|1080p|4k>`: Server default `720p`. `1080p` and `4k` are available on flagship `doubao-seedance-2-5` and `doubao-seedance-2-0` (note 10bit H.265/HEVC output on 2.5 1080p/4K and 2.0 4K).
- `--ratio <16:9|4:3|1:1|3:4|9:16|21:9|adaptive>`: Output aspect ratio (default `adaptive`).
- `--duration <seconds>`: `4`–`30` on Seedance 2.5, `4`–`15` on Seedance 2.0, or `-1` for model auto-selection.
- `--format <mp4|mov>`: Output format on Seedance 2.5 (default `mp4`; inferred as `mov` when `--output` ends in `.mov`).
- `--generate-audio` / `--no-audio`: Synchronized audio (server default `true`) vs. silent video (`false`).
- `--watermark` / `--no-watermark`: Defaults to no watermark (`false`).
- `--web-search`: Enable Ark `web_search` tool for timely references.
- `--last-frame-output <path>`: Sets `return_last_frame: true` and saves the returned JPEG last frame.
- `--output <path>`: Output video path (required unless `--no-wait`).
- `--task-id <id>`: Poll and download an existing task ID.
- `--no-wait`: Submit and print the task ID without polling.
- `--poll-interval <seconds>` / `--timeout <seconds>`: Defaults to `5` s and `900` s.
- `--check-credentials`: Report credential source and availability without making an API request.

## API Reference

- Create task: `POST https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks`
- Query task: `GET https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/{id}`
- Authentication: `Authorization: Bearer $ARK_API_KEY`
- Default model: `doubao-seedance-2-5-260628`
- Generated video and last-frame URLs expire after 24 hours; the script downloads them directly to the requested paths.
- Docs: https://docs.volcengine.com/docs/zh/ark/create-video-generation-task-api.md

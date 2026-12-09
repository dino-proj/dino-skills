#!/usr/bin/env node

import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveApiKey } from './credentials.mjs';

export const API_URL = 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks';
export const DEFAULT_MODEL = 'doubao-seedance-2-5-260628';

const RESOLUTIONS = ['480p', '720p', '1080p', '4k'];
const RATIOS = ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'];
const TASK_TYPES = ['auto', 'reference', 'edit', 'extend'];
const FORMATS = ['mp4', 'mov'];
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const IMAGE_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
};
const AUDIO_MIME = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mp3',
};

function usage() {
  console.log(`Usage:
  node generate-video.mjs --prompt <text> --output <file.mp4|mov> [options]
  node generate-video.mjs --first-frame <path|url|asset> [--last-frame <path|url|asset>] --output <file.mp4> [options]
  node generate-video.mjs --image <path|url|asset> [--video <url|asset>] [--audio <path|url|asset>] --output <file.mp4> [options]
  node generate-video.mjs --draft-task <task-id> --output <file.mp4> [options]
  node generate-video.mjs --task-id <task-id> --output <file.mp4> [--last-frame-output <file.jpg>]

Options:
  --prompt <text> / --prompt-file <path>   Video prompt (optional when visual/audio inputs are given)
  --first-frame <path|url|asset>           First frame image (mutually exclusive with --image/--video/--audio)
  --last-frame <path|url|asset>            Last frame image (requires --first-frame)
  --image <path|url|asset>                 Reference image; repeatable
  --video <url|asset>                      Reference video (public URL or asset://ID); repeatable
  --audio <path|url|asset>                 Reference audio (wav/mp3 <= 15 MB, URL, or asset://ID); repeatable
  --task-type <auto|reference|edit|extend> Seedance 2.5 omni-reference task type hint
  --draft                                  Generate a 480p preview draft (Seedance 2.5)
  --draft-task <task-id>                   Render a final video from a succeeded draft task ID
  --model <id>                             Ark model or endpoint ID (default: ${DEFAULT_MODEL})
  --resolution <480p|720p|1080p|4k>        Output resolution (default: server default 720p; 480p for --draft)
  --ratio <16:9|4:3|1:1|3:4|9:16|21:9|adaptive>  Aspect ratio
  --duration <seconds>                     4-30 (Seedance 2.5) or 4-15 (2.0), or -1 for auto
  --format <mp4|mov>                       Output format (Seedance 2.5; inferred if --output ends in .mov)
  --generate-audio / --no-audio            Include synchronized audio (server default: true) or silent video
  --watermark / --no-watermark             Include or omit watermark (default: no watermark)
  --web-search                             Enable Ark web_search tool for up-to-date references
  --last-frame-output <path>               Request return_last_frame and save the JPEG to <path>
  --output <path>                          Output video file path (required unless --no-wait)
  --task-id <id>                           Resume polling and downloading an existing task ID
  --no-wait                                Submit the task, print its task ID, and exit
  --poll-interval <seconds>                Polling interval in seconds (default: 5)
  --timeout <seconds>                      Max wait time in seconds (default: 900)
  --check-credentials                      Check credential access without an API call
  --help                                   Show this help`);
}

export function parseArgs(argv) {
  const options = {
    images: [],
    videos: [],
    audios: [],
    model: DEFAULT_MODEL,
    pollInterval: 5,
    timeout: 900,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const next = () => {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${argument}`);
      index += 1;
      return value;
    };
    const integer = () => {
      const value = next();
      if (!/^-?\d+$/.test(value)) throw new Error(`${argument} must be an integer.`);
      return Number(value);
    };

    switch (argument) {
      case '--prompt': options.prompt = next(); break;
      case '--prompt-file': options.promptFile = next(); break;
      case '--first-frame': options.firstFrame = next(); break;
      case '--last-frame': options.lastFrame = next(); break;
      case '--image': options.images.push(next()); break;
      case '--video': options.videos.push(next()); break;
      case '--audio': options.audios.push(next()); break;
      case '--task-type': options.taskType = next().toLowerCase(); break;
      case '--draft': options.draft = true; break;
      case '--draft-task': options.draftTask = next(); break;
      case '--model': options.model = next(); break;
      case '--resolution': options.resolution = next().toLowerCase(); break;
      case '--ratio': options.ratio = next().toLowerCase(); break;
      case '--duration': options.duration = integer(); break;
      case '--format': options.format = next().toLowerCase(); break;
      case '--generate-audio': options.generateAudio = true; break;
      case '--no-audio': options.generateAudio = false; break;
      case '--watermark': options.watermark = true; break;
      case '--no-watermark': options.watermark = false; break;
      case '--web-search': options.webSearch = true; break;
      case '--last-frame-output': options.lastFrameOutput = next(); break;
      case '--output': options.output = next(); break;
      case '--task-id': options.taskId = next(); break;
      case '--no-wait': options.noWait = true; break;
      case '--poll-interval': options.pollInterval = integer(); break;
      case '--timeout': options.timeout = integer(); break;
      case '--check-credentials': options.checkCredentials = true; break;
      case '--help': options.help = true; break;
      default: throw new Error(`Unknown option: ${argument}`);
    }
  }
  return options;
}

function isRemoteOrAsset(input) {
  return /^https?:\/\//i.test(input) || /^asset:\/\//i.test(input);
}

async function normalizeMedia(input, mimeMap, maxBytes, label, dataPrefix) {
  if (isRemoteOrAsset(input) || input.toLowerCase().startsWith(dataPrefix)) return input;
  const absolutePath = resolve(input);
  const mime = mimeMap[extname(absolutePath).toLowerCase()];
  if (!mime) throw new Error(`Unsupported ${label} format: ${input}`);
  if ((await stat(absolutePath)).size > maxBytes) {
    throw new Error(`${label} must not exceed ${Math.round(maxBytes / (1024 * 1024))} MB: ${input}`);
  }
  const buffer = await readFile(absolutePath);
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

function normalizeVideo(input) {
  if (!isRemoteOrAsset(input)) {
    throw new Error(`Reference video must be a public HTTP(S) URL or asset://<ID> (local files are not accepted as base64): ${input}`);
  }
  return input;
}

export async function buildRequest(options) {
  if (!options.noWait && !options.output) throw new Error('--output is required (unless --no-wait is set).');
  if (options.prompt !== undefined && options.promptFile) throw new Error('Use either --prompt or --prompt-file, not both.');
  if (options.pollInterval < 1) throw new Error('--poll-interval must be at least 1 second.');
  if (options.timeout < 1) throw new Error('--timeout must be at least 1 second.');

  const prompt = (options.promptFile ? await readFile(resolve(options.promptFile), 'utf8') : options.prompt)?.trim();
  const hasFrames = Boolean(options.firstFrame || options.lastFrame);
  const hasOmni = options.images.length > 0 || options.videos.length > 0 || options.audios.length > 0;

  if (options.draftTask) {
    if (prompt || hasFrames || hasOmni || options.draft || options.taskType) {
      throw new Error('--draft-task cannot be combined with prompt, media inputs, --draft, or --task-type.');
    }
  } else {
    if (options.lastFrame && !options.firstFrame) throw new Error('--last-frame requires --first-frame.');
    if (hasFrames && hasOmni) {
      throw new Error('--first-frame/--last-frame cannot be combined with --image/--video/--audio reference inputs.');
    }
    if (!prompt && !hasFrames && !hasOmni) {
      throw new Error('Provide --prompt/--prompt-file, --first-frame, reference media, or --draft-task.');
    }
  }

  if (options.taskType && !TASK_TYPES.includes(options.taskType)) {
    throw new Error(`--task-type must be one of ${TASK_TYPES.join(', ')}.`);
  }
  if (options.taskType && hasFrames) {
    throw new Error('--task-type applies only to omni-reference tasks, not --first-frame/--last-frame.');
  }
  if (options.resolution && !RESOLUTIONS.includes(options.resolution)) {
    throw new Error(`--resolution must be one of ${RESOLUTIONS.join(', ')}.`);
  }
  if (options.draft) {
    if (options.resolution && options.resolution !== '480p') {
      throw new Error('--draft only supports 480p resolution.');
    }
  }
  if (options.ratio && !RATIOS.includes(options.ratio)) {
    throw new Error(`--ratio must be one of ${RATIOS.join(', ')}.`);
  }
  if (options.duration !== undefined && options.duration !== -1 && (options.duration < 4 || options.duration > 30)) {
    throw new Error('--duration must be -1 or between 4 and 30 seconds.');
  }
  if (options.taskType === 'edit') {
    if (!options.videos.length) throw new Error('--task-type edit requires at least one --video.');
    if (options.ratio && options.ratio !== 'adaptive') throw new Error('--task-type edit requires --ratio adaptive.');
    if (options.duration !== undefined && options.duration !== -1) throw new Error('--task-type edit requires --duration -1.');
  }
  if (options.taskType === 'extend') {
    if (!options.videos.length) throw new Error('--task-type extend requires at least one --video.');
    if (options.ratio && options.ratio !== 'adaptive') throw new Error('--task-type extend requires --ratio adaptive.');
  }

  const outputExt = options.output ? extname(options.output).slice(1).toLowerCase() : '';
  const outputFormat = options.format || (outputExt === 'mov' ? 'mov' : undefined);
  if (outputFormat && !FORMATS.includes(outputFormat)) {
    throw new Error(`--format must be one of ${FORMATS.join(', ')}.`);
  }

  const content = [];
  if (options.draftTask) {
    content.push({ type: 'draft_task', draft_task: { id: options.draftTask } });
  } else {
    if (prompt) content.push({ type: 'text', text: prompt });
    if (options.firstFrame) {
      content.push({
        type: 'image_url',
        image_url: { url: await normalizeMedia(options.firstFrame, IMAGE_MIME, MAX_IMAGE_BYTES, 'first-frame image', 'data:image/') },
        role: 'first_frame',
      });
    }
    if (options.lastFrame) {
      content.push({
        type: 'image_url',
        image_url: { url: await normalizeMedia(options.lastFrame, IMAGE_MIME, MAX_IMAGE_BYTES, 'last-frame image', 'data:image/') },
        role: 'last_frame',
      });
    }
    for (const image of options.images) {
      content.push({
        type: 'image_url',
        image_url: { url: await normalizeMedia(image, IMAGE_MIME, MAX_IMAGE_BYTES, 'reference image', 'data:image/') },
        role: 'reference_image',
      });
    }
    for (const video of options.videos) {
      content.push({
        type: 'video_url',
        video_url: { url: normalizeVideo(video) },
        role: 'reference_video',
      });
    }
    for (const audio of options.audios) {
      content.push({
        type: 'audio_url',
        audio_url: { url: await normalizeMedia(audio, AUDIO_MIME, MAX_AUDIO_BYTES, 'reference audio', 'data:audio/') },
        role: 'reference_audio',
      });
    }
  }

  const body = { model: options.model, content };
  if (options.taskType) body.omni_reference_task_type = options.taskType;
  if (options.draft) {
    body.draft = true;
    body.resolution = '480p';
  } else if (options.resolution) {
    body.resolution = options.resolution;
  }
  if (options.ratio) body.ratio = options.ratio;
  if (options.duration !== undefined) body.duration = options.duration;
  if (outputFormat) body.output_format = outputFormat;
  if (options.generateAudio !== undefined) body.generate_audio = options.generateAudio;
  if (options.watermark !== undefined) body.watermark = options.watermark;
  else if (!options.draftTask) body.watermark = false;
  if (options.lastFrameOutput) body.return_last_frame = true;
  if (options.webSearch) body.tools = [{ type: 'web_search' }];

  return body;
}

function redact(message, apiKey) {
  return apiKey ? String(message).replaceAll(apiKey, '[REDACTED]') : String(message);
}

async function parseApiJson(response, apiKey) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error) {
    const detail = payload?.error?.message || payload?.message || JSON.stringify(payload);
    const code = payload?.error?.code ? ` ${payload.error.code}` : '';
    throw new Error(`Ark API request failed (${response.status}${code}): ${redact(detail, apiKey)}`);
  }
  return payload;
}

export async function createTask(body, apiKey, fetchImpl = fetch) {
  const response = await fetchImpl(API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });
  const payload = await parseApiJson(response, apiKey);
  if (!payload.id) throw new Error('Ark API response did not include a task id.');
  return payload.id;
}

export async function pollTask(taskId, apiKey, {
  intervalMs = 5000,
  timeoutMs = 900_000,
  fetchImpl = fetch,
  sleep = (ms) => new Promise(done => setTimeout(done, ms)),
  now = Date.now,
} = {}) {
  const deadline = now() + timeoutMs;
  const url = `${API_URL}/${encodeURIComponent(taskId)}`;

  while (true) {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const task = await parseApiJson(response, apiKey);
    const status = task.status;

    if (status === 'succeeded') {
      if (!task.content?.video_url) throw new Error(`Task ${taskId} succeeded without a video_url.`);
      return task;
    }
    if (status === 'failed') {
      const code = task.error?.code ? `${task.error.code}: ` : '';
      const message = task.error?.message || 'unknown error';
      throw new Error(`Video task ${taskId} failed (${code}${redact(message, apiKey)})`);
    }
    if (status === 'cancelled' || status === 'expired') {
      throw new Error(`Video task ${taskId} ended with status: ${status}`);
    }
    if (status !== 'queued' && status !== 'running') {
      throw new Error(`Unexpected status for task ${taskId}: ${status}`);
    }
    if (now() >= deadline) {
      throw new Error(`Timed out waiting for task ${taskId} (last status: ${status}). Resume later with --task-id ${taskId}`);
    }
    await sleep(intervalMs);
  }
}

async function downloadFile(url, outputPath, label, fetchImpl = fetch) {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`${label} download failed (${response.status}).`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const absolutePath = resolve(outputPath);
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, buffer);
  return { path: absolutePath, bytes: buffer.length };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }
  if (options.checkCredentials) {
    const { source } = await resolveApiKey('ARK_API_KEY');
    console.log(`Credentials available (${source}). No API request was made.`);
    return;
  }

  let taskId = options.taskId;
  if (taskId) {
    if (!options.output) throw new Error('--output is required with --task-id.');
  }

  const body = taskId ? undefined : await buildRequest(options);
  const { apiKey } = await resolveApiKey('ARK_API_KEY');

  if (!taskId) {
    taskId = await createTask(body, apiKey);
    console.log(`Task ID: ${taskId}`);
    if (options.noWait) return;
  }

  const task = await pollTask(taskId, apiKey, {
    intervalMs: options.pollInterval * 1000,
    timeoutMs: options.timeout * 1000,
  });

  const saved = await downloadFile(task.content.video_url, options.output, 'Video');
  console.log(`Saved video (${saved.bytes} bytes): ${saved.path}`);

  const meta = [
    task.model && `model=${task.model}`,
    task.resolution && `resolution=${task.resolution}`,
    task.ratio && `ratio=${task.ratio}`,
    task.duration !== undefined && `duration=${task.duration}s`,
    task.framespersecond && `fps=${task.framespersecond}`,
    task.output_format && `format=${task.output_format}`,
    task.generate_audio !== undefined && `audio=${task.generate_audio}`,
  ].filter(Boolean);
  if (meta.length) console.log(`Details: ${meta.join(', ')}`);
  if (task.draft) console.log(`Draft video ready. Render final video with: --draft-task ${taskId}`);

  if (options.lastFrameOutput) {
    if (!task.content.last_frame_url) {
      throw new Error(`Task ${taskId} did not return last_frame_url.`);
    }
    const frame = await downloadFile(task.content.last_frame_url, options.lastFrameOutput, 'Last frame');
    console.log(`Saved last frame (${frame.bytes} bytes): ${frame.path}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  });
}

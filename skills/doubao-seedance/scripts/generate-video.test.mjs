import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, buildRequest, createTask, pollTask, DEFAULT_MODEL } from './generate-video.mjs';

const request = (...argv) => buildRequest(parseArgs(argv));

test('text-to-video defaults to Seedance 2.5 and no watermark', async () => {
  const body = await request('--prompt', '海边日落，镜头缓慢推进', '--output', '/tmp/sunset.mp4');
  assert.deepEqual(body, {
    model: DEFAULT_MODEL,
    content: [{ type: 'text', text: '海边日落，镜头缓慢推进' }],
    watermark: false,
  });
});

test('first-frame and last-frame request with options and last-frame return', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'seedance-'));
  const first = join(dir, 'start.png');
  await writeFile(first, Buffer.from('png-bytes'));
  const body = await request(
    '--first-frame', first,
    '--last-frame', 'https://example.com/end.jpg',
    '--prompt', '平滑转场',
    '--resolution', '1080p',
    '--duration', '8',
    '--no-audio',
    '--last-frame-output', join(dir, 'tail.jpg'),
    '--output', join(dir, 'clip.mov'),
  );
  assert.deepEqual(body, {
    model: DEFAULT_MODEL,
    content: [
      { type: 'text', text: '平滑转场' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,cG5nLWJ5dGVz' }, role: 'first_frame' },
      { type: 'image_url', image_url: { url: 'https://example.com/end.jpg' }, role: 'last_frame' },
    ],
    resolution: '1080p',
    duration: 8,
    output_format: 'mov',
    generate_audio: false,
    watermark: false,
    return_last_frame: true,
  });
});

test('omni-modal reference supports images, videos, local audio, task-type and web-search', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'seedance-'));
  const wav = join(dir, 'bgm.wav');
  await writeFile(wav, Buffer.from('wav-bytes'));
  const body = await request(
    '--prompt', '参考图1的主角和视频1的运镜',
    '--image', 'asset://asset-img-1',
    '--video', 'https://example.com/ref.mp4',
    '--audio', wav,
    '--task-type', 'reference',
    '--ratio', '16:9',
    '--web-search',
    '--output', join(dir, 'out.mp4'),
  );
  assert.deepEqual(body.content, [
    { type: 'text', text: '参考图1的主角和视频1的运镜' },
    { type: 'image_url', image_url: { url: 'asset://asset-img-1' }, role: 'reference_image' },
    { type: 'video_url', video_url: { url: 'https://example.com/ref.mp4' }, role: 'reference_video' },
    { type: 'audio_url', audio_url: { url: 'data:audio/wav;base64,d2F2LWJ5dGVz' }, role: 'reference_audio' },
  ]);
  assert.equal(body.omni_reference_task_type, 'reference');
  assert.equal(body.ratio, '16:9');
  assert.deepEqual(body.tools, [{ type: 'web_search' }]);
});

test('draft mode enforces 480p and draft-task builds minimal finalization payload', async () => {
  const draft = await request('--prompt', '测试镜头', '--draft', '--output', '/tmp/draft.mp4');
  assert.equal(draft.draft, true);
  assert.equal(draft.resolution, '480p');

  const final = await request('--draft-task', 'cgt-20261201-abc', '--resolution', '1080p', '--output', '/tmp/final.mp4');
  assert.deepEqual(final, {
    model: DEFAULT_MODEL,
    content: [{ type: 'draft_task', draft_task: { id: 'cgt-20261201-abc' } }],
    resolution: '1080p',
  });
});

test('rejects invalid combinations before any API call', async () => {
  await assert.rejects(request('--output', '/tmp/a.mp4'), /Provide --prompt/);
  await assert.rejects(request('--prompt', 'hi'), /--output is required/);
  await assert.rejects(request('--last-frame', 'https://e.com/a.png', '--output', '/tmp/a.mp4'), /requires --first-frame/);
  await assert.rejects(request('--first-frame', 'https://e.com/a.png', '--image', 'https://e.com/b.png', '--output', '/tmp/a.mp4'), /cannot be combined/);
  await assert.rejects(request('--video', './local.mp4', '--output', '/tmp/a.mp4'), /public HTTP\(S\) URL or asset/);
  await assert.rejects(request('--prompt', 'hi', '--draft', '--resolution', '1080p', '--output', '/tmp/a.mp4'), /480p/);
  await assert.rejects(request('--draft-task', 'cgt-1', '--prompt', 'hi', '--output', '/tmp/a.mp4'), /cannot be combined/);
  await assert.rejects(request('--video', 'https://e.com/v.mp4', '--task-type', 'edit', '--duration', '5', '--output', '/tmp/a.mp4'), /--duration -1/);
  await assert.rejects(request('--video', 'https://e.com/v.mp4', '--task-type', 'extend', '--ratio', '16:9', '--output', '/tmp/a.mp4'), /--ratio adaptive/);
  await assert.rejects(request('--prompt', 'hi', '--duration', '3', '--output', '/tmp/a.mp4'), /between 4 and 30/);
});

test('createTask and pollTask handle lifecycle, failures, timeout, and key redaction', async () => {
  const key = 'secret-ark-key-123';
  const taskId = await createTask({ model: DEFAULT_MODEL, content: [] }, key, async (url, init) => {
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.Authorization, `Bearer ${key}`);
    return { ok: true, status: 200, json: async () => ({ id: 'cgt-123' }) };
  });
  assert.equal(taskId, 'cgt-123');

  const statuses = [
    { status: 'queued' },
    { status: 'running' },
    { status: 'succeeded', content: { video_url: 'https://cdn.example.com/v.mp4' }, duration: 5 },
  ];
  let index = 0;
  const result = await pollTask('cgt-123', key, {
    intervalMs: 1,
    timeoutMs: 1000,
    sleep: async () => {},
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => statuses[index++] }),
  });
  assert.equal(result.content.video_url, 'https://cdn.example.com/v.mp4');

  await assert.rejects(pollTask('cgt-fail', key, {
    sleep: async () => {},
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status: 'failed', error: { code: 'InvalidParameter', message: `bad ${key}` } }),
    }),
  }), error => error.message.includes('InvalidParameter') && !error.message.includes(key));

  let clock = 0;
  await assert.rejects(pollTask('cgt-slow', key, {
    intervalMs: 10,
    timeoutMs: 15,
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ status: 'running' }) }),
  }), /Resume later with --task-id cgt-slow/);
});

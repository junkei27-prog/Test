const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ytdlp = require('../lib/ytdlp');
const config = require('../lib/config');

const BOT_STDERR =
  "ERROR: [youtube] abc123def45: Sign in to confirm you're not a bot. " +
  'Use --cookies-from-browser or --cookies for the authentication.';

/** Fake execFile: records args, fails every call with the given stderr. */
function failingExec(stderr, calls = []) {
  return (cmd, args, opts, cb) => {
    calls.push(args);
    const err = new Error('Command failed');
    err.code = 1;
    cb(err, '', stderr);
  };
}

function okFetch(body) {
  return async () => ({ ok: true, json: async () => body });
}

test.beforeEach(() => {
  ytdlp.__setRunner({ cmd: 'yt-dlp', baseArgs: [] });
  delete process.env.YTDLP_COOKIES;
});

test.afterEach(() => {
  ytdlp.__setExecFile(null);
  ytdlp.__setFetch(null);
  ytdlp.__setRunner(null);
  delete process.env.YTDLP_COOKIES;
});

test('isBotCheckError detects YouTube and Instagram sign-in blocks', () => {
  assert.equal(ytdlp.isBotCheckError(BOT_STDERR), true);
  assert.equal(ytdlp.isBotCheckError('Sign in to confirm you’re not a bot'), true);
  assert.equal(
    ytdlp.isBotCheckError('ERROR: [Instagram] x: Requested content is not available, rate-limit reached or login required'),
    true
  );
  assert.equal(ytdlp.isBotCheckError('HTTP Error 429: Too Many Requests'), false);
  assert.equal(ytdlp.isBotCheckError('Video unavailable'), false);
  assert.equal(ytdlp.isBotCheckError(''), false);
});

test('extractYouTubeId handles common URL shapes', () => {
  assert.equal(ytdlp.extractYouTubeId('https://www.youtube.com/watch?v=abc123def45&t=3'), 'abc123def45');
  assert.equal(ytdlp.extractYouTubeId('https://youtu.be/abc123def45'), 'abc123def45');
  assert.equal(ytdlp.extractYouTubeId('https://m.youtube.com/shorts/abc123def45'), 'abc123def45');
  assert.equal(ytdlp.extractYouTubeId('https://www.youtube.com/embed/abc123def45'), 'abc123def45');
  assert.equal(ytdlp.extractYouTubeId('https://www.youtube.com/watch?v=short'), null);
  assert.equal(ytdlp.extractYouTubeId('not a url'), null);
});

test('analyze falls back to oEmbed metadata when blocked by a bot check', async () => {
  const calls = [];
  ytdlp.__setExecFile(failingExec(BOT_STDERR, calls));
  ytdlp.__setFetch(okFetch({
    title: '테스트 영상',
    author_name: '테스트 채널',
    author_url: 'https://www.youtube.com/@test',
    thumbnail_url: 'https://i.ytimg.com/vi/abc123def45/hqdefault.jpg',
  }));

  const info = await ytdlp.analyze('https://youtu.be/abc123def45');
  assert.equal(calls.length, 1, 'bot-check errors must not be retried');
  assert.equal(info.limited, true);
  assert.equal(info.title, '테스트 영상');
  assert.equal(info.uploader, '테스트 채널');
  assert.equal(info.hasVideo, false);
  assert.equal(info.webpageUrl, 'https://www.youtube.com/watch?v=abc123def45');
  assert.equal(info.notice, ytdlp.BOT_CHECK_MESSAGE);
});

test('analyze fallback still returns URL-derived info when oEmbed fails', async () => {
  ytdlp.__setExecFile(failingExec(BOT_STDERR));
  ytdlp.__setFetch(async () => { throw new Error('network down'); });

  const info = await ytdlp.analyze('https://www.youtube.com/watch?v=abc123def45');
  assert.equal(info.limited, true);
  assert.equal(info.thumbnail, 'https://i.ytimg.com/vi/abc123def45/hqdefault.jpg');
  assert.equal(info.title, '(제목을 가져올 수 없음)');
});

test('analyze rethrows a friendly BOT_CHECK error for Instagram', async () => {
  ytdlp.__setExecFile(failingExec('ERROR: [Instagram] x: rate-limit reached or login required'));
  await assert.rejects(ytdlp.analyze('https://www.instagram.com/reel/xyz/'), (err) => {
    assert.equal(err.code, 'BOT_CHECK');
    assert.equal(err.status, 403);
    assert.equal(err.message, ytdlp.BOT_CHECK_MESSAGE);
    return true;
  });
});

test('extractScript returns a metadata-only result instead of throwing when blocked', async () => {
  ytdlp.__setExecFile(failingExec(BOT_STDERR));
  ytdlp.__setFetch(okFetch({ title: '테스트 영상', author_name: '테스트 채널' }));

  const result = await ytdlp.extractScript('https://youtu.be/abc123def45');
  assert.equal(result.limited, true);
  assert.equal(result.text, '');
  assert.equal(result.metadata.title, '테스트 영상');
  assert.equal(result.metadata.uploader, '테스트 채널');
  assert.match(result.notice, /쿠키 파일/);
});

test('other yt-dlp errors are passed through unchanged', async () => {
  ytdlp.__setExecFile(failingExec('ERROR: Video unavailable'));
  await assert.rejects(ytdlp.analyze('https://youtu.be/abc123def45'), (err) => {
    assert.equal(err.code, undefined);
    assert.match(err.message, /Video unavailable/);
    return true;
  });
});

test('a configured cookies file is passed to yt-dlp as --cookies', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cookies-test-'));
  const cookies = path.join(dir, 'cookies.txt');
  fs.writeFileSync(cookies, '# Netscape HTTP Cookie File\n');
  process.env.YTDLP_COOKIES = cookies;

  const calls = [];
  ytdlp.__setExecFile(failingExec('ERROR: Video unavailable', calls));
  await assert.rejects(ytdlp.analyze('https://youtu.be/abc123def45'));
  const args = calls[0];
  const i = args.indexOf('--cookies');
  assert.notEqual(i, -1);
  assert.equal(args[i + 1], cookies);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('no --cookies arg when nothing is configured or the file is missing', async () => {
  const calls = [];
  ytdlp.__setExecFile(failingExec('ERROR: Video unavailable', calls));
  await assert.rejects(ytdlp.analyze('https://youtu.be/abc123def45'));
  assert.equal(calls[0].includes('--cookies'), false);

  process.env.YTDLP_COOKIES = path.join(os.tmpdir(), 'does-not-exist-cookies.txt');
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(config.getCookiesFile({ configPath: path.join(os.tmpdir(), 'nope.json') }), null);
  } finally {
    console.warn = warn;
  }
});

test('config.json cookiesFile is used when the env var is not set', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-test-'));
  const cookies = path.join(dir, 'cookies.txt');
  fs.writeFileSync(cookies, '# Netscape HTTP Cookie File\n');
  const cfg = path.join(dir, 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({ cookiesFile: cookies }));

  assert.equal(config.getCookiesFile({ env: {}, configPath: cfg }), cookies);
  assert.equal(config.getCookiesFile({ env: {}, configPath: path.join(dir, 'missing.json') }), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

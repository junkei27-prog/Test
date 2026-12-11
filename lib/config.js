const fs = require('fs');
const path = require('path');

/** Local, optional settings. Nothing here is required: the app works without any config.
 *
 *  Sources, in order of precedence:
 *   1. Environment variable  YTDLP_COOKIES=/absolute/path/to/cookies.txt
 *   2. config.json in the project root:  { "cookiesFile": "path/to/cookies.txt" }
 *      (relative paths are resolved from the project root; config.json is git-ignored)
 *
 *  The cookies file must be a Netscape-format cookies.txt exported by the user from
 *  their own browser session. It is passed to yt-dlp as `--cookies <path>`. */

const PROJECT_ROOT = path.join(__dirname, '..');
const DEFAULT_CONFIG_PATH = path.join(PROJECT_ROOT, 'config.json');

function readConfigFile(configPath = DEFAULT_CONFIG_PATH) {
  if (!fs.existsSync(configPath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    console.warn(`[config] ${configPath} 를 읽을 수 없어 무시합니다: ${err.message}`);
    return {};
  }
}

/** Returns the absolute path of a usable cookies file, or null when none is configured
 *  or the configured file does not exist (a warning is logged in that case). */
function getCookiesFile({ env = process.env, configPath = DEFAULT_CONFIG_PATH } = {}) {
  const fromEnv = env.YTDLP_COOKIES && String(env.YTDLP_COOKIES).trim();
  const fromFile = readConfigFile(configPath).cookiesFile;
  const configured = fromEnv || (typeof fromFile === 'string' && fromFile.trim()) || null;
  if (!configured) return null;

  const resolved = path.isAbsolute(configured) ? configured : path.join(PROJECT_ROOT, configured);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    console.warn(`[config] 쿠키 파일을 찾을 수 없어 사용하지 않습니다: ${resolved}`);
    return null;
  }
  return resolved;
}

module.exports = { getCookiesFile, readConfigFile, PROJECT_ROOT };

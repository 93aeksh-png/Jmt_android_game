const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

const root = __dirname;
const scoreFile = process.env.JMT_SCORE_FILE || path.join(root, 'leaderboard.json');
const port = Number(process.env.PORT) || 8080;
let writes = Promise.resolve();

async function readScores() {
  try {
    const data = JSON.parse(await fs.readFile(scoreFile, 'utf8'));
    if (!Array.isArray(data)) throw new Error('Invalid leaderboard data');
    return data;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function ranked(scores) {
  return [...scores].sort((a, b) => b.height - a.height || a.date.localeCompare(b.date));
}

function respond(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw new Error('Request too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const server = http.createServer(async (req, res) => {
  const route = (req.url || '').split('?')[0];
  try {
    if (route === '/api/leaderboard' && req.method === 'GET') {
      await writes;
      return respond(res, 200, ranked(await readScores()).slice(0, 100));
    }
    if (route === '/api/leaderboard' && req.method === 'POST') {
      let body;
      try { body = await readBody(req); } catch { return respond(res, 400, { error: 'Invalid request' }); }
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      const height = body?.height;
      if (!name || [...name].length > 16 || /[\x00-\x1f\x7f]/.test(name) || typeof height !== 'number' || !Number.isFinite(height) || height <= 0) {
        return respond(res, 400, { error: 'Invalid score' });
      }
      const operation = writes.then(async () => {
        const scores = await readScores();
        const index = scores.findIndex(score => score.name.toLocaleLowerCase() === name.toLocaleLowerCase());
        const entry = { name, height, date: new Date().toISOString() };
        if (index < 0) scores.push(entry);
        else if (height > scores[index].height) scores[index] = entry;
        const temp = scoreFile + '.tmp';
        await fs.writeFile(temp, JSON.stringify(scores, null, 2), 'utf8');
        await fs.rename(temp, scoreFile);
        return ranked(scores).slice(0, 100);
      });
      writes = operation.then(() => {}, () => {});
      return respond(res, 200, await operation);
    }
    const files = { '/': ['index.html', 'text/html; charset=utf-8'], '/index.html': ['index.html', 'text/html; charset=utf-8'], '/jmt-logo.png': ['jmt-logo.png', 'image/png'] };
    if (req.method === 'GET' && files[route]) {
      const [file, type] = files[route];
      const data = await fs.readFile(path.join(root, file));
      res.writeHead(200, { 'Content-Type': type });
      return res.end(data);
    }
    respond(res, 404, { error: 'Not found' });
  } catch (error) {
    console.error(error.message);
    if (!res.headersSent) respond(res, 500, { error: 'Could not save or load scores' });
    else res.end();
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`JMT: http://localhost:${port}`);
  if (process.argv.includes('--open') && process.platform === 'win32') {
    require('node:child_process').execFile('explorer.exe', [`http://localhost:${port}`]);
  }
});

/**
 * TexOwl backend integration tests.
 *
 * Spawns the real server on a test port with an isolated DATA_DIR,
 * exercises the full API over HTTP — including a real latexmk compile
 * and SyncTeX round-trip — then cleans up.
 *
 * Requires a working LaTeX toolchain (run `npm run doctor` first).
 * Run:  npm test
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3799;
const BASE = `http://localhost:${PORT}/api`;
const TEST_DATA_DIR = path.join(__dirname, '..', 'data-test');

let server;

const jfetch = async (url, opts = {}) => {
  const resp = await fetch(url, {
    headers: { 'Content-Type': 'application/json', 'X-TexOwl': '1' }, // as TexOwl's own page sends
    ...opts,
  });
  let body = null;
  const ct = resp.headers.get('content-type') || '';
  if (ct.includes('application/json')) body = await resp.json();
  return { status: resp.status, body, headers: resp.headers, resp };
};

before(async () => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });

  server = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR: TEST_DATA_DIR,
      NODE_ENV: 'test',
      LATEX_TIMEOUT: '90000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  // Wait for the server to answer
  const deadline = Date.now() + 15000;
  for (;;) {
    try {
      const { status } = await jfetch(`${BASE}/health`);
      if (status === 200) break;
    } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error('Server did not start within 15s');
    await new Promise((r) => setTimeout(r, 250));
  }
});

after(async () => {
  if (server) {
    server.kill();
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { windowsHide: true });
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------

test('health check responds', async () => {
  const { status, body } = await jfetch(`${BASE}/health`);
  assert.equal(status, 200);
  assert.equal(body.status, 'ok');
});

test('templates endpoint lists all five templates', async () => {
  const { status, body } = await jfetch(`${BASE}/templates`);
  assert.equal(status, 200);
  const ids = body.map((t) => t.id);
  for (const id of ['article', 'report', 'beamer', 'thesis', 'letter']) {
    assert.ok(ids.includes(id), `missing template ${id}`);
  }
});

test('doctor reports a ready environment', async () => {
  const { status, body } = await jfetch(`${BASE}/doctor`);
  assert.equal(status, 200);
  assert.equal(body.data.ready, true, `doctor problems: ${JSON.stringify(body.data.problems)}`);
});

// ---- project lifecycle ----------------------------------------------------

let projectId;

test('create project from article template', async () => {
  const { status, body } = await jfetch(`${BASE}/projects`, {
    method: 'POST',
    body: JSON.stringify({ name: 'API Test Project', template: 'article' }),
  });
  assert.equal(status, 201);
  assert.equal(body.data.name, 'API Test Project');
  assert.equal(body.data.compiler, 'pdflatex');
  projectId = body.data.id;
});

test('project appears in listing', async () => {
  const { body } = await jfetch(`${BASE}/projects`);
  assert.ok(body.data.some((p) => p.id === projectId));
});

test('file tree contains main.tex', async () => {
  const { status, body } = await jfetch(`${BASE}/projects/${projectId}/files`);
  assert.equal(status, 200);
  assert.ok(body.data.some((f) => f.name === 'main.tex'));
});

test('file write/read round-trip', async () => {
  const content = '\\documentclass{article}\n\\title{Sync Target}\n\\begin{document}\n\\maketitle\n\\section{Test}\\label{sec:sync}\nFirst paragraph for synctex.\n\nSecond paragraph on a later line.\n\\end{document}\n';
  const put = await jfetch(`${BASE}/projects/${projectId}/files/main.tex`, {
    method: 'PUT',
    body: JSON.stringify({ content }),
  });
  assert.equal(put.status, 200);

  const get = await jfetch(`${BASE}/projects/${projectId}/files/main.tex`);
  assert.equal(get.status, 200);
  // A file keeps the line ends it has on disk (the template's, here).
  assert.equal(get.body.data.replace(/\r\n/g, '\n'), content);
});

test('completion index exposes project symbols and paths without source text', async () => {
  const { status, body } = await jfetch(`${BASE}/projects/${projectId}/files/completion-index`);
  assert.equal(status, 200);
  assert.ok(body.data.labels.some((item) => item.name === 'sec:sync' && item.file === 'main.tex'));
  assert.ok(body.data.citations.some((item) => item.name === 'sample'));
  assert.ok(body.data.files.tex.includes('main.tex'));
  assert.equal(body.data.stats.truncated, false);
  assert.equal(JSON.stringify(body.data).includes('First paragraph for synctex'), false);
});

test('path traversal is rejected', async () => {
  const { status } = await jfetch(`${BASE}/projects/${projectId}/files/..%2f..%2fsecrets.txt`, {
    method: 'PUT',
    body: JSON.stringify({ content: 'nope' }),
  });
  assert.ok(status === 400 || status === 404, `expected 400/404, got ${status}`);
});

test('nested file create and delete', async () => {
  const post = await jfetch(`${BASE}/projects/${projectId}/files`, {
    method: 'POST',
    body: JSON.stringify({ path: 'chapters/extra.tex' }),
  });
  assert.equal(post.status, 200);

  const del = await jfetch(`${BASE}/projects/${projectId}/files/chapters/extra.tex`, { method: 'DELETE' });
  assert.equal(del.status, 204);

  const get = await jfetch(`${BASE}/projects/${projectId}/files/chapters/extra.tex`);
  assert.equal(get.status, 404);
});

// ---- compile pipeline ------------------------------------------------------

test('compile succeeds and reports metadata', { timeout: 120000 }, async () => {
  const { status, body } = await jfetch(`${BASE}/compile`, {
    method: 'POST',
    body: JSON.stringify({ projectId }),
  });
  assert.equal(status, 200);
  assert.equal(body.data.success, true, `log tail: ${(body.data.log || '').slice(-400)}`);
  assert.equal(body.data.hasPdf, true);
  assert.ok(body.data.durationMs > 0);
});

test('compiled PDF streams as binary', async () => {
  const { resp } = await jfetch(`${BASE}/projects/${projectId}/pdf`);
  assert.equal(resp.status, 200);
  assert.match(resp.headers.get('content-type'), /application\/pdf/);
  const buf = Buffer.from(await resp.arrayBuffer());
  assert.equal(buf.subarray(0, 4).toString(), '%PDF');
});

test('source stays clean — no PDF in project dir', async () => {
  const { body } = await jfetch(`${BASE}/projects/${projectId}/files`);
  assert.ok(!body.data.some((f) => f.name.endsWith('.pdf')), 'build artifacts leaked into source dir');
});

test('second compile is incremental (fast)', { timeout: 60000 }, async () => {
  const t0 = Date.now();
  const { body } = await jfetch(`${BASE}/compile`, {
    method: 'POST',
    body: JSON.stringify({ projectId }),
  });
  assert.equal(body.data.success, true);
  assert.ok(Date.now() - t0 < 10000, `incremental compile took ${Date.now() - t0}ms`);
});

test('broken document fails with a line-numbered error but still serves a PDF', { timeout: 120000 }, async () => {
  await jfetch(`${BASE}/projects/${projectId}/files/main.tex`, {
    method: 'PUT',
    body: JSON.stringify({ content: '\\documentclass{article}\n\\begin{document}\n\\brokenmacro here\n\\end{document}\n' }),
  });
  const { body } = await jfetch(`${BASE}/compile`, {
    method: 'POST',
    body: JSON.stringify({ projectId }),
  });
  assert.equal(body.data.success, false);
  const err = body.data.parsedLog.find((e) => e.type === 'error');
  assert.ok(err, 'no parsed error entry');
  assert.equal(err.line, 3);
  assert.match(err.message, /Undefined control sequence/);
  assert.deepEqual(body.data.missingFiles, []); // not a missing-package error
  // The next test compiles good documents again (and restores the synctex one);
  // compiles are rate-limited to 10 a minute, so no extra recompile here.
});

test('restricted shell escape: allow-listed tools only, no epstopdf warning', { timeout: 120000 }, async () => {
  const findFile = (dir, name) => fs.readdirSync(dir, { withFileTypes: true }).some((e) =>
    e.isDirectory() ? findFile(path.join(dir, e.name), name) : e.name === name);
  const doc = '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n'
    + '\\immediate\\write18{echo pwned > pwned-marker.txt}\nShell test.\n\\end{document}\n';
  await jfetch(`${BASE}/projects/${projectId}/files/main.tex`, {
    method: 'PUT', body: JSON.stringify({ content: doc }),
  });
  const { body } = await jfetch(`${BASE}/compile`, {
    method: 'POST', body: JSON.stringify({ projectId }),
  });
  assert.equal(body.data.success, true);
  assert.match(body.data.log, /restricted \\write18 enabled/);
  assert.ok(!findFile(TEST_DATA_DIR, 'pwned-marker.txt'), 'an arbitrary \\write18 command ran');
  assert.ok(!body.data.parsedLog.some((e) => /Shell escape feature is not enabled/.test(e.message)),
    'epstopdf still reports shell escape as disabled');

  // restore the synctex document used by the following tests
  const good = '\\documentclass{article}\n\\title{Sync Target}\n\\begin{document}\n\\maketitle\nFirst paragraph for synctex.\n\nSecond paragraph on a later line.\n\\end{document}\n';
  await jfetch(`${BASE}/projects/${projectId}/files/main.tex`, {
    method: 'PUT', body: JSON.stringify({ content: good }),
  });
  const again = await jfetch(`${BASE}/compile`, {
    method: 'POST', body: JSON.stringify({ projectId }),
  });
  assert.equal(again.body.data.success, true);
});

test('compile for unknown project returns 404', async () => {
  const { status } = await jfetch(`${BASE}/compile`, {
    method: 'POST',
    body: JSON.stringify({ projectId: 'does-not-exist' }),
  });
  assert.equal(status, 404);
});

// ---- SyncTeX ---------------------------------------------------------------

test('forward search: source line maps to a PDF position', async () => {
  const { status, body } = await jfetch(
    `${BASE}/projects/${projectId}/synctex/view?file=main.tex&line=5`,
  );
  assert.equal(status, 200);
  assert.equal(body.data.page, 1);
  assert.ok(body.data.v > 0 && body.data.v < 800, `v out of range: ${body.data.v}`);
  // Every place of the line comes along, in reading order, the answer among them.
  const { records } = body.data;
  assert.ok(Array.isArray(records) && records.length >= 1);
  assert.ok(records.some((place) => place.x === body.data.x && place.y === body.data.y));
  for (let i = 1; i < records.length; i += 1) {
    const [a, b] = [records[i - 1], records[i]];
    assert.ok(a.page < b.page || (a.page === b.page && a.v <= b.v), 'records in reading order');
  }
});

test('inverse search: PDF position maps back to the source', async () => {
  // First ask forward where line 5 is, then ask backward from that spot
  const fwd = await jfetch(`${BASE}/projects/${projectId}/synctex/view?file=main.tex&line=5`);
  const { page, h, v } = fwd.body.data;

  const { status, body } = await jfetch(
    `${BASE}/projects/${projectId}/synctex/edit?page=${page}&x=${h + 10}&y=${v + 4}`,
  );
  assert.equal(status, 200);
  assert.equal(body.data.file, 'main.tex');
  assert.ok(body.data.line >= 3 && body.data.line <= 8, `round-trip line drifted: ${body.data.line}`);
});

test('synctex answers a bad number with 400, and never with a command line or a folder', async () => {
  const bad = [
    'view?file=main.tex&line=5&column=abc',
    'view?file=main.tex&line=5&column=-1',
    'view?file=main.tex&line=5&column=1.5',
    'view?file=main.tex&line=5&column=3&column=4',
    'view?file=main.tex&line=abc',
    'view?file=main.tex&line=5x',
    'view?file=main.tex&line=0',
    'edit?page=abc&x=100&y=100',
    'edit?page=1x&x=100&y=100',
    'edit?page=0&x=100&y=100',
    'edit?page=1&x=abc&y=100',
    'edit?page=1&x=100&y=12pt',
    'edit?page=1&x=100&y=Infinity',
    'edit?page=1&x=1e999&y=100',
  ];
  for (const query of bad) {
    const { status, body } = await jfetch(`${BASE}/projects/${projectId}/synctex/${query}`);
    assert.equal(status, 400, query);
    const reply = JSON.stringify(body);
    assert.doesNotMatch(reply, /Command failed|synctex (view|edit)|main\.pdf|[A-Za-z]:[\\/]/, query);
    assert.equal(reply.includes(path.basename(TEST_DATA_DIR)), false, query);
    assert.ok(body.message.length < 80, `a plain message: ${body.message}`);
  }
  // A column that is a number is still taken.
  const good = await jfetch(`${BASE}/projects/${projectId}/synctex/view?file=main.tex&line=5&column=3`);
  assert.equal(good.status, 200);
  assert.equal(good.body.data.page, 1);
});

test('search on a landscape page gives and takes positions as the viewer shows the page', async (t) => {
  const tools = (await jfetch(`${BASE}/doctor`)).body.data.tools;
  const lines = [
    '\\documentclass{article}', // 1
    '\\usepackage{pdflscape}', // 2
    '\\begin{document}', // 3
    'Portrait words on the first page.', // 4
    '\\begin{landscape}', // 5
    'Landscape first words.', // 6
    '', // 7
    '\\vspace*{6cm}', // 8
    'Landscape lower words.', // 9
    '\\newpage', // 10
    'Landscape words on a second turned page.', // 11
    '\\end{landscape}', // 12
    'Portrait words on the last page.', // 13
    '\\end{document}', // 14
  ];
  // The three engines record a turned page in three ways; the answers must
  // be the same places.
  const places = {};

  for (const [compiler, name] of [['pdflatex', 'pdfLaTeX'], ['xelatex', 'XeLaTeX'], ['lualatex', 'LuaLaTeX']]) {
    await t.test(name, async (st) => {
      if (!tools.some((tool) => tool.name === compiler && tool.runs)) {
        st.skip(`${name} is not installed here`);
        return;
      }
      const created = await jfetch(`${BASE}/projects`, {
        method: 'POST',
        body: JSON.stringify({ name: `Landscape Sync ${name}`, template: 'article', compiler }),
      });
      assert.equal(created.status, 201);
      const id = created.body.data.id;
      st.after(() => jfetch(`${BASE}/projects/${id}`, { method: 'DELETE' }));
      await jfetch(`${BASE}/projects/${id}/files/main.tex`, {
        method: 'PUT', body: JSON.stringify({ content: `${lines.join('\n')}\n` }),
      });
      const compiled = await jfetch(`${BASE}/compile`, { method: 'POST', body: JSON.stringify({ projectId: id }) });
      if (!compiled.body.data.success && /pdflscape\.sty/.test(compiled.body.data.log || '')) {
        st.skip('pdflscape is not installed here');
        return;
      }
      assert.equal(compiled.body.data.success, true, (compiled.body.data.log || '').slice(-600));

      // The page is US letter (612 x 792 points) and is shown turned: 792 wide, 612 high.
      const shown = 'rotation=90&pw=612&ph=792';
      const view = async (line, how = shown) => (await jfetch(
        `${BASE}/projects/${id}/synctex/view?file=main.tex&line=${line}&${how}`,
      )).body.data;
      const first = await view(6);
      const lower = await view(9);
      const second = await view(11);
      places[compiler] = { first, lower, second };
      assert.equal(first.page, 2);
      assert.equal(lower.page, 2);
      assert.equal(second.page, 3);
      // Where the words are in the PDF, measured with the viewer: the text
      // starts 119 points from the left of the turned page and the first
      // baseline is 144 points down.
      assert.ok(Math.abs(first.h - 119.3) < 4, `starts at the left margin of the turned page: ${first.h}`);
      assert.ok(Math.abs(first.v - 146) < 5, `on the first line of the turned page: ${first.v}`);
      assert.ok(first.width > 300, 'a text line, as wide as the turned page body');
      assert.ok(Math.abs(lower.v - first.v - 6 * 28.35) < 40, `6 cm lower on the page: ${first.v} -> ${lower.v}`);
      assert.ok(lower.h >= first.h - 1 && lower.h < first.h + 120, `starts in the same line of text: ${lower.h}`);
      assert.ok(Math.abs(second.v - first.v) < 2, `the next turned page is laid out the same: ${second.v}`);
      for (const place of [first, lower, second]) {
        assert.ok(place.h + place.width < 792, 'inside the turned page\'s width');
        assert.ok(place.v < 612, 'inside the turned page\'s height');
        assert.ok(place.height < 30, `marks one line, not all the turned contents: ${place.height}`);
        assert.ok(Math.abs(place.y - (place.v - 2)) < 3, `the place found is on the marked line: ${place.y}`);
      }

      // Without the turn the same line is reported outside the paper (as SyncTeX records it).
      const raw = await view(6, '');
      assert.ok(raw.h + raw.width > 700, 'SyncTeX itself places the line beyond the right edge');

      // A double-click on the words, where the viewer shows them.
      for (const [place, page, line] of [[first, 2, 6], [lower, 2, 9], [second, 3, 11]]) {
        const back = await jfetch(
          `${BASE}/projects/${id}/synctex/edit?page=${page}&x=${place.h + 30}&y=${place.v - 3}&${shown}`,
        );
        assert.equal(back.status, 200);
        assert.equal(back.body.data.file, 'main.tex');
        assert.equal(back.body.data.line, line);
      }

      // The pages before and after are not turned and are not touched.
      for (const [line, page] of [[4, 1], [13, 4]]) {
        const upright = await view(line, '');
        assert.equal(upright.page, page);
        assert.ok(Math.abs(upright.h - 133.8) < 4, `at the left margin of an upright page: ${upright.h}`);
        const back = await jfetch(
          `${BASE}/projects/${id}/synctex/edit?page=${page}&x=${upright.h + 30}&y=${upright.v - 3}`,
        );
        assert.equal(back.body.data.line, line);
      }
    });
  }

  for (const [compiler, found] of Object.entries(places)) {
    const base = places.pdflatex;
    if (!base || compiler === 'pdflatex') continue;
    // (h of a line marked at the place found depends on the engine's fonts.)
    for (const [what, key] of [['first', 'h'], ['first', 'v'], ['lower', 'v'], ['second', 'v']]) {
      assert.ok(
        Math.abs(found[what][key] - base[what][key]) < 3,
        `${compiler} and pdflatex agree on ${what}.${key}: ${found[what][key]} / ${base[what][key]}`,
      );
    }
  }
});

test('synctex on uncompiled project returns 404', async () => {
  const created = await jfetch(`${BASE}/projects`, {
    method: 'POST',
    body: JSON.stringify({ name: 'Never Compiled', template: 'letter' }),
  });
  const freshId = created.body.data.id;
  const { status } = await jfetch(`${BASE}/projects/${freshId}/synctex/view?file=main.tex&line=1`);
  assert.equal(status, 404);
  await jfetch(`${BASE}/projects/${freshId}`, { method: 'DELETE' });
});

// ---- Overleaf-parity file features ----------------------------------------

test('multi-file upload into a folder', async () => {
  const fd = new FormData();
  fd.append('files', new Blob(['alpha']), 'a.txt');
  fd.append('files', new Blob(['\\section{b}']), 'b.tex');
  fd.append('files', new Blob(['# Safe Markdown']), 'docs/readme.md');
  fd.append('files', new Blob(['\\begin{thebibliography}{1}\\end{thebibliography}']), 'docs/references.bbl');
  fd.append('files', new Blob(['% documented LaTeX source']), 'package/elsarticle.dtx');
  fd.append('files', new Blob(['\\input docstrip']), 'package/elsarticle.ins');
  fd.append('files', new Blob(['generated state']), 'build/main.aux');
  fd.append('files', new Blob(['generated log']), 'build/main.log');
  fd.append('files', new Blob(['not-allowed']), 'evil.exe');
  fd.append('path', 'uploads');

  const resp = await fetch(`${BASE}/projects/${projectId}/files/upload`, { method: 'POST', headers: { 'X-TexOwl': '1' }, body: fd });
  const body = await resp.json();
  assert.equal(resp.status, 200);
  assert.deepEqual(body.saved.sort(), [
    'uploads/a.txt', 'uploads/b.tex', 'uploads/docs/readme.md', 'uploads/docs/references.bbl',
    'uploads/package/elsarticle.dtx', 'uploads/package/elsarticle.ins',
  ]);
  assert.equal(body.ignored.length, 2);
  assert.ok(body.ignored.every((item) => /build artifact/i.test(item.reason)));
  assert.equal(body.rejected.length, 1);
  assert.match(body.rejected[0].name, /evil\.exe/);
});

test('file download disposition', async () => {
  const resp = await fetch(`${BASE}/projects/${projectId}/files/main.tex?download=1`);
  assert.equal(resp.status, 200);
  assert.match(resp.headers.get('content-disposition') || '', /attachment; filename="main\.tex"/);
});

test('set main document via project update', async () => {
  const put = await jfetch(`${BASE}/projects/${projectId}`, {
    method: 'PUT', body: JSON.stringify({ main_file: 'uploads/b.tex' }),
  });
  assert.equal(put.status, 200);
  assert.equal(put.body.data.main_file, 'uploads/b.tex');
  // restore
  await jfetch(`${BASE}/projects/${projectId}`, {
    method: 'PUT', body: JSON.stringify({ main_file: 'main.tex' }),
  });
});

test('clean rebuild recompiles from scratch', { timeout: 120000 }, async () => {
  const staleBuildFile = path.join(TEST_DATA_DIR, 'builds', projectId, 'stale-output.tmp');
  fs.writeFileSync(staleBuildFile, 'must be removed by a clean rebuild');
  const { body } = await jfetch(`${BASE}/compile`, {
    method: 'POST', body: JSON.stringify({ projectId, clean: true }),
  });
  assert.equal(body.data.success, true);
  assert.equal(body.data.clean, true);
  assert.equal(fs.existsSync(staleBuildFile), false);
});

test('folder rename keeps child DB rows and disk in sync', async () => {
  const mv = await jfetch(`${BASE}/projects/${projectId}/files/uploads/move`, {
    method: 'PATCH', body: JSON.stringify({ newPath: 'attachments' }),
  });
  assert.equal(mv.status, 200);
  const tree = await jfetch(`${BASE}/projects/${projectId}/files`);
  const folder = tree.body.data.find((n) => n.name === 'attachments');
  assert.ok(folder, 'renamed folder missing');
  assert.ok(folder.children.some((c) => c.path === 'attachments/a.txt'));
});

// ---- security regressions (from the adversarial review) -------------------

test('create rejects executable web types and unsafe names', async () => {
  for (const badPath of ['payload.html', 'payload.xml', 'payload.svg', 'CON.tex', '.hidden.tex', '-flag.tex']) {
    const { status } = await jfetch(`${BASE}/projects/${projectId}/files`, {
      method: 'POST', body: JSON.stringify({ path: badPath }),
    });
    assert.equal(status, 400, `${badPath} should be rejected`);
  }
});

test('rename preserves a file extension', async () => {
  const created = await jfetch(`${BASE}/projects/${projectId}/files`, {
    method: 'POST', body: JSON.stringify({ path: 'rename-me.tex' }),
  });
  assert.equal(created.status, 200);

  const changedType = await jfetch(`${BASE}/projects/${projectId}/files/rename-me.tex/move`, {
    method: 'PATCH', body: JSON.stringify({ newPath: 'rename-me.html' }),
  });
  assert.equal(changedType.status, 400);
  assert.match(changedType.body.message, /extensions cannot be changed/i);

  const renamed = await jfetch(`${BASE}/projects/${projectId}/files/rename-me.tex/move`, {
    method: 'PATCH', body: JSON.stringify({ newPath: 'renamed.tex' }),
  });
  assert.equal(renamed.status, 200);
});

test('upload verifies signatures, rejects active formats, and refuses overwrite', async () => {
  const bad = new FormData();
  bad.append('files', new Blob(['<script>alert(1)</script>']), 'pretend.png');
  bad.append('files', new Blob(['<svg onload="alert(1)"></svg>']), 'active.svg');
  const badResp = await fetch(`${BASE}/projects/${projectId}/files/upload`, { method: 'POST', headers: { 'X-TexOwl': '1' }, body: bad });
  const badBody = await badResp.json();
  assert.equal(badResp.status, 400);
  assert.equal(badBody.rejected.length, 2);
  assert.ok(badBody.rejected.some((item) => /do not match/i.test(item.reason)));

  const overwrite = new FormData();
  overwrite.append('files', new Blob(['replacement']), 'a.txt');
  overwrite.append('path', 'attachments');
  const overwriteResp = await fetch(`${BASE}/projects/${projectId}/files/upload`, { method: 'POST', headers: { 'X-TexOwl': '1' }, body: overwrite });
  const overwriteBody = await overwriteResp.json();
  assert.equal(overwriteResp.status, 400);
  assert.match(overwriteBody.message, /already exists/i);

  const original = await jfetch(`${BASE}/projects/${projectId}/files/attachments/a.txt`);
  assert.equal(original.body.data, 'alpha');
});

test('traversal-crafted projectId is rejected on file routes', async () => {
  const evil = encodeURIComponent('../../anything');
  const { status } = await jfetch(`${BASE}/projects/${evil}/files/x.txt`, {
    method: 'PUT',
    body: JSON.stringify({ content: 'nope' }),
  });
  assert.ok(status === 400 || status === 404, `expected 400/404, got ${status}`);
});

test('compile target with traversal or flag-looking name is rejected', async () => {
  for (const bad of ['../../../evil.tex', '-shell-escape']) {
    const { status } = await jfetch(`${BASE}/compile`, {
      method: 'POST',
      body: JSON.stringify({ projectId, file: bad }),
    });
    assert.equal(status, 400, `"${bad}" should be rejected, got ${status}`);
  }
});

test('main_file update with traversal is rejected', async () => {
  const { status } = await jfetch(`${BASE}/projects/${projectId}`, {
    method: 'PUT',
    body: JSON.stringify({ main_file: '../../outside.tex' }),
  });
  assert.equal(status, 400);
});

test('unknown template is rejected on create', async () => {
  const { status } = await jfetch(`${BASE}/projects`, {
    method: 'POST',
    body: JSON.stringify({ name: 'Bad', template: '../../../etc' }),
  });
  assert.equal(status, 400);
});

test('WS autosave rejects traversal projectId and unknown projects', async () => {
  const { default: WebSocket } = await import('ws');
  const reply = (payload) => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
    const timer = setTimeout(() => { ws.close(); reject(new Error('WS timeout')); }, 5000);
    ws.on('open', () => ws.send(JSON.stringify(payload)));
    ws.on('message', (msg) => { clearTimeout(timer); ws.close(); resolve(JSON.parse(msg)); });
    ws.on('error', reject);
  });

  const evil = await reply({
    type: 'save', projectId: '../../../../pwn', path: 'x.txt', content: 'nope',
  });
  assert.equal(evil.type, 'error');

  const unknown = await reply({
    type: 'save', projectId: '00000000-0000-0000-0000-000000000000', path: 'x.txt', content: 'nope',
  });
  assert.equal(unknown.type, 'error');

  const legit = await reply({
    type: 'save', projectId, path: 'ws-ok.txt', content: 'fine',
  });
  assert.equal(legit.type, 'saved');

  const activeType = await reply({
    type: 'save', projectId, path: 'payload.html', content: '<script>alert(1)</script>',
  });
  assert.equal(activeType.type, 'error');
});

test('cross-origin requests from non-local origins get no CORS grant', async () => {
  const resp = await fetch(`${BASE}/projects`, {
    headers: { Origin: 'https://evil.example.com' },
  });
  assert.equal(resp.headers.get('access-control-allow-origin'), null);
});

test('TeX install routes refuse requests that are not from TexOwl', async () => {
  const body = JSON.stringify({ packages: ['chemfig'] });
  // A plain form-style request from another site carries no X-TexOwl header
  let r = await fetch(`${BASE}/tex/packages/install`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  assert.equal(r.status, 403);
  // The header is not enough when the browser says the page is elsewhere
  r = await fetch(`${BASE}/tex/packages/install`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TexOwl': '1', Origin: 'https://evil.example.com' }, body,
  });
  assert.equal(r.status, 403);
  for (const path of ['install', 'fix', 'packages/common', 'packages/resolve']) {
    r = await fetch(`${BASE}/tex/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'plan=full&acceptLicense=true' });
    assert.equal(r.status, 403, path);
  }
});

test('TeX install routes validate their input', async () => {
  const post = (path, payload) => fetch(`${BASE}/tex/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TexOwl': '1', Origin: 'http://localhost:5173' }, body: JSON.stringify(payload),
  });
  assert.equal((await post('packages/install', { packages: ['--evil'] })).status, 400);
  assert.equal((await post('packages/install', { packages: ['a b'] })).status, 400);
  assert.equal((await post('packages/install', { packages: [] })).status, 400);
  assert.equal((await post('install', { plan: 'full' })).status, 400); // no license acceptance
  assert.equal((await post('install', { plan: 'everything', acceptLicense: true })).status, 400);
  assert.equal((await post('fix', { action: 'rm -rf /' })).status, 400);
  assert.equal((await post('packages/resolve', { files: ['../x.sty'] })).status, 400);
  assert.equal((await fetch(`${BASE}/tex/jobs/not-a-job`)).status, 404);
});

test('TeX status reports a ready, test-compiled installation', { timeout: 180000 }, async () => {
  const { status, body } = await jfetch(`${BASE}/tex/status`);
  assert.equal(status, 200);
  assert.equal(body.data.status, 'ready', JSON.stringify(body.data.issues));
  assert.equal(body.data.smokeTest.ok, true);
  assert.ok(body.data.plans.lite.steps.length > 0 && body.data.plans.full.steps.length > 0);
  const resolved = await fetch(`${BASE}/tex/packages/resolve`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TexOwl': '1' },
    body: JSON.stringify({ files: ['chemfig.sty', 'my-own-style-xyz.sty'] }),
  }).then((r) => r.json());
  assert.equal(resolved.data.results[0].package, 'chemfig');
  assert.ok(resolved.data.results[1].error);
});

test('main file in a subdirectory compiles and serves its PDF', { timeout: 120000 }, async () => {
  const created = await jfetch(`${BASE}/projects`, {
    method: 'POST', body: JSON.stringify({ name: 'Subdir Main', template: 'article' }),
  });
  const subId = created.body.data.id;
  const doc = '\\documentclass{article}\n\\begin{document}\n\\input{Introduction}\n\\input{shared-note}\n\\end{document}\n';
  await jfetch(`${BASE}/projects/${subId}/files/chapters/Introduction.tex`, {
    method: 'PUT', body: JSON.stringify({ content: 'Sibling input works.\n' }),
  });
  await jfetch(`${BASE}/projects/${subId}/files/shared/shared-note.tex`, {
    method: 'PUT', body: JSON.stringify({ content: 'Recursive project input works.\n' }),
  });
  await jfetch(`${BASE}/projects/${subId}/files/chapters/root.tex`, {
    method: 'PUT', body: JSON.stringify({ content: doc }),
  });
  const { body } = await jfetch(`${BASE}/compile`, {
    method: 'POST', body: JSON.stringify({ projectId: subId, file: 'chapters/root.tex' }),
  });
  assert.equal(body.data.success, true, `log tail: ${(body.data.log || '').slice(-300)}`);
  const pdf = await jfetch(`${BASE}/projects/${subId}/pdf?file=${encodeURIComponent('chapters/root.tex')}`);
  assert.equal(pdf.status, 200);
  await jfetch(`${BASE}/projects/${subId}`, { method: 'DELETE' });
});

test('Git history API names, compares, previews, restores, and backs up a file', async () => {
  const historyPath = 'history-route.tex';
  await jfetch(`${BASE}/projects/${projectId}/files`, {
    method: 'POST', body: JSON.stringify({ path: historyPath }),
  });
  await jfetch(`${BASE}/projects/${projectId}/files/${historyPath}`, {
    method: 'PUT', body: JSON.stringify({ content: 'Old history text\n' }),
  });
  const oldVersion = await jfetch(`${BASE}/projects/${projectId}/history/checkpoints`, {
    method: 'POST', body: JSON.stringify({ label: 'Before API history edit' }),
  });
  assert.equal(oldVersion.status, 201);
  assert.equal(oldVersion.body.data.label, 'Before API history edit');

  await jfetch(`${BASE}/projects/${projectId}/files/${historyPath}`, {
    method: 'PUT', body: JSON.stringify({ content: 'New history text\n' }),
  });
  await jfetch(`${BASE}/projects/${projectId}/history/checkpoints`, {
    method: 'POST', body: JSON.stringify({}),
  });

  const listing = await jfetch(`${BASE}/projects/${projectId}/history?limit=20`);
  assert.equal(listing.status, 200);
  assert.ok(listing.body.data.some((revision) => revision.label === 'Before API history edit'));

  const historical = await jfetch(
    `${BASE}/projects/${projectId}/history/${oldVersion.body.data.id}/file?path=${encodeURIComponent(historyPath)}`,
  );
  assert.equal(historical.body.data.content.replace(/\r\n/g, '\n'), 'Old history text\n');

  const comparison = await jfetch(
    `${BASE}/projects/${projectId}/history/${oldVersion.body.data.id}/diff?path=${encodeURIComponent(historyPath)}`,
  );
  assert.match(comparison.body.data.patch, /New history text/);

  const restored = await jfetch(`${BASE}/projects/${projectId}/history/${oldVersion.body.data.id}/restore`, {
    method: 'POST', body: JSON.stringify({ path: historyPath }),
  });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.data.generation, 1);
  const restoredFile = await jfetch(`${BASE}/projects/${projectId}/files/${historyPath}`);
  assert.equal(restoredFile.body.data.replace(/\r\n/g, '\n'), 'Old history text\n');

  const backup = await jfetch(`${BASE}/projects/${projectId}/history/backup`, { method: 'POST' });
  assert.equal(backup.status, 200);
  assert.equal(backup.body.data.driver, 'filesystem');
  assert.ok(fs.existsSync(path.join(TEST_DATA_DIR, 'object-store', 'repositories', projectId, 'latest.bundle')));
});

// ---- teardown of the main project -----------------------------------------

test('cloud folder sync: mirror, outside edits, import, keep, rename, delete', { timeout: 60000 }, async () => {
  const SYNC_ROOT = path.join(__dirname, '..', 'sync-test-root');
  fs.rmSync(SYNC_ROOT, { recursive: true, force: true });
  const H = { 'Content-Type': 'application/json', 'X-TexOwl': '1', Origin: 'http://localhost:5173' };
  const post = (url, body = {}) => fetch(`${BASE}${url}`, { method: 'POST', headers: H, body: JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, body: await r.json() }));
  const status = () => jfetch(`${BASE}/sync/projects/${projectId}`).then((r) => r.body.data);
  const syncNow = () => post(`/sync/projects/${projectId}`).then((r) => r.body.data);
  const putFile = (p, content) => jfetch(`${BASE}/projects/${projectId}/files/${p}`, { method: 'PUT', body: JSON.stringify({ content }) });
  const projectFile = (p) => fs.readFileSync(path.join(TEST_DATA_DIR, 'projects', projectId, p), 'utf8');

  try {
    // Not set up, and only TexOwl's own page may change it
    assert.equal((await jfetch(`${BASE}/sync`)).body.data.settings.root, null);
    const forged = await fetch(`${BASE}/sync/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root: SYNC_ROOT }) });
    assert.equal(forged.status, 403);
    assert.equal((await post('/sync/settings', { root: 'relative/folder' })).status, 400);
    assert.equal((await post('/sync/settings', { root: path.parse(SYNC_ROOT).root })).status, 400);
    assert.equal((await post('/sync/settings', { root: path.join(TEST_DATA_DIR, 'inside') })).status, 400);
    assert.equal((await post('/sync/settings', { root: SYNC_ROOT, includePdf: true, includeHistory: true })).status, 200);

    // First sync: a readable folder named after the project
    await putFile('main.tex', '\\documentclass{article}\n\\begin{document}\nVersion one.\n\\end{document}\n');
    let s = await syncNow();
    assert.equal(s.error, null);
    const folder = path.join(SYNC_ROOT, 'API Test Project');
    assert.equal(s.folder, folder);
    assert.match(fs.readFileSync(path.join(folder, 'main.tex'), 'utf8'), /Version one/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(folder, '.texowl', 'project.json'), 'utf8')).projectId, projectId);
    assert.ok(fs.statSync(path.join(folder, '.texowl', 'history.bundle')).size > 0);
    assert.ok(!fs.existsSync(path.join(folder, '.git')), 'never a live Git repo in the cloud folder');

    // Edited in TexOwl -> written to the folder
    await putFile('main.tex', '\\documentclass{article}\n\\begin{document}\nVersion two.\n\\end{document}\n');
    s = await syncNow();
    assert.match(fs.readFileSync(path.join(folder, 'main.tex'), 'utf8'), /Version two/);
    assert.deepEqual(s.pending, []);

    // Edited outside TexOwl -> reported, never overwritten
    fs.writeFileSync(path.join(folder, 'main.tex'), '\\documentclass{article}\n\\begin{document}\nEdited on the laptop.\n\\end{document}\n');
    fs.mkdirSync(path.join(folder, 'chapters'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'chapters', 'notes.tex'), 'New chapter from the cloud.\n');
    fs.writeFileSync(path.join(folder, 'tool.exe'), 'MZ not a project file');
    s = await status();
    assert.equal(s.syncing, false, 'a status check is not a running sync');
    const byPath = Object.fromEntries(s.pending.map((p) => [p.path, p]));
    assert.deepEqual(byPath['main.tex'], { path: 'main.tex', change: 'modified', conflict: false });
    assert.deepEqual(byPath['chapters/notes.tex'], { path: 'chapters/notes.tex', change: 'added', conflict: false });
    assert.equal(byPath['tool.exe'], undefined, 'non-project file types are ignored');
    await syncNow();
    assert.match(fs.readFileSync(path.join(folder, 'main.tex'), 'utf8'), /Edited on the laptop/);

    // Import: the project takes the folder versions, saved as a checkpoint
    const imported = await post(`/sync/projects/${projectId}/resolve`, { paths: ['main.tex', 'chapters/notes.tex'], action: 'import' });
    assert.equal(imported.status, 200);
    assert.deepEqual(imported.body.data.pending, []);
    assert.equal(imported.body.data.syncing, false);
    assert.match(projectFile('main.tex'), /Edited on the laptop/);
    assert.match(projectFile('chapters/notes.tex'), /New chapter/);
    const hist = await jfetch(`${BASE}/projects/${projectId}/history`);
    assert.match(hist.body.data[0].message, /Import 2 changes from the sync folder/);

    // Keep the TexOwl version: the folder copy is moved aside, not deleted
    fs.writeFileSync(path.join(folder, 'main.tex'), 'unwanted outside edit\n');
    const kept = await post(`/sync/projects/${projectId}/resolve`, { paths: ['main.tex'], action: 'keep' });
    assert.equal(kept.status, 200);
    assert.match(fs.readFileSync(path.join(folder, 'main.tex'), 'utf8'), /Edited on the laptop/);
    const replacedRoot = path.join(folder, '.texowl', 'replaced');
    const stamp = fs.readdirSync(replacedRoot)[0];
    assert.equal(fs.readFileSync(path.join(replacedRoot, stamp, 'main.tex'), 'utf8'), 'unwanted outside edit\n');

    // Deleted in TexOwl -> deleted in the folder (with its empty directory)
    await jfetch(`${BASE}/projects/${projectId}/files/chapters`, { method: 'DELETE' });
    await syncNow();
    assert.ok(!fs.existsSync(path.join(folder, 'chapters')));

    // Renamed project -> renamed folder
    await jfetch(`${BASE}/projects/${projectId}`, { method: 'PUT', body: JSON.stringify({ name: 'Thesis: Final / v2' }) });
    s = await syncNow();
    assert.equal(s.folder, path.join(SYNC_ROOT, 'Thesis Final v2'));
    assert.ok(!fs.existsSync(folder));
    await jfetch(`${BASE}/projects/${projectId}`, { method: 'PUT', body: JSON.stringify({ name: 'API Test Project' }) });

    // Turned off for this project: nothing more is written
    s = (await post(`/sync/projects/${projectId}`, { enabled: false })).body.data;
    assert.equal(s.enabled, false);
    assert.equal((await post(`/sync/projects/${projectId}/resolve`, { paths: ['x'], action: 'delete' })).status, 400);
  } finally {
    await post('/sync/disconnect');
    await new Promise((r) => setTimeout(r, 200));
    fs.rmSync(SYNC_ROOT, { recursive: true, force: true });
  }
});

test('import: a zip becomes a project; GitHub input is validated', { timeout: 180000 }, async () => {
  const { default: archiver } = await import('archiver');
  const zipOf = (files) => new Promise((resolve, reject) => {
    const archive = archiver('zip');
    const chunks = [];
    archive.on('data', (c) => chunks.push(c));
    archive.on('end', () => resolve(Buffer.concat(chunks)));
    archive.on('error', reject);
    for (const [name, content] of Object.entries(files)) archive.append(content, { name });
    archive.finalize();
  });
  const upload = (buffer, fileName, fields = {}, headers = { 'X-TexOwl': '1' }) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    form.append('file', new Blob([buffer]), fileName);
    return fetch(`${BASE}/projects/import/upload`, { method: 'POST', headers, body: form })
      .then(async (r) => ({ status: r.status, body: await r.json() }));
  };

  const zip = await zipOf({
    'overleaf-paper/main.tex': '% !TEX program = xelatex\n\\documentclass{article}\n\\begin{document}\n\\input{sections/intro}\n\\end{document}\n',
    'overleaf-paper/sections/intro.tex': 'Imported intro.\n',
    'overleaf-paper/figure.svg': '<svg/>',
  });

  // Same CSRF guard as other machine actions
  assert.equal((await upload(zip, 'paper.zip', {}, {})).status, 403);

  const res = await upload(zip, 'overleaf-paper.zip');
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const imported = res.body.data;
  try {
    assert.equal(imported.name, 'overleaf paper');
    assert.equal(imported.main_file, 'main.tex');
    assert.equal(imported.compiler, 'xelatex');
    assert.equal(res.body.imported, 2);
    assert.deepEqual(res.body.skipped, [{ path: 'figure.svg', reason: 'file type not supported', kind: 'type' }]);

    const files = await jfetch(`${BASE}/projects/${imported.id}/files`);
    const paths = JSON.stringify(files.body);
    assert.match(paths, /sections/);
    const intro = await jfetch(`${BASE}/projects/${imported.id}/files/sections/intro.tex`);
    assert.match(JSON.stringify(intro.body), /Imported intro/);
    const history = await jfetch(`${BASE}/projects/${imported.id}/history`);
    assert.equal(history.status, 200);
  } finally {
    await jfetch(`${BASE}/projects/${imported.id}`, { method: 'DELETE' });
  }

  // A single .tex file, a named project
  const single = await upload(Buffer.from('\\documentclass{article}\\begin{document}One\\end{document}'), 'note.tex', { name: 'Quick note' });
  assert.equal(single.status, 201);
  assert.equal(single.body.data.name, 'Quick note');
  await jfetch(`${BASE}/projects/${single.body.data.id}`, { method: 'DELETE' });

  // Nothing usable / not a zip
  assert.equal((await upload(await zipOf({ 'a.svg': '<svg/>' }), 'x.zip')).status, 400);
  assert.equal((await upload(Buffer.from('hello'), 'x.zip')).status, 400);
  assert.equal((await upload(Buffer.from('hello'), 'x.rar')).status, 400);

  // GitHub: input is checked before anything is downloaded
  const gh = (body) => fetch(`${BASE}/projects/import/github`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TexOwl': '1' }, body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json() }));
  assert.equal((await gh({ url: 'https://gitlab.com/a/b' })).status, 400);
  assert.equal((await gh({ url: 'octo/paper', branch: '--upload-pack=evil' })).status, 400);
  assert.equal((await gh({ url: 'octo/paper', token: 'not a token!' })).status, 400);

  // EPS figures are imported, compiled through a build-folder cache, and never
  // leave a "-eps-converted-to.pdf" copy in the source tree.
  const eps = '%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 100 40\nnewpath 0 0 moveto 100 40 lineto stroke\nshowpage\n';
  const epsZip = await zipOf({
    'main.tex': '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n\\includegraphics{figures/line.eps}\n\\end{document}\n',
    'figures/line.eps': eps,
    'figures/fake.eps': 'not postscript',
  });
  const epsProject = await upload(epsZip, 'eps.zip');
  assert.equal(epsProject.status, 201, JSON.stringify(epsProject.body));
  const epsId = epsProject.body.data.id;
  try {
    assert.equal(epsProject.body.imported, 2);
    assert.match(JSON.stringify(epsProject.body.skipped), /figures\/fake\.eps/);
    let compiled = await jfetch(`${BASE}/compile`, { method: 'POST', body: JSON.stringify({ projectId: epsId }) });
    if (compiled.status === 429) {
      // The suite compiles a lot; wait out the 10-per-minute window once.
      const wait = Number(compiled.headers.get('ratelimit-reset') || 60);
      await new Promise((r) => setTimeout(r, (wait + 1) * 1000));
      compiled = await jfetch(`${BASE}/compile`, { method: 'POST', body: JSON.stringify({ projectId: epsId }) });
    }
    assert.equal(compiled.status, 200, JSON.stringify(compiled.body));
    assert.equal(compiled.body.data.success, true, compiled.body.data.log?.slice(-1500));
    assert.match(compiled.body.data.log, /Output file is already uptodate/);
    const tree = JSON.stringify((await jfetch(`${BASE}/projects/${epsId}/files`)).body);
    assert.doesNotMatch(tree, /eps-converted-to/);
    assert.ok(fs.existsSync(path.join(TEST_DATA_DIR, 'builds', epsId, 'eps-cache', 'figures', 'line-eps-converted-to.pdf')));
  } finally {
    await jfetch(`${BASE}/projects/${epsId}`, { method: 'DELETE' });
  }

  // A figure bigger than the old 10 MB limit is imported, and can be uploaded
  // into a project from the file tree as well.
  const bigEps = `%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\n${'% padding\n'.repeat(1_200_000)}showpage\n`;
  assert.ok(bigEps.length > 11 * 1024 * 1024);
  const bigProject = await upload(await zipOf({
    'main.tex': '\\documentclass{article}\\usepackage{graphicx}\\begin{document}\\includegraphics{figs/fig15.eps}\\end{document}\n',
    'figs/fig15.eps': bigEps,
  }), 'big.zip');
  assert.equal(bigProject.status, 201, JSON.stringify(bigProject.body));
  const bigId = bigProject.body.data.id;
  try {
    assert.equal(bigProject.body.imported, 2);
    assert.deepEqual(bigProject.body.skipped, []);
    const download = await fetch(`${BASE}/projects/${bigId}/files/figs/fig15.eps?download=1`);
    assert.equal(download.status, 200);
    assert.equal((await download.arrayBuffer()).byteLength, bigEps.length);

    const form = new FormData();
    form.append('files', new Blob([bigEps]), 'second.eps');
    const uploaded = await fetch(`${BASE}/projects/${bigId}/files/upload`, { method: 'POST', headers: { 'X-TexOwl': '1' }, body: form });
    const uploadedBody = await uploaded.json();
    assert.equal(uploaded.status, 200, JSON.stringify(uploadedBody));
    assert.deepEqual(uploadedBody.saved, ['second.eps']);
  } finally {
    await jfetch(`${BASE}/projects/${bigId}`, { method: 'DELETE' });
  }
});

test('editing a file updates the project last-modified time', async () => {
  const before = (await jfetch(`${BASE}/projects/${projectId}`)).body.data.updated_at;
  await new Promise((r) => setTimeout(r, 1100)); // SQLite timestamps have 1 s resolution
  const put = await jfetch(`${BASE}/projects/${projectId}/files/main.tex`, {
    method: 'PUT', body: JSON.stringify({ content: String.raw`\documentclass{article}\begin{document}Touched\end{document}` }),
  });
  assert.equal(put.status, 200);
  const after = (await jfetch(`${BASE}/projects/${projectId}`)).body.data.updated_at;
  assert.ok(after > before, `${after} should be later than ${before}`);
});

test('project delete removes DB row, files, and builds', async () => {
  const del = await jfetch(`${BASE}/projects/${projectId}`, { method: 'DELETE' });
  assert.equal(del.status, 204);

  const { status } = await jfetch(`${BASE}/projects/${projectId}`);
  assert.equal(status, 404);

  assert.ok(!fs.existsSync(path.join(TEST_DATA_DIR, 'projects', projectId)), 'project dir still on disk');
  assert.ok(!fs.existsSync(path.join(TEST_DATA_DIR, 'builds', projectId)), 'build dir still on disk');
  assert.ok(!fs.existsSync(path.join(TEST_DATA_DIR, 'repositories', `${projectId}.git`)), 'Git history still on disk');
  assert.ok(!fs.existsSync(path.join(TEST_DATA_DIR, 'object-store', 'repositories', projectId)), 'history backup still on disk');
});

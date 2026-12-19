/**
 * "Open with TexOwl": opening a .tex file from the computer.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', 'data-test-openfile');
let server;

async function start() {
  fs.rmSync(ROOT, { recursive: true, force: true });
  const port = 3789;
  server = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(port), DATA_DIR: path.join(ROOT, 'data'), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const base = `http://127.0.0.1:${port}/api`;
  const deadline = Date.now() + 15000;
  for (;;) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error('Server did not start within 15s');
    await new Promise((r) => setTimeout(r, 250));
  }
  return async (url, { method = 'GET', body, local = true } = {}) => {
    const resp = await fetch(`${base}${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(local ? { 'X-TexOwl': '1' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await resp.text();
    return { status: resp.status, body: text ? JSON.parse(text) : null };
  };
}

after(async () => {
  if (server && server.exitCode === null) {
    await new Promise((resolve) => { server.once('exit', resolve); server.kill(); });
  }
  fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

test('opening a .tex file makes its folder a project, edited in place', async () => {
  const call = await start();
  const paper = path.join(ROOT, 'Papers', 'Thesis');
  write(path.join(paper, 'thesis.tex'), '\\documentclass{report}\n\\usepackage{fontspec}\n\\begin{document}\n\\input{chapters/intro}\n\\end{document}\n');
  write(path.join(paper, 'chapters', 'intro.tex'), '% !TEX root = ../thesis.tex\n\\chapter{Intro}\n');
  write(path.join(paper, 'thesis.aux'), 'build file');

  // Guards: local page only, full paths, LaTeX files only.
  assert.equal((await call('/projects/open-file', { method: 'POST', local: false, body: { path: path.join(paper, 'thesis.tex') } })).status, 403);
  assert.equal((await call('/projects/open-file', { method: 'POST', body: { path: 'thesis.tex' } })).status, 400);
  write(path.join(paper, 'notes.txt'), 'x');
  assert.equal((await call('/projects/open-file', { method: 'POST', body: { path: path.join(paper, 'notes.txt') } })).status, 400);

  // A chapter opens its folder, with the document named by "% !TEX root" as main file.
  const opened = await call('/projects/open-file', { method: 'POST', body: { path: path.join(paper, 'chapters', 'intro.tex') } });
  assert.equal(opened.status, 201, JSON.stringify(opened.body));
  assert.equal(opened.body.opened, 'folder');
  assert.equal(opened.body.file, 'chapters/intro.tex');
  const project = opened.body.data;
  assert.equal(project.name, 'Thesis');
  assert.equal(project.main_file, 'thesis.tex');
  assert.equal(project.compiler, 'xelatex');
  assert.equal(path.resolve(project.location), path.resolve(paper));

  // The files are read where they are, not copied.
  const content = await call(`/projects/${project.id}/files/chapters/intro.tex`);
  assert.match(JSON.stringify(content.body), /Intro/);
  assert.ok(fs.existsSync(path.join(paper, 'thesis.aux')), 'the folder is left as it was');

  // Build files stay out of the history.
  const exclude = fs.readFileSync(path.join(ROOT, 'data', 'repositories', `${project.id}.git`, 'info', 'exclude'), 'utf8');
  assert.match(exclude, /\*\.aux/);

  // Opening another file of the same folder reopens the same project.
  const again = await call('/projects/open-file', { method: 'POST', body: { path: path.join(paper, 'thesis.tex') } });
  assert.equal(again.status, 200);
  assert.equal(again.body.opened, 'existing');
  assert.equal(again.body.data.id, project.id);
  assert.equal(again.body.file, 'thesis.tex');

  // A folder that contains projects is not taken over; copying just the file works.
  const loose = path.join(ROOT, 'Papers', 'draft.tex');
  write(loose, '\\documentclass{article}\n\\begin{document}\nDraft\n\\end{document}\n');
  const refused = await call('/projects/open-file', { method: 'POST', body: { path: loose } });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'OPEN_AS_COPY');
  assert.equal(refused.body.reason, 'contains-projects');

  const copied = await call('/projects/open-file', { method: 'POST', body: { path: loose, mode: 'copy' } });
  assert.equal(copied.status, 201, JSON.stringify(copied.body));
  assert.equal(copied.body.opened, 'copy');
  assert.equal(copied.body.data.location, null);
  assert.equal(copied.body.file, 'draft.tex');

  // A bibliography opens in the project of the document beside it.
  const article = path.join(ROOT, 'Article');
  write(path.join(article, 'main.tex'), '\\documentclass{article}\n\\begin{document}\n\\cite{knuth}\n\\bibliography{refs}\n\\end{document}\n');
  write(path.join(article, 'refs.bib'), '@book{knuth, title = {The TeXbook}}\n');
  const bib = await call('/projects/open-file', { method: 'POST', body: { path: path.join(article, 'refs.bib') } });
  assert.equal(bib.status, 201, JSON.stringify(bib.body));
  assert.equal(bib.body.file, 'refs.bib');
  assert.equal(bib.body.data.main_file, 'main.tex');

  // A style file with no document beside it opens, with no main document.
  const style = path.join(ROOT, 'Styles', 'house.sty');
  write(style, '\\ProvidesPackage{house}\n');
  const sty = await call('/projects/open-file', { method: 'POST', body: { path: style } });
  assert.equal(sty.status, 201, JSON.stringify(sty.body));
  assert.equal(sty.body.file, 'house.sty');
  assert.equal(sty.body.data.main_file, null);

  // Only a document is copied into a project of its own.
  const looseBib = path.join(ROOT, 'Papers', 'refs.bib');
  write(looseBib, '@misc{x}\n');
  const refusedBib = await call('/projects/open-file', { method: 'POST', body: { path: looseBib } });
  assert.equal(refusedBib.status, 409);
  assert.equal(refusedBib.body.code, undefined);
  assert.equal((await call('/projects/open-file', { method: 'POST', body: { path: looseBib, mode: 'copy' } })).status, 400);

  // Removing the opened project keeps the user's folder.
  assert.ok([200, 204].includes((await call(`/projects/${project.id}`, { method: "DELETE" })).status));
  assert.ok(fs.existsSync(path.join(paper, 'chapters', 'intro.tex')));
});

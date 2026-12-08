import express from 'express';
import { requireLocalAction } from '../middleware/localAction.js';
import { validateProject } from '../middleware/validateProject.js';
import {
  createRepository, getPublishState, linkRepository, previewPush, pushProject, unlinkRepository,
} from '../services/githubPublish.js';

const router = express.Router({ mergeParams: true });
const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// The user's GitHub account and their projects: only TexOwl's own page may ask.
router.use(requireLocalAction);
router.use(validateProject);

/** GET /api/projects/:id/github  → { configured, connected, user, link, changed, ownRepository, limits } */
router.get('/', route(async (req, res) => {
  res.json({ data: await getPublishState(req.params.id) });
}));

/**
 * POST /api/projects/:id/github/link
 *   { repo: "owner/name" }                    connect to a repository that exists
 *   { create: { name, private, description } } make a new one and connect to it
 */
router.post('/link', route(async (req, res) => {
  const { repo, create } = req.body || {};
  const link = create && typeof create === 'object'
    ? await createRepository(req.params.id, {
      name: create.name,
      isPrivate: create.private !== false,
      description: create.description,
    })
    : await linkRepository(req.params.id, repo);
  res.json({ data: { link } });
}));

/** DELETE /api/projects/:id/github/link  → forgets the connection; GitHub is not touched */
router.delete('/link', (req, res) => {
  unlinkRepository(req.params.id);
  res.json({ data: { link: null } });
});

/** GET /api/projects/:id/github/preview  → { files, bytes, skipped, large } */
router.get('/preview', route(async (req, res) => {
  res.json({ data: await previewPush(req.params.id) });
}));

/** POST /api/projects/:id/github/push  { message?, replaceRemote? } */
router.post('/push', route(async (req, res) => {
  const { message, replaceRemote } = req.body || {};
  res.json({
    data: await pushProject(req.params.id, {
      message: typeof message === 'string' ? message : '',
      replaceRemote: replaceRemote === true,
    }),
  });
}));

export default router;

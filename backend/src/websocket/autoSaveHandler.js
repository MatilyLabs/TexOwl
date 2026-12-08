import fs from 'fs';
import path from 'path';
import db from '../db/database.js';
import { resolveInProject, isSafeProjectId } from '../config/paths.js';
import {
  TEXT_EXTENSIONS,
  checkProjectCapacity,
  validateRelativePath,
  validateTextContent,
} from '../security/filePolicy.js';
import {
  getProjectGeneration,
  scheduleProjectCheckpoint,
} from '../services/historyService.js';
import { checkSaveConflict, recordSave } from '../services/fileVersions.js';
import { describeWriteError, writeFileAtomic } from '../utils/atomicWrite.js';

export function handleAutoSave(data, ws) {
  const { projectId, path: filePath, content } = data;
  // Every reply names the save it answers (seq, path), so the editor knows
  // exactly which edit failed and can keep and retry it.
  const reply = (message) => ws.send(JSON.stringify({ seq: data.seq, path: filePath, ...message }));

  if (!projectId || !filePath) {
    return reply({ type: 'error', message: 'Invalid payload' });
  }

  // The id must be shape-safe AND belong to a real project — the id is the
  // containment root of the path guard, so it gets the same scrutiny the
  // HTTP routes apply via validateProject.
  if (!isSafeProjectId(projectId)
      || !db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)) {
    return reply({ type: 'error', message: 'Unknown project' });
  }

  const generation = getProjectGeneration(projectId);
  if (data.generation != null && Number(data.generation) !== generation) {
    return reply({
      type: 'stale',
      generation,
      message: 'This save was based on a version from before the project was restored.',
    });
  }

  const validation = validateRelativePath(filePath, { kind: 'file' });
  if (!validation.ok || !TEXT_EXTENSIONS.has(validation.extension)) {
    return reply({ type: 'error', message: validation.error || 'Only editable text files can be saved.' });
  }
  const contentError = validateTextContent(content);
  if (contentError) return reply({ type: 'error', message: contentError });

  const absolutePath = resolveInProject(projectId, validation.path);
  if (!absolutePath) return reply({ type: 'error', message: 'Invalid path' });

  try {
    const conflict = checkSaveConflict(absolutePath, data);
    if (conflict) {
      return reply({ type: 'conflict', path: validation.path, ...conflict });
    }
    const exists = fs.existsSync(absolutePath);
    const oldSize = exists ? fs.statSync(absolutePath).size : 0;
    const contentBytes = Buffer.byteLength(content, 'utf8');
    const capacityError = checkProjectCapacity(projectId, {
      additionalFiles: exists ? 0 : 1,
      additionalBytes: contentBytes,
      replacedBytes: oldSize,
    });
    if (capacityError) return reply({ type: 'error', message: capacityError });

    // Create parent dirs if needed — a save should never fail because the
    // file is new.
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    writeFileAtomic(absolutePath, content);
    const version = recordSave(absolutePath, { clientId: data.clientId, content });
    scheduleProjectCheckpoint(projectId, { trigger: 'autosave', message: `Edit ${validation.path}` });
    reply({
      type: 'saved',
      path: validation.path,
      time: new Date().toISOString(),
      generation,
      version,
    });
  } catch (error) {
    console.error('Auto-save I/O fail:', error);
    reply({ type: 'error', message: describeWriteError(error) });
  }
}

import fs from 'fs';
import path from 'path';
import { objectStoreDir } from '../config/paths.js';

const DRIVER = (process.env.TEXOWL_OBJECT_STORE || 'filesystem').toLowerCase();

function safeObjectPath(key) {
  if (typeof key !== 'string' || !key || key.includes('\\') || key.startsWith('/')) {
    throw new Error('Invalid object key');
  }
  const target = path.resolve(objectStoreDir, key);
  if (!target.startsWith(`${path.resolve(objectStoreDir)}${path.sep}`)) {
    throw new Error('Invalid object key');
  }
  return target;
}

class FilesystemObjectStore {
  async putFile(key, sourcePath) {
    const target = safeObjectPath(key);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.copyFileSync(sourcePath, temporary);
    fs.renameSync(temporary, target);
    return { driver: 'filesystem', key, size: fs.statSync(target).size };
  }

  async putJson(key, value) {
    const target = safeObjectPath(key);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), 'utf8');
    fs.renameSync(temporary, target);
    return { driver: 'filesystem', key, size: fs.statSync(target).size };
  }

  async deleteObject(key) {
    const target = safeObjectPath(key);
    fs.rmSync(target, { force: true });
    const root = path.resolve(objectStoreDir);
    let directory = path.dirname(target);
    while (directory !== root && directory.startsWith(`${root}${path.sep}`)) {
      try {
        fs.rmdirSync(directory);
        directory = path.dirname(directory);
      } catch {
        break;
      }
    }
  }
}

class R2ObjectStore {
  constructor() {
    const required = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'];
    const missing = required.filter((name) => !process.env[name]);
    if (missing.length) {
      throw new Error(`R2 storage is enabled but ${missing.join(', ')} is missing`);
    }
    this.bucket = process.env.R2_BUCKET;
    this.clientPromise = import('@aws-sdk/client-s3').then(({ S3Client }) => new S3Client({
      region: 'auto',
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      },
    }));
  }

  async putFile(key, sourcePath) {
    const [{ PutObjectCommand }, client] = await Promise.all([
      import('@aws-sdk/client-s3'),
      this.clientPromise,
    ]);
    const size = fs.statSync(sourcePath).size;
    await client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: fs.createReadStream(sourcePath),
      ContentLength: size,
      ContentType: 'application/octet-stream',
      Metadata: { 'texowl-storage-format': 'git-bundle-v1' },
    }));
    return { driver: 'r2', key, size };
  }

  async putJson(key, value) {
    const [{ PutObjectCommand }, client] = await Promise.all([
      import('@aws-sdk/client-s3'),
      this.clientPromise,
    ]);
    const body = JSON.stringify(value);
    await client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: body,
      ContentType: 'application/json',
    }));
    return { driver: 'r2', key, size: Buffer.byteLength(body) };
  }

  async deleteObject(key) {
    const [{ DeleteObjectCommand }, client] = await Promise.all([
      import('@aws-sdk/client-s3'),
      this.clientPromise,
    ]);
    await client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

let store;

export function getObjectStore() {
  if (!store) {
    if (DRIVER === 'r2') store = new R2ObjectStore();
    else if (DRIVER === 'filesystem') store = new FilesystemObjectStore();
    else throw new Error(`Unsupported TEXOWL_OBJECT_STORE driver: ${DRIVER}`);
  }
  return store;
}

export function getObjectStoreStatus() {
  return {
    driver: DRIVER,
    configured: DRIVER === 'filesystem'
      || ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET']
        .every((name) => Boolean(process.env[name])),
  };
}

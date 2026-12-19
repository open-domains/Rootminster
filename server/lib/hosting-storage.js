import crypto from 'node:crypto';
import { lstat, mkdir, readFile, readdir, readlink, rename, rm, statfs, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { validHostname } from './hosting-policy.js';

// On-disk layout of the hosting volume (mounted read-only into Caddy):
//
//   <root>/sites/<hostname>/versions/<version id>/...   one folder per saved version
//   <root>/sites/<hostname>/current -> versions/<id>     only while the site is live
//   <root>/incoming/<random>/                            uploads being written
//
// Publishing writes a whole version into incoming/, moves it into place, and then
// swaps the `current` link with a rename, so visitors never see half a site.

const VERSION_ID = /^[0-9a-f-]{36}$/;

export function sitePaths(root, hostname) {
  const host = validHostname(hostname);
  if (!host) throw Object.assign(new Error('Invalid hostname'), { status: 400 });
  const site = path.join(root, 'sites', host);
  return { site, versions: path.join(site, 'versions'), current: path.join(site, 'current') };
}

function versionDir(root, hostname, versionId) {
  if (!VERSION_ID.test(String(versionId))) throw Object.assign(new Error('Invalid version'), { status: 400 });
  return path.join(sitePaths(root, hostname).versions, versionId);
}

// Writes files into a new version folder. `files` are already validated by
// prepareUpload, so their paths cannot leave the folder; this checks again anyway.
export async function writeVersion(root, hostname, versionId, files) {
  const target = versionDir(root, hostname, versionId);
  const staging = path.join(root, 'incoming', `${versionId}-${crypto.randomBytes(6).toString('hex')}`);
  await mkdir(staging, { recursive: true });
  try {
    for (const file of files) {
      const destination = path.resolve(staging, file.path);
      if (!destination.startsWith(`${staging}${path.sep}`)) throw Object.assign(new Error(`Invalid path ${file.path}`), { status: 400 });
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, file.buffer, { flag: 'wx', mode: 0o644 });
    }
    await mkdir(path.dirname(target), { recursive: true });
    await rename(staging, target);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
  return target;
}

// Points `current` at a version (go live or roll back) with an atomic rename.
export async function activateVersion(root, hostname, versionId) {
  const { site, current } = sitePaths(root, hostname);
  versionDir(root, hostname, versionId);
  const temporary = path.join(site, `.current-${crypto.randomBytes(6).toString('hex')}`);
  await symlink(path.join('versions', versionId), temporary);
  await rename(temporary, current);
}

// Takes a site offline without deleting anything.
export async function deactivateSite(root, hostname) {
  await rm(sitePaths(root, hostname).current, { force: true });
}

export async function liveVersionOnDisk(root, hostname) {
  try {
    return path.basename(await readlink(sitePaths(root, hostname).current));
  } catch {
    return null;
  }
}

export async function removeVersion(root, hostname, versionId) {
  await rm(versionDir(root, hostname, versionId), { recursive: true, force: true });
}

export async function removeSite(root, hostname) {
  await rm(sitePaths(root, hostname).site, { recursive: true, force: true });
}

// Folder names under sites/, for clearing out sites whose database rows are gone.
export async function siteFolders(root) {
  try {
    const entries = await readdir(path.join(root, 'sites'), { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

// Reads every file of a version back, for re-scanning with fresh ClamAV signatures.
export async function readVersionFiles(root, hostname, versionId) {
  const base = versionDir(root, hostname, versionId);
  const files = [];
  async function walk(folder) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) files.push({ path: path.relative(base, full).split(path.sep).join('/'), buffer: await readFile(full) });
    }
  }
  await walk(base);
  return files;
}

export async function storageReady(root) {
  try {
    const stats = await lstat(root);
    if (!stats.isDirectory()) return { ok: false, error: `${root} is not a folder` };
    await mkdir(path.join(root, 'sites'), { recursive: true });
    await mkdir(path.join(root, 'incoming'), { recursive: true });
    const disk = await statfs(root);
    return { ok: true, free_bytes: Number(disk.bavail) * Number(disk.bsize), total_bytes: Number(disk.blocks) * Number(disk.bsize) };
  } catch (error) {
    return { ok: false, error: error.code === 'ENOENT' ? `${root} does not exist. Mount the hosting volume there.` : error.message };
  }
}

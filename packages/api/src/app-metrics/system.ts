/** `system.stats`: this process, its container and the machine it runs on. */

import { readFile, statfs } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { guarded, metricsLog, round, toGb, toMb } from './reading';
import type { SystemWarnings } from './warnings';

const PROCESS_NAME = 'showbook-web';

export interface CgroupMemory {
  usedBytes: number;
  limitBytes?: number;
}

/**
 * Memory from the cgroup v2 files. `inactive_file` is file cache the kernel
 * drops when it needs room, so it is not counted as used (`docker stats` does
 * the same).
 */
export function parseCgroupMemory(
  current: string,
  stat: string | null,
  max: string | null = null,
): CgroupMemory {
  const inactive = Number(/^inactive_file (\d+)$/m.exec(stat ?? '')?.[1] ?? 0);
  const limit = Number(max?.trim() || NaN); // "max" means no limit
  return {
    usedBytes: Math.max(0, Number(current.trim()) - inactive),
    ...(Number.isFinite(limit) ? { limitBytes: limit } : {}),
  };
}

/** Null for a file this machine does not have, such as the cgroup v2 files on v1. */
async function readIfPresent(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

/** `root` is where `/proc` and `/sys` are read from, so tests can supply files. */
export async function logSystemStats(warnings: SystemWarnings, root = '/'): Promise<void> {
  const container = await guarded('container_memory', async () => {
    const [current, stat, max] = await Promise.all(
      ['memory.current', 'memory.stat', 'memory.max'].map((name) =>
        readIfPresent(path.join(root, 'sys/fs/cgroup', name)),
      ),
    );
    return current ? parseCgroupMemory(current, stat ?? null, max) : undefined;
  });
  const host = await guarded('host_memory', async () => {
    const info = await readIfPresent(path.join(root, 'proc/meminfo'));
    if (!info) return undefined;
    const bytes = (key: string) =>
      Number(new RegExp(`^${key}:\\s+(\\d+) kB$`, 'm').exec(info)?.[1] ?? NaN) * 1024;
    const total = bytes('MemTotal');
    return { host_total_mb: toMb(total), host_used_mb: toMb(total - bytes('MemAvailable')) };
  });
  const disk = await guarded('disk', async () => {
    const fs = await statfs('/');
    return {
      disk_total_gb: toGb(fs.blocks * fs.bsize),
      disk_free_gb: toGb(fs.bavail * fs.bsize),
    };
  });

  const own = await guarded('process_memory', async () => {
    const memory = process.memoryUsage();
    return { process_mb: toMb(memory.rss), heap_mb: toMb(memory.heapUsed) };
  });
  metricsLog.info(
    {
      event: 'system.stats',
      process: PROCESS_NAME,
      ...own,
      ...(container ? { container_mb: toMb(container.usedBytes) } : {}),
      ...(container?.limitBytes ? { container_limit_mb: toMb(container.limitBytes) } : {}),
      ...host,
      load_1m: round(os.loadavg()[0] ?? 0, 2),
      cpus: os.cpus().length,
      ...disk,
    },
    'System stats',
  );

  if (container?.limitBytes) {
    warnings.check('container_memory', {
      used: toMb(container.usedBytes),
      limit: toMb(container.limitBytes),
      overPct: 90,
      samplesInARow: 3,
    });
  }
}

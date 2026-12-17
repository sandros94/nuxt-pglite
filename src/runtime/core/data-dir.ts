const NOT_ON_DISK = /^(?:memory|idb|opfs-ahp|memfs2opfs):\/\//

/** The host path of a plain or `file://` `dataDir`, or `undefined` when it is not on disk. */
export function toHostDataDir(dataDir: string | undefined): string | undefined {
  if (dataDir?.startsWith('file://')) {
    return dataDir.slice('file://'.length) || undefined
  }

  return dataDir && !NOT_ON_DISK.test(dataDir) ? dataDir : undefined
}

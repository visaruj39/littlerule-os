import { Injectable, signal } from '@angular/core';
import { open } from '@tauri-apps/plugin-dialog';
import { readTextFile, writeTextFile, readDir, remove, mkdir } from '@tauri-apps/plugin-fs';

export interface AttachedFile {
  path: string;
  name: string;
  content: string;
}

export interface DirEntry {
  name: string;
  path: string;
  isDirectory: boolean;
}

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'mdx', 'json', 'yaml', 'yml', 'toml', 'csv', 'log',
  'ts', 'js', 'tsx', 'jsx', 'html', 'css', 'scss', 'less',
  'py', 'rs', 'go', 'java', 'kt', 'swift', 'c', 'cpp', 'h',
  'sh', 'bat', 'ps1', 'env', 'gitignore', 'dockerfile', 'xml', 'sql',
]);

@Injectable({ providedIn: 'root' })
export class FilesystemService {

  /** Files queued to be sent to chat — persists across navigation. */
  readonly pendingFiles = signal<AttachedFile[]>([]);

  addPendingFile(file: AttachedFile): void {
    this.pendingFiles.update((prev) => {
      if (prev.some((f) => f.path === file.path)) return prev;
      return [...prev, file];
    });
  }

  clearPendingFiles(): void {
    this.pendingFiles.set([]);
  }

  /** Open file picker — returns array of attached files with content. */
  async pickFiles(): Promise<AttachedFile[]> {
    const selected = await open({
      multiple: true,
      directory: false,
      filters: [
        { name: 'Text Files', extensions: [...TEXT_EXTENSIONS] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });

    if (!selected) return [];
    const paths = Array.isArray(selected) ? selected : [selected];
    return this.readFiles(paths);
  }

  /** Read a specific file path into AttachedFile. */
  async readFileByPath(path: string): Promise<AttachedFile> {
    const content = await readTextFile(path);
    const name = path.split(/[/\\]/).pop() ?? path;
    return { path, name, content };
  }

  /** Read multiple file paths. */
  async readFiles(paths: string[]): Promise<AttachedFile[]> {
    const results = await Promise.allSettled(
      paths.map((p) => this.readFileByPath(p)),
    );
    return results
      .filter((r): r is PromiseFulfilledResult<AttachedFile> => r.status === 'fulfilled')
      .map((r) => r.value);
  }

  /** Write content to a file (shows save dialog if path is empty). */
  async writeFile(path: string, content: string): Promise<void> {
    await writeTextFile(path, content);
  }

  /** Save-as dialog — returns chosen path or null if cancelled. */
  async saveAs(): Promise<string | null> {
    const path = await open({ multiple: false, directory: false });
    if (typeof path === 'string') return path;
    return null;
  }

  /** List contents of a directory with isDirectory flag. */
  async listDir(dirPath: string): Promise<DirEntry[]> {
    const entries = await readDir(dirPath);
    return entries
      .filter((e) => e.name)
      .map((e) => ({
        name: e.name,
        path: `${dirPath}\\${e.name}`,
        isDirectory: e.isDirectory,
      }))
      .sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }

  /** Create a new text file. */
  async createFile(path: string, content = ''): Promise<void> {
    await writeTextFile(path, content);
  }

  /** Create a new directory. */
  async createDir(path: string): Promise<void> {
    await mkdir(path, { recursive: true });
  }

  /** Delete a file or directory. */
  async deleteEntry(path: string, isDir = false): Promise<void> {
    await remove(path, { recursive: isDir });
  }

  /** Check if extension is likely text-readable. */
  isTextFile(filename: string): boolean {
    const ext = filename.split('.').pop()?.toLowerCase() ?? '';
    return TEXT_EXTENSIONS.has(ext);
  }
}

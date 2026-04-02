import { readFile, writeFile, readdir, stat, mkdir } from 'fs/promises';
import { join, resolve, relative, extname } from 'path';
import { existsSync } from 'fs';

export class FsTool {
  constructor(projectRoot) {
    this.projectRoot = resolve(projectRoot);
  }

  // Securite : empeche l'acces en dehors du repertoire projet
  _validatePath(filePath) {
    const resolved = resolve(filePath);
    if (!resolved.startsWith(this.projectRoot)) {
      throw new Error(`Acces refuse : ${filePath} est en dehors du repertoire projet`);
    }
    return resolved;
  }

  async readFile(filePath) {
    const safePath = this._validatePath(filePath);
    const content = await readFile(safePath, 'utf-8');
    return {
      path: safePath,
      relativePath: relative(this.projectRoot, safePath),
      content,
      extension: extname(safePath),
      size: Buffer.byteLength(content, 'utf-8'),
    };
  }

  async writeFile(filePath, content) {
    const safePath = this._validatePath(filePath);
    const dir = join(safePath, '..');
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true });
    }
    await writeFile(safePath, content, 'utf-8');
    return { path: safePath, written: true };
  }

  async scanDirectory(dirPath = this.projectRoot, options = {}) {
    const safePath = this._validatePath(dirPath);
    const {
      recursive = true,
      ignore = ['node_modules', '.git', '.codapp', 'logs'],
      maxDepth = 5,
    } = options;

    const results = [];

    const scan = async (dir, depth = 0) => {
      const entries = await readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (ignore.includes(entry.name)) continue;
        const fullPath = join(dir, entry.name);
        const relativePath = relative(this.projectRoot, fullPath);

        if (entry.isDirectory()) {
          results.push({ name: entry.name, path: relativePath, type: 'directory' });
          if (recursive && depth < maxDepth) {
            await scan(fullPath, depth + 1);
          }
        } else {
          const stats = await stat(fullPath);
          results.push({
            name: entry.name,
            path: relativePath,
            type: 'file',
            extension: extname(entry.name),
            size: stats.size,
          });
        }
      }
    };

    await scan(safePath);
    return results;
  }

  async fileExists(filePath) {
    const safePath = this._validatePath(filePath);
    return existsSync(safePath);
  }
}

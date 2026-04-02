import { BaseAgent } from './baseAgent.js';

export class FileManagerAgent extends BaseAgent {
  constructor(llmClient, tools) {
    super('FileManager', llmClient, tools);
  }

  async execute(task) {
    try {
      const { action, target, content } = task;

      switch (action) {
        case 'read':
          return await this.readFile(target);
        case 'write':
          return await this.writeFile(target, content);
        case 'scan':
          return await this.scanDirectory(target);
        case 'exists':
          return await this.checkExists(target);
        default:
          return this.failed(`Action inconnue : ${action}`);
      }
    } catch (err) {
      return this.failed(err);
    }
  }

  async readFile(filePath) {
    const file = await this.tools.fs.readFile(filePath);
    return this.success({
      type: 'read',
      file: file.relativePath,
      content: file.content,
      size: file.size,
      extension: file.extension,
    });
  }

  async writeFile(filePath, content) {
    const result = await this.tools.fs.writeFile(filePath, content);
    return this.success({
      type: 'write',
      file: result.path,
      written: true,
    });
  }

  async scanDirectory(dirPath) {
    const files = await this.tools.fs.scanDirectory(dirPath);
    return this.success({
      type: 'scan',
      filesCount: files.length,
      files,
    });
  }

  async checkExists(filePath) {
    const exists = await this.tools.fs.fileExists(filePath);
    return this.success({
      type: 'exists',
      file: filePath,
      exists,
    });
  }
}

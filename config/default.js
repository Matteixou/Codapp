export default {
  llm: {
    provider: 'mistral',
    model: 'mistral-small-latest',
    apiKey: process.env.MISTRAL_API_KEY || '',
    baseUrl: process.env.CODAPP_BASE_URL || 'https://api.mistral.ai/v1',
    maxTokens: 4096,
    temperature: 0.3,
  },
  security: {
    blacklistedCommands: [
      'rm -rf /',
      'format',
      'mkfs',
      'dd if=',
      ':(){:|:&};:',
      'del /s /q C:\\',
    ],
    requireConfirmation: true,
  },
  memory: {
    maxShortTermItems: 50,
  },
};

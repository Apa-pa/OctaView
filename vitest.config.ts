import { defineConfig } from 'vitest/config';

// ユニットテスト用 Vitest 設定
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts']
  }
});

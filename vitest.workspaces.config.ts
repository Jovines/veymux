import { defineConfig } from 'vitest/config';
import preview from './vitest.file-preview.config';
export default defineConfig({ ...preview, cacheDir: 'node_modules/.vite/workspace-tests', test: { ...preview.test, include: ['src/lib/components/workspaces/workspaces.browser.tsx'] } });

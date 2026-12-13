import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Алиас @/* → src/* (Liquid Glass UI от bilalgursen импортируется через @/components/liquid-glass/...)
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // GitHub Pages: репозиторий pirs публикуется в подкаталог /pirs/
  base: '/pirs/',
  build: {
    rollupOptions: {
      output: {
        // Вендоры — отдельными чанками: параллельная загрузка по HTTP/2
        // и кэширование независимо от кода приложения
        advancedChunks: {
          groups: [
            { name: 'firebase', test: /node_modules\/(firebase|@firebase)\// },
            { name: 'react', test: /node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|@remix-run)\// },
            { name: 'motion', test: /node_modules\/(motion|framer-motion)\// },
            { name: 'glass', test: /node_modules\/(@ui-sdk|radix-ui|class-variance-authority|cn)\// },
          ],
        },
      },
    },
  },
})

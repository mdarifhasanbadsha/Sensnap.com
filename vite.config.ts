import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Base path:
//  - GitHub project page -> /Sensnap.com/  (default)
//  - custom domain       -> /              (set BASE_PATH=/ when building)
const base = process.env.BASE_PATH || '/Sensnap.com/'

export default defineConfig({
  base,
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      input: {
        main: 'index.html', // static, SEO-first landing page
        app: 'app/index.html', // the editor (React)
      },
    },
  },
})

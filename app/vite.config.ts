import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
// Two pages: the staff app (index.html) and the LINE booking calendar
// (liff.html, the LIFF app's endpoint URL), which loads none of the staff app.
export default defineConfig({
  plugins: [react()],
  build: { rollupOptions: { input: { main: 'index.html', liff: 'liff.html' } } },
})

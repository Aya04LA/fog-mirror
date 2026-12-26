import { defineConfig } from 'vite';

// Relative base so the build works at a domain root or under a GitHub Pages path.
export default defineConfig({ base: './', build: { target: 'es2022' } });

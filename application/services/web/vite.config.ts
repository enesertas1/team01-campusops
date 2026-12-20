import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
    plugins: [react()],
    build: {
        outDir: "dist",
        assetsDir: "static",
        sourcemap: false,
    },
    server: {
        host: "0.0.0.0",
        port: 4173,
        proxy: {
            "/api": {
                target: "http://127.0.0.1:8080",
                changeOrigin: false,
            },
            "/auth": {
                target: "http://127.0.0.1:8080",
                changeOrigin: false,
            },
            "/graphql": {
                target: "http://127.0.0.1:8080",
                changeOrigin: false,
            },
        },
    },
});

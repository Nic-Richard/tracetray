# Copy only what's needed, so no .env file can reach the image.
FROM node:22-bookworm-slim
WORKDIR /repo
COPY package.json package-lock.json ./
COPY web/package.json web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspace=web --workspace=@tracetray/shared --no-audit --no-fund
COPY web/index.html web/tsconfig.json web/
COPY web/src web/src
COPY packages/shared/src packages/shared/src
COPY dev/demo/guard.cjs dev/demo/identity.cjs dev/demo/clerk.tsx dev/demo/vite.config.ts dev/demo/
USER node
CMD ["node_modules/.bin/vite", "--config", "dev/demo/vite.config.ts", "--configLoader", "runner"]

# Stage 1: Build
FROM node:24-alpine AS builder
WORKDIR /app
ENV PUPPETEER_SKIP_DOWNLOAD=true
COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile
COPY . .
RUN yarn build
RUN test -s dist/main.js

# Stage 2: Production
FROM node:24-alpine
WORKDIR /app

# Chromium dependencies for Puppeteer PDF generation
RUN apk add --no-cache \
	chromium \
	nss \
	freetype \
	harfbuzz \
	ca-certificates \
	ttf-freefont

ENV NODE_ENV=production
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

COPY --from=builder /app/package.json /app/yarn.lock ./
RUN yarn install --frozen-lockfile --production
COPY --from=builder /app/dist ./dist

# Run as the image's unprivileged `node` user, not root: the app only reads its files (nothing is
# written to disk), and Chromium already runs with --no-sandbox, its profile in /tmp.
USER node
EXPOSE 4000
CMD ["node", "dist/main"]

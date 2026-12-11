# Unattended Path B E2E runner (Playwright + soak + chaos) — runs inside compose network
# Google Chrome is required: bundled Chromium lacks H.264, so HLS→captureStream never goes live.
FROM mcr.microsoft.com/playwright:v1.49.1-jammy

USER root
RUN apt-get update \
  && apt-get install -y --no-install-recommends wget gnupg ca-certificates \
  && wget -qO- https://dl.google.com/linux/linux_signing_key.pub \
    | gpg --dearmor -o /usr/share/keyrings/google-chrome.gpg \
  && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] http://dl.google.com/linux/chrome/deb/ stable main" \
    > /etc/apt/sources.list.d/google-chrome.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends google-chrome-stable \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /e2e
COPY package.json ./
RUN npm install --omit=dev
COPY verify-full.mjs ./
COPY pages ./pages

ENV NODE_TLS_REJECT_UNAUTHORIZED=0
CMD ["node", "verify-full.mjs"]

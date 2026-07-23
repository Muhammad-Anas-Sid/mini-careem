FROM node:20-slim
WORKDIR /app

# Copy dependency definition first for layer caching
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY . .

EXPOSE 8084
CMD ["node", "index.js"]

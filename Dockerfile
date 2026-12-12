FROM node:26-bookworm-slim AS build
WORKDIR /app
RUN npm install -g pnpm@12.26.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
ARG AGENTPOT_COMMIT
RUN pnpm build && pnpm prune --prod

FROM node:26-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
RUN install -d -m 700 -o node -g node /events /auth
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json prod-server.mjs ./
COPY src ./src
USER node
CMD ["node", "prod-server.mjs"]

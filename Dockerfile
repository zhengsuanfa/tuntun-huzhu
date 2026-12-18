# 豚豚互助 · 生产镜像（零依赖：Node 自带 HTTP + SQLite）
#   docker build -t tuntun .
#   docker run -d --name tuntun -p 8616:8616 -v tuntun-data:/app/data \
#     -e TUNTUN_DEMO=0 -e TUNTUN_ADMIN_PASSWORD='换成你的强密码' -e SAIG_API_KEY='…' tuntun
# 数据（账号、订单、账本、审计、备份）都在 /app/data 卷里；密钥只通过环境变量传入，镜像里没有。
FROM node:22-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8616 TUNTUN_DB=/app/data/tuntun.db
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY src ./src
COPY assets ./assets
COPY scripts/backup.js ./scripts/backup.js
COPY *.html ./
RUN mkdir -p /app/data && chown -R node:node /app
USER node
VOLUME ["/app/data"]
EXPOSE 8616
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD wget -qO- http://127.0.0.1:8616/api/a2a/health >/dev/null || exit 1
CMD ["node", "server/index.js"]

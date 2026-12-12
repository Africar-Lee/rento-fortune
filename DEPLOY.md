# Rento Fortune 部署与运维指南（2核2G 轻量云服务器）

本项目采用**单进程内存态 + 单端口聚合**架构：Node.js (Fastify + Socket.IO) 在单个端口（默认 `3000`）同时提供 WebSocket 联机服务与 `client/dist` 静态资源托管，常驻内存约 70~150MB，无需安装 Redis 或数据库，房间空闲 30 分钟后自动 GC 回收。

---

## 方式一：Docker Compose 一键部署（推荐）

```bash
# 1. 进入项目根目录并构建启动
docker compose up -d --build

# 2. 查看运行状态与内存健康检查
docker compose ps
curl http://127.0.0.1:3000/healthz
```

> 若 2核2G 服务器在 `docker build` 阶段内存吃紧，建议临时开启 1GB~2GB Swap，避免 Vite/TypeScript 打包被 OOM Killer 终止。

---

## 方式二：Node.js + PM2 直接部署

环境要求：**Node.js >= 20**（推荐 v22 LTS）、**PM2**（`npm i -g pm2`）。

```bash
# 1. 安装依赖并构建前后端产物
npm ci
npm run build

# 2. 使用 PM2 启动（已内置 --max-old-space-size=512 限制）
mkdir -p logs
pm2 start ecosystem.config.cjs

# 3. 设置开机自启并保存进程列表
pm2 save
pm2 startup
```

常用运维命令：
- 查看状态与内存：`pm2 status` / `pm2 monit`
- 查看日志：`pm2 logs rento-fortune`
- 重启服务：`pm2 restart rento-fortune`

> ⚠️ **重要**：由于所有房间状态均保存在 Node.js 进程内存中，PM2 必须保持 `instances: 1`（`fork` 模式），切勿开启 `cluster` 多核多进程模式。

---

## 方式三：推送 main 自动部署（GitHub Actions）

`.github/workflows/deploy.yml` 在每次推送 main 时测试、打包并部署到服务器的 `/opt/rento-fortune`，端口 3001。

- 服务端用 esbuild 打成单个文件 `server/index.mjs`（`npm run bundle:server`），镜像里没有 node_modules，服务器不用联网装依赖。
- 每次上传的应用包不到 1 MB：服务端单文件、去掉字体的前端和地图。
- 中文字体约 6 MB，单独打包，只有字体变了才上传。服务器把它们存在 `/opt/rento-fortune/fonts/`，`.hash` 记录当前版本；删掉这个目录，下次部署就会重新上传。

## 地图文件

服务启动时读取 `maps/*.map.json`（Docker 镜像里是 `/app/maps`），逐个校验，校验失败的地图会在日志里打印 `[maps] skip ...` 并跳过；一张有效地图都没有时服务不会启动。

- 新增或修改地图：放进 `maps/` 后先跑 `npm run map:check -- maps/xxx.map.json`，再重启服务（Docker 需重新构建镜像，或把目录挂载进容器并设 `MAPS_DIR`）。
- `MAPS_DIR`：自定义地图目录。
- `RENTO_DEFAULT_MAP`：新房间默认使用的地图 id，默认 `china-tour`（新手图）。
- `GET /api/maps`、`GET /api/maps/:id`：地图列表和单张地图 JSON，供地图编辑器读取（下面 Nginx 示例的 `location /` 已覆盖）。
- 玩家可以在开房时上传自定义地图（编辑器的「试玩」），服务器会校验并限制大小（300,000 字符、400 格），只在该房间内使用，不写盘。
- `/healthz` 返回的 `maps` 字段是已加载的地图数量。

---

## Nginx 反向代理与 HTTPS + WebSocket 配置

在服务器配置 Nginx（监听 `80/443` 端口）反向代理至本机 `127.0.0.1:3000`，确保 `Upgrade` / `Connection` 请求头正确透传以启用 Socket.IO WebSocket 长连接：

```nginx
server {
    listen 80;
    server_name rento.example.com;

    # 若启用 HTTPS，可取消下方注释并使用 Certbot 签发证书
    # listen 443 ssl http2;
    # ssl_certificate /etc/letsencrypt/live/rento.example.com/fullchain.pem;
    # ssl_certificate_key /etc/letsencrypt/live/rento.example.com/privkey.pem;

    # 开启 Gzip 压缩进一步减小首屏传输体积
    gzip on;
    gzip_types text/plain text/css application/javascript application/json image/svg+xml;
    gzip_min_length 1024;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;

        # WebSocket 协议升级必需头
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # 防止长连接无消息时被 Nginx 60s 默认超时切断
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }
}
```

配置完成后执行 `nginx -t && systemctl reload nginx` 即可通过域名访问。

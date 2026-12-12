# 给 3001 端口加上自签 HTTPS

游戏有了账号登录以后，没有 HTTPS 时，密码和登录凭证在网络上是明文，同一 Wi‑Fi 或线路上的人可以截获。这份指南给服务器装一张自签证书，让游戏在原来的 3001 端口上改走 HTTPS。

## 原理

- 服务器启动时去找 `/opt/rento-certs/cert.pem` 和 `/opt/rento-certs/key.pem`（宿主机路径，compose 里以只读方式挂到容器的 `/app/certs`）。
  - **找到就用 HTTPS**：地址变成 `https://<服务器IP>:3001`。
  - **找不到，或证书和私钥对不上，就照旧走 HTTP**：日志里写明原因，游戏不会因此起不来。
- 证书放在 `/opt/rento-certs`，不在 `/opt/rento-fortune` 里，所以 CI 每次用 `rsync --delete` 部署都不会删掉它。
- 端口还是 3001，阿里云安全组不用改。
- 部署相关的健康检查已经改成 HTTPS 和 HTTP 都认：CI 的 curl 先试 https 再试 http，Docker 的 HEALTHCHECK 用 `deploy/healthcheck.mjs`。装证书前后部署都不会失败。

## 操作步骤

先确认包含这次改动的版本已经部署上去。服务器上有 `/opt/rento-fortune/deploy/make-self-signed-cert.sh` 就说明已经部署。生成证书和部署的先后顺序不要紧：先生成证书的话，下次部署后自动生效。

**1. 生成证书**（SSH 登录服务器后执行）

```bash
sudo bash /opt/rento-fortune/deploy/make-self-signed-cert.sh <服务器IP>
```

- `<服务器IP>` 就是大家访问游戏用的那个 IP。
- 脚本用 openssl 生成 RSA 2048 的证书，IP 写进 subjectAltName，有效期 825 天（苹果设备接受的上限）。
- 输出末尾有一行 `sha256 Fingerprint=...`，这是证书指纹，**复制下来发到群里**，用法见下面「通知大家」。
- 如果已经有证书，脚本会拒绝覆盖。换证书要加 `--force`，但换了之后所有人都得重新接受一次，所以不要随便换。

**2. 重启容器**

```bash
docker restart rento-fortune
```

**3. 检查**

```bash
docker logs --tail 20 rento-fortune | grep -E "listening|\[tls\]"
#   应看到：Server listening on https://0.0.0.0:3001 ... with certificate /app/certs/cert.pem
curl -k https://127.0.0.1:3001/healthz
#   应返回：{"ok":true,...}
docker ps --filter name=rento-fortune
#   等 30 秒左右，STATUS 里应是 (healthy)
```

日志里出现 `[tls] ... serving plain HTTP` 说明证书没加载上，后面写了原因。常见原因：

- **文件不在 `/opt/rento-certs`，或文件名不对**：必须叫 `cert.pem` 和 `key.pem`。
- **证书和私钥不是同一对**：例如只用 `--force` 换了其中一个。

**4. 自己用浏览器试一下**：打开 `https://<服务器IP>:3001`，会看到「您的连接不是私密连接」。点「高级 → 继续前往」，能登录、能开房间就说明成功了。

## 通知大家

- **地址变了**：从 `http://<服务器IP>:3001` 换成 **`https://`**`<服务器IP>:3001`。旧的 http 地址会直接打不开（显示连接被重置或空响应），没有自动跳转，收藏要改。
- **第一次打开会有警告**：每台电脑、每个浏览器要点一次「高级 → 继续前往」。Firefox 是「接受风险并继续」。
- **核对指纹（推荐）**：点继续之前，在警告页点开证书详情，看 SHA-256 指纹是否和群里发的一致。一致就是我们的服务器。不一致就别继续，可能有人在冒充服务器，比如在公共 Wi‑Fi 上。
  - Chrome / Edge：点地址栏左边的「不安全」→「证书无效」，在打开的证书查看器里找 SHA-256 指纹。警告页上和进入游戏以后都能这样查看。

## 可选：把证书装进电脑，不再弹警告

装进系统的受信任证书以后，浏览器不再弹警告。有人冒充服务器时，浏览器会直接拦住。

先从服务器把**证书**拿出来发给大家：

```bash
scp <用户>@<服务器IP>:/opt/rento-certs/cert.pem ./rento-fortune.crt
```

> **只发 `cert.pem`。`key.pem` 是私钥，绝不能发出去，也不要放进仓库。**

拿到 `rento-fortune.crt` 后，按系统安装：

- **Windows（Chrome / Edge）**：
  1. 双击 `rento-fortune.crt`，选「安装证书」→「当前用户」。
  2. 选「将所有的证书都放入下列存储」→ 浏览 →「受信任的根证书颁发机构」→ 完成。
  3. 重启浏览器。
- **macOS（Chrome / Safari / Edge）**：
  1. 双击 `rento-fortune.crt`，加进「钥匙串访问」的「登录」钥匙串。
  2. 在钥匙串里找到 `<服务器IP>` 这张证书，双击它。
  3. 展开「信任」，把「使用此证书时」改成「始终信任」，关窗口时输一次密码。
  4. 重启浏览器。
- **Firefox**：用自己的证书库。在警告页点过一次「接受风险并继续」后，Firefox 会一直记住这张证书，不用另外安装。

## 以后的维护

- **到期**：825 天后过期，到期日在生成时的输出里（`notAfter=`）。也可以随时用下面的命令查：

  ```bash
  openssl x509 -in /opt/rento-certs/cert.pem -noout -enddate
  ```

  到期前用 `--force` 重新生成，然后 `docker restart rento-fortune`，并把新指纹发到群里。装过旧证书的人要换装新的。
- **服务器 IP 变了**：证书里写的是 IP，要用新 IP 加 `--force` 重新生成。
- **想退回 HTTP**：

  ```bash
  sudo mv /opt/rento-certs /opt/rento-certs.off && docker restart rento-fortune
  ```
- **以后有了域名、想换正式证书**（例如 Let's Encrypt）：把正式证书的完整链（fullchain）存成 `/opt/rento-certs/cert.pem`，私钥存成 `/opt/rento-certs/key.pem`，然后重启。代码不用改，大家也不会再看到警告。

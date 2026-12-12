# 上线说明：账号系统 + HTTPS（给服务器维护者）

这次更新给游戏加了：

- **账号注册**：注册后要管理员批准才能登录，管理员在 `/admin` 管理账号和房间。
- **房间列表和关房规则**：公开房间显示在大厅里；所有真人连续 10 回合没操作，就关掉房间。
- **3001 端口上的自签 HTTPS**。

一共要做三步。**第一步必须在推送 main 之前完成**：推送会自动部署，部署时如果还没有管理员，就没人能批准注册，谁都进不了游戏。

## 第一步（推送前）：在 GitHub 加两个 secret

位置：仓库 Settings → Secrets and variables → Actions → New repository secret。

| 名字 | 值 |
|---|---|
| `RENTO_ADMIN_USERNAME` | 管理员用户名：3–20 位，只能用小写字母、数字和下划线 |
| `RENTO_ADMIN_PASSWORD` | 管理员密码：6–72 位，**不能含单引号 `'`**，也别和你在其他网站用的密码相同 |

加好之后通知推送的人，再推送 main。

说明：

- **secret 怎么传到服务器**：CI 部署时把这两个值写进服务器上的 `/opt/rento-fortune/deploy/.env`，权限 600，容器启动时读取。它们不会进代码仓库，也不会进 Docker 镜像。
- **为什么不用「第一个注册的人当管理员」**：服务器在公网上，别人可能抢先注册，所以生产环境关掉了这个规则（本地开发时还保留）。
- **用户名被人抢先注册了怎么办**：只有密码和 secret 里的一致，服务器才会把那个账号提升为管理员。不一致就不提升，并在日志里提示，这时换一个管理员用户名即可。

## 第二步（推送后）：确认管理员、批准注册

1. 等 GitHub Actions 的这次部署跑完（绿色）。
2. 在服务器上看日志：

   ```bash
   docker logs rento-fortune 2>&1 | grep accounts
   ```

   | 日志 | 含义 |
   |---|---|
   | `[accounts] admin "你的用户名" is ready` | 成功 |
   | `[accounts] no admin yet: ...` | secret 没加上，或名字拼错了。改好后在 Actions 里打开 "Auto Deploy to Server"，点 Run workflow（或 Re-run 最近一次）重新部署 |
   | `[accounts] RENTO_ADMIN_USERNAME ignored: ...` | 用户名不合规，或者被别人占了，原因写在后面。换一个用户名，再重新部署 |

3. 浏览器打开游戏，用管理员账号登录，进入 `/admin`。
4. 通知大家：现在要先注册才能玩。大家注册后，在 `/admin` 里逐个点「通过」。需要的话，也可以把别人设为管理员。

管理员相关的几点：

- **改 secret 里的密码，不会修改已有账号的密码**：
  - 已有的管理员账号，部署时只会被确保是管理员、状态正常。
  - 要改密码，登录后自己改，或者让另一个管理员在 `/admin` 里重置。
  - 管理员密码忘了、又没有别的管理员：把 secret 换成一个新用户名，再重新部署。服务器会用新用户名建一个新的管理员。
- **账号数据**：存在 Docker 卷 `deploy_rento-data` 里（`docker volume ls | grep rento-data` 可查），重新部署不会丢。备份方法见 `DEPLOY.md` 的「账号与数据」。

## 第三步（推送后，随时可以做）：3001 改走 HTTPS

没有 HTTPS 时，登录密码在网络上是明文。按 [`deploy/HTTPS-SELF-SIGNED.md`](./HTTPS-SELF-SIGNED.md) 操作，主要就两条命令：

```bash
sudo bash /opt/rento-fortune/deploy/make-self-signed-cert.sh <服务器IP>
docker restart rento-fortune
```

做完后：

- 游戏地址变成 `https://<服务器IP>:3001`，旧的 http 地址会打不开。
- 生成证书时会打出一个 SHA-256 指纹，把它和新地址一起发到群里。
- 每个人第一次打开会看到「不安全」警告，核对指纹一致后，点「继续前往」。

证书放在 `/opt/rento-certs`，以后每次部署都不会动它。没装证书之前，游戏照旧走 HTTP，不影响使用。

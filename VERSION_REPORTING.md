# 版本来源与显式更新（仅用户 Fork）

muse2api 的更新通道只跟随用户自己的 Fork：`PLFENG/muse2api`（分支 `main`，可用 `MUSE2API_REPO_REF` 改分支名）。代码中不再保留原上游仓库地址，也不接受用环境变量把更新仓库改回原仓库。

## 只读检查
`GET /admin/update/check` 与 `GET /admin/repo/status` 只读比较本地提交 / `version.json` 与 Fork 的远端提交 / `version.json`，不会下载代码、改 Git 配置、重启服务或把未验证安装写成最新。远端提交用 `git ls-remote` 读取（不依赖 GitHub API 速率限制），版本说明固定读取同一远端提交的 `version.json`。检查失败时 `up_to_date` 为 `null` 并返回 `check_error`。

## 显式升级
`POST /admin/update/upgrade`（旧别名 `/admin/repo/pull`）只在管理员显式调用时执行：
- 仅允许 Fork `PLFENG/muse2api`；升级前把 `origin` 规范为该 Fork 的公开 HTTPS 地址。
- 本地有未提交改动（含桌面端目录）或仍有排队 / 运行任务时拒绝升级，绝不用强制 checkout 覆盖本地修改。
- `git fetch origin <branch>` 后校验 `FETCH_HEAD` 等于检查到的 40 位提交，再做 `git merge --ff-only`；分叉或失败时不动代码。
- 不再提供 tarball 覆盖式回退，移除 `/admin/repo/push`、`GITHUB_TOKEN` 持久化、运行时提交与推送逻辑；也不设置 `git user.name/email` 冒充原作者。要将自己的改动发布到更新源，请在项目目录手动 `git commit` 后 `git push origin main`。

`MUSE2API_GITHUB_PROXY_PREFIX`、`GITHUB_PROXY_PREFIX`、`MUSE2API_GITHUB_UPDATE_PROXY`、`GITHUB_UPDATE_PROXY`、`MUSE2API_GITHUB_TIMEOUT` 只作用于 Fork 的更新请求与 `git fetch/ls-remote`，不影响 muse.ai 业务请求。

Docker 部署可用 `--build-arg BUILD_SHA=$(git rev-parse HEAD)` 写入不可变提交；`MUSE2API_MANAGED_DEPLOYMENT=1` 时拒绝容器内升级。桌面应用（`desktop/`）使用同一后端更新接口。

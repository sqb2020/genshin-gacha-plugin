# 原神祈愿分析插件（genshin-gacha-plugin）

TRSS-Yunzai 的原神抽卡记录导入与分析插件：支持米游社扫码与复用 miao-plugin 的米游社登录 Cookie，读取国服祈愿历史并生成抽卡分析卡片。

- GitHub：<https://github.com/sqb2020/genshin-gacha-plugin>
- Gitee：<https://gitee.com/sqb_whu/genshin-gacha-plugin>

- 自动复用 miao-plugin 中通过 `#米游社登录` 绑定的米游社 Cookie；没有可用 Cookie 时走米游社扫码导入
- 扫码授权一次后，授权会加密保存在机器人本机，支持 `#抽卡更新` 一键刷新
- 角色与武器头像直接读取 `miao-plugin/resources/meta-gs` 本地资源，不下载外链头像、不额外调用图片接口
- 报告以图片卡片发送（puppeteer + art-template），渲染不可用时自动退回文字报告
- 报告与五星记录缓存在本地，`#抽卡报告` 可离线查看最近一次结果
- 纯 Node / 零 npm 依赖（二维码生成使用内置的 MIT 库 `qrcode-generator`）
- 控制台日志前缀为 `[gacha]`
- `#抽卡帮助` 输出图片化指令卡片，背景随机使用 `https://t.alcy.cc/pc` / `https://t.alcy.cc/ysz` 的原神图片

## 指令

| 指令 | 说明 |
| --- | --- |
| `#抽卡导入`（或 `#原神抽卡导入`） | 优先读取 miao-plugin 的米游社登录 Cookie 导入；没有可用 Cookie 时自动改为获取米游社二维码扫码导入 |
| `#抽卡扫码` | 忽略 miao-plugin Cookie，强制使用米游社 App 扫码导入 |
| `#抽卡选择 N` | 发现多个角色时，选择要导入的角色（5 分钟内有效） |
| `#抽卡更新 [UID/序号]` | 用已保存的扫码授权或 miao-plugin 的 Cookie 更新记录并重新生成分析 |
| `#抽卡报告 [UID/序号]` | 查看最近一次缓存的分析报告；无缓存时自动尝试用对的 miao Cookie 读取 |
| `#抽卡账号` | 查看已绑定账号、授权状态、最近同步时间 |
| `#抽卡切换 UID/序号` | 切换自己的默认账号（不能替他人切换） |
| `#抽卡清除授权` | 删除自己的插件授权（保留历史报告缓存；不会删除 miao-plugin 的 Cookie） |
| `#抽卡帮助` | 查看图片版指令帮助（渲染失败时自动退回文字） |

`UID/序号` 支持：不填（当前账号）、账号列表序号（1、2…）、完整 UID、UID 尾号（能唯一匹配时）。

> 优先级说明：插件优先级为 1，避开其它插件对 `#抽卡更新` 指令的占用；`#抽卡插件更新` 等指令仍由原插件处理。

## 部署

### 环境要求

- TRSS-Yunzai（Yunzai v3 插件结构）与 Node.js >= 22（使用全局 `fetch`、`AbortSignal.timeout`、`crypto.randomUUID`）
- 图片报告渲染依赖 Yunzai 自带的 puppeteer / art-template；渲染不可用时会自动退回文字报告
- 推荐安装 miao-plugin：可复用其米游社 Cookie，并自动使用其本地角色/武器图片与字体（`tttgbnumber.ttf`、`HYWH-65W.ttf`）；不存在时退回系统中文字体与首字占位图
- 本插件零 npm 依赖，不需要执行 `npm install` / `pnpm install`
- 需要能正常访问米游社接口、米游社祈愿记录查询域名，以及「工作流程」中使用的非小酋记录解析服务

### 通过 Git 安装（推荐）

进入 Yunzai 的 `plugins/` 目录，选择 GitHub 或 Gitee 克隆：

```bash
cd /root/TRSS_AllBot/TRSS-Yunzai/plugins

# GitHub
git clone https://github.com/sqb2020/genshin-gacha-plugin.git

# 或 Gitee
git clone https://gitee.com/sqb_whu/genshin-gacha-plugin.git
```

> Docker 部署的 TRSS_AllBot 通常将宿主机 `/root/TRSS_AllBot:/root/TRSS_AllBot` 挂载进容器；请确认仓库克隆在 Yunzai 的 `plugins/` 目录下，且入口文件为 `plugins/genshin-gacha-plugin/index.js`。

### 手动安装

将整个 `genshin-gacha-plugin` 目录复制到 Yunzai 的 `plugins/` 目录；不要只复制 `index.js`。

### 启动与生效

新增插件目录不会触发热重载，**必须重启机器人进程**：

```bash
docker restart TRSS_AllBot
# 非 Docker 部署请重启对应的 Yunzai 进程
```

重启后查看日志，应出现 `[gacha]` 前缀日志且无插件加载错误；随后在聊天中发送 `#抽卡导入`、`#抽卡报告` 或 `#抽卡帮助` 测试。

首次加载会自动创建 `data/` 目录、`data/config.json` 和 `data/.secret.key`。也可通过环境变量 `GACHA_KEY`（base64 编码的 32 字节密钥）指定授权加密密钥；未指定时会自动生成并保存到 `data/.secret.key`。请妥善备份该文件，**丢失后已保存的扫码授权无法解密，需要重新扫码**。

### 更新

```bash
cd /root/TRSS_AllBot/TRSS-Yunzai/plugins/genshin-gacha-plugin
git pull
docker restart TRSS_AllBot
```

更新前建议备份 `data/` 目录（包含配置、账号状态、加密授权与报告缓存）；该目录已加入 `.gitignore`，不会被 `git pull` 覆盖。

### 部署检查清单

- 运行 Yunzai 的用户对插件目录有读写权限（首次运行需要创建 `data/`）
- 机器人账号能正常收发群聊/私聊消息；QQ 官方 Bot 需先将机器人拉入群并按平台要求 @机器人 触发
- 如需复用 miao-plugin Cookie：确认已安装 miao-plugin，且 Yunzai 使用 SQLite 存储（默认 `data/db/data.db`）

## 配置

首次加载时会生成 `data/config.json`：

```json
{
  "qrTimeoutSeconds": 180,
  "qrPollIntervalMs": 3000,
  "importTimeoutMinutes": 12,
  "importPollMaxIntervalMs": 3000,
  "progressIntervalMs": 60000,
  "maxTimelineItems": 14,
  "saveCredential": true
}
```

- `saveCredential`：设为 `false` 时不保存扫码授权（每次更新都要重新扫码），默认 `true`。
- `progressIntervalMs`：长导入过程中进度提示的最小间隔。
- `maxTimelineItems`：每个卡池在分析卡片中展示的最近五星数量（1–20，默认 14）；设为较少值可缩短图片高度。

修改配置后重新加载插件或重启生效。

## 协议兼容（QQ 官方 Bot / OneBot 等）

- OneBot / 第三方 QQ 协议与 QQ 官方 Bot 均可正常使用本插件的祈愿记录导入、更新与报告功能。
- **切换协议后的数据注意**：QQ 官方 Bot 的 `user_id` 是 `botQQ:openid`，OneBot 下是纯 QQ 号，两者在 miao-plugin 数据库与本插件 `data/state.json` 中属于不同用户键。切换协议后：
  - miao-plugin 里原来只绑定在 openid 下的 Cookie/UID 不会自动映射到 QQ 号，需要在新协议下重新 `#米游社登录`（若之前 OneBot 时代绑定过 QQ 号则仍可用）
  - 本插件原来按 openid 缓存的账号/报告也不会自动迁移，发送一次 `#抽卡导入`（有 miao Cookie 时自动导入）即可在新协议下重新建立缓存
- 无论使用哪种协议，`#抽卡更新` 等指令仍由本插件优先处理（优先级 1），不会与其它插件冲突。

## 复用 miao-plugin 的米游社 Cookie

如果本 QQ 已经通过 `#米游社登录`（或 `#米哈游登录`）把米游社 Cookie 自动绑定进了 genshin / miao-plugin，`#抽卡导入` 会优先复用它，不需要再次扫码：

1. 只读查询 Yunzai 的 SQLite 数据库（`cfg.db.storage`，默认 `data/db/data.db`）：
   - `Users` 表按 QQ 查 `ltuids`（支持 `Yz:NoteUser:mainId` 主账号映射）
   - `MysUsers` 表取对应 `ck`、`device`、`uids`
2. 补全 v2 字段（`ltuid_v2` / `account_id_v2` / `account_mid_v2` / `ltmid_v2`）后：
   - `GET https://api-takumi.miyoushe.com/binding/api/getUserGameRolesByCookie?game_biz=hk4e_cn` 获取该 Cookie 下的原神国服角色（UID、区服、昵称）
   - `POST https://api-takumi.miyoushe.com/binding/api/genAuthKeyByCookieToken` 用 Cookie 换取祈愿 `authkey`
   - 拼接官方祈愿查询链接（`public-operation-hk4e.mihoyo.com/gacha_info/api/getGachaLog?...`）
3. 把该查询链接提交给记录解析后端导入，轮询任务并拉取报告与五星记录。

说明与限制：

- 需要 Yunzai 使用 SQLite（`cfg.db.dialect: sqlite`）且已安装 genshin / miao-plugin；其他情况会直接回退到扫码导入。
- 只有在 QQ 的 `Users.ltuids` 有绑定记录时才能复用；如果这个 QQ 从没做过 `#米游社登录`，就照常扫码。
- miao-plugin 的 Cookie 只在单次导入过程中读入内存，**不会复制到本插件的 `data/` 也不会写日志**；本插件只记录该账号的来源为「Cookie授权」（`authSource: "miao"`），用于后续 `#抽卡更新` 时重新读取。
- Cookie 失效时：`#抽卡导入` 会提示并自动改用扫码导入；`#抽卡更新` 会提示重新 `#米游社登录`，也可以 `#抽卡导入` 扫码。
- 想绕过 miao Cookie 直接扫码时使用 `#抽卡扫码`。
- `#抽卡清除授权` 只清理本插件保存的授权与来源标记，不会改动 miao-plugin 的数据库。

## 报告卡片 UI

报告图片综合了两类主流抽卡总结风格（暗金欧非评价 + 清爽卡池卡片墙）：

- 深靛紫渐变背景 + 金色标题与数据；顶部头像每次随机选取一个 miao-plugin 本地角色头像（`face.webp`），昵称、区服、UID 尾号
- 顶部卡片、欧皇度评价块、卡池区块使用半透明深色 + `backdrop-filter: blur` 毛玻璃，提升文字可读性
- 「抽卡欧皇度」评价块：大号结论 + 欧非评分、五星平均、总抽数
- 8 项核心统计：小保底不歪 / 总抽数 / UP角色平均 / 限定武器平均 / 最多连UP / 最多连歪 / 最长出金间隔 / 五星数量
- 「抽卡总结」按卡池分区（角色池 / 武器池 / 常驻池 / 集录池）：
  - 卡池评价徽章（小欧 / 平稳 / 略非 / 大非酋）
  - 总抽数、平均每五星、平均每UP、不歪概率
  - 已垫抽数、当前大小保底、预计出金区间、下个五星类型概率
  - 五星卡片墙：角色/武器本地头像、UP 角标、歪字红章、小/大保底 + 抽数标签
  - 字体整体放大一档（标题、数值、统计标签、按钮标签），保证手机端缩略图也清晰可读
- 文字版报告自动兜底；支持 `data/config.json` 的 `maxTimelineItems` 控制每池展示数量

实现说明：

- 头像读取自 `miao-plugin/resources/meta-gs/character/<角色>/imgs/face.webp` 与 `miao-plugin/resources/meta-gs/weapon/<类型>/<武器>/icon.webp`（`components/Icons.js` 扫描建索引，缺失时用首字占位），不再下载外链头像，也不再维护 `data/icons` 缓存。
- 导入完成后额外请求一次五星记录接口（包含 `guarantee_type`、`up_status` 等）并与报告一起写入本地缓存，用来生成完整五星卡片墙与连 UP/连歪、最长出金间隔等统计；旧缓存没有五星记录时，`#抽卡报告` 会自动按 `lastImportId` 回填一次。

## 帮助卡片

`#抽卡帮助` 会生成一张浅色 Liquid Glass 风格的图片帮助：顶部图片区域固定高度 360px，使用 `object-fit: cover` 居中裁切展示原神图片；图片底部渐变过渡到**纯色暖米白（`#f6f2ea`）背景**，并在靠近首个功能面板的位置显示大号斜体中文标题、插件名英文副标题（`genshin-gacha-plugin`）与版本号。

<img src="docs/preview/help.png" alt="#抽卡帮助 图片帮助" width="560">

- 顶部图片随机选用 `https://t.alcy.cc/pc` 或 `https://t.alcy.cc/ysz` 提供的原神图片；加载失败时退回暖米白底色
- 标题位于图片底部渐变层上，使用深蓝灰文字，与下方玻璃面板保留适当间距
- 下方不再使用背景图片或整页模糊背景，仅保留纯色 `#f6f2ea`；「快速开始 / 祈愿记录 / 账号与授权」及底栏使用**唯一的单层磨砂液态玻璃**：`resources/help/lens-map.jpg` 位移贴图 + SVG `feDisplacementMap` RGB 色散 + `backdrop-filter: blur/saturate/brightness` + 白色高光描边
- 指令按分组卡片展示：圆形渐变底 + 白色线性图标 + 暖棕色指令标题 + 说明文字，不再使用文字徽章
- 字体沿用报告卡片的 miao-plugin 字体
- 图片渲染失败时自动退回纯文字帮助；对应渲染测试：`node test/help-render-check.mjs`

## 工作流程（维护参考）

记录解析后端调用集中在 `components/GachaService.js`（`SERVICE_BASE = https://feixiaoqiu.com`，即非小酋提供的访客导入接口）：

1. `POST /api/v1/guest-imports/sessions`（`X-Guest-Import: 1`）→ 获取访客 cookie 与 csrf
2. `POST /api/v1/genshin/stoken/qr`（`X-Fxq-Guest: 1` + `X-CSRFToken`）→ 米游社登录二维码 `url / ticket / device_id / expires_in`
3. `POST /api/v1/genshin/stoken/qr/poll` → 轮询 `waiting / scanned / confirmed`，`confirmed` 时得到 `credential`
4. `POST /api/v1/genshin/stoken/roles` → 该授权下的国服角色（`uid / region / region_name / nickname`）
5. `POST /api/v1/genshin/stoken/imports`（带 `Idempotency-Key`，body `{credential, uid, region, mode:"full", authorization_method:"qr"}`）→ 导入任务
6. `POST /api/v1/guest-imports/genshin/imports`（body `{source_url, mode:"full"}`）→ miao Cookie 生成的查询链接导入任务
7. `GET /api/v1/guest-imports/genshin/imports/{import_id}` → 轮询进度（`succeeded / partial / failed`）
8. `GET /api/v1/guest-imports/genshin/imports/{import_id}/report?data_version=1.0.0&include_prediction=true&include_radiance=true` → 报告 JSON（`summary / luck / pity.pools / timeline / statistics`）
9. `GET /api/v1/guest-imports/genshin/imports/{import_id}/records?pool=all&rarity=5&page_size=100&page=1` → 全部五星记录（`name / item_type / pool / time / draw_count / up_status / guarantee_type`）
10. 报告接口不可用时回退 `GET .../detail` 并转换为兼容视图

插件没有 npm 依赖；二维码由 `lib/qrcode.cjs` 生成二维码矩阵，`components/QrPng.js` 内置 zlib+PNG 编码器输出 PNG（适配 QQBot 内联图片，不依赖 localhost URL 或外链二维码）。

## 数据与隐私

运行数据全部在插件目录下（已加入 `.gitignore`）：

- `data/state.json`
  - 每个 QQ 各自独立的访客会话 cookie / csrf，用于隔离不同用户的导入记录与报告
  - 已绑定账号信息（UID、服务器、昵称、同步时间、授权来源）
  - 扫码授权（`credential`）：使用 **AES-256-GCM** 加密后保存，明文不会落盘也不会写入日志
- `data/.secret.key`：自动生成的 32 字节本机密钥（权限 600）；也可用环境变量 `GACHA_KEY`（base64 的 32 字节）指定。**丢失密钥后已保存的授权无法解密，需要重新扫码**。
- `data/reports/<QQ>/<UID>_<region>.json`：最近一次报告缓存（未加密，含昵称/UID/抽卡记录、五星记录列表；注意服务器文件权限）
- `data/config.json`：插件配置

米游社授权只在用户主动发送导入/更新指令时使用；`#抽卡清除授权` 会立即删除本机保存的授权与来源标记（记录缓存保留）。请勿在公共环境泄露二维码、授权文件或 `data/` 目录。

## 测试

```bash
# 离线自测（二维码 PNG、加密存储、报告视图与文字兜底）
node test/selftest.mjs

# 加上真实后端只读检查（创建访客会话 + 获取二维码 + 轮询一次，不登录）
GACHA_LIVE_TEST=1 node test/selftest.mjs

# 用 art-template 校验报告模板 / 截图渲染 / 指令冒烟（需要在 Yunzai 根目录运行）
cd /root/TRSS_AllBot/TRSS-Yunzai
node plugins/genshin-gacha-plugin/test/template-check.mjs
node plugins/genshin-gacha-plugin/test/render-check.mjs
node plugins/genshin-gacha-plugin/test/load-check.mjs
node plugins/genshin-gacha-plugin/test/handler-smoke.mjs

# 以下脚本会读取服务器上真实的 miao Cookie 数据库并调用后端导入，按需运行
node plugins/genshin-gacha-plugin/test/test-miao-cookie.mjs
node plugins/genshin-gacha-plugin/test/handler-miao-smoke.mjs <QQ号或QQBot用户ID>
```

真实扫码登录链路需要人工用米游社 App 扫码确认，自测不会代替这一步；miao Cookie 复用链路可用 `test-miao-cookie.mjs` 验证（会真实导入一次）。

## 常见问题

- **没有走 miao Cookie**：确认本 QQ 发送过 `#米游社登录` 且绑定成功（`#uid` / `#我的ck` 能查到），并确认 Yunzai 使用 SQLite；若 Cookie 失效，重新 `#米游社登录` 即可。
- **想强制扫码**：发送 `#抽卡扫码`，会忽略 miao-plugin 的 Cookie。
- **二维码过期**：二维码约 3 分钟有效，重新发送 `#抽卡导入` 即可。
- **未找到原神国服角色**：请先在米游社 App 绑定国服角色；渠道服角色不在此导入范围。
- **授权已失效**：米游社侧授权过期或被清除时，插件会自动清除失效授权并提示重新 `#抽卡导入`。
- **导入部分完成**：后端返回 `partial` 时，插件仍会展示已完成卡池的报告，并在卡片/文字中注明未完成卡池。
- **卡片没有出图**：查看日志中 `[gacha] 报告图片渲染失败`；插件会自动发送文字版报告。渲染依赖 Yunzai 的 puppeteer，不影响抽卡数据。
- **解析接口变更**：若报错 `请求失败（HTTP 4xx/5xx）` 或 `接口返回内容无法解析`，多半是后端接口升级，需要按上文「工作流程」核对接口路径与字段。

## 致谢与许可

- **非小酋（feixiaoqiu.com）**：本插件的祈愿记录解析后端使用了非小酋提供的访客导入/记录分析服务，包括访客会话、米游社扫码授权、导入任务轮询、祈愿报告与五星记录查询（具体接口见上文「工作流程」，`components/GachaService.js` 中 `SERVICE_BASE` 指向 `https://feixiaoqiu.com`）。感谢非小酋提供的抽卡记录分析能力；本插件是非官方第三方客户端，与 非小酋 没有隶属或合作关系，相关服务与接口归 非小酋 所有，接口调整或限制可能影响本插件的导入功能。
- 角色与武器图片、字体来自 [miao-plugin](https://github.com/yoimiya-kokomi/miao-plugin)。
- `lib/qrcode.cjs` 来自 [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)（MIT License，Copyright (c) 2009 Kazuhiko Arase）。
- 本插件代码采用 MIT License（见 `LICENSE`）。

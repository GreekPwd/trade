# A股交易体系模型网站

一个零依赖、可本地打开的 A 股交易体系单页工具，用来把市场环境判断、候选股评分、仓位风控和执行纪律放在同一张交易桌面里。

## 功能概览

- 市场环境引擎：根据趋势、成交、北向、连板高度、行业扩散和政策温度推导 `进攻 / 均衡 / 防守`
- 候选股评分模型：支持不同交易风格权重切换，并对候选标的排序
- 仓位与风控模型：按账户资金、单笔风险、止损幅度和信号级别给出建仓建议
- 保护性提示：在坏参数或弱 setup 下明确提示“空仓也是策略”
- 个股研究台：支持输入任意 A 股代码/名称，或导入代码列表后自动拉取前复权日线
- 自动分析输入：在个股输入框中输入代码/名称后自动触发分析，按钮集中收纳在输入框右侧
- 最新数据刷新：个股分析、自动分析、导入观察列表、QMT 补水和市场筛选池加载都会绕过短缓存拉取最新可用行情，并在技术图谱与筛选池显示本次刷新时间
- 市场环境筛选池：技术分析页使用紧凑候选条减少主屏占用；`市场环境` 模块保留 `成交量前100 + 多头趋势 + 市值>150亿` 的完整列表，输出技术分、RSI、量能比、买点摘要与多头趋势判断依据，并支持点击分析、加入观察池
- 技术分析交易计划：结合 K 线、10/20 日均线、RSI、MACD、ATR 解释选股原因、买点、止损和止盈
- 支撑压力位与操作建议：输出第一/第二支撑、第一/第二压力、失效位和后续动作建议
- 技术分析主屏优先布局：首页聚焦图表、技术结论和动作建议，配置与持仓信息退到辅助轨道
- Live 控制台：策略注册表（12 个课程策略）、Kris 风控、dry-run 订单写入 live state
- 晨会简报：板块轮动 + 多因子候选 + 风险预算（对应 repo 20260425/60429）
- 复盘归因：Brinson 归因、交易记录、Walk-Forward、策略生命周期（对应 repo 20260509/60513）
- QMT 持仓接入骨架：支持通过 Python bridge 拉取 QMT 持仓，并把持仓股切到技术分析面板
- 持仓诊断：对 QMT 持仓展示成本、现价、可用股数、浮盈浮亏、收益率和技术动作标签
- 持仓建议排序：按技术动作与持仓盈亏风险给出 `优先减仓 / 减仓保护 / 高抛低吸观察 / 持有观察加仓`
- 持仓体检报告：自动按优先级分组生成批量诊断摘要，并支持导出到剪贴板
- QMT 配置管理：支持在页面中读取/保存账号、数据目录、Python 路径和账户类型
- QMT 自动刷新：支持开启持仓自动刷新并配置刷新周期
- 飞书机器人提醒：支持配置飞书机器人 webhook、签名 secret、关键词，并发送持仓体检报告
- 飞书异动自动提醒：自动刷新持仓后，若持仓建议显著恶化或风险等级抬升，可自动推送重要提醒
- 提醒去重与日志：同类提醒在冷却期内不会重复发送，并在页面保留最近提醒日志
- 飞书测试与日志清理：支持发送测试消息，并支持手动清空提醒日志和去重状态
- 技术优先级排序：把技术 setup 分数反向输入候选排序，让防守环境下更偏向高质量技术形态
- 执行面板：提供对应市场状态下的行动与回避清单

## 本地运行

### 方式 1：直接启动本地静态服务

```powershell
npm run dev
```

默认会启动到：

```text
http://127.0.0.1:5173/
```

启动后可以直接在页面的“个股研究台”中：

- 输入 A 股代码，如 `600519`
- 输入股票名称，如 `贵州茅台`
- 导入 `.txt` 或 `.csv` 观察列表

系统会通过本地 Node 服务代理免费公开行情接口，自动拉取日线并生成技术分析结果。

## QMT 持仓接入

当前项目已经预留 QMT 持仓接入链路：

`QMT / miniQMT -> python/qmt_bridge.py -> /api/qmt/positions -> 前端持仓面板`

### 前置条件

- Windows 环境
- 已安装并登录 QMT / miniQMT
- 可用的 `userdata_mini` 目录
- Python 环境已安装 `xtquant`

### 配置方式 1：环境变量

```powershell
$env:QMT_USERDATA_DIR = "D:\QMT\userdata_mini"
$env:QMT_ACCOUNT_ID = "12345678"
$env:QMT_PYTHON_PATH = "C:\Python313\python.exe"
$env:QMT_ACCOUNT_TYPE = "stock"
```

### 配置方式 2：本地配置文件

复制 [qmt.config.example.json](/D:/workspace/space/codex/trade/qmt.config.example.json) 为 `qmt.config.json`，然后填写真实值：

```json
{
  "userdataDir": "D:\\QMT\\userdata_mini",
  "accountId": "12345678",
  "pythonPath": "C:\\Python313\\python.exe",
  "accountType": "stock"
}
```

### 页面使用

- 启动本地服务后点击“加载 QMT 持仓”
- 可先在 `QMT 配置` 区域读取或保存账号配置
- 可在 `飞书机器人` 区域配置 webhook、secret、关键词以及是否启用
- 若开启 `启用异动自动提醒`，系统会在自动刷新持仓后比对前后两次诊断结果
- 可配置 `最小提醒级别` 和 `冷却分钟数`
- 可点击 `测试飞书机器人` 验证 webhook 和签名配置是否可用
- 系统会调用 Python bridge 查询持仓
- 成功后在 `QMT 持仓` 面板显示股票、持仓股数、可用股数和成本价
- 同时展示现价、浮盈、收益率、风险标签和技术动作标签
- 面板会按优先处理顺序排序持仓，优先把风险更高的持仓放在前面
- “持仓体检报告”会汇总优先处理、保持警惕和趋势相对稳定三组持仓
- 点击“导出报告”可把当前批量诊断复制到剪贴板
- 点击“发送持仓体检报告”可通过飞书机器人推送当前批量诊断
- 可开启自动刷新持仓，并设置刷新秒数
- 自动刷新时若检测到建议从偏强转弱、风险优先级显著抬升或新增高风险持仓，会自动推送飞书提醒
- 相同提醒在冷却时间内不会重复发送，最近提醒会记录在页面的 `提醒日志`
- 点击 `清空日志` 可同时清空最近提醒记录和去重状态
- 点击任一持仓股，可切到技术分析面板

### 方式 2：直接打开静态文件

也可以直接打开 [index.html](/D:/workspace/space/codex/trade/index.html)，但推荐优先用本地服务方式，便于脚本化验证。

## 验证命令

### 逻辑测试

```powershell
npm test
```

### 页面级 Smoke 测试

```powershell
npm run test:ui
```

说明：

- 该脚本使用 Playwright + 系统 Edge
- 会访问本地服务地址 `http://127.0.0.1:5173/`
- 会生成截图到 [assets/ui-smoke.png](/D:/workspace/space/codex/trade/assets/ui-smoke.png)

### 一键验收

```powershell
npm run verify
```

## 推送与阿里云部署

### 推送到 GitHub

当前目录需要先初始化为 Git 仓库并配置 `origin`：

```powershell
git init
git remote add origin https://github.com/<owner>/<repo>.git
npm run push:github -- -Branch main -Message "deploy: update trade site"
```

脚本会先运行 `npm test`，再提交本地变更并推送到 GitHub。若只想推送已有提交，可追加 `-NoCommit`；若已在其他流程里完成测试，可追加 `-NoVerify`。

### 部署到阿里云服务器

服务器需要已安装 `node`、`npm`、`systemd`，并允许本机通过 SSH 登录。推荐用 SSH key：

```powershell
$env:ALIYUN_HOST = "你的服务器 IP 或域名"
$env:ALIYUN_USER = "root"
$env:ALIYUN_SSH_KEY = "C:\Users\admin\.ssh\id_rsa"
npm run deploy:aliyun -- --remote-root /opt/trade-site --app-port 5173
```

脚本会打包当前项目、上传到服务器、执行 `npm ci --omit=dev`、安装/更新 systemd 服务并检查：

```text
http://<host>:5173/api/health
```

### 一键推送并部署

```powershell
npm run deploy -- --host <你的服务器 IP 或域名>
```

该命令会先运行 `npm test`，然后推送 GitHub，最后部署阿里云。服务器地址、端口、远端目录也可以通过 `ALIYUN_HOST`、`ALIYUN_PORT`、`ALIYUN_REMOTE_ROOT`、`ALIYUN_APP_PORT` 环境变量配置。

## 目录结构

- [index.html](/D:/workspace/space/codex/trade/index.html)：页面结构
- [styles.css](/D:/workspace/space/codex/trade/styles.css)：视觉样式
- [src/app.js](/D:/workspace/space/codex/trade/src/app.js)：页面交互与渲染
- [src/data.js](/D:/workspace/space/codex/trade/src/data.js)：示例数据与剧本配置
- [src/model.js](/D:/workspace/space/codex/trade/src/model.js)：纯逻辑模型
- [src/analysis.js](/D:/workspace/space/codex/trade/src/analysis.js)：Node 侧技术分析计算入口
- [src/analysis-browser.js](/D:/workspace/space/codex/trade/src/analysis-browser.js)：浏览器侧技术分析计算入口
- [src/analysis-core.js](/D:/workspace/space/codex/trade/src/analysis-core.js)：买卖点与风控计划聚合逻辑
- [src/market-data-service.js](/D:/workspace/space/codex/trade/src/market-data-service.js)：A 股搜索、日线拉取与服务端路由辅助逻辑
- [src/market-data.js](/D:/workspace/space/codex/trade/src/market-data.js)：浏览器侧行情 API 调用与导入解析
- [src/qmt-service.js](/D:/workspace/space/codex/trade/src/qmt-service.js)：QMT 配置解析、Python bridge 调用与持仓标准化
- [python/qmt_bridge.py](/D:/workspace/space/codex/trade/python/qmt_bridge.py)：QMT Python 查询脚本
- [tests/model.test.js](/D:/workspace/space/codex/trade/tests/model.test.js)：逻辑测试
- [tests/market-data-service.test.js](/D:/workspace/space/codex/trade/tests/market-data-service.test.js)：行情解析与 API 行为测试
- [tests/qmt-service.test.js](/D:/workspace/space/codex/trade/tests/qmt-service.test.js)：QMT 服务层测试
- [tests/ui-smoke.py](/D:/workspace/space/codex/trade/tests/ui-smoke.py)：页面 smoke 测试

## 当前状态

当前项目已经完成：

- 核心逻辑模型
- 页面交互
- 风控保护提示
- 防守环境下弱 setup 的空仓劝退
- 基于主流开源方案的技术分析交易计划面板
- 技术分参与候选股综合优先级排序
- 任意 A 股个股的自动日线拉取、支撑压力位分析和后续操作建议
- 观察列表导入与切换分析
- 市场环境高成交量多头筛选池与加入观察池动作
- QMT 持仓查询桥接骨架与前端持仓面板
- 技术分析优先的工作台布局重构
- 逻辑测试与页面级 smoke 验证

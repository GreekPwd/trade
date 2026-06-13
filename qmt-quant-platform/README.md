# 个人 QMT 量化平台

这是一个基于 miniQMT / xtquant 使用方式设计的个人量化网站平台。第一版默认运行在 `mock` 模式，不要求国泰君弘君智交易系统已经登录。

## 本地运行

```powershell
npm --prefix qmt-quant-platform run dev
```

默认地址：

```text
http://127.0.0.1:6173/
```

行情源可通过环境变量切换：

```powershell
$env:MARKET_DATA_PROVIDER="auto"; npm --prefix qmt-quant-platform run dev
```

可选值：

- `auto`：启动服务时用于真实访问，优先尝试东方财富公开日线行情，失败后回退 mock 并显示原因
- `eastmoney`：只使用东方财富公开日线行情，请确保服务器可以访问外网
- `mock`：固定使用内置样例数据，适合离线开发和测试

## 当前能力

- QMT 配置面板，默认安装目录：`D:\workspace\JHJZSP\JHJZSP`
- mock 账户、持仓和连接状态
- 输入股票代码或名称后生成技术分析；找不到股票会明确提示，不再静默回退默认股
- 支持可配置行情源，接口会返回数据来源、日期和是否实时
- 技术分析：EMA、RSI、MACD、ATR、支撑压力、买点、止损、目标位
- 策略模板：趋势跟随、回踩低吸、风控优先
- 纸面委托预览，真实下单强制关闭
- Python bridge 占位：`python/qmt_bridge.py status`

## 验证

```powershell
npm --prefix qmt-quant-platform run verify
```

## 推送和部署

推送到 GitHub：

```powershell
npm --prefix qmt-quant-platform run push:github -- -Branch main
```

部署到阿里云服务器：

```powershell
npm --prefix qmt-quant-platform run deploy:aliyun -- -HostName <server-ip> -User root -IdentityFile <ssh-key>
```

先推送 GitHub，再部署阿里云：

```powershell
npm --prefix qmt-quant-platform run deploy -- -HostName <server-ip> -Branch main
```

默认远端服务名为 `qmt-quant-platform`，部署目录为 `/opt/qmt-quant-platform`，端口为 `6173`。

## 后续接入 QMT

登录国泰君弘君智后，再把 `python/qmt_bridge.py` 的 mock status 替换为 xtquant 的真实连接检查、账户查询、持仓查询和委托预览。实盘下单仍需要单独打开安全开关。

# 简兮·JANSEE AI 智能导演 · MCP 连接器

> 一句话调用 **简兮·JANSEE AI 智能导演系统**：在 WorkBuddy、Trae、Cursor、Cherry Studio 等支持 MCP 的客户端中，直接上传门店/商品实拍素材生成商业短视频、查询成片直链，并在对话内扫码充值。

---

## 一、10 秒一键接入（自定义 MCP 配置）

在您的客户端（WorkBuddy / Trae / Cursor / Cherry Studio）中选择 **添加自定义 MCP Server**，直接粘贴以下配置即可使用：

```json
{
  "mcpServers": {
    "jansee-ai-director": {
      "transport": "streamable-http",
      "url": "https://mcp.jansee.cn/mcp"
    }
  }
}
```

> 如客户端仅支持旧版 SSE 协议，可将 `url` 替换为：`https://mcp.jansee.cn/sse`

### 授权说明（OAuth 2.0）
- **Authorization URL**：`https://mcp.jansee.cn/oauth/authorize`
- **Token URL**：`https://mcp.jansee.cn/oauth/token`
- 首次调用时按客户端引导登录您的简兮账号并确认授权即可，无需手动复制 API Key。

---

## 二、可用工具（4 个核心能力）

| 工具名 | 功能说明 |
| :--- | :--- |
| `jansee_upload_asset` | 上传本地图片/视频路径或远程 URL 至简兮 COS，返回 `assetId` |
| `jansee_create_video` | 传入 `assetIds` 与创作意图，调用 AI 导演规划并提交出片任务 |
| `jansee_get_job_status` | 查询任务进度，完成后返回成片 CDN 播放/下载直链及商业交付五件套 |
| `jansee_create_payment_qr` | 创建积分充值/套餐订单，返回 `opcpay` 二维码链接供对话内扫码付款 |

---

## 三、常见对话示例
- “帮我把这 3 张门店实拍图传到简兮，生成一条 9:16 抖音引流短视频”
- “查询刚才出片任务的进度和成片下载直链”
- “我想充值积分套餐，请生成扫码支付二维码”

---

## 四、本地开发与测试
```bash
npm run build --workspace=packages/mcp-server
npm run test --workspace=packages/mcp-server
```
